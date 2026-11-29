import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Mic,
  Phone,
  PhoneCall,
  PhoneOff,
  Send,
  ShieldCheck,
  Sparkles,
  UserCog,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  BusinessProfile,
  CallStatus,
  ExtractedFields,
  LanguageCode,
  ProviderStatus,
  TranscriptTurn,
} from '../../../shared/types.js';
import type { LangPreference } from '../../../shared/dialogueCore.js';
import { InterruptionManager } from '../../../shared/interruptionManager.js';
import { archanaClient } from '../utils/apiClient.js';
import {
  createContinuousRecognizer,
  encodeWavBase64,
  isSpeechRecognitionSupported,
  speakText,
  startVadRecorder,
  stopSpeaking,
  type ContinuousRecognizerHandle,
  type VadRecorderHandle,
} from '../utils/voiceEngine.js';
import { BadgeShimmer, BorderBeam, SpotlightCard } from './ui/Primitives.js';

interface CallScreenProps {
  business: BusinessProfile;
  providers: ProviderStatus;
  runtimeMode: 'server' | 'static_browser';
  onCallFinished?: () => void;
}

type UiSpeechLang = 'auto' | 'hi-IN' | 'gu-IN' | 'en-IN';

function toPrefLang(uiLang: UiSpeechLang): LangPreference {
  if (uiLang === 'hi-IN') return 'hi';
  if (uiLang === 'gu-IN') return 'gu';
  if (uiLang === 'en-IN') return 'en';
  return 'auto';
}

function toBrowserRecLang(uiLang: UiSpeechLang): string {
  return uiLang === 'auto' ? 'hi-IN' : uiLang;
}

const STATUS_BADGE: Record<CallStatus, { label: string; tone: 'emerald' | 'amber' | 'rose' | 'neutral' }> = {
  idle: { label: 'Ready', tone: 'neutral' },
  listening: { label: 'Listening', tone: 'emerald' },
  thinking: { label: 'Thinking', tone: 'amber' },
  speaking: { label: 'Speaking', tone: 'emerald' },
  handing_off: { label: 'Handing off', tone: 'rose' },
  ended: { label: 'Ended', tone: 'neutral' },
};

const CALLER_QUICK_PROMPTS = [
  {
    label: 'HI/EN: AC + Manjalpur + Kal 11',
    text: 'Mera AC cooling nahi kar raha. Manjalpur mein rehta hoon. Kal 11 baje koi aa sakta hai?',
    conf: 0.94,
  },
  {
    label: 'Name & Phone: Ramesh',
    text: 'Mera naam Ramesh hai aur mobile number 9876543210.',
    conf: 0.95,
  },
  { label: 'Confirm: Haan sahi hai', text: 'Haan bilkul sahi hai.', conf: 0.96 },
  {
    label: 'Gujarati: Krunal (Alkapuri)',
    text: 'Alkapuri thi Krunal bolu chhu, AC mathi pani pade chhe. Kal savare 11 vage, number 9825098250.',
    conf: 0.93,
  },
  {
    label: 'English: Leak in Gotri',
    text: 'Hello, my AC is leaking water in Gotri. Can someone visit tomorrow morning 11am?',
    conf: 0.94,
  },
  {
    label: 'Fuzzy Accent: Manjalpoor',
    text: 'Main Manjalpoor mein rehta hoon, AC service karwana hai kal dopahar 2 baje.',
    conf: 0.89,
  },
  { label: 'Noise (<0.6 conf)', text: 'hhmm... AC... kuch awaaz...', conf: 0.42 },
  {
    label: 'Outside Area: Navrangpura',
    text: 'Main Navrangpura mein rehta hoon, AC repair chahiye.',
    conf: 0.91,
  },
  { label: 'Fix Time: Nahi, 4 baje', text: 'Nahi, time 4 baje karo.', conf: 0.94 },
  {
    label: 'Angry / Price Dispute',
    text: 'Aapka charge bahut zyada hai, mujhe owner se baat karni hai!',
    conf: 0.95,
  },
];

