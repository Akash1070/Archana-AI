import type { Request, Response } from 'express';
import type { ExtractedFields, LanguageCode } from '../shared/types.js';
import type { DialogueManager } from './dialogueManager.js';

export type TelephonyProvider = 'twilio' | 'exotel' | 'plivo';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toBcp47(lang: LanguageCode): string {
  if (lang === 'hi') return 'hi-IN';
  if (lang === 'gu') return 'gu-IN';
  return 'en-IN';
}

function normalizePayload(req: Request): Record<string, string> {
  const merged = { ...(req.query || {}), ...(req.body || {}) } as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(merged)) {
    if (typeof v === 'string') out[k] = v.trim();
    else if (typeof v === 'number') out[k] = String(v);
  }
  return out;
}

/**
 * Creates a uniform inbound voice webhook handler supporting Twilio TwiML,
 * Plivo XML, and Exotel JSON/Passthru flows via a shared session registry.
 */
export function createTelephonyHandler(
  provider: TelephonyProvider,
  dialogue: DialogueManager,
  callMap: Map<string, string>
) {
  return async (req: Request, res: Response): Promise<void> => {
    const payload = normalizePayload(req);
    const callSid =
      payload.CallSid || payload.CallUUID || payload.call_sid || `${provider}-${Date.now()}`;
    const speech =
      payload.SpeechResult || payload.Transcript || payload.Digits || payload.text || '';
    const fromPhone = payload.From || payload.Caller || payload.from || '';
    const confidence = Number(payload.Confidence || 0.9);

    let internalCallId = callMap.get(callSid);
    let replyText = '';
    let ended = false;
    let replyLang: LanguageCode = 'gu';
    let fields: ExtractedFields = {};

    if (!internalCallId || !speech) {
      const start = dialogue.startCall('caller', undefined, 'auto');
      internalCallId = start.callId;
      callMap.set(callSid, internalCallId);
      const sess = dialogue.getSession(internalCallId);
      if (sess && fromPhone) {
        const cleanDigits = fromPhone.replace(/\D/g, '').slice(-10);
        if (/^[6-9]\d{9}$/.test(cleanDigits)) {
          sess.fields.phone = cleanDigits;
        }
      }
      replyText = start.reply;
      replyLang = start.replyLanguage;
      fields = start.extractedFields;
    } else {
      const turn = await dialogue.processTurn({
        callId: internalCallId,
        text: speech,
        confidence: Number.isFinite(confidence) ? confidence : 0.9,
      });
      replyText = turn.reply;
      ended = turn.ended;
      replyLang = turn.replyLanguage;
      fields = turn.extractedFields;
      if (ended) callMap.delete(callSid);
    }

    const sayLang = toBcp47(replyLang);

    if (provider === 'exotel') {
      res.json({
        provider: 'exotel',
        callSid,
        callId: internalCallId,
        status: ended ? 'completed' : 'in_progress',
        nextAction: ended ? 'hangup' : 'gather',
        reply: replyText,
        language: sayLang,
        ended,
        extractedFields: fields,
        actionUrl: '/api/telephony/exotel',
      });
      return;
    }

    if (provider === 'plivo') {
      const xml = ended
        ? `<?xml version="1.0" encoding="UTF-8"?><Response><Speak language="${sayLang}">${escapeXml(replyText)}</Speak><Hangup/></Response>`
        : `<?xml version="1.0" encoding="UTF-8"?><Response><GetInput inputType="speech" language="en-IN" action="/api/telephony/plivo" method="POST"><Speak language="${sayLang}">${escapeXml(replyText)}</Speak></GetInput></Response>`;
      res.setHeader('Content-Type', 'text/xml');
      res.send(xml);
      return;
    }

    // Twilio & generic TwiML inbound webhook
    const twiml = ended
      ? `<?xml version="1.0" encoding="UTF-8"?><Response><Say language="${sayLang}">${escapeXml(replyText)}</Say><Hangup/></Response>`
      : `<?xml version="1.0" encoding="UTF-8"?><Response><Gather input="speech" language="en-IN" speechTimeout="auto" action="/api/telephony/twilio" method="POST"><Say language="${sayLang}">${escapeXml(replyText)}</Say></Gather></Response>`;
    res.setHeader('Content-Type', 'text/xml');
    res.send(twiml);
  };
}
