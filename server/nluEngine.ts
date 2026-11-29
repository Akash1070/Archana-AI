import type { BusinessProfile } from '../shared/types.js';
import { formatLocalDate, type CallerNluResult } from '../shared/nluCore.js';
import { config } from './config.js';

export * from '../shared/nluCore.js';

/**
 * Optional LLM-assisted entity extraction when LLM_API_KEY is configured.
 * Strictly bounded by a 1100ms timeout to preserve < 1.5s latency budget.
 */
export async function tryLlmEnhanceExtraction(params: {
  text: string;
  business: BusinessProfile;
  now?: Date;
}): Promise<Partial<CallerNluResult> | null> {
  if (!config.llmApiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1100);
  try {
    const todayIso = formatLocalDate(params.now || new Date());
    const res = await fetch(`${config.llmBaseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.llmApiKey}`,
      },
      body: JSON.stringify({
        model: config.llmModel,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              `Extract JSON fields from an Indian service call (Gujarati/Hindi/English). Today is ${todayIso}. ` +
              `Business: ${params.business.name}. Service areas: ${params.business.serviceAreas.join(', ')}. ` +
              `Return JSON with optional keys: name, phone (10 digits), problem, area, day (YYYY-MM-DD), time (HH:MM 24h), affirmation ("yes"|"no"|null), handoffReason (string|null).`,
          },
          { role: 'user', content: params.text },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content;
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Partial<CallerNluResult> = {};
    if (typeof parsed.name === 'string' && parsed.name.trim()) out.name = parsed.name.trim();
    if (typeof parsed.phone === 'string' && /^\d{10}$/.test(parsed.phone.replace(/\D/g, ''))) {
      out.phone = parsed.phone.replace(/\D/g, '');
    }
    if (typeof parsed.problem === 'string' && parsed.problem.trim()) {
      out.problem = parsed.problem.trim();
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
    return out;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