const OWNER_QUICK_PROMPTS = [
  { label: 'Close Tomorrow', text: 'Kal dukaan band rahegi', conf: 0.95 },
  { label: 'Sunday 10-2 Open', text: 'Sunday ko 10 se 2 khula rakho', conf: 0.95 },
  { label: 'Add Geyser Repair', text: 'Naya service add karo: geyser repair', conf: 0.95 },
  { label: 'Confirm Change', text: 'Haan confirm karo', conf: 0.96 },
];

export function CallScreen({ business, providers, runtimeMode, onCallFinished }: CallScreenProps) {
  const [mode, setMode] = useState<'caller' | 'owner'>('caller');
  const [callId, setCallId] = useState<string | null>(null);
  const [status, setStatus] = useState<CallStatus>('idle');
  const [transcript, setTranscript] = useState<TranscriptTurn[]>([]);
  const [fields, setFields] = useState<ExtractedFields>({});
  const [interimText, setInterimText] = useState('');
  const [manualText, setManualText] = useState('');
  const [simulateLowConf, setSimulateLowConf] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [speechLang, setSpeechLang] = useState<UiSpeechLang>('auto');
  const [micActive, setMicActive] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [silenceTimersEnabled, setSilenceTimersEnabled] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [outcomeBanner, setOutcomeBanner] = useState<string | null>(null);
  const [bargeInCount, setBargeInCount] = useState(0);

  const callIdRef = useRef<string | null>(null);
  const statusRef = useRef<CallStatus>('idle');
  const speechLangRef = useRef<UiSpeechLang>('auto');
  const ttsEnabledRef = useRef<boolean>(true);
  const simulateLowConfRef = useRef<boolean>(false);
  const interruptionRef = useRef(new InterruptionManager({ minWordsForInterruption: 2 }));

  const continuousRecRef = useRef<ContinuousRecognizerHandle | null>(null);
  const vadRecRef = useRef<VadRecorderHandle | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const silenceWarnTimerRef = useRef<number | null>(null);
  const silenceEndTimerRef = useRef<number | null>(null);
  const silenceWarnedRef = useRef<boolean>(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    callIdRef.current = callId;
  }, [callId]);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    speechLangRef.current = speechLang;
  }, [speechLang]);

  useEffect(() => {
    ttsEnabledRef.current = ttsEnabled;
  }, [ttsEnabled]);

  useEffect(() => {
    simulateLowConfRef.current = simulateLowConf;
  }, [simulateLowConf]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript, interimText]);

  useEffect(() => {
    return () => {
      cleanupAudio();
      clearSilenceTimers();
      stopSpeaking();
    };
  }, []);

  function clearSilenceTimers() {
    if (silenceWarnTimerRef.current) {
      window.clearTimeout(silenceWarnTimerRef.current);
      silenceWarnTimerRef.current = null;
    }
    if (silenceEndTimerRef.current) {
      window.clearTimeout(silenceEndTimerRef.current);
      silenceEndTimerRef.current = null;
    }
  }

  function armSilenceTimers(activeCallId: string) {
    clearSilenceTimers();
    if (!silenceTimersEnabled) return;

    if (!silenceWarnedRef.current) {
      silenceWarnTimerRef.current = window.setTimeout(async () => {
        if (statusRef.current !== 'listening') return;
        silenceWarnedRef.current = true;
        try {
          const data = await archanaClient.handleSilence(activeCallId, 'warn');
          handleTurnResult(data);
        } catch {
          // ignore
        }
      }, 8000);
    }

    silenceEndTimerRef.current = window.setTimeout(async () => {
      if (statusRef.current !== 'listening') return;
      try {
        const data = await archanaClient.handleSilence(activeCallId, 'timeout');
        handleTurnResult(data);
      } catch {
        // ignore
      }
    }, silenceWarnedRef.current ? 10000 : 18000);
  }

  function setMicPaused(paused: boolean) {
    vadRecRef.current?.setPaused(paused);
    continuousRecRef.current?.setPaused(paused);
  }

  function cleanupAudio() {
    if (vadRecRef.current) {
      vadRecRef.current.stop();
      vadRecRef.current = null;
    }
    if (continuousRecRef.current) {
      continuousRecRef.current.stop();
      continuousRecRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.send(JSON.stringify({ type: 'stop' }));
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => { });
      audioCtxRef.current = null;
    }
    setMicActive(false);
    setMicLevel(0);
  }

  function handleTurnResult(data: {
    callId: string;
    reply: string;
    replyLanguage: LanguageCode;
    status: CallStatus;
    ended: boolean;
    extractedFields: ExtractedFields;
    outcome?: string;
    callLog?: { transcript: TranscriptTurn[] };
  }) {
    if (data.callLog?.transcript) {
      setTranscript(data.callLog.transcript);
    }
    setFields(data.extractedFields || {});

    if (data.ended) {
      clearSilenceTimers();
      cleanupAudio();
      setOutcomeBanner(
        data.outcome === 'booked'
          ? 'Booking confirmed — WhatsApp, Telegram & Email alerts dispatched.'
          : data.outcome === 'owner_updated'
            ? 'Business Profile updated — next call respects your changes immediately.'
            : 'Callback / Handoff logged and routed to Owner Dashboard.'
      );
      onCallFinished?.();
    }

    if (ttsEnabledRef.current) {
      setMicPaused(true);
      setStatus(data.status === 'handing_off' ? 'handing_off' : 'speaking');
      const agentTurnId = interruptionRef.current.beginAgentTurn();
      const ttsUrlBuilder =
        runtimeMode === 'server'
          ? (chunkText: string) =>
              archanaClient.getApiUrl(
                `/api/tts?text=${encodeURIComponent(chunkText)}&lang=${encodeURIComponent(data.replyLanguage)}`
              )
          : null;
      speakText(
        data.reply,
        data.replyLanguage,
        () => {},
        () => {
          interruptionRef.current.endAgentTurn(agentTurnId);
          const nextStatus: CallStatus = data.ended
            ? data.status === 'handing_off'
              ? 'handing_off'
              : 'ended'
            : 'listening';
          setStatus(nextStatus);
          if (!data.ended) {
            setMicPaused(false);
            armSilenceTimers(data.callId);
          }
        },
        ttsUrlBuilder
      );
    } else {
      setStatus(data.ended ? data.status : 'listening');
      if (!data.ended) {
        setMicPaused(false);
        armSilenceTimers(data.callId);
      }
    }
  }

  async function beginMicCapture(activeCallId: string) {
    cleanupAudio();
    setErrorMsg(null);

    if (runtimeMode === 'server' && providers.wisprFlowConfigured) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
        const ws = new WebSocket(`${proto}://${window.location.host}/ws/call`);
        wsRef.current = ws;

        ws.onopen = () => {
          ws.send(JSON.stringify({ type: 'start_stream', callId: activeCallId }));
          const ctx = new AudioContext();
          audioCtxRef.current = ctx;
          const source = ctx.createMediaStreamSource(stream);
          const proc = ctx.createScriptProcessor(4096, 1, 1);
          proc.onaudioprocess = (ev) => {
            if (ws.readyState !== WebSocket.OPEN) return;
            const b64 = encodeWavBase64(ev.inputBuffer.getChannelData(0), ctx.sampleRate);
            ws.send(JSON.stringify({ type: 'audio_chunk', audioBase64: b64 }));
          };
          source.connect(proc);
          proc.connect(ctx.destination);
          setMicActive(true);
        };

        ws.onmessage = (ev) => {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'partial_transcript') setInterimText(msg.text);
          else if (msg.type === 'turn_response') {
            setInterimText('');
            handleTurnResult(msg.data);
          } else if (msg.type === 'wispr_error') {
            setErrorMsg(`Wispr Flow: ${msg.message}`);
          }
        };
        return;
      } catch {
        // Fallback below
      }
    }

    // Primary Live Server Voice Capture: MediaRecorder + VAD + Whisper Large V3 Turbo
    if (
      runtimeMode === 'server' &&
      providers.whisperSttConfigured &&
      typeof navigator.mediaDevices?.getUserMedia === 'function'
    ) {
      try {
        const handle = await startVadRecorder({
          onLevel: (lvl) => setMicLevel(lvl),
          onSpeakingDetected: () => {
            silenceWarnedRef.current = false;
            clearSilenceTimers();
            setInterimText('Listening to your voice...');
          },
          onAudioCaptured: async (blob) => {
            const currentId = callIdRef.current;
            if (!currentId || statusRef.current === 'ended') return;
            setInterimText('Transcribing speech...');
            const stt = await archanaClient.transcribeAudio(blob, toPrefLang(speechLangRef.current));
            setInterimText('');
            if (stt && stt.text) {
              await sendUtterance(stt.text, simulateLowConfRef.current ? 0.45 : stt.confidence, currentId);
            }
          },
          onError: (msg) => setErrorMsg(msg),
        });
        vadRecRef.current = handle;
        if (statusRef.current === 'speaking') {
          handle.setPaused(true);
        }
        setMicActive(true);
        return;
      } catch {
        // Fall through to browser SpeechRecognition if mic blocked or unavailable
      }
    }

    // Zero-Key / Static Browser Fallback: Continuous Debounced SpeechRecognition
    if (!isSpeechRecognitionSupported()) {
      setErrorMsg(
        'Browser SpeechRecognition unavailable. Please type below or use Chrome/Edge for voice.'
      );
      return;
    }

    const rec = createContinuousRecognizer({
      lang: toBrowserRecLang(speechLangRef.current),
      onInterim: (t) => {
        silenceWarnedRef.current = false;
        clearSilenceTimers();
        setInterimText(t);
      },
      onFinal: (text, conf) => {
        const currentId = callIdRef.current;
        if (!currentId) return;
        silenceWarnedRef.current = false;
        setInterimText('');
        sendUtterance(text, simulateLowConfRef.current ? 0.45 : conf, currentId);
      },
      onError: (err) => {
        setMicActive(false);
        setErrorMsg(err);
      },
    });

    if (rec) {
      continuousRecRef.current = rec;
      rec.start();
      if (statusRef.current === 'speaking') {
        rec.setPaused(true);
      }
      setMicActive(true);
    }
  }

  async function startCall(targetMode: 'caller' | 'owner' = mode, autoListen = true) {
    setErrorMsg(null);
    setOutcomeBanner(null);
    silenceWarnedRef.current = false;
    interruptionRef.current.reset();
    setBargeInCount(0);
    stopSpeaking();
    cleanupAudio();
    clearSilenceTimers();
    setMode(targetMode);
    setStatus('thinking');

    try {
      const data = await archanaClient.startCall(targetMode, toPrefLang(speechLangRef.current));
      setCallId(data.callId);
      callIdRef.current = data.callId;
      setFields({});
      handleTurnResult(data);
      if (autoListen) {
        await beginMicCapture(data.callId);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to start call');
      setStatus('idle');
    }
  }

  function endCallNow() {
    clearSilenceTimers();
    stopSpeaking();
    cleanupAudio();
    setStatus('ended');
  }

  async function sendUtterance(text: string, overrideConf?: number, explicitCallId?: string) {
    const activeId = explicitCallId || callIdRef.current;
    if (!activeId || !text.trim() || statusRef.current === 'ended') return;
    if (statusRef.current === 'speaking') {
      const check = interruptionRef.current.evaluateTranscript(text);
      if (check.reason === 'backchannel_ignored') {
        return;
      }
      setBargeInCount(interruptionRef.current.getStats().bargeInCount);
    }
    silenceWarnedRef.current = false;
    stopSpeaking();
    setMicPaused(true);
    clearSilenceTimers();
    setInterimText('');
    setStatus('thinking');

    const confidence =
      overrideConf !== undefined ? overrideConf : simulateLowConfRef.current ? 0.45 : 0.94;

    try {
      const data = await archanaClient.sendTurn(
        activeId,
        text.trim(),
        confidence,
        toPrefLang(speechLangRef.current)
      );
      handleTurnResult(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Turn failed');
      setStatus('listening');
      setMicPaused(false);
    }
  }

  async function handleLanguageChange(nextLang: UiSpeechLang) {
    setSpeechLang(nextLang);
    speechLangRef.current = nextLang;
    continuousRecRef.current?.setLanguage(toBrowserRecLang(nextLang));
    if (callIdRef.current && statusRef.current !== 'ended') {
      await archanaClient.setCallLanguage(callIdRef.current, toPrefLang(nextLang));
    }
  }

  async function toggleMic() {
    if (!callId || status === 'idle' || status === 'ended') {
      await startCall(mode, true);
      return;
    }

    if (status === 'speaking') {
      interruptionRef.current.invalidateCurrentTurn();
      setBargeInCount((c) => c + 1);
      stopSpeaking();
      setMicPaused(false);
      setStatus('listening');
      if (!micActive) {
        await beginMicCapture(callId);
      }
      return;
    }

    if (micActive) {
      if (vadRecRef.current) {
        vadRecRef.current.flushNow();
        return;
      }
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'commit' }));
      }
      cleanupAudio();
      return;
    }

    await beginMicCapture(callId);
  }

  const badge = STATUS_BADGE[status];
  const isCallActive = Boolean(
    callId && status !== 'idle' && status !== 'ended' && status !== 'handing_off'
  );

  return (
    <div className="grid gap-5 lg:grid-cols-12">
      {/* Main Call Stage */}
      <SpotlightCard className="flex flex-col lg:col-span-8">
        <BorderBeam active={status === 'listening' || status === 'speaking'} />

        {/* Stage Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 px-5 py-3.5 dark:border-neutral-800">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
                {business.name}
              </span>
              <span className="rounded border border-neutral-200 bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
                {business.city}
              </span>
              {business.businessPhone && (
                <a
                  href={`tel:${business.businessPhone.replace(/\s+/g, '')}`}
                  className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-400"
                >
                  <Phone className="h-2.5 w-2.5" />
                  {business.businessPhone}
                </a>
              )}
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {mode === 'owner'
                ? 'Owner Voice Mode — modify schedule, holidays & services by voice'
                : 'Live Human Neural Voice Receptionist — Gujarati, Hindi, Hinglish & English'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-neutral-200 bg-neutral-100 p-0.5 text-xs dark:border-neutral-800 dark:bg-neutral-900">
              <button
                type="button"
                onClick={() => startCall('caller', false)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${mode === 'caller'
                  ? 'bg-neutral-950 text-white dark:bg-white dark:text-black'
                  : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100'
                  }`}
              >
                <PhoneCall className="h-3.5 w-3.5" />
                Caller
              </button>
              <button
                type="button"
                onClick={() => startCall('owner', false)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${mode === 'owner'
                  ? 'bg-neutral-950 text-white dark:bg-white dark:text-black'
                  : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100'
                  }`}
              >
                <UserCog className="h-3.5 w-3.5" />
                Owner Mode
              </button>
            </div>

            <BadgeShimmer tone={badge.tone}>
              <span
                className={`h-1.5 w-1.5 rounded-full ${status === 'listening'
                  ? 'animate-ping bg-emerald-500'
                  : status === 'speaking'
                    ? 'animate-pulse bg-emerald-400'
                    : status === 'thinking'
                      ? 'animate-pulse bg-amber-500'
                      : status === 'handing_off'
                        ? 'bg-rose-500'
                        : 'bg-neutral-400'
                  }`}
              />
              {badge.label}
            </BadgeShimmer>
          </div>
        </div>

        {/* Mic & Audio Controls */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-200 bg-neutral-50/70 px-5 py-4 dark:border-neutral-800 dark:bg-neutral-900/40">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={toggleMic}
              aria-label={isCallActive ? 'Toggle microphone' : 'Call Archana'}
              className={`flex h-14 w-14 items-center justify-center rounded-full border transition active:scale-95 ${micActive && status === 'listening'
                ? 'border-emerald-500 bg-emerald-500 text-black shadow-[0_0_24px_rgba(16,185,129,0.45)]'
                : 'border-neutral-950 bg-neutral-950 text-white hover:bg-neutral-800 dark:border-white dark:bg-white dark:text-black dark:hover:bg-neutral-200'
                }`}
            >
              <Mic className={`h-6 w-6 ${micActive && status === 'listening' ? 'animate-pulse' : ''}`} />
            </button>

            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                <span>
                  {!isCallActive
                    ? mode === 'owner'
                      ? 'Call Archana (Owner Mode)'
                      : 'Call Archana (Hands-Free Mic)'
                    : status === 'speaking'
                      ? 'Archana is speaking — tap mic to interrupt'
                      : status === 'thinking'
                        ? 'Understanding what you said...'
                        : micActive
                          ? 'Listening — speak naturally in GU / HI / EN'
                          : 'Tap mic to speak'}
                </span>
                {micActive && status === 'listening' && (
                  <span className="inline-flex h-3.5 items-end gap-0.5" aria-hidden="true">
                    {[0.35, 0.7, 1, 0.65, 0.4].map((weight, i) => (
                      <span
                        key={i}
                        className="w-0.5 rounded-full bg-emerald-500 transition-all duration-75"
                        style={{
                          height: `${Math.max(25, Math.min(100, (micLevel * weight + 0.15) * 100))}%`,
                        }}
                      />
                    ))}
                  </span>
                )}
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                <select
                  aria-label="Conversation language"
                  value={speechLang}
                  onChange={(e) => handleLanguageChange(e.target.value as UiSpeechLang)}
                  className="rounded-md border border-neutral-200 bg-white px-2 py-0.5 font-mono text-[11px] text-neutral-800 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200"
                >
                  <option value="auto">Auto-Detect (GU / HI / EN)</option>
                  <option value="hi-IN">hi-IN (Hindi / Hinglish)</option>
                  <option value="gu-IN">gu-IN (Gujarati)</option>
                  <option value="en-IN">en-IN (English India)</option>
                </select>

                <button
                  type="button"
                  onClick={() => {
                    if (ttsEnabled) stopSpeaking();
                    setTtsEnabled((v) => !v);
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-neutral-200 bg-white px-2 py-0.5 text-[11px] text-neutral-700 hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
                >
                  {ttsEnabled ? (
                    <>
                      <Volume2 className="h-3 w-3 text-emerald-500" /> Neural Voice On
                    </>
                  ) : (
                    <>
                      <VolumeX className="h-3 w-3 text-neutral-400" /> Muted
                    </>
                  )}
                </button>

                <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-neutral-200 bg-white px-2 py-0.5 text-[11px] text-neutral-700 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300">
                  <input
                    type="checkbox"
                    checked={silenceTimersEnabled}
                    onChange={(e) => {
                      setSilenceTimersEnabled(e.target.checked);
                      if (!e.target.checked) clearSilenceTimers();
                    }}
                    className="accent-emerald-500"
                  />
                  Silence Watch
                </label>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isCallActive && micActive && vadRecRef.current && status === 'listening' && (
              <button
                type="button"
                onClick={() => vadRecRef.current?.flushNow()}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-400"
              >
                <Send className="h-3 w-3" />
                Send Speech
              </button>
            )}
            {isCallActive && (
              <button
                type="button"
                onClick={endCallNow}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-500/20 dark:text-rose-400"
              >
                <PhoneOff className="h-3.5 w-3.5" />
                End Call
              </button>
            )}
          </div>
        </div>

        {runtimeMode === 'static_browser' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/20 bg-amber-500/10 px-5 py-2 text-xs text-amber-800 dark:text-amber-300">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>
                Static Browser Mode — Whisper Voice STT, Neural TTS, Telegram &amp; Email require the live local server.
              </span>
            </div>
            <a
              href="http://localhost:3000"
              className="rounded-md border border-amber-500/40 bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-amber-900 hover:bg-amber-50 dark:bg-black dark:text-amber-200"
            >
              Open Live App (localhost:3000) →
            </a>
          </div>
        )}

        {outcomeBanner && (
          <div className="flex items-center gap-2 border-b border-emerald-500/20 bg-emerald-500/10 px-5 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{outcomeBanner}</span>
          </div>
        )}

        {errorMsg && (
          <div className="flex items-center gap-2 border-b border-amber-500/20 bg-amber-500/10 px-5 py-2 text-xs text-amber-700 dark:text-amber-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Live Transcript Feed */}
        <div
          className="flex-1 space-y-3 overflow-y-auto p-5"
          style={{ minHeight: '300px', maxHeight: '420px' }}
        >
          {transcript.length === 0 && (
            <div className="flex h-60 flex-col items-center justify-center text-center">
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg border border-neutral-200 bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900">
                <PhoneCall className="h-4 w-4 text-neutral-500 dark:text-neutral-400" />
              </div>
              <p className="text-sm font-medium text-neutral-800 dark:text-neutral-200">
                Press the microphone to call Archana
              </p>
              <p className="mt-1 max-w-md text-xs text-neutral-500 dark:text-neutral-400">
                Starts hands-free conversation in your chosen language (or Gujarati default), switches naturally between Hindi, Gujarati &amp; English, and alerts the owner instantly.
              </p>
            </div>
          )}

          {transcript.map((turn) => {
            const isArchana = turn.speaker === 'archana';
            return (
              <div
                key={turn.id}
                className={`flex flex-col ${isArchana ? 'items-start' : 'items-end'}`}
              >
                <div
                  className={`max-w-[84%] rounded-xl border px-3.5 py-2.5 text-sm ${isArchana
                    ? 'border-neutral-200 bg-neutral-50 text-neutral-900 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100'
                    : 'border-neutral-950 bg-neutral-950 text-white dark:border-white dark:bg-white dark:text-black'
                    }`}
                >
                  <p>{turn.text}</p>
                </div>
                <div className="mt-1 flex items-center gap-2 font-mono text-[10px] text-neutral-500">
                  <span className="uppercase">{turn.speaker}</span>
                  <span className="rounded border border-neutral-200 px-1 py-0.2 uppercase dark:border-neutral-800">
                    {turn.language}
                  </span>
                  {!isArchana && (
                    <span className={turn.confidence < 0.6 ? 'text-rose-500 font-semibold' : ''}>
                      {Math.round(turn.confidence * 100)}%
                    </span>
                  )}
                  {turn.latencyMs !== undefined && <span>• {turn.latencyMs}ms</span>}
                </div>
              </div>
            );
          })}

          {interimText && (
            <div className="flex flex-col items-end">
              <div className="max-w-[80%] rounded-xl border border-dashed border-neutral-400 px-3.5 py-2 text-sm italic text-neutral-500 dark:border-neutral-700 dark:text-neutral-400">
                {interimText}
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {/* Text Fallback Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!manualText.trim()) return;
            const txt = manualText;
            setManualText('');
            sendUtterance(txt);
          }}
          className="flex flex-wrap items-center gap-2 border-t border-neutral-200 bg-neutral-50 px-4 py-3 dark:border-neutral-800 dark:bg-neutral-900/50"
        >
          <input
            type="text"
            value={manualText}
            onFocus={() => clearSilenceTimers()}
            onChange={(e) => setManualText(e.target.value)}
            disabled={!isCallActive}
            placeholder={
              isCallActive
                ? 'Type or speak naturally (e.g. "My AC is leaking in Manjalpur tomorrow 11am")'
                : 'Press Call Archana mic above to begin...'
            }
            className="min-w-[200px] flex-1 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-sm text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-950 focus:outline-none disabled:opacity-50 dark:border-neutral-800 dark:bg-black dark:text-neutral-100 dark:focus:border-neutral-400"
          />
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-neutral-200 bg-white px-2.5 py-1.5 text-xs text-neutral-700 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300">
            <input
              type="checkbox"
              checked={simulateLowConf}
              onChange={(e) => setSimulateLowConf(e.target.checked)}
              className="accent-rose-500"
            />
            Noise (&lt;0.6)
          </label>
          <button
            type="submit"
            disabled={!isCallActive || !manualText.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-neutral-950 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-neutral-800 disabled:opacity-40 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
          >
            <Send className="h-3.5 w-3.5" />
            Send
          </button>
        </form>
      </SpotlightCard>

      {/* Right Rail: Extracted Slots + Quick Scenario Runner */}
      <div className="flex flex-col gap-5 lg:col-span-4">
        <SpotlightCard className="p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              STRUCTURED SLOTS
            </span>
            <Sparkles className="h-4 w-4 text-emerald-500" />
          </div>
          <h3 className="mt-1 text-sm font-semibold text-neutral-950 dark:text-neutral-50">
            Live Extracted Entities
          </h3>

          <dl className="mt-4 space-y-2 text-xs">
            {[
              ['Customer', fields.name],
              ['Mobile', fields.phone],
              ['Area', fields.area],
              ['Problem', fields.problem],
              ['Day', fields.dayLabel || fields.day],
              ['Time', fields.timeLabel || fields.time],
            ].map(([label, val]) => (
              <div
                key={String(label)}
                className="flex items-center justify-between rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 dark:border-neutral-800 dark:bg-neutral-900/60"
              >
                <dt className="text-neutral-500 dark:text-neutral-400">{label}</dt>
                <dd className="font-mono font-medium text-neutral-950 dark:text-neutral-100">
                  {val || <span className="font-sans text-neutral-400">Pending</span>}
                </dd>
              </div>
            ))}
          </dl>
        </SpotlightCard>

        <SpotlightCard className="p-5">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
              {mode === 'owner' ? 'OWNER COMMANDS' : 'DEMO SCENARIOS'}
            </span>
            <span className="rounded border border-neutral-200 px-1.5 py-0.5 font-mono text-[10px] text-neutral-500 dark:border-neutral-800">
              1-CLICK
            </span>
          </div>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            Trigger realistic caller or owner turns without a microphone.
          </p>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {(mode === 'owner' ? OWNER_QUICK_PROMPTS : CALLER_QUICK_PROMPTS).map((item) => (
              <button
                key={item.label}
                type="button"
                disabled={!isCallActive}
                onClick={() => sendUtterance(item.text, item.conf)}
                className="rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1.5 text-left text-[11px] font-medium text-neutral-800 transition hover:border-neutral-400 hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:border-neutral-600 dark:hover:bg-neutral-800"
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="mt-4 rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-[11px] text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900/60 dark:text-neutral-400">
            <div className="flex items-center gap-1.5 font-semibold text-neutral-900 dark:text-neutral-100">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              Active Voice &amp; AI Runtime
              {bargeInCount > 0 && (
                <span className="ml-auto rounded border border-neutral-200 px-1.5 py-0.2 font-mono text-[10px] text-neutral-500 dark:border-neutral-800">
                  Barge-ins: {bargeInCount}
                </span>
              )}
            </div>
            <p className="mt-1">
              {runtimeMode === 'static_browser'
                ? 'In-browser Bharat NLU engine (GitHub Pages static demo).'
                : providers.wisprFlowConfigured
                  ? 'Wispr Flow WS STT + Chunked Neural TTS + Groq LLM active.'
                  : providers.sarvamConfigured
                    ? 'Sarvam AI Bharat STT/TTS + Conversational LLM active.'
                    : providers.whisperSttConfigured
                      ? 'Groq Whisper Large V3 Turbo STT + Chunked Indian Neural TTS + Conversational LLM active.'
                      : 'Edge Indian Neural TTS + Debounced Web Speech + Bharat NLU active (Zero-Key).'}
            </p>
          </div>
        </SpotlightCard>
      </div>
    </div>
  );
}
