import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express from 'express';
import { WebSocketServer } from 'ws';
import type { BusinessProfile } from '../shared/types.js';
import { config, getProviderStatus } from './config.js';
import { ArchanaStore } from './db.js';
import { DialogueManager } from './dialogueManager.js';
import { createIpRateLimiter, securityHeaders } from './rateLimit.js';
import { createWisprFlowSession, type WisprSessionHandle } from './wisprFlowClient.js';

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
  app.use(cors());
  app.use(express.json({ limit: '64kb' }));

  const store = new ArchanaStore(dbPath);
  const sseClients = new Set<express.Response>();
  const mutateLimiter = createIpRateLimiter(90, 60_000);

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
    res.json(dialogue.startCall(mode));
  });

  app.post('/api/call/turn', mutateLimiter, async (req, res) => {
    try {
      const { callId, text, confidence } = req.body as {
        callId?: string;
        text?: string;
        confidence?: number;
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
      });
      res.json(response);
    } catch {
      res.status(404).json({ error: 'call_session_not_found' });
    }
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
