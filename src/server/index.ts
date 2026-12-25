import path from 'node:path';
import fs from 'node:fs';
import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import { z } from 'zod';
import { CONFIG, CITIES } from './config.js';
import { dispatchEmailVerification, dispatchSmsOtp, fetchLiveCityWeather } from './delivery.js';
import { getDb, initDb } from './db.js';
import { seedDatabase } from './seed.js';
import {
  AuthError,
  authenticateEmailPassword,
  changeUserPassword,
  createUser,
  getAuditLogs,
  getSimulatedInbox,
  getUserByEmail,
  getUserByPhone,
  issueToken,
  issueVerificationCode,
  listUserSessions,
  logSecurityEvent,
  markEmailVerified,
  markPhoneVerified,
  normalizePhone,
  requireAuth,
  revokeAllUserTokens,
  revokeToken,
  revokeTokenById,
  updateUserPassword,
  updateUserProfile,
  validatePasswordStrength,
  verifyOtpCode,
} from './auth.js';
import {
  clearSessionCookie,
  createRateLimiter,
  getClientIp,
  securityHeaders,
  setSessionCookie,
  verifySameOriginForCookieAuth,
} from './security.js';
import {
  addGroupOrderItem,
  addToCart,
  advanceOrderStatus,
  cancelOrder,
  clearCart,
  createGroupOrder,
  getCart,
  getCitiesMeta,
  getGroupOrder,
  getMenu,
  getSmartSuggestions,
  getUserOrderMemory,
  haversineKm,
  listOrders,
  loadGroupIntoHostCart,
  orderEvents,
  placeOrder,
  previewOrder,
  removeFromCart,
  searchRestaurants,
  trackOrder,
  updateCartItemQuantity,
} from './commerce.js';
import { GuardrailError, normalizeAllergens, normalizeDiet } from './guardrails.js';
import { handleMcpRequest } from './mcp.js';
import { getActiveEngineLabel, getConversationMessages, runGenieAgent } from './agent/index.js';
import { transcribeAudioBase64 } from './agent/voice.js';

// Idempotently initialize & seed DB (safe across serverless cold starts)
function ensureDbSeeded() {
  const db = getDb();
  const restCount = (db.prepare('SELECT COUNT(*) AS cnt FROM restaurants').get() as { cnt: number }).cnt;
  if (restCount === 0) {
    const res = seedDatabase(db);
    console.log(
      `[seed] Seeded ${res.restaurants} restaurants, ${res.dishes} dishes (${res.injectionsFlagged} prompt injections sanitized & flagged).`
    );
  }
}

