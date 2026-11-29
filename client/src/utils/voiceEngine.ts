import type { LanguageCode } from '../../../shared/types.js';
import { splitSentencesForStreaming } from '../../../shared/interruptionManager.js';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
  resultIndex: number;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  }
}

let activeAudio: HTMLAudioElement | null = null;
let speakToken = 0;

export function isSpeechRecognitionSupported(): boolean {
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function stopSpeaking(): void {
  speakToken += 1;
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.src = '';
    } catch {
      // ignore
    }
    activeAudio = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

function pickBestBrowserVoice(
  voices: SpeechSynthesisVoice[],
  language: LanguageCode
): SpeechSynthesisVoice | undefined {
  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    const name = v.name.toLowerCase();
    const lang = v.lang.toLowerCase();
    let score = 0;

    if (language === 'gu' && lang.startsWith('gu')) score += 60;
    else if ((language === 'hi' || language === 'mixed') && lang.startsWith('hi')) score += 55;
    else if (language === 'en' && lang === 'en-in') score += 60;
    else if (lang.includes('-in') || lang.endsWith('_in')) score += 40;
    else if (lang.startsWith('en')) score += 15;

    if (name.includes('natural') || name.includes('online')) score += 35;
    if (name.includes('neerja') || name.includes('swara') || name.includes('dhwani')) score += 45;
    if (name.includes('google') && (lang.includes('in') || name.includes('female'))) score += 30;
    if (name.includes('female') || name.includes('heera') || name.includes('raveena')) score += 20;
    if (name.includes('david') || name.includes('mark') || name.includes('prabhat')) score -= 10;
    return score;
  };

  return [...voices].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0];
}

function speakWithBrowserSynthesis(
  text: string,
  language: LanguageCode,
  token: number,
  onStart?: () => void,
  onEnd?: () => void
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onStart?.();
    setTimeout(() => {
      if (token === speakToken) onEnd?.();
    }, 350);
    return;
  }

  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  const voices = window.speechSynthesis.getVoices();
  const best = pickBestBrowserVoice(voices, language);

  if (best) {
    utter.voice = best;
    utter.lang = best.lang;
  } else {
    utter.lang = language === 'gu' ? 'gu-IN' : language === 'en' ? 'en-IN' : 'hi-IN';
  }
  utter.rate = 0.98;
  utter.pitch = 1.03;

  utter.onstart = () => {
    if (token === speakToken) onStart?.();
  };
  utter.onend = () => {
    if (token === speakToken) onEnd?.();
  };
  utter.onerror = () => {
    if (token === speakToken) onEnd?.();
  };

  window.speechSynthesis.speak(utter);
}

/**
 * Streams text as ordered sentence chunks using server-side Neural Indian TTS
 * (playing sentence 1 while pre-fetching subsequent sentences in parallel),
 * automatically falling back to ranked browser voices if offline.
 */
export function speakText(
  text: string,
  language: LanguageCode,
  onStart?: () => void,
  onEnd?: () => void,
  ttsBaseUrlBuilder?: ((chunkText: string) => string) | null
): void {
  stopSpeaking();
  const myToken = speakToken;

  if (!ttsBaseUrlBuilder || typeof Audio === 'undefined') {
    speakWithBrowserSynthesis(text, language, myToken, onStart, onEnd);
    return;
  }

  const chunks = splitSentencesForStreaming(text);
  if (chunks.length === 0) {
    onEnd?.();
    return;
  }

  const prefetchedUrls: Array<Promise<string | null>> = chunks.map(async (chunk) => {
    try {
      const res = await fetch(ttsBaseUrlBuilder(chunk));
      if (!res.ok) return null;
      const blob = await res.blob();
      if (myToken !== speakToken) return null;
      return URL.createObjectURL(blob);
    } catch {
      return null;
    }
  });

  let started = false;
  const playQueue = async () => {
    for (let i = 0; i < prefetchedUrls.length; i++) {
      if (myToken !== speakToken) return;
      const objUrl = await prefetchedUrls[i];
      if (myToken !== speakToken) {
        if (objUrl) URL.revokeObjectURL(objUrl);
        return;
      }

      if (!objUrl) {
        // Fallback to browser synthesis for remaining sentences cleanly
        const remaining = chunks.slice(i).join(' ');
        speakWithBrowserSynthesis(
          remaining,
          language,
          myToken,
          started ? undefined : onStart,
          onEnd
        );
        return;
      }

      await new Promise<void>((resolve) => {
        const audio = new Audio(objUrl);
        activeAudio = audio;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          URL.revokeObjectURL(objUrl);
          if (activeAudio === audio) activeAudio = null;
          resolve();
        };
        audio.onplay = () => {
          if (myToken === speakToken && !started) {
            started = true;
            onStart?.();
          }
        };
        audio.onended = finish;
        audio.onerror = finish;
        audio.play().catch(finish);
      });
    }

    if (myToken === speakToken) {
      onEnd?.();
    }
  };

  void playQueue();
}

