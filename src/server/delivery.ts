import nodemailer, { type Transporter } from 'nodemailer';
import { CONFIG, resolveCity } from './config.js';

let smtpTransport: Transporter | null = null;

function getSmtpTransport(): Transporter | null {
  if (!CONFIG.SMTP_HOST) return null;
  if (smtpTransport) return smtpTransport;
  smtpTransport = nodemailer.createTransport({
    host: CONFIG.SMTP_HOST,
    port: CONFIG.SMTP_PORT,
    secure: CONFIG.SMTP_PORT === 465,
    auth: CONFIG.SMTP_USER
      ? {
          user: CONFIG.SMTP_USER,
          pass: CONFIG.SMTP_PASS,
        }
      : undefined,
  });
  return smtpTransport;
}

export async function dispatchEmailVerification(params: {
  to: string;
  subject: string;
  text: string;
}): Promise<boolean> {
  const transport = getSmtpTransport();
  if (!transport) return false;
  await transport.sendMail({
    from: CONFIG.SMTP_FROM,
    to: params.to,
    subject: params.subject,
    text: params.text,
  });
  return true;
}

export async function dispatchSmsOtp(params: {
  to: string;
  body: string;
  purpose: string;
}): Promise<boolean> {
  if (!CONFIG.SMS_GATEWAY_URL) return false;
  const resp = await fetch(CONFIG.SMS_GATEWAY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      to: params.to,
      message: params.body,
      purpose: params.purpose,
    }),
  });
  if (!resp.ok) {
    throw new Error(`SMS gateway error (${resp.status})`);
  }
  return true;
}

interface WeatherResult {
  condition: string;
  tempC: number;
  advisory: string;
  vibe: string;
  source: 'open-meteo' | 'cached-fallback';
}

const weatherCache = new Map<string, { data: WeatherResult; expiresAt: number }>();

function mapWmoCode(code: number, tempC: number, city: string): Omit<WeatherResult, 'source'> {
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].includes(code)) {
    return {
      condition: 'Rainy',
      tempC,
      vibe: 'rainy',
      advisory: `Rain in ${city} right now — hot dosas, sambar, chaat, and spicy curries fit nicely.`,
    };
  }
  if ([95, 96, 99].includes(code)) {
    return {
      condition: 'Thunderstorms',
      tempC,
      vibe: 'rainy',
      advisory: `Stormy skies over ${city} — stay dry and order comforting warm dishes.`,
    };
  }
  if ([1, 2, 3, 45, 48].includes(code)) {
    return {
      condition: tempC <= 20 ? 'Cool & cloudy' : 'Partly cloudy',
      tempC,
      vibe: tempC <= 20 ? 'cool' : 'pleasant',
      advisory:
        tempC <= 20
          ? `Cool weather in ${city} — hearty North Indian curries, parathas, and steaming biryani.`
          : `Mild skies in ${city} — great time for biryani, street food, or crisp South Indian plates.`,
    };
  }
  if (tempC >= 30) {
    return {
      condition: 'Warm & clear',
      tempC,
      vibe: 'warm',
      advisory: `Warm day in ${city} — light bowls, coastal dishes, or sweet desserts hit the spot.`,
    };
  }
  if (tempC <= 19) {
    return {
      condition: 'Cool & clear',
      tempC,
      vibe: 'cool',
      advisory: `Crisp weather in ${city} — warm parathas, tadka dal, and hot masala combos.`,
    };
  }
  return {
    condition: 'Clear & pleasant',
    tempC,
    vibe: 'pleasant',
    advisory: `Pleasant weather in ${city} — explore top-rated kitchens near you.`,
  };
}

/**
 * Fetches live current weather from Open-Meteo (free, no API key required),
 * cached for 15 minutes per city with graceful fallback if offline.
 */
export async function fetchLiveCityWeather(cityName: string): Promise<WeatherResult> {
  const city = resolveCity(cityName);
  const key = city.name;
  const cached = weatherCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lng}&current=temperature_2m,weather_code`;
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const json = (await resp.json()) as {
      current?: { temperature_2m?: number; weather_code?: number };
    };
    const temp = Math.round(Number(json.current?.temperature_2m ?? city.weather.tempC));
    const code = Number(json.current?.weather_code ?? 0);
    const result: WeatherResult = {
      ...mapWmoCode(code, temp, city.name),
      source: 'open-meteo',
    };
    weatherCache.set(key, { data: result, expiresAt: Date.now() + 15 * 60 * 1000 });
    return result;
  } catch {
    return { ...city.weather, source: 'cached-fallback' };
  }
}