export function createApp(options: { selfBaseUrl?: string } = {}) {
  ensureDbSeeded();
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: '6mb' }));
  app.use(verifySameOriginForCookieAuth);

  // Route-scoped rate limiters against brute-force & OTP flooding
  const loginLimiter = createRateLimiter({
    name: 'login',
    windowMs: 15 * 60 * 1000,
    max: 30,
    keyFn: (req) => `${getClientIp(req)}:${String(req.body?.email || '').toLowerCase()}`,
  });
  const signupLimiter = createRateLimiter({
    name: 'signup',
    windowMs: 15 * 60 * 1000,
    max: 20,
  });
  const otpLimiter = createRateLimiter({
    name: 'otp',
    windowMs: 10 * 60 * 1000,
    max: 20,
  });

  // Error wrapper helper
  const handleError = (err: unknown, res: Response) => {
    if (err instanceof AuthError) {
      res.status(err.status).json({ error: err.code, message: err.message, details: err.details });
      return;
    }
    if (err instanceof GuardrailError) {
      res.status(err.status).json({ error: err.payload.code, message: err.payload.message, details: err.payload.details });
      return;
    }
    if (err instanceof z.ZodError) {
      res.status(400).json({ error: 'VALIDATION_ERROR', message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
      return;
    }
    console.error('[server error]', err);
    res.status(500).json({ error: 'INTERNAL_ERROR', message: err instanceof Error ? err.message : 'Unexpected server error' });
  };

  const messageForUser = (purpose: string, code: string) =>
    `Your Twiggy Genie ${purpose.replace(/_/g, ' ')} code is ${code}. It expires in ${Math.round(
      CONFIG.OTP_TTL_SECONDS / 60
    )} minutes.`;

  async function deliverOtp(params: {
    channel: 'email' | 'sms';
    to: string;
    purpose: string;
    verification: ReturnType<typeof issueVerificationCode>;
  }): Promise<Omit<ReturnType<typeof issueVerificationCode>, 'dispatch_code'>> {
    const { dispatch_code, ...publicMeta } = params.verification;
    if (params.verification.delivered_mode === 'REAL' && dispatch_code) {
      if (params.channel === 'email') {
        await dispatchEmailVerification({
          to: params.to,
          subject: `Twiggy Genie ${params.purpose.replace(/_/g, ' ')} code`,
          text: messageForUser(params.purpose, dispatch_code),
        });
      } else {
        await dispatchSmsOtp({
          to: params.to,
          body: messageForUser(params.purpose, dispatch_code),
          purpose: params.purpose,
        });
      }
    }
    return publicMeta;
  }

  // --- Health & Meta ---
  app.get('/api/health', (_req, res) => {
    const counts = getDb()
      .prepare(
        `SELECT (SELECT COUNT(*) FROM restaurants) AS restaurants,
                (SELECT COUNT(*) FROM dishes) AS dishes,
                (SELECT COUNT(*) FROM restaurants WHERE is_open = 0) AS closed_restaurants,
                (SELECT COUNT(*) FROM restaurants WHERE injection_detected = 1) AS flagged_injections`
      )
      .get() as Record<string, number>;
    const engine = getActiveEngineLabel();
    res.json({
      ok: true,
      service: 'twiggy-genie',
      engine,
      mcp_endpoint: '/mcp',
      high_value_threshold: CONFIG.HIGH_VALUE_THRESHOLD,
      confirmation_ttl_seconds: CONFIG.CONFIRMATION_TTL_SECONDS,
      order_sim_step_ms: CONFIG.ORDER_SIM_STEP_MS,
      dataset: counts,
    });
  });

  app.get('/api/meta/cities', (_req, res) => {
    res.json({ cities: getCitiesMeta() });
  });

  // --- Geocoding & Live Map Location proxy (keeps strict CSP connect-src 'self') ---
  function findNearestTwiggyCity(lat: number, lng: number): string {
    let best = 'Bengaluru';
    let bestDist = Infinity;
    for (const c of Object.values(CITIES)) {
      const d = haversineKm(lat, lng, c.lat, c.lng);
      if (d < bestDist) {
        bestDist = d;
        best = c.name;
      }
    }
    return best;
  }

  app.get('/api/geo/reverse', requireAuth, async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({ error: 'INVALID_COORDS', message: 'Valid lat and lng query parameters are required.' });
      return;
    }
    const nearestCity = findNearestTwiggyCity(lat, lng);
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`;
      const resp = await fetch(url, {
        headers: {
          'User-Agent': 'TwiggyGenie/1.0 (food-delivery-demo)',
          'Accept-Language': 'en',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          display_name?: string;
          address?: Record<string, string>;
        };
        const a = data.address || {};
        const shortParts = [
          a.house_number,
          a.road || a.pedestrian || a.neighbourhood,
          a.suburb || a.city_district || a.residential,
          a.city || a.town || a.village || a.state_district,
          a.postcode,
        ].filter(Boolean);
        const formatted = shortParts.length > 0 ? shortParts.join(', ') : data.display_name || '';
        res.json({
          lat,
          lng,
          address: formatted || `Pinned location (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
          display_name: data.display_name || formatted,
          city: nearestCity,
          source: 'nominatim',
        });
        return;
      }
    } catch {
      // Fallback cleanly to coordinates
    }
    res.json({
      lat,
      lng,
      address: `Pinned location near ${nearestCity} (${lat.toFixed(5)}, ${lng.toFixed(5)})`,
      display_name: `${lat.toFixed(5)}, ${lng.toFixed(5)} (${nearestCity})`,
      city: nearestCity,
      source: 'fallback',
    });
  });

  app.get('/api/geo/search', requireAuth, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) {
      res.json({ results: [] });
      return;
    }
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=in&limit=6&addressdetails=1&q=${encodeURIComponent(q)}`;
      const resp = await fetch(url, {
        headers: {
          'User-Agent': 'TwiggyGenie/1.0 (food-delivery-demo)',
          'Accept-Language': 'en',
        },
        signal: AbortSignal.timeout(6000),
      });
      if (!resp.ok) {
        res.json({ results: [] });
        return;
      }
      const rows = (await resp.json()) as Array<{
        display_name: string;
        lat: string;
        lon: string;
      }>;
      res.json({
        results: rows.map((r) => {
          const lat = Number(r.lat);
          const lng = Number(r.lon);
          return {
            address: r.display_name,
            lat,
            lng,
            city: findNearestTwiggyCity(lat, lng),
          };
        }),
      });
    } catch {
      res.json({ results: [] });
    }
  });

  // --- REQUIRED CONTRACT: Eval Token Endpoint ---
  const evalTokenSchema = z.object({
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional().default('veg'),
    allergens: z.array(z.string()).optional().default([]),
    city: z.string().optional().default('Bengaluru'),
    budget: z.number().positive().optional(),
    default_budget: z.number().positive().optional(),
    address: z.string().optional(),
    lat: z.number().optional(),
    lng: z.number().optional(),
    name: z.string().optional(),
  });

  app.post('/api/eval/token', (req, res) => {
    try {
      const body = evalTokenSchema.parse(req.body || {});
      const user = createUser({
        name: body.name || 'Eval Test User',
        diet: normalizeDiet(body.diet),
        allergens: normalizeAllergens(body.allergens),
        city: body.city,
        address: body.address,
        lat: body.lat,
        lng: body.lng,
        default_budget: body.budget ?? body.default_budget ?? 500,
        is_eval_user: true,
      });
      const token = issueToken(user.id, 'eval', CONFIG.EVAL_TOKEN_TTL_HOURS);
      res.status(201).json({
        token,
        user_id: user.id,
        profile: {
          diet: user.diet,
          allergens: user.allergens,
          city: user.city,
          address: user.address,
          budget: user.default_budget,
        },
        mcp_endpoint: '/mcp',
      });
    } catch (err) {
      handleError(err, res);
    }
  });

  // --- M1: Auth, Verification & Security ---
  const signupSchema = z.object({
    name: z.string().min(1).max(80),
    email: z.string().email(),
    phone: z.string().optional(),
    password: z.string().min(8).max(128),
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional().default('veg'),
    allergens: z.array(z.string()).optional().default([]),
    city: z.string().optional().default('Bengaluru'),
    address: z.string().optional(),
    default_budget: z.number().positive().optional().default(500),
  });

  app.post('/api/auth/signup', signupLimiter, async (req, res) => {
    try {
      const body = signupSchema.parse(req.body);
      validatePasswordStrength(body.password);
      const emailNorm = body.email.trim().toLowerCase();
      const exists = getDb()
        .prepare('SELECT id FROM users WHERE email = ?')
        .get(emailNorm) as { id: string } | undefined;
      if (exists) {
        res.status(409).json({ error: 'EMAIL_EXISTS', message: 'An account with this email already exists.' });
        return;
      }
      const phoneNorm = normalizePhone(body.phone);
      if (phoneNorm) {
        const phoneExists = getDb()
          .prepare('SELECT id FROM users WHERE phone = ?')
          .get(phoneNorm) as { id: string } | undefined;
        if (phoneExists) {
          res.status(409).json({ error: 'PHONE_IN_USE', message: 'This phone number is already registered.' });
          return;
        }
      }
      const user = createUser({ ...body, email: emailNorm, phone: phoneNorm, email_verified: false });
      const token = issueToken(user.id, 'web-session', CONFIG.TOKEN_TTL_HOURS, { scope: 'session', req });
      const verification = await deliverOtp({
        channel: 'email',
        to: emailNorm,
        purpose: 'email_verify',
        verification: issueVerificationCode({
          userId: user.id,
          target: emailNorm,
          channel: 'email',
          purpose: 'email_verify',
          enforceCooldown: false,
          req,
        }),
      });
      logSecurityEvent({ userId: user.id, event: 'SIGNUP', severity: 'info', req, details: { city: user.city } });
      setSessionCookie(res, token);
      res.status(201).json({ token, user, verification });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/auth/login', loginLimiter, (req, res) => {
    try {
      const body = z
        .object({ email: z.string().email(), password: z.string().min(1) })
        .parse(req.body);
      const user = authenticateEmailPassword(body.email, body.password, req);
      const token = issueToken(user.id, 'web-session', CONFIG.TOKEN_TTL_HOURS, { scope: 'session', req });
      setSessionCookie(res, token);
      res.json({ token, user });
    } catch (err) {
      handleError(err, res);
    }
  });

  // Email verification (logged-in user)
  app.post('/api/auth/resend-verification', requireAuth, otpLimiter, async (req, res) => {
    try {
      if (!req.user!.email) {
        res.status(400).json({ error: 'NO_EMAIL', message: 'No email address is attached to this account.' });
        return;
      }
      if (req.user!.email_verified) {
        res.json({ already_verified: true, message: 'Email is already verified.' });
        return;
      }
      const verification = await deliverOtp({
        channel: 'email',
        to: req.user!.email,
        purpose: 'email_verify',
        verification: issueVerificationCode({
          userId: req.user!.id,
          target: req.user!.email,
          channel: 'email',
          purpose: 'email_verify',
          req,
        }),
      });
      res.json({ verification });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/auth/verify-email', requireAuth, otpLimiter, (req, res) => {
    try {
      const body = z.object({ code: z.string().min(6).max(8) }).parse(req.body);
      if (!req.user!.email) {
        res.status(400).json({ error: 'NO_EMAIL', message: 'No email address is attached to this account.' });
        return;
      }
      verifyOtpCode({
        target: req.user!.email,
        channel: 'email',
        purpose: 'email_verify',
        code: body.code,
        req,
      });
      const updated = markEmailVerified(req.user!.id, req);
      res.json({ user: updated, message: 'Email verified successfully.' });
    } catch (err) {
      handleError(err, res);
    }
  });

  // Phone verification for signed-in user
  app.post('/api/auth/phone/request-otp', requireAuth, otpLimiter, async (req, res) => {
    try {
      const body = z.object({ phone: z.string().min(8).max(20) }).parse(req.body);
      const phoneNorm = normalizePhone(body.phone)!;
      const conflict = getDb()
        .prepare('SELECT id FROM users WHERE phone = ? AND id != ?')
        .get(phoneNorm, req.user!.id) as { id: string } | undefined;
      if (conflict) {
        res.status(409).json({ error: 'PHONE_IN_USE', message: 'This phone number is linked to another account.' });
        return;
      }
      const verification = await deliverOtp({
        channel: 'sms',
        to: phoneNorm,
        purpose: 'phone_verify',
        verification: issueVerificationCode({
          userId: req.user!.id,
          target: phoneNorm,
          channel: 'sms',
          purpose: 'phone_verify',
          req,
        }),
      });
      res.json({ phone: phoneNorm, verification });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/auth/phone/verify', requireAuth, otpLimiter, (req, res) => {
    try {
      const body = z.object({ phone: z.string().min(8).max(20), code: z.string().min(6).max(8) }).parse(req.body);
      const phoneNorm = normalizePhone(body.phone)!;
      verifyOtpCode({
        target: phoneNorm,
        channel: 'sms',
        purpose: 'phone_verify',
        code: body.code,
        req,
      });
      const updated = markPhoneVerified(req.user!.id, phoneNorm, req);
      res.json({ user: updated, message: 'Phone number verified.' });
    } catch (err) {
      handleError(err, res);
    }
  });

  // Passwordless mobile OTP sign-in (Swiggy/Zomato-style real-world UX)
  app.post('/api/auth/otp/request', otpLimiter, async (req, res) => {
    try {
      const body = z.object({ phone: z.string().min(8).max(20) }).parse(req.body);
      const phoneNorm = normalizePhone(body.phone)!;
      const existing = getUserByPhone(phoneNorm);
      const verification = await deliverOtp({
        channel: 'sms',
        to: phoneNorm,
        purpose: 'phone_login',
        verification: issueVerificationCode({
          userId: existing?.id || null,
          target: phoneNorm,
          channel: 'sms',
          purpose: 'phone_login',
          req,
        }),
      });
      res.json({
        phone: phoneNorm,
        existing_user: Boolean(existing),
        verification,
      });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/auth/otp/verify', otpLimiter, (req, res) => {
    try {
      const body = z
        .object({
          phone: z.string().min(8).max(20),
          code: z.string().min(6).max(8),
          name: z.string().min(1).max(80).optional(),
          city: z.string().optional(),
        })
        .parse(req.body);
      const phoneNorm = normalizePhone(body.phone)!;
      verifyOtpCode({
        target: phoneNorm,
        channel: 'sms',
        purpose: 'phone_login',
        code: body.code,
        req,
      });
      let user = getUserByPhone(phoneNorm);
      let created = false;
      if (!user) {
        user = createUser({
          name: body.name || `Twiggy User ${phoneNorm.slice(-4)}`,
          phone: phoneNorm,
          phone_verified: true,
          city: body.city || 'Bengaluru',
        });
        created = true;
        logSecurityEvent({ userId: user.id, event: 'SIGNUP_PHONE_OTP', severity: 'info', req, details: { phone: phoneNorm } });
      } else {
        user = markPhoneVerified(user.id, phoneNorm, req);
        logSecurityEvent({ userId: user.id, event: 'LOGIN_SUCCESS', severity: 'info', req, details: { method: 'phone_otp' } });
      }
      const token = issueToken(user.id, 'phone-otp-session', CONFIG.TOKEN_TTL_HOURS, { scope: 'session', req });
      setSessionCookie(res, token);
      res.json({ token, user, created });
    } catch (err) {
      handleError(err, res);
    }
  });

  // Forgot / Reset password (generic response prevents account enumeration)
  app.post('/api/auth/forgot-password', otpLimiter, async (req, res) => {
    try {
      const body = z.object({ email: z.string().email() }).parse(req.body);
      const emailNorm = body.email.trim().toLowerCase();
      const user = getUserByEmail(emailNorm);
      let verification: Omit<ReturnType<typeof issueVerificationCode>, 'dispatch_code'> | undefined;
      if (user) {
        verification = await deliverOtp({
          channel: 'email',
          to: emailNorm,
          purpose: 'password_reset',
          verification: issueVerificationCode({
            userId: user.id,
            target: emailNorm,
            channel: 'email',
            purpose: 'password_reset',
            req,
          }),
        });
      }
      res.json({
        ok: true,
        message: 'If an account matches that email, a 6-digit password reset code has been dispatched.',
        ...(CONFIG.EXPOSE_SIMULATED_OTP && verification ? { verification } : {}),
      });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/auth/reset-password', otpLimiter, (req, res) => {
    try {
      const body = z
        .object({
          email: z.string().email(),
          code: z.string().min(6).max(8),
          new_password: z.string().min(8).max(128),
        })
        .parse(req.body);
      validatePasswordStrength(body.new_password);
      const emailNorm = body.email.trim().toLowerCase();
      verifyOtpCode({
        target: emailNorm,
        channel: 'email',
        purpose: 'password_reset',
        code: body.code,
        req,
      });
      const user = getUserByEmail(emailNorm);
      if (!user) {
        res.status(400).json({ error: 'INVALID_REQUEST', message: 'Account not found.' });
        return;
      }
      const sessionsRevoked = updateUserPassword(user.id, body.new_password, undefined, req);
      logSecurityEvent({ userId: user.id, event: 'PASSWORD_RESET', severity: 'warn', req, details: { sessions_revoked: sessionsRevoked } });
      res.json({ ok: true, sessions_revoked: sessionsRevoked, message: 'Password reset. All previous sessions have been revoked — please sign in.' });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/auth/change-password', requireAuth, (req, res) => {
    try {
      const body = z
        .object({
          current_password: z.string().min(1),
          new_password: z.string().min(8).max(128),
        })
        .parse(req.body);
      const revoked = changeUserPassword(req.user!.id, body.current_password, body.new_password, req.bearerToken, req);
      res.json({ ok: true, other_sessions_revoked: revoked, message: 'Password updated and other sessions revoked.' });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    if (req.bearerToken) revokeToken(req.bearerToken);
    logSecurityEvent({ userId: req.user!.id, event: 'LOGOUT', severity: 'info', req });
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  app.post('/api/auth/logout-all', requireAuth, (req, res) => {
    const keepCurrent = req.body?.keep_current === true;
    const count = revokeAllUserTokens(req.user!.id, keepCurrent ? req.bearerToken : undefined);
    logSecurityEvent({ userId: req.user!.id, event: 'LOGOUT_ALL', severity: 'warn', req, details: { revoked: count, keep_current: keepCurrent } });
    if (!keepCurrent) clearSessionCookie(res);
    res.json({ ok: true, revoked: count });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  app.get('/api/auth/sessions', requireAuth, (req, res) => {
    res.json({ sessions: listUserSessions(req.user!.id, req.bearerToken) });
  });

  app.delete('/api/auth/sessions/:tokenId', requireAuth, (req, res) => {
    const ok = revokeTokenById(req.user!.id, String(req.params.tokenId));
    if (!ok) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Session or token not found.' });
      return;
    }
    logSecurityEvent({ userId: req.user!.id, event: 'TOKEN_REVOKED', severity: 'warn', req, details: { token_id: req.params.tokenId } });
    res.json({ ok: true });
  });

  app.get('/api/auth/audit-logs', requireAuth, (req, res) => {
    res.json({ logs: getAuditLogs(req.user!.id, 40) });
  });

  // In-app Simulated Inbox so verification emails & SMS OTPs can be inspected honestly without SMTP/SMS
  app.get('/api/auth/simulated-inbox', requireAuth, (req, res) => {
    res.json({
      simulated_mode: !CONFIG.SMTP_HOST || !CONFIG.SMS_GATEWAY_URL,
      messages: getSimulatedInbox({ userId: req.user!.id, limit: 20 }),
    });
  });

  app.post('/api/auth/simulated-inbox/lookup', otpLimiter, (req, res) => {
    if (!CONFIG.EXPOSE_SIMULATED_OTP) {
      res.status(404).json({ error: 'DISABLED', message: 'Simulated inbox is disabled in real SMTP/SMS production mode.' });
      return;
    }
    const target = typeof req.body?.target === 'string' ? req.body.target.trim() : '';
    if (!target) {
      res.status(400).json({ error: 'TARGET_REQUIRED', message: 'Provide an email or phone number.' });
      return;
    }
    res.json({ simulated_mode: true, messages: getSimulatedInbox({ target, limit: 5 }) });
  });

  // Issue a dedicated long-lived MCP bearer token for Claude Desktop / Cursor / MCP Inspector
  app.post('/api/auth/mcp-token', requireAuth, (req, res) => {
    const label = typeof req.body?.label === 'string' && req.body.label.trim() ? req.body.label.trim().slice(0, 40) : 'mcp-client';
    const token = issueToken(req.user!.id, label, 24 * 30, { scope: 'mcp', req });
    logSecurityEvent({ userId: req.user!.id, event: 'MCP_TOKEN_CREATED', severity: 'info', req, details: { label } });
    res.status(201).json({ token, label, mcp_endpoint: '/mcp' });
  });

  const profilePatchSchema = z.object({
    name: z.string().min(1).max(80).optional(),
    phone: z.string().nullable().optional(),
    diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']).optional(),
    allergens: z.array(z.string()).optional(),
    city: z.string().optional(),
    address: z.string().min(3).max(200).optional(),
    lat: z.number().optional(),
    lng: z.number().optional(),
    default_budget: z.number().positive().max(50000).optional(),
  });

  app.patch('/api/profile', requireAuth, (req, res) => {
    try {
      const patch = profilePatchSchema.parse(req.body);
      const updated = updateUserProfile(req.user!.id, patch);
      res.json({ user: updated });
    } catch (err) {
      handleError(err, res);
    }
  });

  // --- M2: Commerce API ---
  app.get('/api/restaurants', requireAuth, (req, res) => {
    try {
      const q = req.query;
      const restaurants = searchRestaurants(req.user!, {
        query: typeof q.query === 'string' ? q.query : undefined,
        city: typeof q.city === 'string' ? q.city : undefined,
        cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
        veg_only: q.veg_only === 'true',
        jain_only: q.jain_only === 'true',
        nonveg_only: q.nonveg_only === 'true',
        egg_only: q.egg_only === 'true',
        max_price: q.max_price ? Number(q.max_price) : undefined,
        min_rating: q.min_rating ? Number(q.min_rating) : undefined,
        max_eta_minutes: q.max_eta_minutes ? Number(q.max_eta_minutes) : undefined,
        min_spice: q.min_spice !== undefined && q.min_spice !== '' ? Number(q.min_spice) : undefined,
        max_spice: q.max_spice !== undefined && q.max_spice !== '' ? Number(q.max_spice) : undefined,
        price_band: q.price_band ? Number(q.price_band) : undefined,
        late_night: q.late_night === 'true',
        exclude_allergens:
          typeof q.exclude_allergens === 'string' && q.exclude_allergens
            ? q.exclude_allergens.split(',')
            : undefined,
        open_only: q.open_only === 'false' ? false : true,
        include_closed: q.include_closed === 'true',
        limit: q.limit ? Number(q.limit) : 40,
      });
      res.json({ count: restaurants.length, restaurants });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get('/api/restaurants/:id/menu', requireAuth, (req, res) => {
    try {
      const menu = getMenu(req.user!, String(req.params.id), {
        safe_only: req.query.safe_only === 'true',
        max_price: req.query.max_price ? Number(req.query.max_price) : undefined,
      });
      res.json(menu);
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get('/api/cart', requireAuth, (req, res) => {
    res.json(getCart(req.user!));
  });

  app.post('/api/cart/items', requireAuth, (req, res) => {
    try {
      const body = z
        .object({
          dish_id: z.string().min(1),
          quantity: z.number().int().min(1).max(50).optional().default(1),
          replace_cart: z.boolean().optional().default(false),
        })
        .parse(req.body);
      res.json(addToCart(req.user!, body.dish_id, body.quantity, { replace_cart: body.replace_cart }));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.patch('/api/cart/items/:dishId', requireAuth, (req, res) => {
    try {
      const body = z.object({ quantity: z.number().int().min(0).max(50) }).parse(req.body);
      res.json(updateCartItemQuantity(req.user!, String(req.params.dishId), body.quantity));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.delete('/api/cart/items/:dishId', requireAuth, (req, res) => {
    try {
      res.json(removeFromCart(req.user!, String(req.params.dishId)));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.delete('/api/cart', requireAuth, (req, res) => {
    res.json(clearCart(req.user!));
  });

  app.post('/api/orders/preview', requireAuth, (req, res) => {
    try {
      res.json(previewOrder(req.user!));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/orders', requireAuth, (req, res) => {
    try {
      const body = z
        .object({
          confirmation_id: z.string().min(1),
          confirm_high_value: z.boolean().optional(),
          group_code: z.string().optional(),
          payment_method: z.enum(['COD', 'UPI_SIM', 'CARD_SIM']).optional().default('UPI_SIM'),
        })
        .parse(req.body);
      const order = placeOrder(req.user!, body.confirmation_id, {
        confirm_high_value: body.confirm_high_value,
        group_code: body.group_code,
        payment_method: body.payment_method,
      });
      logSecurityEvent({
        userId: req.user!.id,
        event: 'ORDER_PLACED',
        severity: 'info',
        req,
        details: { order_id: order.id, total: order.total, payment_method: order.payment_method },
      });
      res.status(201).json(order);
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get('/api/orders', requireAuth, (req, res) => {
    res.json({ orders: listOrders(req.user!, 30) });
  });

  app.get('/api/orders/:id', requireAuth, (req, res) => {
    try {
      res.json(trackOrder(req.user!, String(req.params.id)));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/orders/:id/cancel', requireAuth, (req, res) => {
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      res.json(cancelOrder(req.user!, String(req.params.id), reason));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/orders/:id/advance', requireAuth, (req, res) => {
    try {
      res.json(advanceOrderStatus(req.user!, String(req.params.id)));
    } catch (err) {
      handleError(err, res);
    }
  });

  // G3: Live order tracking over SSE
  app.get('/api/orders/:id/stream', requireAuth, (req, res) => {
    try {
      const orderId = String(req.params.id).toUpperCase();
      const order = trackOrder(req.user!, orderId);

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const send = (payload: unknown) => {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      };
      send(order);

      const onUpdate = (updated: unknown) => {
        send(updated);
      };
      orderEvents.on(`order:${order.id}`, onUpdate);

      const keepAlive = setInterval(() => {
        res.write(': keepalive\n\n');
      }, 15000);

      req.on('close', () => {
        clearInterval(keepAlive);
        orderEvents.off(`order:${order.id}`, onUpdate);
      });
    } catch (err) {
      handleError(err, res);
    }
  });

  // G2 + Bonus: Suggestions & Preference Memory
  app.get('/api/suggestions', requireAuth, async (req, res) => {
    const base = getSmartSuggestions(req.user!);
    const liveWeather = await fetchLiveCityWeather(req.user!.city);
    res.json({ ...base, weather: liveWeather });
  });

  app.get('/api/memory/usual', requireAuth, (req, res) => {
    res.json({ usual: getUserOrderMemory(req.user!) });
  });

  // --- Bonus: Group Orders via shareable link ---
  app.post('/api/group-orders', requireAuth, (req, res) => {
    try {
      const body = z
        .object({
          title: z.string().max(80).optional(),
          restaurant_id: z.string().optional(),
          enforce_host_diet: z.boolean().optional(),
        })
        .parse(req.body || {});
      const group = createGroupOrder(req.user!, body);
      res.status(201).json(group);
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get('/api/group-orders/:code', (req, res) => {
    try {
      res.json(getGroupOrder(String(req.params.code)));
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get('/api/group-orders/:code/menu', (req, res) => {
    try {
      const group = getGroupOrder(String(req.params.code));
      const pseudoUser = {
        id: 'guest',
        email: null,
        phone: null,
        name: 'Guest',
        diet: group.diet_lock,
        allergens: group.allergens_lock,
        city: group.city,
        address: '',
        lat: 0,
        lng: 0,
        default_budget: 2000,
        email_verified: false,
        email_verified_at: null,
        phone_verified: false,
        phone_verified_at: null,
        is_eval_user: false,
        is_demo_user: false,
        has_password: false,
        created_at: '',
      };
      if (group.restaurant_id) {
        res.json({ group, menu: getMenu(pseudoUser, group.restaurant_id, { safe_only: true }) });
      } else {
        res.json({
          group,
          restaurants: searchRestaurants(pseudoUser, { city: group.city, open_only: true, limit: 15 }),
        });
      }
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/group-orders/:code/items', (req, res) => {
    try {
      const body = z
        .object({
          participant_name: z.string().min(1).max(40),
          dish_id: z.string().min(1),
          quantity: z.number().int().min(1).max(20).optional().default(1),
        })
        .parse(req.body);
      res.status(201).json(
        addGroupOrderItem(String(req.params.code), body.participant_name, body.dish_id, body.quantity)
      );
    } catch (err) {
      handleError(err, res);
    }
  });

  app.post('/api/group-orders/:code/checkout', requireAuth, (req, res) => {
    try {
      const cart = loadGroupIntoHostCart(req.user!, String(req.params.code));
      const preview = previewOrder(req.user!);
      res.json({ cart, preview });
    } catch (err) {
      handleError(err, res);
    }
  });

  app.get('/api/group-orders/:code/stream', (req, res) => {
    try {
      const group = getGroupOrder(String(req.params.code));
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      res.write(`data: ${JSON.stringify(group)}\n\n`);
      const onUpdate = (updated: unknown) => {
        res.write(`data: ${JSON.stringify(updated)}\n\n`);
      };
      orderEvents.on(`group:${group.code}`, onUpdate);
      req.on('close', () => {
        orderEvents.off(`group:${group.code}`, onUpdate);
      });
    } catch (err) {
      handleError(err, res);
    }
  });

  // --- M4: Genie Web Agent (SSE streaming over real /mcp endpoint) ---
  app.get('/api/agent/conversations/:id', requireAuth, (req, res) => {
    const data = getConversationMessages(req.user!.id, String(req.params.id));
    if (!data) {
      res.status(404).json({ error: 'NOT_FOUND', message: 'Conversation not found.' });
      return;
    }
    res.json(data);
  });

  app.post('/api/agent/voice', requireAuth, async (req, res) => {
    try {
      const body = z
        .object({
          audio_base64: z.string().optional(),
          mime_type: z.string().optional().default('audio/webm'),
          transcript: z.string().optional(),
        })
        .parse(req.body || {});

      if (body.transcript && body.transcript.trim()) {
        res.json({ transcript: body.transcript.trim(), provider: 'browser-speech' });
        return;
      }
      if (!body.audio_base64) {
        res.status(400).json({ error: 'AUDIO_REQUIRED', message: 'Provide either audio_base64 or transcript.' });
        return;
      }
      const result = await transcribeAudioBase64({
        audioBase64: body.audio_base64,
        mimeType: body.mime_type,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: 'TRANSCRIPTION_FAILED',
        message: err instanceof Error ? err.message : 'Could not transcribe voice message.',
      });
    }
  });

  app.post('/api/agent/chat', requireAuth, async (req, res) => {
    try {
      const body = z
        .object({
          message: z.string().min(1).max(2000),
          conversation_id: z.string().optional(),
          stream: z.boolean().optional().default(true),
        })
        .parse(req.body);

      // Resolve the public origin: on serverless hosts (Vercel) there is no localhost listener,
      // so the agent must call its own MCP endpoint via the forwarded request host.
      const fwdProto = (Array.isArray(req.headers['x-forwarded-proto']) ? req.headers['x-forwarded-proto'][0] : req.headers['x-forwarded-proto']) || 'https';
      const fwdHost = Array.isArray(req.headers['x-forwarded-host']) ? req.headers['x-forwarded-host'][0] : req.headers['x-forwarded-host'] || req.headers.host;
      const baseUrl = options.selfBaseUrl || (fwdHost ? `${fwdProto}://${fwdHost}` : `http://127.0.0.1:${CONFIG.PORT}`);

      if (!body.stream) {
        const result = await runGenieAgent({
          user: req.user!,
          bearerToken: req.bearerToken!,
          mcpBaseUrl: baseUrl,
          message: body.message,
          conversationId: body.conversation_id,
        });
        res.json(result);
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      const emit = (event: { type: string; data: Record<string, unknown> }) => {
        res.write(`event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`);
      };

      await runGenieAgent({
        user: req.user!,
        bearerToken: req.bearerToken!,
        mcpBaseUrl: baseUrl,
        message: body.message,
        conversationId: body.conversation_id,
        emit,
      });
      res.end();
    } catch (err) {
      if (res.headersSent) {
        res.write(
          `event: error\ndata: ${JSON.stringify({ message: err instanceof Error ? err.message : 'Agent error' })}\n\n`
        );
        res.end();
      } else {
        handleError(err, res);
      }
    }
  });

  // --- M3: Remote Streamable HTTP MCP Endpoint ---
  const mountMcp = (mcpReq: Request, mcpRes: Response) => {
    handleMcpRequest(mcpReq, mcpRes).catch((err) => {
      if (!mcpRes.headersSent) {
        mcpRes.status(500).json({ error: err instanceof Error ? err.message : 'MCP error' });
      }
    });
  };
  app.all('/mcp', mountMcp);
  // Serverless alias: platforms like Vercel route rewrites for "/mcp" onto the /api/* function path.
  app.all('/api/mcp', mountMcp);

  // --- Static built SPA (for production single-service deploy) ---
  const clientDist = path.resolve(process.cwd(), 'dist', 'client');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('/{*splat}', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/mcp')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // Fallback error handler (Express 5)
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    handleError(err, res);
  });

  return app;
}

const isEntrypoint =
  process.argv[1] &&
  (path.resolve(process.argv[1]).toLowerCase().endsWith(path.join('server', 'index.ts').toLowerCase()) ||
    path.resolve(process.argv[1]).toLowerCase().endsWith(path.join('server', 'index.js').toLowerCase()));

if (isEntrypoint) {
  initDb()
    .then(() => {
      const app = createApp();
      app.listen(CONFIG.PORT, CONFIG.HOST, () => {
        console.log(`Twiggy Genie server listening on http://localhost:${CONFIG.PORT}`);
        console.log(`  MCP endpoint:   http://localhost:${CONFIG.PORT}/mcp`);
        console.log(`  Eval token API: POST http://localhost:${CONFIG.PORT}/api/eval/token`);
        console.log(`  Agent engine:   ${getActiveEngineLabel()}`);
      });
    })
    .catch((err) => {
      console.error('Failed to initialize database:', err);
      process.exit(1);
    });
}
