import { CONFIG } from '../config.js';

export interface TranscribeResult {
  transcript: string;
  provider: string;
}

/**
 * Transcribes raw recorded audio (base64) using Gemini multimodal audio or
 * Groq/OpenAI Whisper when API keys are configured.
 */
export async function transcribeAudioBase64(params: {
  audioBase64: string;
  mimeType: string;
}): Promise<TranscribeResult> {
  const cleanMime = params.mimeType.split(';')[0].trim() || 'audio/webm';
  const cleanBase64 = params.audioBase64.replace(/^data:[^;]+;base64,/, '').trim();

  if (!cleanBase64) {
    throw new Error('Empty audio payload.');
  }

  const errors: string[] = [];

  // 1. Groq Whisper (ultra-fast, supports English + Hindi/Hinglish)
  if (CONFIG.GROQ_API_KEY) {
    try {
      return await transcribeWhisper({
        endpoint: 'https://api.groq.com/openai/v1/audio/transcriptions',
        apiKey: CONFIG.GROQ_API_KEY,
        model: 'whisper-large-v3-turbo',
        audioBase64: cleanBase64,
        mimeType: cleanMime,
        provider: 'groq:whisper-large-v3-turbo',
      });
    } catch (err) {
      errors.push(`groq: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 2. Gemini multimodal audio transcription
  if (CONFIG.GEMINI_API_KEY) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(CONFIG.GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(CONFIG.GEMINI_API_KEY)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: 'Transcribe this food-ordering voice message verbatim in English or Hinglish. Return ONLY the spoken words, with no quotes or commentary.',
                },
                {
                  inlineData: {
                    mimeType: cleanMime,
                    data: cleanBase64,
                  },
                },
              ],
            },
          ],
          generationConfig: { temperature: 0 },
        }),
      });
      if (!resp.ok) {
        throw new Error(`Gemini transcription error (${resp.status}): ${(await resp.text()).slice(0, 200)}`);
      }
      const json = (await resp.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const transcript = (json.candidates?.[0]?.content?.parts || [])
        .map((p) => p.text || '')
        .join('')
        .trim();
      return { transcript, provider: `gemini:${CONFIG.GEMINI_MODEL}` };
    } catch (err) {
      errors.push(`gemini: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 3. OpenAI Whisper
  if (CONFIG.OPENAI_API_KEY) {
    try {
      const base = CONFIG.OPENAI_BASE_URL.replace(/\/$/, '');
      return await transcribeWhisper({
        endpoint: `${base}/audio/transcriptions`,
        apiKey: CONFIG.OPENAI_API_KEY,
        model: 'whisper-1',
        audioBase64: cleanBase64,
        mimeType: cleanMime,
        provider: 'openai:whisper-1',
      });
    } catch (err) {
      errors.push(`openai: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (errors.length > 0) {
    throw new Error(`Voice transcription failed (${errors.join('; ')})`);
  }

  throw new Error(
    'Speech could not be transcribed on this browser without a speech-to-text API key. Configure GEMINI_API_KEY, GROQ_API_KEY, or OPENAI_API_KEY in .env for server-side audio transcription, or use Chrome/Edge microphone capture.'
  );
}

async function transcribeWhisper(params: {
  endpoint: string;
  apiKey: string;
  model: string;
  audioBase64: string;
  mimeType: string;
  provider: string;
}): Promise<TranscribeResult> {
  const bytes = Buffer.from(params.audioBase64, 'base64');
  const ext = params.mimeType.includes('mp4')
    ? 'mp4'
    : params.mimeType.includes('ogg')
      ? 'ogg'
      : params.mimeType.includes('wav')
        ? 'wav'
        : 'webm';
  const form = new FormData();
  form.append('model', params.model);
  form.append('file', new Blob([bytes], { type: params.mimeType }), `voice.${ext}`);

  const resp = await fetch(params.endpoint, {
    method: 'POST',
    headers: { Authorization: `Bearer ${params.apiKey}` },
    body: form,
  });
  if (!resp.ok) {
    throw new Error(`Whisper transcription error (${resp.status}): ${await resp.text()}`);
  }
  const json = (await resp.json()) as { text?: string };
  return { transcript: (json.text || '').trim(), provider: params.provider };
}
