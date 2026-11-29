import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Mic,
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
import { archanaClient } from '../utils/apiClient.js';
import {
  createBrowserRecognizer,
  encodeWavBase64,
  isSpeechRecognitionSupported,
  speakText,
  stopSpeaking,
} from '../utils/voiceEngine.js';
import { BadgeShimmer, BorderBeam, SpotlightCard } from './ui/Primitives.js';

interface CallScreenProps {
  business: BusinessProfile;
  providers: ProviderStatus;
  runtimeMode: 'server' | 'static_browser';
  onCallFinished?: () => void;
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
  const [speechLang, setSpeechLang] = useState<'hi-IN' | 'gu-IN' | 'en-IN'>('hi-IN');
  const [micActive, setMicActive] = useState(false);
  const [silenceTimersEnabled, setSilenceTimersEnabled] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [outcomeBanner, setOutcomeBanner] = useState<string | null>(null);

  const recognizerRef = useRef<ReturnType<typeof createBrowserRecognizer>>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const silenceWarnTimerRef = useRef<number | null>(null);
  const silenceEndTimerRef = useRef<number | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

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
    silenceWarnTimerRef.current = window.setTimeout(async () => {
      try {
        const data = await archanaClient.handleSilence(activeCallId, 'warn');
        handleTurnResult(data);
      } catch {
        // ignore
      }
    }, 5000);

