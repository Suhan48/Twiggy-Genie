import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// In dev (tsx), __dirname is src/server; in prod (dist), __dirname is dist/server.
export const PROJECT_ROOT = path.resolve(__dirname, '../..');

dotenv.config({ path: path.join(PROJECT_ROOT, '.env') });

const IS_VERCEL = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

function resolveDatasetDir(): string {
  if (process.env.DATASET_DIR) return path.resolve(process.env.DATASET_DIR);
  const candidates = [
    path.join(PROJECT_ROOT, 'data', 'dataset', 'twiggy_genie_v1'),
    path.join(process.cwd(), 'data', 'dataset', 'twiggy_genie_v1'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'restaurants.json'))) return c;
  }
  return candidates[0];
}

export const CONFIG = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: Number(process.env.PORT || 3001),
  HOST: process.env.HOST || '0.0.0.0',
  DATABASE_PATH: process.env.DATABASE_PATH
    ? path.resolve(process.env.DATABASE_PATH)
    : IS_VERCEL
      ? '/tmp/twiggy.db'
      : path.join(PROJECT_ROOT, 'data', 'twiggy.db'),
  DATASET_DIR: resolveDatasetDir(),
  ORDER_SIM_STEP_MS: Number(process.env.ORDER_SIM_STEP_MS || 12000),
  CONFIRMATION_TTL_SECONDS: Number(process.env.CONFIRMATION_TTL_SECONDS || 300),
  HIGH_VALUE_THRESHOLD: Number(process.env.HIGH_VALUE_THRESHOLD || 2000),
  TOKEN_TTL_HOURS: Number(process.env.TOKEN_TTL_HOURS || 24 * 7),
  EVAL_TOKEN_TTL_HOURS: Number(process.env.EVAL_TOKEN_TTL_HOURS || 24),
  COOKIE_NAME: process.env.COOKIE_NAME || 'twg_session',
  COOKIE_SECURE: process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production',
  OTP_TTL_SECONDS: Number(process.env.OTP_TTL_SECONDS || 600),
  OTP_MAX_ATTEMPTS: Number(process.env.OTP_MAX_ATTEMPTS || 5),
  OTP_RESEND_COOLDOWN_SECONDS: Number(process.env.OTP_RESEND_COOLDOWN_SECONDS || 20),
  LOGIN_MAX_FAILURES: Number(process.env.LOGIN_MAX_FAILURES || 5),
  LOGIN_LOCKOUT_MINUTES: Number(process.env.LOGIN_LOCKOUT_MINUTES || 15),
  ALLOW_RATE_LIMIT_BYPASS: process.env.ALLOW_RATE_LIMIT_BYPASS === 'true',
  SMTP_HOST: process.env.SMTP_HOST || '',
  SMTP_PORT: Number(process.env.SMTP_PORT || 587),
  SMTP_USER: process.env.SMTP_USER || '',
  SMTP_PASS: process.env.SMTP_PASS || '',
  SMTP_FROM: process.env.SMTP_FROM || 'no-reply@twiggy.local',
  SMS_GATEWAY_URL: process.env.SMS_GATEWAY_URL || '',
  EXPOSE_SIMULATED_OTP:
    process.env.EXPOSE_SIMULATED_OTP !== 'false' &&
    !(process.env.SMTP_HOST && process.env.SMS_GATEWAY_URL),
  DELIVERY_FEE: 29,
  FREE_DELIVERY_ABOVE: 399,
  TAX_RATE: 0.05,
  LLM_PROVIDER: (process.env.LLM_PROVIDER || '').trim().toLowerCase(),
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
  GEMINI_MODEL: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  OPENAI_API_KEY: process.env.OPENAI_API_KEY || '',
  OPENAI_BASE_URL: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
  OPENAI_MODEL: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  GROQ_API_KEY: process.env.GROQ_API_KEY || '',
  GROQ_MODEL: process.env.GROQ_MODEL || 'qwen/qwen3.8-27b',
  OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY || '',
  OPENROUTER_MODEL: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
};

export interface CityInfo {
  name: string;
  lat: number;
  lng: number;
  defaultAddress: string;
  weather: { condition: string; tempC: number; advisory: string; vibe: string };
}

