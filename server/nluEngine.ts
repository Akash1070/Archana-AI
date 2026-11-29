import type { BusinessProfile, ExtractedFields, TranscriptTurn } from '../shared/types.js';
import type { ActiveCallSession, LlmEnhancerResult } from '../shared/dialogueCore.js';
import { formatLocalDate } from '../shared/nluCore.js';
import { config } from './config.js';

export * from '../shared/nluCore.js';

/**
 * Conversational LLM NLU & warm Bharat phrasing helper when LLM_API_KEY is configured.
 * Fast-paths pure digits and bounds external latency to stay well within < 1.5s.
 */
export async function tryLlmEnhanceExtraction(params: {
  text: string;
  business: BusinessProfile;
  now?: Date;
  expectedField?: ActiveCallSession['expectedField'];
  dominantLang?: 'gu' | 'hi' | 'en';
  sessionFields?: ExtractedFields;
  recentTurns?: TranscriptTurn[];
}): Promise<LlmEnhancerResult | null> {
  if (!config.llmApiKey || process.env.VITEST === 'true') return null;

  const trimmed = params.text.trim();
  // Fast-path obvious 10-digit phone numbers to save an HTTP round-trip
  if (/^\+?(?:91)?[\s-]*[6-9]\d{9}$/.test(trimmed)) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1150);
  try {
    const todayIso = formatLocalDate(params.now || new Date());
    const langName =
      params.dominantLang === 'gu'
        ? 'natural conversational Gujarati (Romanized Latin script)'
        : params.dominantLang === 'en'
          ? 'warm Indian English'
          : 'natural conversational Hindi/Hinglish (Romanized Latin script)';

    const historyText = (params.recentTurns || [])
      .slice(-4)
      .map((t) => `${t.speaker}: ${t.text}`)
      .join('\n');

    const payload: Record<string, unknown> = {
      model: config.llmModel,
      temperature: 0.2,
      max_tokens: 180,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content:
            `You are Archana, a warm, empathetic Indian voice receptionist for ${params.business.name} (${params.business.category}, ${params.business.city}). ` +
            `Today: ${todayIso}. Services: ${params.business.services.join(', ')}. Areas: ${params.business.serviceAreas.join(', ')}. ` +
            `Already collected: ${JSON.stringify(params.sessionFields || {})}. Next expected field: ${params.expectedField || 'problem'}.\n` +
            `Return strict JSON with optional keys:\n` +
            `- name (caller name string)\n` +
            `- phone (10 digits)\n` +
            `- problem (concise issue e.g. "AC cooling issue", "AC water leakage")\n` +
            `- area (locality mentioned)\n` +
            `- day (YYYY-MM-DD)\n` +
            `- time (HH:MM 24h)\n` +
            `- affirmation ("yes"|"no"|null)\n` +
            `- handoffReason (string|null if safety/angry/owner dispute)\n` +
            `- conversationalReply: warm, natural human reply in ${langName}, MAX 11 words, acknowledging what caller said and asking naturally for the next missing detail (use "name" in English or "naam" in Hindi/Gujarati when asking for name).`,
        },
        ...(historyText
          ? [{ role: 'user' as const, content: `Recent context:\n${historyText}\n\nLatest caller utterance: "${trimmed}"` }]
          : [{ role: 'user' as const, content: trimmed }]),
      ],
    };

    if (config.llmModel.includes('gpt-oss')) {
      payload.reasoning_effort = 'low';
    }

    const res = await fetch(`${config.llmBaseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.llmApiKey}`,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: LlmEnhancerResult = {};
    if (typeof parsed.name === 'string' && parsed.name.trim()) out.name = parsed.name.trim();
    if (typeof parsed.phone === 'string' && /^\d{10}$/.test(parsed.phone.replace(/\D/g, ''))) {
      out.phone = parsed.phone.replace(/\D/g, '');
    }
    if (typeof parsed.problem === 'string' && parsed.problem.trim()) {
      out.problem = parsed.problem.trim();
    }
    if (typeof parsed.area === 'string' && parsed.area.trim()) {
      out.area = parsed.area.trim();
    }
    if (typeof parsed.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.day)) {
      out.day = parsed.day;
    }
    if (typeof parsed.time === 'string' && /^\d{2}:\d{2}$/.test(parsed.time)) {
      out.time = parsed.time;
    }
    if (parsed.affirmation === 'yes' || parsed.affirmation === 'no') {
      out.affirmation = parsed.affirmation;
    }
    if (typeof parsed.handoffReason === 'string' && parsed.handoffReason.trim()) {
      out.handoffReason = parsed.handoffReason.trim();
    }
    if (typeof parsed.conversationalReply === 'string' && parsed.conversationalReply.trim()) {
      out.conversationalReply = parsed.conversationalReply.trim();
    }
    return out;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
