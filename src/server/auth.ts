import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { CONFIG, DietType, resolveCity } from './config.js';
import { getDb } from './db.js';
import { normalizeAllergens, normalizeDiet } from './guardrails.js';
import { getClientIp, parseCookies } from './security.js';

export type VerificationPurpose =
  | 'email_verify'
  | 'phone_verify'
  | 'phone_login'
  | 'password_reset'
  | 'high_value_2fa';

export interface UserProfile {
  id: string;
  email: string | null;
  phone: string | null;
  name: string;
  diet: DietType;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  default_budget: number;
  email_verified: boolean;
  email_verified_at: string | null;
  phone_verified: boolean;
  phone_verified_at: string | null;
  is_eval_user: boolean;
  is_demo_user: boolean;
  has_password: boolean;
  created_at: string;
}

interface RawUserRow {
  id: string;
  email: string | null;
  phone: string | null;
  password_hash: string | null;
  name: string;
  diet: DietType;
  allergens: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  default_budget: number;
  email_verified: number;
  email_verified_at: string | null;
  phone_verified: number;
  phone_verified_at: string | null;
  is_eval_user: number;
  is_demo_user: number;
  failed_login_attempts: number;
  locked_until: string | null;
  password_updated_at: string | null;
  created_at: string;
}

export class AuthError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, status = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function normalizePhone(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/[\s()-]/g, '');
  if (!cleaned) return null;
  if (/^\d{10}$/.test(cleaned)) return `+91${cleaned}`;
  if (/^91\d{10}$/.test(cleaned)) return `+${cleaned}`;
  if (/^\+[1-9]\d{7,14}$/.test(cleaned)) return cleaned;
  throw new AuthError('INVALID_PHONE', 'Enter a valid 10-digit Indian mobile number or E.164 format (+91...).', 400);
}

export function validatePasswordStrength(password: string): void {
  if (typeof password !== 'string' || password.length < 8) {
    throw new AuthError('WEAK_PASSWORD', 'Password must be at least 8 characters long.', 400);
  }
  if (!/[a-zA-Z]/.test(password) || !/\d/.test(password)) {
    throw new AuthError('WEAK_PASSWORD', 'Password must contain at least one letter and one number.', 400);
  }
}

