import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import type { LanguageCode } from '../shared/types.js';
import { config } from './config.js';
import { synthesizeWithSarvam } from './sarvamClient.js';

const CACHE_LIMIT = 80;
const audioCache = new Map<string, Buffer>();

function pickEdgeVoice(text: string): { voice: string; fallbackVoice: string } {
  if (/[\u0A80-\u0AFF]/.test(text)) {
    return { voice: 'gu-IN-DhwaniNeural', fallbackVoice: 'en-IN-NeerjaNeural' };
  }
  if (/[\u0900-\u097F]/.test(text)) {
    return { voice: 'hi-IN-SwaraNeural', fallbackVoice: 'en-IN-NeerjaNeural' };
  }
  return {
    voice: 'en-IN-NeerjaExpressiveNeural',
    fallbackVoice: 'en-IN-NeerjaNeural',
  };
}

/**
 * Normalizes Romanized Hindi/Gujarati tokens ONLY for speech prosody so
 * en-IN-NeerjaExpressiveNeural pronounces Bharat phrases warmly and accurately
 * without altering the displayed UI transcript.
 */
function polishIndianProsody(text: string, lang: LanguageCode): string {
  let out = text
    .replace(/[<>&]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 600);

  // Skip phonetic tweaks if native Gujarati/Devanagari script is already used
  if (/[\u0900-\u097F\u0A80-\u0AFF]/.test(out) || lang === 'en') {
    return out;
  }

  const replacements: Array<[RegExp, string]> = [
    [/\bNamaste\b/gi, 'Namastay'],
    [/\bDhanyavaad\b/gi, 'Dhanya-vaad'],
    [/\bKripya\b/gi, 'Kripayaa'],
    [/\bchhe\b/gi, 'chhay'],
    [/\bshu\b/gi, 'shoo'],
    [/\bTamne\b/gi, 'Tum-nay'],
    [/\bTamaru\b/gi, 'Tamaaroo'],
    [/\bTamaro\b/gi, 'Tamaaro'],
    [/\bTame\b/gi, 'Tamay'],
    [/\bHu Archana\b/gi, 'Hoo Archanaa'],
    [/\bArchana\b/g, 'Archanaa'],
    [/\bemna\b/gi, 'em-naa'],
    [/\bjoiye\b/gi, 'joy-yay'],
    [/\bAapka\b/gi, 'Aap-kaa'],
    [/\bAapki\b/gi, 'Aap-kee'],
    [/\bAapko\b/gi, 'Aap-ko'],
    [/\bbaje\b/gi, 'bajay'],
    [/\bvage\b/gi, 'vaagay'],
    [/\bsavare\b/gi, 'savaaray'],
    [/\bsubah\b/gi, 'subha'],
    [/\bshaam\b/gi, 'shaam'],
    [/\bSahi\b/gi, 'Sahee'],
    [/\bAwaaz\b/gi, 'Aavaaz'],
    [/\bdobara\b/gi, 'dobaaraa'],
    [/\bboliye\b/gi, 'bolee-yay'],
    [/\bji\b/gi, 'jee'],
    [/\bhai\b/gi, 'hay'],
    [/\bhain\b/gi, 'hayn'],
    [/\bnahi\b/gi, 'nahee'],
    [/\bnathi\b/gi, 'nathee'],
    [/\bchaalse\b/gi, 'chaal-say'],
    [/\bchalega\b/gi, 'chalay-gaa'],
    [/\bkarenge\b/gi, 'karayngay'],
    [/\bkaru\b/gi, 'karoo'],
    [/\bkarun\b/gi, 'karoon'],
    [/\brahegi\b/gi, 'rahay-gee'],
    [/\brahese\b/gi, 'rahay-say'],
    [/\bsuvidha\b/gi, 'suvidhaa'],
    [/\bsamjhi\b/gi, 'samjhee'],
    [/\bsamajh\b/gi, 'samajh'],
  ];

  for (const [re, sub] of replacements) {
    out = out.replace(re, sub);
  }
  return out;
}

async function synthWithVoice(voice: string, text: string): Promise<Buffer> {
  const tts = new MsEdgeTTS();
  await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
  const { audioStream } = tts.toStream(text, {
    rate: '+3%',
    pitch: '+1Hz',
  });
  const chunks: Buffer[] = [];
  for await (const chunk of audioStream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/**
 * Synthesizes warm, human-sounding Indian neural speech with zero API keys required.
 * Uses Sarvam AI Bulbul optionally when SARVAM_API_KEY is set, falling back seamlessly
 * to free Edge Indian Neural Voices.
 */
export async function synthesizeSpeechMp3(
  rawText: string,
  lang: LanguageCode = 'hi'
): Promise<{ audio: Buffer; voice: string; contentType: string }> {
  const spokenText = polishIndianProsody(rawText, lang);
  if (!spokenText) {
    throw new Error('empty_tts_text');
  }

  if (config.sarvamApiKey) {
    const sarvam = await synthesizeWithSarvam(rawText, lang);
    if (sarvam) return sarvam;
  }

  const { voice, fallbackVoice } = pickEdgeVoice(spokenText);
  const cacheKey = `${voice}::${spokenText}`;
  const cached = audioCache.get(cacheKey);
  if (cached) {
    return { audio: cached, voice, contentType: 'audio/mpeg' };
  }

  let usedVoice = voice;
  let audio: Buffer;
  try {
    audio = await synthWithVoice(voice, spokenText);
  } catch {
    usedVoice = fallbackVoice;
    audio = await synthWithVoice(fallbackVoice, spokenText);
  }

  if (audio.length > 0) {
    if (audioCache.size >= CACHE_LIMIT) {
      const oldest = audioCache.keys().next().value;
      if (oldest) audioCache.delete(oldest);
    }
    audioCache.set(cacheKey, audio);
  }

  return { audio, voice: usedVoice, contentType: 'audio/mpeg' };
}
