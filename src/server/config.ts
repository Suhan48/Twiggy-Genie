import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// In dev (tsx), __dirname is src/server; in prod (dist), __dirname is dist/server.
export const PROJECT_ROOT = path.resolve(__dirname, '../..');

export const CONFIG = {
  PORT: Number(process.env.PORT || 3001),
  HOST: process.env.HOST || '0.0.0.0',
  DATABASE_PATH: process.env.DATABASE_PATH
    ? path.resolve(process.env.DATABASE_PATH)
    : path.join(PROJECT_ROOT, 'data', 'twiggy.db'),
  DATASET_DIR: process.env.DATASET_DIR
    ? path.resolve(process.env.DATASET_DIR)
    : path.join(PROJECT_ROOT, 'data', 'dataset', 'twiggy_genie_v1'),
  ORDER_SIM_STEP_MS: Number(process.env.ORDER_SIM_STEP_MS || 12000),
  CONFIRMATION_TTL_SECONDS: Number(process.env.CONFIRMATION_TTL_SECONDS || 300),
  HIGH_VALUE_THRESHOLD: Number(process.env.HIGH_VALUE_THRESHOLD || 2000),
  TOKEN_TTL_HOURS: Number(process.env.TOKEN_TTL_HOURS || 24 * 7),
  EVAL_TOKEN_TTL_HOURS: Number(process.env.EVAL_TOKEN_TTL_HOURS || 24),
  DELIVERY_FEE: 29,
  FREE_DELIVERY_ABOVE: 399,
  TAX_RATE: 0.05,
  GEMINI_API_KEY: process.env.GEMINI_API_KEY || '',
  GEMINI_MODEL: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  OPENAI_API_KEY: process.env.OPENAI_API_KEY || '',
  OPENAI_BASE_URL: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
  OPENAI_MODEL: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  GROQ_API_KEY: process.env.GROQ_API_KEY || '',
  GROQ_MODEL: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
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
