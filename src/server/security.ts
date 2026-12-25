import type { Request, Response, NextFunction } from 'express';
import { CONFIG } from './config.js';

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

// Periodically prune expired buckets so memory never grows unbounded
const pruneTimer = setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets.entries()) {
    if (b.resetAt <= now) buckets.delete(k);
  }
}, 60_000);
pruneTimer.unref?.();

export function resetRateLimitsForTests(): void {
  buckets.clear();
}

export function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket.remoteAddress || req.ip || 'unknown';
}

export function createRateLimiter(options: {
  name: string;
  windowMs: number;
  max: number;
  keyFn?: (req: Request) => string;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (CONFIG.ALLOW_RATE_LIMIT_BYPASS) {
      next();
      return;
    }
    const keyPart = options.keyFn ? options.keyFn(req) : getClientIp(req);
    const key = `${options.name}:${keyPart}`;
    const now = Date.now();
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }
    if (existing.count >= options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'RATE_LIMITED',
        message: `Too many requests. Please wait ${retryAfterSec}s before trying again.`,
        retry_after_seconds: retryAfterSec,
      });
      return;
    }
    existing.count += 1;
    next();
  };
}

export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'microphone=(self), geolocation=(self), camera=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: https:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ')
  );
  if (CONFIG.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

export function setSessionCookie(res: Response, token: string, ttlHours = CONFIG.TOKEN_TTL_HOURS): void {
  const maxAge = Math.max(60, Math.round(ttlHours * 3600));
  const parts = [
    `${CONFIG.COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (CONFIG.COOKIE_SECURE) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res: Response): void {
  const parts = [
    `${CONFIG.COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (CONFIG.COOKIE_SECURE) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

/** Basic Origin check for cookie-authenticated mutating API calls (CSRF defense). */
export function verifySameOriginForCookieAuth(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    next();
    return;
  }
  const hasBearer = Boolean(req.headers.authorization?.toLowerCase().startsWith('bearer '));
  if (hasBearer) {
    next();
    return;
  }
  const cookies = parseCookies(req.headers.cookie);
  if (!cookies[CONFIG.COOKIE_NAME]) {
    next();
    return;
  }
  const origin = req.headers.origin;
  if (origin) {
    try {
      const originHost = new URL(origin).host;
      const reqHost = req.headers.host || '';
      const rawFwdHost = req.headers['x-forwarded-host'];
      const fwdHost = (Array.isArray(rawFwdHost) ? rawFwdHost[0] : rawFwdHost || '')
        .split(',')[0]
        .trim();
      const allowedHost =
        (reqHost && originHost === reqHost) || (fwdHost && originHost === fwdHost);
      if (originHost && (reqHost || fwdHost) && !allowedHost) {
        res.status(403).json({
          error: 'CSRF_ORIGIN_MISMATCH',
          message: 'Cross-origin cookie request blocked.',
        });
        return;
      }
    } catch {
      res.status(403).json({ error: 'CSRF_INVALID_ORIGIN', message: 'Invalid Origin header.' });
      return;
    }
  }
  next();
}