function toUserProfile(row: RawUserRow): UserProfile {
  let allergens: string[] = [];
  try {
    allergens = normalizeAllergens(JSON.parse(row.allergens));
  } catch {
    allergens = [];
  }
  return {
    id: row.id,
    email: row.email,
    phone: row.phone || null,
    name: row.name,
    diet: normalizeDiet(row.diet),
    allergens,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    default_budget: row.default_budget,
    email_verified: Boolean(row.email_verified),
    email_verified_at: row.email_verified_at || null,
    phone_verified: Boolean(row.phone_verified),
    phone_verified_at: row.phone_verified_at || null,
    is_eval_user: Boolean(row.is_eval_user),
    is_demo_user: Boolean(row.is_demo_user),
    has_password: Boolean(row.password_hash),
    created_at: row.created_at,
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function hashVerificationCode(purpose: VerificationPurpose, target: string, code: string): string {
  return crypto.createHash('sha256').update(`${purpose}:${target.toLowerCase()}:${code.trim()}`).digest('hex');
}

export function logSecurityEvent(params: {
  userId?: string | null;
  event: string;
  severity?: 'info' | 'warn' | 'critical';
  req?: Request;
  details?: Record<string, unknown>;
}): void {
  try {
    const id = `aud_${crypto.randomBytes(6).toString('hex')}`;
    const ip = params.req ? getClientIp(params.req) : null;
    const ua = params.req ? String(params.req.headers['user-agent'] || '').slice(0, 180) : null;
    getDb()
      .prepare(`
        INSERT INTO security_audit_logs (id, user_id, event, severity, ip_address, user_agent, details_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        params.userId || null,
        params.event,
        params.severity || 'info',
        ip,
        ua,
        JSON.stringify(params.details || {})
      );
  } catch {
    // audit log failures should not break auth flow
  }
}

export function getAuditLogs(userId: string, limit = 30) {
  const rows = getDb()
    .prepare('SELECT id, event, severity, ip_address, user_agent, details_json, created_at FROM security_audit_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(userId, limit) as unknown as Array<{
    id: string;
    event: string;
    severity: string;
    ip_address: string | null;
    user_agent: string | null;
    details_json: string;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    event: r.event,
    severity: r.severity,
    ip_address: r.ip_address,
    user_agent: r.user_agent,
    details: JSON.parse(r.details_json || '{}'),
    created_at: r.created_at,
  }));
}

export function issueToken(
  userId: string,
  label = 'session',
  ttlHours = CONFIG.TOKEN_TTL_HOURS,
  meta: { scope?: 'session' | 'mcp' | 'eval'; req?: Request } = {}
): string {
  const token = `twg_${crypto.randomBytes(32).toString('base64url')}`;
  const tokenId = `tok_${crypto.randomBytes(6).toString('hex')}`;
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();
  const scope = meta.scope || (label.startsWith('mcp') ? 'mcp' : label === 'eval' ? 'eval' : 'session');
  const ua = meta.req ? String(meta.req.headers['user-agent'] || '').slice(0, 180) : null;
  const ip = meta.req ? getClientIp(meta.req) : null;

  getDb()
    .prepare(`
      INSERT INTO auth_tokens (token_hash, token_id, user_id, label, scope, user_agent, ip_address, last_used_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(hashToken(token), tokenId, userId, label, scope, ua, ip, new Date().toISOString(), expiresAt);
  return token;
}

export function revokeToken(token: string): void {
  getDb()
    .prepare("UPDATE auth_tokens SET revoked_at = datetime('now') WHERE token_hash = ? AND revoked_at IS NULL")
    .run(hashToken(token));
}

export function revokeTokenById(userId: string, tokenId: string): boolean {
  const res = getDb()
    .prepare("UPDATE auth_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND token_id = ? AND revoked_at IS NULL")
    .run(userId, tokenId);
  return res.changes > 0;
}

export function revokeAllUserTokens(userId: string, exceptToken?: string): number {
  if (exceptToken) {
    const res = getDb()
      .prepare("UPDATE auth_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND token_hash != ? AND revoked_at IS NULL")
      .run(userId, hashToken(exceptToken));
    return Number(res.changes);
  }
  const res = getDb()
    .prepare("UPDATE auth_tokens SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL")
    .run(userId);
  return Number(res.changes);
}

export function listUserSessions(userId: string, currentToken?: string) {
  const currentHash = currentToken ? hashToken(currentToken) : '';
  const rows = getDb()
    .prepare(`
      SELECT token_hash, token_id, label, scope, user_agent, ip_address, last_used_at, created_at, expires_at, revoked_at
      FROM auth_tokens
      WHERE user_id = ? AND revoked_at IS NULL
      ORDER BY created_at DESC
    `)
    .all(userId) as unknown as Array<{
    token_hash: string;
    token_id: string | null;
    label: string;
    scope: string;
    user_agent: string | null;
    ip_address: string | null;
    last_used_at: string | null;
    created_at: string;
    expires_at: string;
    revoked_at: string | null;
  }>;

  const now = Date.now();
  return rows
    .filter((r) => new Date(r.expires_at).getTime() > now)
    .map((r) => ({
      id: r.token_id || r.token_hash.slice(0, 12),
      label: r.label,
      scope: r.scope,
      user_agent: r.user_agent,
      ip_address: r.ip_address,
      last_used_at: r.last_used_at,
      created_at: r.created_at,
      expires_at: r.expires_at,
      is_current: r.token_hash === currentHash,
    }));
}

export function getUserByToken(token: string | undefined | null): UserProfile | null {
  if (!token) return null;
  const clean = token.trim();
  if (!clean) return null;
  const tHash = hashToken(clean);
  const row = getDb()
    .prepare(`
      SELECT u.*, t.expires_at AS token_expires_at, t.revoked_at AS token_revoked_at
      FROM auth_tokens t
      JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ?
    `)
    .get(tHash) as (RawUserRow & { token_expires_at: string; token_revoked_at: string | null }) | undefined;

  if (!row || row.token_revoked_at) return null;
  if (new Date(row.token_expires_at).getTime() <= Date.now()) {
    getDb().prepare("UPDATE auth_tokens SET revoked_at = datetime('now') WHERE token_hash = ?").run(tHash);
    return null;
  }

  try {
    getDb().prepare("UPDATE auth_tokens SET last_used_at = datetime('now') WHERE token_hash = ?").run(tHash);
  } catch {
    // ignore non-critical timestamp bump
  }
  return toUserProfile(row);
}

export function getUserById(userId: string): UserProfile | null {
  const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(userId) as RawUserRow | undefined;
  return row ? toUserProfile(row) : null;
}

export function getUserByEmail(email: string): UserProfile | null {
  const row = getDb()
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(email.trim().toLowerCase()) as RawUserRow | undefined;
  return row ? toUserProfile(row) : null;
}

export function getUserByPhone(phone: string): UserProfile | null {
  const normalized = normalizePhone(phone);
  if (!normalized) return null;
  const row = getDb().prepare('SELECT * FROM users WHERE phone = ?').get(normalized) as RawUserRow | undefined;
  return row ? toUserProfile(row) : null;
}

export function createUser(input: {
  email?: string | null;
  phone?: string | null;
  password?: string | null;
  name?: string;
  diet?: string;
  allergens?: string[];
  city?: string;
  address?: string;
  lat?: number;
  lng?: number;
  default_budget?: number;
  is_eval_user?: boolean;
  email_verified?: boolean;
  phone_verified?: boolean;
}): UserProfile {
  const cityInfo = resolveCity(input.city);
  const id = input.is_eval_user
    ? `usr_eval_${crypto.randomBytes(6).toString('hex')}`
    : `usr_${crypto.randomBytes(8).toString('hex')}`;
  const diet = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const address = input.address?.trim() || cityInfo.defaultAddress;
  const lat = typeof input.lat === 'number' && Number.isFinite(input.lat) ? input.lat : cityInfo.lat;
  const lng = typeof input.lng === 'number' && Number.isFinite(input.lng) ? input.lng : cityInfo.lng;
  const budget =
    typeof input.default_budget === 'number' && Number.isFinite(input.default_budget) && input.default_budget > 0
      ? Math.round(input.default_budget)
      : 500;
  const name = input.name?.trim() || (input.is_eval_user ? 'Eval User' : 'Twiggy Foodie');
  const phone = normalizePhone(input.phone);
  const passwordHash = input.password ? hashPassword(input.password) : null;
  const nowIso = new Date().toISOString();

  getDb()
    .prepare(`
      INSERT INTO users (
        id, email, phone, password_hash, name, diet, allergens, city, address, lat, lng, default_budget,
        email_verified, email_verified_at, phone_verified, phone_verified_at, is_eval_user, is_demo_user, password_updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
    `)
    .run(
      id,
      input.email ? input.email.trim().toLowerCase() : null,
      phone,
      passwordHash,
      name,
      diet,
      JSON.stringify(allergens),
      cityInfo.name,
      address,
      lat,
      lng,
      budget,
      input.email_verified ? 1 : 0,
      input.email_verified ? nowIso : null,
      input.phone_verified ? 1 : 0,
      input.phone_verified ? nowIso : null,
      input.is_eval_user ? 1 : 0,
      passwordHash ? nowIso : null
    );

  return getUserById(id)!;
}

export function authenticateEmailPassword(
  email: string,
  password: string,
  req?: Request
): UserProfile {
  const normalizedEmail = email.trim().toLowerCase();
  const row = getDb()
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(normalizedEmail) as RawUserRow | undefined;

  if (!row || !row.password_hash) {
    throw new AuthError('INVALID_CREDENTIALS', 'Invalid email or password.', 401);
  }

  // Check account lockout
  if (row.locked_until && new Date(row.locked_until).getTime() > Date.now()) {
    const mins = Math.max(1, Math.ceil((new Date(row.locked_until).getTime() - Date.now()) / 60000));
    logSecurityEvent({
      userId: row.id,
      event: 'LOGIN_LOCKED_ATTEMPT',
      severity: 'warn',
      req,
      details: { remaining_minutes: mins },
    });
    throw new AuthError(
      'ACCOUNT_LOCKED',
      `Too many failed attempts. Account temporarily locked for ${mins} min(s). Use password reset or try later.`,
      423,
      { locked_until: row.locked_until }
    );
  }

  if (!verifyPassword(password, row.password_hash)) {
    const nextFails = (row.failed_login_attempts || 0) + 1;
    if (nextFails >= CONFIG.LOGIN_MAX_FAILURES) {
      const lockUntil = new Date(Date.now() + CONFIG.LOGIN_LOCKOUT_MINUTES * 60 * 1000).toISOString();
      getDb()
        .prepare('UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?')
        .run(nextFails, lockUntil, row.id);
      logSecurityEvent({
        userId: row.id,
        event: 'ACCOUNT_LOCKED',
        severity: 'critical',
        req,
        details: { failures: nextFails, locked_until: lockUntil },
      });
      throw new AuthError(
        'ACCOUNT_LOCKED',
        `Account locked for ${CONFIG.LOGIN_LOCKOUT_MINUTES} minutes after ${CONFIG.LOGIN_MAX_FAILURES} failed login attempts.`,
        423,
        { locked_until: lockUntil }
      );
    }

    getDb()
      .prepare('UPDATE users SET failed_login_attempts = ? WHERE id = ?')
      .run(nextFails, row.id);
    logSecurityEvent({
      userId: row.id,
      event: 'LOGIN_FAILED',
      severity: 'warn',
      req,
      details: { attempts_used: nextFails, max_attempts: CONFIG.LOGIN_MAX_FAILURES },
    });
    const remaining = CONFIG.LOGIN_MAX_FAILURES - nextFails;
    throw new AuthError(
      'INVALID_CREDENTIALS',
      `Invalid email or password (${remaining} attempt${remaining === 1 ? '' : 's'} left before temporary lockout).`,
      401
    );
  }

  // Successful login resets failure counter & lockout
  getDb()
    .prepare('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?')
    .run(row.id);
  logSecurityEvent({ userId: row.id, event: 'LOGIN_SUCCESS', severity: 'info', req, details: { method: 'password' } });
  return toUserProfile(row);
}

// --- Real OTP / Verification Code Engine (hashed, expiring, attempt-limited, single-use) ---

export function issueVerificationCode(params: {
  userId?: string | null;
  target: string;
  channel: 'email' | 'sms';
  purpose: VerificationPurpose;
  enforceCooldown?: boolean;
  req?: Request;
}): {
  id: string;
  expires_at: string;
  delivered_mode: 'REAL' | 'SIMULATED';
  dispatch_code: string;
  simulated_code?: string;
} {
  const db = getDb();
  const targetNorm = params.channel === 'sms' ? normalizePhone(params.target)! : params.target.trim().toLowerCase();

  if (params.enforceCooldown !== false) {
    const recent = db
      .prepare(`
        SELECT created_at FROM verification_codes
        WHERE target = ? AND purpose = ? AND consumed_at IS NULL
        ORDER BY created_at DESC LIMIT 1
      `)
      .get(targetNorm, params.purpose) as { created_at: string } | undefined;
    if (recent) {
      const parsedMs = recent.created_at.includes('T')
        ? new Date(recent.created_at).getTime()
        : new Date(recent.created_at.replace(' ', 'T') + 'Z').getTime();
      const diffSec = (Date.now() - parsedMs) / 1000;
      if (Number.isFinite(diffSec) && diffSec >= 0 && diffSec < CONFIG.OTP_RESEND_COOLDOWN_SECONDS) {
        const wait = Math.max(1, Math.ceil(CONFIG.OTP_RESEND_COOLDOWN_SECONDS - diffSec));
        throw new AuthError(
          'OTP_COOLDOWN',
          `Please wait ${wait}s before requesting another verification code.`,
          429,
          { retry_after_seconds: wait }
        );
      }
    }
  }

  // Invalidate prior active codes for the same (target, purpose)
  db.prepare("UPDATE verification_codes SET consumed_at = datetime('now') WHERE target = ? AND purpose = ? AND consumed_at IS NULL").run(
    targetNorm,
    params.purpose
  );

  // Cryptographically strong 6-digit OTP
  const code = String(crypto.randomInt(100000, 1000000));
  const id = `otp_${crypto.randomBytes(6).toString('hex')}`;
  const expiresAt = new Date(Date.now() + CONFIG.OTP_TTL_SECONDS * 1000).toISOString();

  db.prepare(`
    INSERT INTO verification_codes (id, user_id, target, channel, purpose, code_hash, attempts, max_attempts, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    params.userId || null,
    targetNorm,
    params.channel,
    params.purpose,
    hashVerificationCode(params.purpose, targetNorm, code),
    CONFIG.OTP_MAX_ATTEMPTS,
    expiresAt
  );

  const isReal =
    (params.channel === 'email' && Boolean(CONFIG.SMTP_HOST)) ||
    (params.channel === 'sms' && Boolean(CONFIG.SMS_GATEWAY_URL));

  const deliveredMode: 'REAL' | 'SIMULATED' = isReal ? 'REAL' : 'SIMULATED';

  const subjectMap: Record<VerificationPurpose, string> = {
    email_verify: 'Verify your Twiggy Genie email address',
    phone_verify: 'Twiggy Genie phone verification OTP',
    phone_login: 'Twiggy Genie login OTP',
    password_reset: 'Reset your Twiggy Genie password',
    high_value_2fa: 'Confirm high-value Twiggy Genie order',
  };

  const body = `Your Twiggy Genie ${params.purpose.replace(/_/g, ' ')} code is ${code}. It expires in ${Math.round(
    CONFIG.OTP_TTL_SECONDS / 60
  )} minutes. Do not share this code with anyone.`;

  // Record in simulated_inbox when external SMTP/SMS is not configured so users can inspect it honestly
  if (!isReal) {
    db.prepare(`
      INSERT INTO simulated_inbox (id, user_id, target, channel, purpose, subject, body, code_preview, delivered_mode)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SIMULATED')
    `).run(
      `msg_${crypto.randomBytes(6).toString('hex')}`,
      params.userId || null,
      targetNorm,
      params.channel,
      params.purpose,
      subjectMap[params.purpose],
      body,
      code
    );
  }

  logSecurityEvent({
    userId: params.userId,
    event: `OTP_ISSUED_${params.purpose.toUpperCase()}`,
    severity: 'info',
    req: params.req,
    details: { channel: params.channel, delivered_mode: deliveredMode },
  });

  return {
    id,
    expires_at: expiresAt,
    delivered_mode: deliveredMode,
    dispatch_code: code,
    ...(CONFIG.EXPOSE_SIMULATED_OTP && !isReal ? { simulated_code: code } : {}),
  };
}

export function verifyOtpCode(params: {
  target: string;
  purpose: VerificationPurpose;
  code: string;
  channel: 'email' | 'sms';
  req?: Request;
}): { userId: string | null; target: string } {
  const db = getDb();
  const targetNorm = params.channel === 'sms' ? normalizePhone(params.target)! : params.target.trim().toLowerCase();
  const cleanCode = params.code.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    throw new AuthError('INVALID_OTP_FORMAT', 'Verification code must be 6 digits.', 400);
  }

  const row = db
    .prepare(`
      SELECT * FROM verification_codes
      WHERE target = ? AND purpose = ? AND consumed_at IS NULL
      ORDER BY created_at DESC LIMIT 1
    `)
    .get(targetNorm, params.purpose) as
    | {
        id: string;
        user_id: string | null;
        code_hash: string;
        attempts: number;
        max_attempts: number;
        expires_at: string;
      }
    | undefined;

  if (!row) {
    throw new AuthError('OTP_NOT_FOUND', 'No active verification code found. Please request a new one.', 400);
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    db.prepare("UPDATE verification_codes SET consumed_at = datetime('now') WHERE id = ?").run(row.id);
    throw new AuthError('OTP_EXPIRED', 'Verification code has expired. Please request a new one.', 410);
  }
  if (row.attempts >= row.max_attempts) {
    db.prepare("UPDATE verification_codes SET consumed_at = datetime('now') WHERE id = ?").run(row.id);
    throw new AuthError('OTP_MAX_ATTEMPTS', 'Too many wrong attempts. Code invalidated — request a new one.', 429);
  }

  const expected = Buffer.from(row.code_hash, 'hex');
  const actual = Buffer.from(hashVerificationCode(params.purpose, targetNorm, cleanCode), 'hex');
  const match = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);

  if (!match) {
    const nextAttempts = row.attempts + 1;
    db.prepare('UPDATE verification_codes SET attempts = ? WHERE id = ?').run(nextAttempts, row.id);
    if (nextAttempts >= row.max_attempts) {
      db.prepare("UPDATE verification_codes SET consumed_at = datetime('now') WHERE id = ?").run(row.id);
    }
    logSecurityEvent({
      userId: row.user_id,
      event: 'OTP_VERIFY_FAILED',
      severity: 'warn',
      req: params.req,
      details: { purpose: params.purpose, attempts: nextAttempts },
    });
    const left = Math.max(0, row.max_attempts - nextAttempts);
    throw new AuthError(
      'INVALID_OTP',
      left > 0
        ? `Incorrect code (${left} attempt${left === 1 ? '' : 's'} remaining).`
        : 'Incorrect code. Maximum attempts reached — please request a new code.',
      400
    );
  }

  db.prepare("UPDATE verification_codes SET consumed_at = datetime('now') WHERE id = ?").run(row.id);
  return { userId: row.user_id, target: targetNorm };
}

export function markEmailVerified(userId: string, req?: Request): UserProfile {
  const now = new Date().toISOString();
  getDb()
    .prepare('UPDATE users SET email_verified = 1, email_verified_at = ? WHERE id = ?')
    .run(now, userId);
  logSecurityEvent({ userId, event: 'EMAIL_VERIFIED', severity: 'info', req });
  return getUserById(userId)!;
}

export function markPhoneVerified(userId: string, phone: string, req?: Request): UserProfile {
  const normalized = normalizePhone(phone)!;
  const conflict = getDb()
    .prepare('SELECT id FROM users WHERE phone = ? AND id != ?')
    .get(normalized, userId) as { id: string } | undefined;
  if (conflict) {
    throw new AuthError('PHONE_IN_USE', 'This phone number is already linked to another account.', 409);
  }
  const now = new Date().toISOString();
  getDb()
    .prepare('UPDATE users SET phone = ?, phone_verified = 1, phone_verified_at = ? WHERE id = ?')
    .run(normalized, now, userId);
  logSecurityEvent({ userId, event: 'PHONE_VERIFIED', severity: 'info', req, details: { phone: normalized } });
  return getUserById(userId)!;
}

export function getSimulatedInbox(params: { userId?: string; target?: string; limit?: number }) {
  const limit = params.limit || 15;
  if (params.userId) {
    const user = getUserById(params.userId);
    const targets = [user?.email, user?.phone].filter(Boolean) as string[];
    if (targets.length === 0) {
      return getDb()
        .prepare('SELECT * FROM simulated_inbox WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
        .all(params.userId, limit);
    }
    const ph = targets.map(() => '?').join(',');
    return getDb()
      .prepare(`SELECT * FROM simulated_inbox WHERE user_id = ? OR target IN (${ph}) ORDER BY created_at DESC LIMIT ?`)
      .all(params.userId, ...targets, limit);
  }
  if (params.target) {
    return getDb()
      .prepare('SELECT * FROM simulated_inbox WHERE LOWER(target) = LOWER(?) ORDER BY created_at DESC LIMIT ?')
      .all(params.target.trim(), limit);
  }
  return [];
}

export function updateUserPassword(userId: string, newPassword: string, exceptToken?: string, req?: Request): number {
  validatePasswordStrength(newPassword);
  const now = new Date().toISOString();
  getDb()
    .prepare('UPDATE users SET password_hash = ?, password_updated_at = ?, failed_login_attempts = 0, locked_until = NULL WHERE id = ?')
    .run(hashPassword(newPassword), now, userId);
  const revoked = revokeAllUserTokens(userId, exceptToken);
  logSecurityEvent({
    userId,
    event: 'PASSWORD_UPDATED',
    severity: 'info',
    req,
    details: { sessions_revoked: revoked },
  });
  return revoked;
}

export function changeUserPassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  currentToken?: string,
  req?: Request
): number {
  const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(userId) as RawUserRow | undefined;
  if (!row) throw new AuthError('NOT_FOUND', 'User not found.', 404);
  if (row.password_hash && !verifyPassword(currentPassword, row.password_hash)) {
    logSecurityEvent({ userId, event: 'PASSWORD_CHANGE_FAILED', severity: 'warn', req });
    throw new AuthError('INVALID_CREDENTIALS', 'Current password is incorrect.', 401);
  }
  return updateUserPassword(userId, newPassword, currentToken, req);
}

export function updateUserProfile(
  userId: string,
  patch: {
    name?: string;
    phone?: string | null;
    diet?: string;
    allergens?: string[];
    city?: string;
    address?: string;
    lat?: number;
    lng?: number;
    default_budget?: number;
  }
): UserProfile {
  const existing = getUserById(userId);
  if (!existing) throw new Error('User not found');

  const cityInfo = patch.city ? resolveCity(patch.city) : resolveCity(existing.city);
  const cityChanged = patch.city && cityInfo.name !== existing.city;

  const name = patch.name !== undefined ? patch.name.trim() || existing.name : existing.name;
  let phone = existing.phone;
  let phoneVerified = existing.phone_verified;
  let phoneVerifiedAt = existing.phone_verified_at;
  if (patch.phone !== undefined) {
    const normalized = normalizePhone(patch.phone);
    if (normalized !== existing.phone) {
      if (normalized) {
        const conflict = getDb()
          .prepare('SELECT id FROM users WHERE phone = ? AND id != ?')
          .get(normalized, userId) as { id: string } | undefined;
        if (conflict) {
          throw new AuthError('PHONE_IN_USE', 'That phone number is already used by another account.', 409);
        }
      }
      phone = normalized;
      phoneVerified = false;
      phoneVerifiedAt = null;
    }
  }
  const diet = patch.diet !== undefined ? normalizeDiet(patch.diet) : existing.diet;
  const allergens = patch.allergens !== undefined ? normalizeAllergens(patch.allergens) : existing.allergens;
  const address =
    patch.address !== undefined
      ? patch.address.trim() || cityInfo.defaultAddress
      : cityChanged
        ? cityInfo.defaultAddress
        : existing.address;
  const lat =
    patch.lat !== undefined && Number.isFinite(patch.lat)
      ? patch.lat
      : cityChanged
        ? cityInfo.lat
        : existing.lat;
  const lng =
    patch.lng !== undefined && Number.isFinite(patch.lng)
      ? patch.lng
      : cityChanged
        ? cityInfo.lng
        : existing.lng;
  const budget =
    patch.default_budget !== undefined && Number.isFinite(patch.default_budget) && patch.default_budget > 0
      ? Math.round(patch.default_budget)
      : existing.default_budget;

  getDb()
    .prepare(`
      UPDATE users
      SET name = ?, phone = ?, phone_verified = ?, phone_verified_at = ?, diet = ?, allergens = ?, city = ?, address = ?, lat = ?, lng = ?, default_budget = ?
      WHERE id = ?
    `)
    .run(
      name,
      phone,
      phoneVerified ? 1 : 0,
      phoneVerifiedAt,
      diet,
      JSON.stringify(allergens),
      cityInfo.name,
      address,
      lat,
      lng,
      budget,
      userId
    );

  return getUserById(userId)!;
}

/**
 * Extracts auth token from Authorization Bearer header (always preferred for API/MCP),
 * or HttpOnly session cookie (for browser requests), or ?token= ONLY on SSE /stream endpoints.
 */
export function extractBearerToken(req: Request, options: { bearerOnly?: boolean } = {}): string | null {
  const header = req.headers.authorization;
  if (header && header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  if (options.bearerOnly) return null;

  const cookies = parseCookies(req.headers.cookie);
  if (cookies[CONFIG.COOKIE_NAME]) {
    return cookies[CONFIG.COOKIE_NAME].trim();
  }

  // EventSource cannot set custom headers; permit query token exclusively on SSE stream routes
  const qToken = typeof req.query.token === 'string' ? req.query.token.trim() : null;
  if (qToken && req.path.endsWith('/stream')) {
    return qToken;
  }
  return null;
}

declare global {
  namespace Express {
    interface Request {
      user?: UserProfile;
      bearerToken?: string;
    }
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const user = getUserByToken(token);
  if (!user || !token) {
    res.setHeader('WWW-Authenticate', 'Bearer realm="twiggy-genie"');
    res.status(401).json({
      error: 'UNAUTHORIZED',
      message: 'Missing, expired, or revoked session/Bearer token. Please log in again.',
    });
    return;
  }
  req.user = user;
  req.bearerToken = token;
  next();
}
