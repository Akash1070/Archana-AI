import type { BusinessProfile } from '../shared/types.js';
import { config } from './config.js';
import { transcribeWithSarvam } from './sarvamClient.js';

export interface SttResult {
  text: string;
  confidence: number;
  language?: string;
  provider: 'groq_whisper' | 'openai_whisper' | 'sarvam_saarika';
}

const WHISPER_HALLUCINATIONS = new Set([
  'thank you',
  'thank you.',
  'thanks for watching',
  'thanks for watching.',
  'bye',
  'bye.',
  'you',
  'subtitles by the amara.org community',
]);

/**
 * Transcribes caller/owner speech via Whisper (`whisper-large-v3-turbo` on Groq when configured).
 * Returns null if no transcription API key is available or audio is silent/noise.
 */
export async function transcribeAudioBuffer(params: {
  audioBuffer: Buffer;
  mimeType: string;
  languageHint?: 'auto' | 'gu' | 'hi' | 'en';
  business: BusinessProfile;
}): Promise<SttResult | null> {
  if (params.audioBuffer.length < 1500) {
    return null;
  }

  // Prefer Sarvam Saarika if dedicated SARVAM_API_KEY is configured and LLM Whisper key is unset, or as fallback
  if (!config.llmApiKey && config.sarvamApiKey) {
    const sarvam = await transcribeWithSarvam(params);
    return sarvam ? { ...sarvam, provider: 'sarvam_saarika' } : null;
  }

  if (!config.llmApiKey) {
    return null;
  }

  const isGroq = config.llmBaseUrl.includes('groq.com');
  const model = isGroq ? 'whisper-large-v3-turbo' : 'whisper-1';

  const ext = params.mimeType.includes('wav')
    ? 'wav'
    : params.mimeType.includes('mp4')
      ? 'mp4'
      : params.mimeType.includes('ogg')
        ? 'ogg'
        : 'webm';

  const form = new FormData();
  const uint8 = new Uint8Array(params.audioBuffer);
  form.append('file', new Blob([uint8], { type: params.mimeType || 'audio/webm' }), `speech.${ext}`);
  form.append('model', model);
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');

  if (params.languageHint && params.languageHint !== 'auto') {
    form.append('language', params.languageHint);
  }

  const vocab = [
    params.business.name,
    params.business.city,
    ...params.business.serviceAreas,
    ...params.business.services,
    'Archana',
    'AC repair',
    'Manjalpur',
    'Alkapuri',
    'Gotri',
    'Haan sahi hai',
    'Namaste',
  ].join(', ');
  form.append('prompt', `Indian customer service call in Gujarati, Hindi, Hinglish, or English. Terms: ${vocab}`);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(`${config.llmBaseUrl}/audio/transcriptions`, {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${config.llmApiKey}`,
      },
      body: form,
    });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      text?: string;
      language?: string;
      segments?: Array<{ avg_logprob?: number; no_speech_prob?: number }>;
    };

    const text = (data.text || '').trim();
    if (!text) return null;
    if (WHISPER_HALLUCINATIONS.has(text.toLowerCase())) {
      return { text: '', confidence: 0.3, language: data.language, provider: isGroq ? 'groq_whisper' : 'openai_whisper' };
    }

    const segs = data.segments || [];
    const avgNoSpeech =
      segs.length > 0
        ? segs.reduce((s, x) => s + (x.no_speech_prob ?? 0), 0) / segs.length
        : 0.1;
    const avgLogProb =
      segs.length > 0
        ? segs.reduce((s, x) => s + (x.avg_logprob ?? -0.25), 0) / segs.length
        : -0.25;

    if (avgNoSpeech > 0.78) {
      return {
        text,
        confidence: 0.42,
        language: data.language,
        provider: isGroq ? 'groq_whisper' : 'openai_whisper',
      };
    }

    // Map Whisper logprob [-1.5 .. -0.05] to [0.45 .. 0.96]
    const rawConf = Math.max(0.45, Math.min(0.96, 1.02 + avgLogProb * 0.45));
    return {
      text,
      confidence: Number(rawConf.toFixed(2)),
      language: data.language,
      provider: isGroq ? 'groq_whisper' : 'openai_whisper',
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
