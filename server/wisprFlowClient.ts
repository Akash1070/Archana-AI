import WebSocket from 'ws';
import type { BusinessProfile } from '../shared/types.js';
import { config } from './config.js';

export interface WisprSessionHandle {
  isLive: boolean;
  sendAudioChunk: (base64Pcm16k: string) => void;
  commit: () => void;
  close: () => void;
}

/**
 * Connects to Wispr Flow Voice Interface WebSocket API when WISPR_FLOW_API_KEY is set.
 * Injects business-specific dictionary terms (areas & services) for higher accuracy on Indian names.
 */
export function createWisprFlowSession(params: {
  business: BusinessProfile;
  onPartial?: (text: string) => void;
  onFinal: (text: string, confidence: number) => void;
  onError: (message: string) => void;
}): WisprSessionHandle {
  const { business, onPartial, onFinal, onError } = params;

  if (!config.wisprFlowApiKey) {
    return {
      isLive: false,
      sendAudioChunk: () => {},
      commit: () => {},
      close: () => {},
    };
  }

  const wsUrl = `${config.wisprFlowWsUrl}?api_key=${encodeURIComponent(
    `Bearer ${config.wisprFlowApiKey}`
  )}`;
  const upstream = new WebSocket(wsUrl);
  let packetPos = 0;
  let opened = false;
  const pendingChunks: string[] = [];

  const dictionaryWords = Array.from(
    new Set([
      business.name,
      business.city,
      ...business.serviceAreas,
      ...business.services,
      'Archana',
      'AC',
      'Manjalpur',
      'Alkapuri',
      'Gotri',
    ])
  );

  upstream.on('open', () => {
    opened = true;
    upstream.send(
      JSON.stringify({
        type: 'auth',
        access_token: config.wisprFlowApiKey,
        language: ['gu', 'hi', 'en'],
        context: {
          app: {
            name: 'Archana AI Receptionist',
            type: 'ai',
          },
          dictionary_context: dictionaryWords,
          textbox_contents: {
            before_text: `${business.name} (${business.city}) — areas: ${business.serviceAreas.join(', ')}`,
            selected_text: '',
            after_text: '',
          },
        },
      })
    );

    while (pendingChunks.length > 0) {
      const chunk = pendingChunks.shift();
      if (chunk) sendPacket(chunk);
    }
  });

  function sendPacket(base64Pcm16k: string) {
    upstream.send(
      JSON.stringify({
        type: 'append',
        position: packetPos++,
        audio_packets: {
          packets: [base64Pcm16k],
          volumes: [1.0],
          packet_duration: 0.25,
          audio_encoding: 'wav',
          byte_encoding: 'base64',
        },
      })
    );
  }

  upstream.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as {
        status?: string;
        text?: string;
        body?: { text?: string; confidence?: number };
        error?: string;
      };
      const text = msg.text || msg.body?.text || '';
      if (msg.status === 'partial' && text) {
        onPartial?.(text);
      } else if ((msg.status === 'formatted' || msg.status === 'final') && text) {
        onFinal(text, msg.body?.confidence ?? 0.93);
      } else if (msg.error) {
        onError(msg.error);
      }
    } catch {
      // Ignore non-JSON control frames
    }
  });

  upstream.on('error', (err) => {
    onError(err.message || 'Wispr Flow WebSocket error');
  });

  return {
    isLive: true,
    sendAudioChunk: (base64Pcm16k: string) => {
      if (!opened) {
        pendingChunks.push(base64Pcm16k);
        return;
      }
      if (upstream.readyState === WebSocket.OPEN) {
        sendPacket(base64Pcm16k);
      }
    },
    commit: () => {
      if (upstream.readyState === WebSocket.OPEN) {
        upstream.send(
          JSON.stringify({
            type: 'commit',
            total_packets: packetPos,
          })
        );
      }
    },
    close: () => {
      if (
        upstream.readyState === WebSocket.OPEN ||
        upstream.readyState === WebSocket.CONNECTING
      ) {
        upstream.close();
      }
    },
  };
}
