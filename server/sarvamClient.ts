import type { LanguageCode } from '../shared/types.js';
import { config } from './config.js';

function toSarvamLang(lang: LanguageCode | 'auto'): string {
  if (lang === 'gu') return 'gu-IN';
  if (lang === 'hi') return 'hi-IN';
  if (lang === 'en') return 'en-IN';
  return 'unknown';
}

/**
 * Optional Sarvam AI Saarika speech-to-text adapter when SARVAM_API_KEY is configured.
 * Returns null cleanly if key is absent or request fails.
 */
export async function transcribeWithSarvam(params: {
  audioBuffer: Buffer;
  mimeType: string;
  languageHint?: 'auto' | 'gu' | 'hi' | 'en';
}): Promise<{ text: string; confidence: number; language?: string } | null> {
  if (!config.sarvamApiKey || params.audioBuffer.length < 1500) {
    return null;
  }

  const ext = params.mimeType.includes('wav') ? 'wav' : 'webm';
  const form = new FormData();
  form.append(
    'file',
    new Blob([new Uint8Array(params.audioBuffer)], { type: params.mimeType || 'audio/webm' }),
    `speech.${ext}`
  );
  form.append('model', 'saarika:v2');
  form.append('language_code', toSarvamLang(params.languageHint || 'auto'));

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch('https://api.sarvam.ai/speech-to-text', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'api-subscription-key': config.sarvamApiKey,
      },
      body: form,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { transcript?: string; language_code?: string };
    const text = (data.transcript || '').trim();
    if (!text) return null;
    return {
      text,
      confidence: 0.92,
      language: data.language_code,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Optional Sarvam AI Bulbul text-to-speech adapter when SARVAM_API_KEY is configured.
 * Falls back cleanly to zero-key Edge Neural TTS when absent.
 */
export async function synthesizeWithSarvam(
  text: string,
  lang: LanguageCode
): Promise<{ audio: Buffer; contentType: string; voice: string } | null> {
  if (!config.sarvamApiKey || !text.trim()) return null;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 4500);
  try {
    const targetCode = lang === 'gu' ? 'gu-IN' : lang === 'en' ? 'en-IN' : 'hi-IN';
    const res = await fetch('https://api.sarvam.ai/text-to-speech', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'Content-Type': 'application/json',
        'api-subscription-key': config.sarvamApiKey,
      },
      body: JSON.stringify({
        inputs: [text.slice(0, 500)],
        target_language_code: targetCode,
        speaker: 'anushka',
        model: 'bulbul:v2',
        enable_preprocessing: true,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { audios?: string[] };
    const b64 = data.audios?.[0];
    if (!b64) return null;
    return {
      audio: Buffer.from(b64, 'base64'),
      contentType: 'audio/wav',
      voice: 'sarvam-bulbul-anushka',
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
