import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { CONFIG, DietType, resolveCity } from './config.js';
import { getDb } from './db.js';
import { normalizeAllergens, normalizeDiet } from './guardrails.js';

export interface UserProfile {
  id: string;
  email: string | null;
  name: string;
  diet: DietType;
  allergens: string[];
  city: string;
  address: string;
  lat: number;
  lng: number;
  default_budget: number;
  is_eval_user: boolean;
  created_at: string;
}

interface RawUserRow {
  id: string;
  email: string | null;
  password_hash: string | null;
  name: string;
  diet: DietType;
  allergens: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  default_budget: number;
  is_eval_user: number;
  created_at: string;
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
    name: row.name,
    diet: normalizeDiet(row.diet),
    allergens,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    default_budget: row.default_budget,
    is_eval_user: Boolean(row.is_eval_user),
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

export function issueToken(userId: string, label = 'session', ttlHours = CONFIG.TOKEN_TTL_HOURS): string {
  const token = `twg_${crypto.randomBytes(32).toString('base64url')}`;
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();
  getDb()
    .prepare('INSERT INTO auth_tokens (token_hash, user_id, label, expires_at) VALUES (?, ?, ?, ?)')
    .run(hashToken(token), userId, label, expiresAt);
  return token;
}

export function revokeToken(token: string): void {
  getDb().prepare('DELETE FROM auth_tokens WHERE token_hash = ?').run(hashToken(token));
}

export function getUserByToken(token: string | undefined | null): UserProfile | null {
  if (!token) return null;
  const clean = token.trim();
  if (!clean) return null;
  const row = getDb()
    .prepare(`
      SELECT u.*, t.expires_at AS token_expires_at
      FROM auth_tokens t
      JOIN users u ON u.id = t.user_id
      WHERE t.token_hash = ?
    `)
    .get(hashToken(clean)) as (RawUserRow & { token_expires_at: string }) | undefined;

  if (!row) return null;
  if (new Date(row.token_expires_at).getTime() <= Date.now()) {
    getDb().prepare('DELETE FROM auth_tokens WHERE token_hash = ?').run(hashToken(clean));
    return null;
  }
  return toUserProfile(row);
}

export function getUserById(userId: string): UserProfile | null {
  const row = getDb().prepare('SELECT * FROM users WHERE id = ?').get(userId) as RawUserRow | undefined;
  return row ? toUserProfile(row) : null;
}

export function createUser(input: {
  email?: string | null;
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
  const passwordHash = input.password ? hashPassword(input.password) : null;

  getDb()
    .prepare(`
      INSERT INTO users (id, email, password_hash, name, diet, allergens, city, address, lat, lng, default_budget, is_eval_user)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      id,
      input.email ? input.email.trim().toLowerCase() : null,
      passwordHash,
      name,
      diet,
      JSON.stringify(allergens),
      cityInfo.name,
      address,
      lat,
      lng,
      budget,
      input.is_eval_user ? 1 : 0
    );

  return getUserById(id)!;
}

export function authenticateEmailPassword(email: string, password: string): UserProfile | null {
  const row = getDb()
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(email.trim().toLowerCase()) as RawUserRow | undefined;
  if (!row || !row.password_hash) return null;
  if (!verifyPassword(password, row.password_hash)) return null;
  return toUserProfile(row);
}

export function updateUserProfile(
  userId: string,
  patch: {
    name?: string;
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
      SET name = ?, diet = ?, allergens = ?, city = ?, address = ?, lat = ?, lng = ?, default_budget = ?
      WHERE id = ?
    `)
    .run(name, diet, JSON.stringify(allergens), cityInfo.name, address, lat, lng, budget, userId);

  return getUserById(userId)!;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.toLowerCase().startsWith('bearer ')) {
    return header.slice(7).trim();
  }
  // Support SSE query token only for EventSource which cannot send Authorization headers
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
      message: 'Missing or invalid Bearer token. Obtain one via /api/auth/login or POST /api/eval/token.',
    });
    return;
  }
  req.user = user;
  req.bearerToken = token;
  next();
}