    silenceEndTimerRef.current = window.setTimeout(async () => {
      try {
        const data = await archanaClient.handleSilence(activeCallId, 'timeout');
        handleTurnResult(data);
      } catch {
        // ignore
      }
    }, 15000);
  }

  function cleanupAudio() {
    if (recognizerRef.current) {
      try {
        recognizerRef.current.abort();
      } catch {
        // ignore
      }
      recognizerRef.current = null;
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
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setMicActive(false);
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

    if (ttsEnabled) {
      setStatus(data.status === 'handing_off' ? 'handing_off' : 'speaking');
      speakText(
        data.reply,
        data.replyLanguage,
        () => {},
        () => {
          setStatus(
            data.ended ? (data.status === 'handing_off' ? 'handing_off' : 'ended') : 'listening'
          );
          if (!data.ended) armSilenceTimers(data.callId);
        }
      );
    } else {
      setStatus(data.ended ? data.status : 'listening');
      if (!data.ended) armSilenceTimers(data.callId);
    }
  }

  async function startCall(targetMode: 'caller' | 'owner' = mode) {
    setErrorMsg(null);
    setOutcomeBanner(null);
    stopSpeaking();
    cleanupAudio();
    clearSilenceTimers();
    setMode(targetMode);
    setStatus('thinking');

    try {
      const data = await archanaClient.startCall(targetMode);
      setCallId(data.callId);
      setFields({});
      handleTurnResult(data);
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

  async function sendUtterance(text: string, overrideConf?: number) {
    if (!callId || !text.trim() || status === 'ended') return;
    stopSpeaking();
    clearSilenceTimers();
    setInterimText('');
    setStatus('thinking');

    const confidence =
      overrideConf !== undefined ? overrideConf : simulateLowConf ? 0.45 : 0.94;

    try {
      const data = await archanaClient.sendTurn(callId, text.trim(), confidence);
      handleTurnResult(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Turn failed');
      setStatus('listening');
    }
  }

  async function toggleMic() {
    if (!callId || status === 'idle' || status === 'ended') {
      await startCall(mode);
      return;
    }

    if (status === 'speaking') {
      stopSpeaking();
      setStatus('listening');
    }

    if (micActive) {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'commit' }));
      }
      cleanupAudio();
      return;
    }

    clearSilenceTimers();
    setErrorMsg(null);

    if (runtimeMode === 'server' && providers.wisprFlowConfigured) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
        const ws = new WebSocket(`${proto}://${window.location.host}/ws/call`);
        wsRef.current = ws;

        ws.onopen = () => {
          ws.send(JSON.stringify({ type: 'start_stream', callId }));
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
          setStatus('listening');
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
        // Fallback to browser Web Speech API
      }
    }

    if (!isSpeechRecognitionSupported()) {
      setErrorMsg(
        'Browser SpeechRecognition unavailable in this browser. Use the quick voice turns or text input below.'
      );
      return;
    }

    const rec = createBrowserRecognizer({
      lang: speechLang,
      onInterim: (t) => setInterimText(t),
      onFinal: (text, conf) => {
        setMicActive(false);
        setInterimText('');
        sendUtterance(text, simulateLowConf ? 0.45 : conf);
      },
      onError: (err) => {
        setMicActive(false);
        if (err !== 'no-speech' && err !== 'aborted') {
          setErrorMsg(`Mic notice: ${err}. You can also type or use quick scenarios.`);
        }
      },
      onEnd: () => setMicActive(false),
    });

    if (rec) {
      recognizerRef.current = rec;
      rec.start();
      setMicActive(true);
      setStatus('listening');
    }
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
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold tracking-tight text-neutral-950 dark:text-neutral-50">
                {business.name}
              </span>
              <span className="rounded border border-neutral-200 bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400">
                {business.city}
              </span>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {mode === 'owner'
                ? 'Owner Voice Mode — modify schedule, holidays & services by voice'
                : 'Live Voice Receptionist — Gujarati, Hindi, Hinglish & English'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-neutral-200 bg-neutral-100 p-0.5 text-xs dark:border-neutral-800 dark:bg-neutral-900">
              <button
                type="button"
                onClick={() => startCall('caller')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
                  mode === 'caller'
                    ? 'bg-neutral-950 text-white dark:bg-white dark:text-black'
                    : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100'
                }`}
              >
                <PhoneCall className="h-3.5 w-3.5" />
                Caller
              </button>
              <button
                type="button"
                onClick={() => startCall('owner')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${
                  mode === 'owner'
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
                className={`h-1.5 w-1.5 rounded-full ${
                  status === 'listening'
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
              className={`flex h-14 w-14 items-center justify-center rounded-full border transition active:scale-95 ${
                micActive
                  ? 'border-emerald-500 bg-emerald-500 text-black shadow-[0_0_24px_rgba(16,185,129,0.45)]'
                  : 'border-neutral-950 bg-neutral-950 text-white hover:bg-neutral-800 dark:border-white dark:bg-white dark:text-black dark:hover:bg-neutral-200'
              }`}
            >
              <Mic className={`h-6 w-6 ${micActive ? 'animate-pulse' : ''}`} />
            </button>

            <div>
              <div className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                {!isCallActive
                  ? mode === 'owner'
                    ? 'Call Archana (Owner Mode)'
                    : 'Call Archana'
                  : status === 'speaking'
                    ? 'Speaking — tap mic anytime to barge-in'
                    : micActive
                      ? 'Listening in Gujarati / Hindi / English...'
                      : 'Tap mic to speak or pick a quick test turn'}
              </div>

              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
                <select
                  aria-label="Speech recognition language"
                  value={speechLang}
                  onChange={(e) => setSpeechLang(e.target.value as 'hi-IN' | 'gu-IN' | 'en-IN')}
                  className="rounded-md border border-neutral-200 bg-white px-2 py-0.5 font-mono text-[11px] text-neutral-800 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200"
                >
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
                      <Volume2 className="h-3 w-3 text-emerald-500" /> Voice On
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
                  5s/15s Watch
                </label>
              </div>
            </div>
          </div>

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
                Greets in Gujarati, switches to Hindi/English automatically, verifies slots against{' '}
                {business.name}, and alerts the owner across WhatsApp, Telegram &amp; Email.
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
                  className={`max-w-[84%] rounded-xl border px-3.5 py-2.5 text-sm ${
                    isArchana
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
                {interimText}...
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
                ? 'Type simulated caller voice turn (e.g. "Mera AC cooling nahi kar raha...")'
                : 'Start call to speak or type...'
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
              Active Speech Runtime
            </div>
            <p className="mt-1">
              {runtimeMode === 'static_browser'
                ? 'Running in-browser Bharat NLU engine (GitHub Pages static demo).'
                : providers.wisprFlowConfigured
                  ? 'Wispr Flow 16kHz WebSocket Streaming STT + Dictionary active.'
                  : 'Wispr Flow key not set — Browser Web Speech + Zero-Key Bharat NLU active.'}
            </p>
          </div>
        </SpotlightCard>
      </div>
    </div>
  );
}