export const CITIES: Record<string, CityInfo> = {
  Bengaluru: {
    name: 'Bengaluru',
    lat: 12.968,
    lng: 77.5871,
    defaultAddress: '42 Indiranagar 100ft Rd, Bengaluru',
    weather: {
      condition: 'Light drizzle',
      tempC: 22,
      advisory: 'Cozy rainy evening — hot dosas, sambar, and spicy bites hit the spot.',
      vibe: 'rainy',
    },
  },
  Mumbai: {
    name: 'Mumbai',
    lat: 19.059,
    lng: 72.8782,
    defaultAddress: '18 Bandra West Linking Rd, Mumbai',
    weather: {
      condition: 'Humid coastal breeze',
      tempC: 29,
      advisory: 'Warm sea breeze — tangy street food, light bowls, or cool desserts work great.',
      vibe: 'humid',
    },
  },
  Delhi: {
    name: 'Delhi',
    lat: 28.6225,
    lng: 77.2146,
    defaultAddress: '14 Connaught Place Inner Circle, New Delhi',
    weather: {
      condition: 'Crisp cool evening',
      tempC: 17,
      advisory: 'Cool evening air — hearty North Indian curries, parathas, and steaming biryani.',
      vibe: 'cool',
    },
  },
  Hyderabad: {
    name: 'Hyderabad',
    lat: 17.3892,
    lng: 78.4804,
    defaultAddress: '27 Jubilee Hills Rd 36, Hyderabad',
    weather: {
      condition: 'Warm clear sky',
      tempC: 30,
      advisory: 'Sunny day — fragrant biryani, spicy starters, or refreshing healthy plates.',
      vibe: 'warm',
    },
  },
  Chennai: {
    name: 'Chennai',
    lat: 13.0689,
    lng: 80.2747,
    defaultAddress: '9 Nungambakkam High Rd, Chennai',
    weather: {
      condition: 'Warm and breezy',
      tempC: 31,
      advisory: 'Tropical warmth — crisp South Indian classics, fresh seafood, and cooling desserts.',
      vibe: 'warm',
    },
  },
  Pune: {
    name: 'Pune',
    lat: 18.5116,
    lng: 73.8745,
    defaultAddress: '11 Koregaon Park Lane 6, Pune',
    weather: {
      condition: 'Pleasant evening',
      tempC: 24,
      advisory: 'Mild weather — street chaat, masala combos, and sweet treats.',
      vibe: 'pleasant',
    },
  },
};

export function resolveCity(raw?: string): CityInfo {
  if (!raw) return CITIES.Bengaluru;
  const cleaned = raw.trim().toLowerCase();
  const map: Record<string, string> = {
    bengaluru: 'Bengaluru',
    bangalore: 'Bengaluru',
    blr: 'Bengaluru',
    mumbai: 'Mumbai',
    bombay: 'Mumbai',
    delhi: 'Delhi',
    'new delhi': 'Delhi',
    hyderabad: 'Hyderabad',
    hyd: 'Hyderabad',
    chennai: 'Chennai',
    madras: 'Chennai',
    pune: 'Pune',
  };
  const key = map[cleaned] || Object.keys(CITIES).find((k) => k.toLowerCase() === cleaned);
  return key ? CITIES[key] : CITIES.Bengaluru;
}

export const ORDER_STATUS_SEQUENCE = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
] as const;

export type OrderStatus = (typeof ORDER_STATUS_SEQUENCE)[number] | 'CANCELLED';

export type DietType = 'veg' | 'jain' | 'eggetarian' | 'nonveg';

export const CANONICAL_ALLERGENS = [
  'dairy',
  'egg',
  'gluten',
  'peanut',
  'shellfish',
  'soy',
  'tree_nut',
] as const;

export type PaymentMethod = 'COD' | 'UPI_SIM' | 'CARD_SIM';
export type PaymentStatus = 'PENDING_COD' | 'AUTHORIZED_SIM' | 'PAID_SIM' | 'REFUNDED_SIM';

export function getSimulationStatus(agentEngine: string) {
  const emailReal = Boolean(CONFIG.SMTP_HOST);
  const smsReal = Boolean(CONFIG.SMS_GATEWAY_URL);
  const llmReal = agentEngine !== 'deterministic-planner';
  return {
    is_simulation_mode: true,
    email_delivery: emailReal ? 'real-smtp' : 'simulated-inbox',
    sms_otp_delivery: smsReal ? 'real-sms' : 'simulated-inbox',
    order_lifecycle: 'simulated-timer',
    payments: 'simulated-checkout',
    weather_and_eta: 'simulated-profile',
    agent_brain: llmReal ? `live-llm (${agentEngine})` : 'simulation-planner (deterministic-planner)',
    demo_account_email: 'demo@twiggy.in',
    notes: [
      emailReal
        ? 'Verification emails are dispatched via configured SMTP.'
        : 'Email verification & password-reset codes are hashed in SQLite and routed to the in-app Simulated Inbox (no external SMTP configured).',
      smsReal
        ? 'Phone OTPs are dispatched via configured SMS gateway.'
        : 'Phone OTP codes are hashed in SQLite and routed to the in-app Simulated Inbox (no external SMS gateway configured).',
      'Order progress (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED) is driven by a server-side simulator.',
      'Checkout payments (UPI Simulated, Card Simulated, Cash on Delivery) do not charge real money.',
      'City weather advisories and travel ETA formulas use simulated city profiles.',
    ],
  };
}
