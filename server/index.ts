import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { WebSocketServer } from 'ws';
import type { BusinessProfile, LanguageCode } from '../shared/types.js';
import type { LangPreference } from '../shared/dialogueCore.js';
import { config, getProviderStatus } from './config.js';
import { ArchanaStore } from './db.js';
import { DialogueManager } from './dialogueManager.js';
import { dispatchOwnerNotifications } from './notifier.js';
import { createIpRateLimiter, securityHeaders } from './rateLimit.js';
import { transcribeAudioBuffer } from './stt.js';
import { synthesizeSpeechMp3 } from './tts.js';
import { createWisprFlowSession, type WisprSessionHandle } from './wisprFlowClient.js';

function sanitizeLangPref(val: unknown): LangPreference {
  return val === 'gu' || val === 'hi' || val === 'en' ? val : 'auto';
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizeNotificationSettings(
  current: BusinessProfile['notifications'],
  incoming?: Partial<BusinessProfile['notifications']>
): BusinessProfile['notifications'] {
  if (!incoming || typeof incoming !== 'object') return current;
  return {
    ownerWhatsapp:
      typeof incoming.ownerWhatsapp === 'string'
        ? incoming.ownerWhatsapp.slice(0, 32).trim()
        : current.ownerWhatsapp,
    telegramChatId:
      typeof incoming.telegramChatId === 'string'
        ? incoming.telegramChatId.slice(0, 64).trim()
        : current.telegramChatId,
    ownerEmail:
      typeof incoming.ownerEmail === 'string'
        ? incoming.ownerEmail.slice(0, 120).trim()
        : current.ownerEmail,
    enableWhatsapp:
      typeof incoming.enableWhatsapp === 'boolean'
        ? incoming.enableWhatsapp
        : current.enableWhatsapp,
    enableTelegram:
      typeof incoming.enableTelegram === 'boolean'
        ? incoming.enableTelegram
        : current.enableTelegram,
    enableEmail:
      typeof incoming.enableEmail === 'boolean' ? incoming.enableEmail : current.enableEmail,
  };
}

export function createArchanaServer(dbPath?: string) {
  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use((_req, res, next) => {
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    next();
  });
  app.use(cors({ exposedHeaders: ['X-Archana-Voice'] }));
  app.use(express.json({ limit: '64kb' }));
  app.use(express.urlencoded({ extended: false, limit: '32kb' }));

  const store = new ArchanaStore(dbPath);
  const sseClients = new Set<express.Response>();
  const mutateLimiter = createIpRateLimiter(90, 60_000);
  const telephonyCallMap = new Map<string, string>();

  const broadcast = (event: string, data: unknown) => {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      res.write(payload);
    }
  };

  const dialogue = new DialogueManager(store, broadcast);

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'Archana AI Receptionist',
      providers: getProviderStatus(),
    });
  });

  app.get('/api/state', (_req, res) => {
    res.json({
      business: store.getBusiness(),
      bookings: store.listBookings(50),
      notifications: store.listNotifications(50),
      callLogs: store.listCallLogs(50),
      providers: getProviderStatus(),
    });
  });

  app.put('/api/business', mutateLimiter, (req, res) => {
    const incoming = req.body as Partial<BusinessProfile> | null;
    if (!incoming || typeof incoming !== 'object') {
      res.status(400).json({ error: 'invalid_payload' });
      return;
    }
    const current = store.getBusiness();
    const updated: BusinessProfile = {
      ...current,
      name:
        typeof incoming.name === 'string' && incoming.name.trim()
          ? incoming.name.trim().slice(0, 100)
          : current.name,
      category:
        typeof incoming.category === 'string' && incoming.category.trim()
          ? incoming.category.trim().slice(0, 80)
          : current.category,
      city:
        typeof incoming.city === 'string' && incoming.city.trim()
          ? incoming.city.trim().slice(0, 60)
          : current.city,
      businessPhone:
        typeof incoming.businessPhone === 'string' && incoming.businessPhone.trim()
          ? incoming.businessPhone.trim().slice(0, 32)
          : current.businessPhone,
      services: Array.isArray(incoming.services)
        ? incoming.services.filter((s): s is string => typeof s === 'string').slice(0, 20)
        : current.services,
      serviceAreas: Array.isArray(incoming.serviceAreas)
        ? incoming.serviceAreas.filter((a): a is string => typeof a === 'string').slice(0, 20)
        : current.serviceAreas,
      workingHours: incoming.workingHours || current.workingHours,
      dateOverrides: incoming.dateOverrides || current.dateOverrides,
      notifications: sanitizeNotificationSettings(current.notifications, incoming.notifications),
    };
    store.saveBusiness(updated);
    broadcast('business_updated', updated);
    res.json(updated);
  });

  app.post('/api/reset', mutateLimiter, (_req, res) => {
    store.resetDemo();
    const state = {
      business: store.getBusiness(),
      bookings: store.listBookings(50),
      notifications: store.listNotifications(50),
      callLogs: store.listCallLogs(50),
      providers: getProviderStatus(),
    };
    broadcast('reset', state);
    res.json(state);
  });

  app.post('/api/call/start', mutateLimiter, (req, res) => {
    const mode = req.body?.mode === 'owner' ? 'owner' : 'caller';
    const lang = sanitizeLangPref(req.body?.lang);
    res.json(dialogue.startCall(mode, undefined, lang));
  });

  app.post('/api/call/language', mutateLimiter, (req, res) => {
    const { callId, lang } = req.body as { callId?: string; lang?: unknown };
    if (!callId) {
      res.status(400).json({ error: 'callId required' });
      return;
    }
    const updated = dialogue.setLanguagePreference(callId, sanitizeLangPref(lang));
    if (!updated) {
      res.status(404).json({ error: 'call_session_not_found' });
      return;
    }
    res.json({ ok: true, ...updated });
  });

  app.post('/api/call/turn', mutateLimiter, async (req, res) => {
    try {
      const { callId, text, confidence, preferredLang } = req.body as {
        callId?: string;
        text?: string;
        confidence?: number;
        preferredLang?: unknown;
      };
      if (!callId || typeof text !== 'string' || !text.trim() || text.length > 1000) {
        res.status(400).json({ error: 'callId and text (1-1000 chars) are required' });
        return;
      }
      const boundedConf =
        typeof confidence === 'number' && confidence >= 0 && confidence <= 1 ? confidence : 0.92;
      const response = await dialogue.processTurn({
        callId,
        text: text.trim(),
        confidence: boundedConf,
        preferredLang: preferredLang ? sanitizeLangPref(preferredLang) : undefined,
      });
      res.json(response);
    } catch {
      res.status(404).json({ error: 'call_session_not_found' });
    }
  });

  // Neural Indian Voice Synthesis (Zero-Key Microsoft Edge Neural TTS)
  app.get('/api/tts', async (req, res) => {
    try {
      const text = typeof req.query.text === 'string' ? req.query.text : '';
      const lang = (typeof req.query.lang === 'string' ? req.query.lang : 'hi') as LanguageCode;
      if (!text.trim()) {
        res.status(400).json({ error: 'text required' });
        return;
      }
      const { audio, voice } = await synthesizeSpeechMp3(text, lang);
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('X-Archana-Voice', voice);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(audio);
    } catch (err) {
      res.status(503).json({
        error: 'tts_unavailable',
        message: err instanceof Error ? err.message : 'TTS failed',
      });
    }
  });

  // Multilingual Whisper STT endpoint (active when LLM_API_KEY / Groq key is configured)
  app.post(
    '/api/stt',
    mutateLimiter,
    express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '4mb' }),
    async (req, res) => {
      try {
        const audioBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const mimeType =
          (typeof req.query.mime === 'string' ? req.query.mime : req.headers['content-type']) ||
          'audio/webm';
        const languageHint = sanitizeLangPref(req.query.lang);
        const result = await transcribeAudioBuffer({
          audioBuffer,
          mimeType: String(mimeType),
          languageHint,
          business: store.getBusiness(),
        });
        if (!result) {
          res.status(404).json({ error: 'stt_not_available_or_silent' });
          return;
        }
        res.json(result);
      } catch (err) {
        res.status(500).json({
          error: 'stt_failed',
          message: err instanceof Error ? err.message : 'STT error',
        });
      }
    }
  );

  // 1-Click Live Notification Test (Telegram + Email + WhatsApp)
  app.post('/api/notifications/test', mutateLimiter, async (_req, res) => {
    try {
      const business = store.getBusiness();
      const testCallId = `call-test-${Date.now()}`;
      const testBooking = {
        id: `bk-test-${Date.now()}`,
        callId: testCallId,
        customerName: 'Test Verification',
        phone: business.businessPhone || business.notifications.ownerWhatsapp || '+91 98250 11223',
        area: business.serviceAreas[0] || 'Manjalpur',
        problem: 'Live Alert Verification Ping',
        day: new Date().toISOString().slice(0, 10),
        time: '11:00',
        status: 'booked' as const,
        needsAttention: false,
        notes: 'Manual test alert from Owner Dashboard',
        createdAt: new Date().toISOString(),
      };
      const notif = await dispatchOwnerNotifications({
        store,
        business,
        callId: testCallId,
        booking: testBooking,
        onEvent: broadcast,
      });
      res.json({ ok: true, notification: notif });
    } catch (err) {
      res.status(500).json({
        error: 'test_notification_failed',
        message: err instanceof Error ? err.message : 'Failed',
      });
    }
  });

  // Real Telephony Webhook (Twilio / Exotel / Vapi compatible inbound voice gateway)
  app.post('/api/telephony/inbound', mutateLimiter, async (req, res) => {
    const body = (req.body || {}) as Record<string, string>;
    const callSid = body.CallSid || body.CallUUID || `tel-${Date.now()}`;
    const speech = (body.SpeechResult || body.Transcript || '').trim();
    const fromPhone = (body.From || body.Caller || '').trim();
    const actionUrl = '/api/telephony/inbound';

    let internalCallId = telephonyCallMap.get(callSid);
    let replyText = '';
    let ended = false;
    let replyLang: LanguageCode = 'gu';

    if (!internalCallId || !speech) {
      const start = dialogue.startCall('caller', undefined, 'auto');
      internalCallId = start.callId;
      telephonyCallMap.set(callSid, internalCallId);
      const sess = dialogue.getSession(internalCallId);
      if (sess && fromPhone) {
        const cleanDigits = fromPhone.replace(/\D/g, '').slice(-10);
        if (/^[6-9]\d{9}$/.test(cleanDigits)) {
          sess.fields.phone = cleanDigits;
        }
      }
      replyText = start.reply;
      replyLang = start.replyLanguage;
    } else {
      const turn = await dialogue.processTurn({
        callId: internalCallId,
        text: speech,
        confidence: Number(body.Confidence || 0.9),
      });
      replyText = turn.reply;
      ended = turn.ended;
      replyLang = turn.replyLanguage;
      if (ended) telephonyCallMap.delete(callSid);
    }

    const sayLang = replyLang === 'hi' ? 'hi-IN' : replyLang === 'gu' ? 'gu-IN' : 'en-IN';
    const twiml = ended
      ? `<?xml version="1.0" encoding="UTF-8"?><Response><Say language="${sayLang}">${escapeXml(replyText)}</Say><Hangup/></Response>`
      : `<?xml version="1.0" encoding="UTF-8"?><Response><Gather input="speech" language="en-IN" speechTimeout="auto" action="${actionUrl}" method="POST"><Say language="${sayLang}">${escapeXml(replyText)}</Say></Gather></Response>`;

    res.setHeader('Content-Type', 'text/xml');
    res.send(twiml);
  });

  app.post('/api/call/silence', mutateLimiter, async (req, res) => {
    try {
      const { callId, stage } = req.body as {
        callId?: string;
        stage?: 'warn' | 'timeout';
      };
      if (!callId || (stage !== 'warn' && stage !== 'timeout')) {
        res.status(400).json({ error: 'callId and stage ("warn"|"timeout") required' });
        return;
      }
      res.json(await dialogue.handleSilence(callId, stage));
    } catch {
      res.status(404).json({ error: 'call_session_not_found' });
    }
  });

  app.get('/api/calls/:id', (req, res) => {
    const log = store.getCallLog(req.params.id);
    if (!log) {
      res.status(404).json({ error: 'call_log_not_found' });
      return;
    }
    res.json(log);
  });

  app.get('/api/events', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
    sseClients.add(res);
    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  const clientDist = path.resolve(process.cwd(), 'dist/client');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.send('<h1>Archana AI Backend Running</h1><p>Build client with npm run build:client.</p>');
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/call', maxPayload: 512 * 1024 });

  wss.on('connection', (ws) => {
    let wisprHandle: WisprSessionHandle | null = null;
    let activeCallId: string | null = null;

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type: 'start_stream' | 'audio_chunk' | 'commit' | 'stop';
          callId?: string;
          audioBase64?: string;
        };

        if (msg.type === 'start_stream' && msg.callId) {
          activeCallId = msg.callId;
          wisprHandle?.close();
          wisprHandle = createWisprFlowSession({
            business: store.getBusiness(),
            onPartial: (text) => ws.send(JSON.stringify({ type: 'partial_transcript', text })),
            onFinal: async (text, confidence) => {
              ws.send(JSON.stringify({ type: 'final_transcript', text, confidence }));
              if (activeCallId && text.trim()) {
                try {
                  const turnRes = await dialogue.processTurn({
                    callId: activeCallId,
                    text: text.trim(),
                    confidence,
                  });
                  ws.send(JSON.stringify({ type: 'turn_response', data: turnRes }));
                } catch {
                  ws.send(JSON.stringify({ type: 'error', message: 'Dialogue error' }));
                }
              }
            },
            onError: (message) => ws.send(JSON.stringify({ type: 'wispr_error', message })),
          });

          ws.send(
            JSON.stringify({
              type: 'stream_ready',
              wisprLive: wisprHandle.isLive,
              notice: wisprHandle.isLive
                ? 'Wispr Flow WebSocket connected'
                : 'Wispr Flow key not configured — browser SpeechRecognition active',
            })
          );
        } else if (msg.type === 'audio_chunk' && msg.audioBase64) {
          wisprHandle?.sendAudioChunk(msg.audioBase64);
        } else if (msg.type === 'commit') {
          wisprHandle?.commit();
        } else if (msg.type === 'stop') {
          wisprHandle?.close();
          wisprHandle = null;
        }
      } catch {
        // ignore malformed frames
      }
    });

    ws.on('close', () => {
      wisprHandle?.close();
    });
  });

  return { app, server, store, dialogue };
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const { server } = createArchanaServer();
  server.listen(config.port, '0.0.0.0', () => {
    console.log(`Archana AI running on http://localhost:${config.port}`);
  });
}