export interface VadRecorderHandle {
  stop: () => void;
  flushNow: () => void;
  setPaused: (paused: boolean) => void;
}

/**
 * Continuous microphone recorder with real-time Voice Activity Detection (VAD)
 * for Groq Whisper / server STT. Automatically detects natural pauses in speech
 * and captures crisp audio without cutting off callers mid-sentence.
 */
export async function startVadRecorder(params: {
  onLevel: (level: number) => void;
  onSpeakingDetected?: () => void;
  onAudioCaptured: (blob: Blob) => void;
  onError: (message: string) => void;
}): Promise<VadRecorderHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });

  const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : MediaRecorder.isTypeSupported('audio/webm')
      ? 'audio/webm'
      : '';

  const ctx = new AudioContext();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);

  const dataArray = new Uint8Array(analyser.fftSize);
  let recorder: MediaRecorder | null = null;
  let chunks: BlobPart[] = [];
  let isSpeaking = false;
  let speechStartTs = 0;
  let lastVoiceTs = 0;
  let paused = false;
  let destroyed = false;
  let rafId = 0;

  const startNewSegment = () => {
    if (destroyed) return;
    chunks = [];
    recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onstop = () => {
      const hadSpeech = isSpeaking;
      const duration = hadSpeech ? Date.now() - speechStartTs : 0;
      isSpeaking = false;
      speechStartTs = 0;
      const recorded = chunks;
      chunks = [];
      if (!destroyed && !paused && hadSpeech && duration >= 320 && recorded.length > 0) {
        const blob = new Blob(recorded, { type: mimeType || 'audio/webm' });
        params.onAudioCaptured(blob);
      }
      if (!destroyed && !paused) {
        startNewSegment();
      }
    };
    recorder.start(200);
  };

  startNewSegment();

  const monitor = () => {
    if (destroyed) return;
    analyser.getByteTimeDomainData(dataArray);
    let sumSq = 0;
    for (let i = 0; i < dataArray.length; i++) {
      const v = (dataArray[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / dataArray.length);
    const visualLevel = Math.min(1, rms * 10);
    params.onLevel(paused ? 0 : visualLevel);

    const now = Date.now();
    if (!paused) {
      if (rms > 0.012) {
        if (!isSpeaking) {
          isSpeaking = true;
          speechStartTs = now;
          params.onSpeakingDetected?.();
        }
        lastVoiceTs = now;
      } else if (isSpeaking && now - lastVoiceTs > 1100) {
        if (recorder && recorder.state === 'recording') {
          recorder.stop();
        }
      } else if (isSpeaking && now - speechStartTs > 15000) {
        if (recorder && recorder.state === 'recording') {
          recorder.stop();
        }
      }
    }

    rafId = requestAnimationFrame(monitor);
  };
  rafId = requestAnimationFrame(monitor);

  return {
    setPaused: (nextPaused: boolean) => {
      paused = nextPaused;
      if (paused) {
        isSpeaking = false;
        if (recorder && recorder.state === 'recording') {
          try {
            recorder.stop();
          } catch {
            // ignore
          }
        }
      } else if (!destroyed && (!recorder || recorder.state === 'inactive')) {
        startNewSegment();
      }
    },
    flushNow: () => {
      if (!destroyed && recorder && recorder.state === 'recording') {
        isSpeaking = true;
        speechStartTs = speechStartTs || Date.now() - 500;
        recorder.stop();
      }
    },
    stop: () => {
      destroyed = true;
      cancelAnimationFrame(rafId);
      if (recorder && recorder.state === 'recording') {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
      stream.getTracks().forEach((t) => t.stop());
      ctx.close().catch(() => { });
    },
  };
}

export interface ContinuousRecognizerHandle {
  start: () => void;
  stop: () => void;
  setPaused: (paused: boolean) => void;
  setLanguage: (lang: string) => void;
}

/**
 * Continuous debounced Web Speech API recognizer for Zero-Key / Static Browser fallback.
 * Buffers breath pauses up to 1.15s before committing so callers aren't cut off mid-sentence.
 */
export function createContinuousRecognizer(params: {
  lang?: string;
  onInterim?: (text: string) => void;
  onFinal: (text: string, confidence: number) => void;
  onError: (err: string) => void;
}): ContinuousRecognizerHandle | null {
  const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Ctor) return null;

  let currentLang = params.lang || 'hi-IN';
  let active = false;
  let paused = false;
  let rec: SpeechRecognitionLike | null = null;
  let committedBuffer: string[] = [];
  let confScores: number[] = [];
  let debounceTimer: number | null = null;

  const flushBuffer = () => {
    if (debounceTimer) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    const text = committedBuffer.join(' ').trim();
    const avgConf =
      confScores.length > 0
        ? confScores.reduce((a, b) => a + b, 0) / confScores.length
        : 0.9;
    committedBuffer = [];
    confScores = [];
    if (text) {
      params.onFinal(text, Number(avgConf.toFixed(2)));
    }
  };

  const spawn = () => {
    if (!active || paused) return;
    const instance = new Ctor();
    instance.lang = currentLang;
    instance.continuous = true;
    instance.interimResults = true;

    instance.onresult = (ev) => {
      if (paused) return;
      let interim = '';
      let gotFinal = false;
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const txt = (res[0]?.transcript || '').trim();
        const conf = res[0]?.confidence || 0.9;
        if (!txt) continue;
        if (res.isFinal) {
          committedBuffer.push(txt);
          confScores.push(conf > 0 ? conf : 0.9);
          gotFinal = true;
        } else {
          interim += (interim ? ' ' : '') + txt;
        }
      }

      const combinedPreview = [...committedBuffer, interim].filter(Boolean).join(' ').trim();
      if (combinedPreview) {
        params.onInterim?.(combinedPreview);
      }

      if (debounceTimer) window.clearTimeout(debounceTimer);
      if (gotFinal && !interim) {
        debounceTimer = window.setTimeout(flushBuffer, 950);
      } else if (combinedPreview) {
        debounceTimer = window.setTimeout(flushBuffer, 1600);
      }
    };

    instance.onerror = (ev) => {
      if (ev.error === 'no-speech' || ev.error === 'aborted') return;
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        active = false;
        params.onError('Microphone permission denied. Please allow mic access or use text input.');
        return;
      }
      if (ev.error === 'network') {
        active = false;
        params.onError(
          'Browser Web Speech blocked ("network" error in this browser). Open http://localhost:3000 for built-in Whisper Voice STT, use Google Chrome, or type below.'
        );
        return;
      }
      params.onError(ev.error || 'speech_error');
    };

    instance.onend = () => {
      if (active && !paused) {
        setTimeout(spawn, 150);
      }
    };

    rec = instance;
    try {
      instance.start();
    } catch {
      // ignore already-started race
    }
  };

  return {
    start: () => {
      active = true;
      paused = false;
      spawn();
    },
    stop: () => {
      active = false;
      if (debounceTimer) window.clearTimeout(debounceTimer);
      committedBuffer = [];
      confScores = [];
      if (rec) {
        try {
          rec.abort();
        } catch {
          // ignore
        }
        rec = null;
      }
    },
    setPaused: (nextPaused: boolean) => {
      paused = nextPaused;
      if (paused) {
        if (debounceTimer) window.clearTimeout(debounceTimer);
        committedBuffer = [];
        confScores = [];
        if (rec) {
          try {
            rec.abort();
          } catch {
            // ignore
          }
          rec = null;
        }
      } else if (active && !rec) {
        spawn();
      }
    },
    setLanguage: (newLang: string) => {
      currentLang = newLang;
      if (active && !paused) {
        if (rec) {
          try {
            rec.abort();
          } catch {
            // ignore
          }
          rec = null;
        }
        spawn();
      }
    },
  };
}

/**
 * Encodes Float32 PCM audio into 16kHz mono 16-bit WAV base64 for Wispr Flow WS API.
 */
export function encodeWavBase64(samples: Float32Array, inputSampleRate: number): string {
  const targetRate = 16000;
  const ratio = inputSampleRate / targetRate;
  const newLength = Math.max(1, Math.floor(samples.length / ratio));
  const resampled = new Int16Array(newLength);

  for (let i = 0; i < newLength; i++) {
    const idx = Math.min(samples.length - 1, Math.floor(i * ratio));
    const s = Math.max(-1, Math.min(1, samples[idx]));
    resampled[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }

  const buffer = new ArrayBuffer(44 + resampled.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + resampled.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, resampled.length * 2, true);

  let offset = 44;
  for (let i = 0; i < resampled.length; i++) {
    view.setInt16(offset, resampled[i], true);
    offset += 2;
  }

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}
