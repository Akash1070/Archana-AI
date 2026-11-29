const DEFAULT_BACKCHANNEL_PHRASES = new Set([
  'hmm',
  'hm',
  'haan',
  'ha',
  'haa',
  'ok',
  'okay',
  'ji',
  'yes',
  'achha',
  'accha',
  'theek',
  'thik',
  'right',
  'uh',
  'um',
]);

const IMMEDIATE_BARGE_IN_KEYWORDS =
  /\b(stop|wait|ruko|thamb|nahi|nai|no|cancel|galat|change|wrong|owner|hello)\b/i;

export interface InterruptionStats {
  turnId: number;
  bargeInCount: number;
  ignoredBackchannelCount: number;
  agentSpeaking: boolean;
}

/**
 * Coordinates natural conversational turn-taking, accidental backchannel filtering,
 * audio turn invalidation, and real-time voice barge-in during live calls.
 */
export class InterruptionManager {
  private turnId = 0;
  private agentSpeaking = false;
  private bargeInCount = 0;
  private ignoredBackchannelCount = 0;
  private readonly minWordsForInterruption: number;

  constructor(options?: { minWordsForInterruption?: number }) {
    this.minWordsForInterruption = options?.minWordsForInterruption ?? 2;
  }

  beginAgentTurn(): number {
    this.turnId += 1;
    this.agentSpeaking = true;
    return this.turnId;
  }

  endAgentTurn(turnId: number): void {
    if (turnId === this.turnId) {
      this.agentSpeaking = false;
    }
  }

  invalidateCurrentTurn(): number {
    this.turnId += 1;
    this.agentSpeaking = false;
    return this.turnId;
  }

  isActiveTurn(turnId: number): boolean {
    return turnId === this.turnId;
  }

  evaluateTranscript(utterance: string): {
    shouldInterrupt: boolean;
    reason: 'not_speaking' | 'backchannel_ignored' | 'genuine_barge_in';
  } {
    if (!this.agentSpeaking) {
      return { shouldInterrupt: false, reason: 'not_speaking' };
    }

    const cleaned = utterance
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .trim();
    if (!cleaned) {
      return { shouldInterrupt: false, reason: 'backchannel_ignored' };
    }

    const words = cleaned.split(/\s+/).filter(Boolean);
    if (words.length === 1 && DEFAULT_BACKCHANNEL_PHRASES.has(words[0])) {
      this.ignoredBackchannelCount += 1;
      return { shouldInterrupt: false, reason: 'backchannel_ignored' };
    }

    if (
      IMMEDIATE_BARGE_IN_KEYWORDS.test(cleaned) ||
      words.length >= this.minWordsForInterruption
    ) {
      this.bargeInCount += 1;
      this.invalidateCurrentTurn();
      return { shouldInterrupt: true, reason: 'genuine_barge_in' };
    }

    this.ignoredBackchannelCount += 1;
    return { shouldInterrupt: false, reason: 'backchannel_ignored' };
  }

  evaluateSustainedVoice(voicedDurationMs: number): boolean {
    if (!this.agentSpeaking) return false;
    if (voicedDurationMs >= 700) {
      this.bargeInCount += 1;
      this.invalidateCurrentTurn();
      return true;
    }
    return false;
  }

  getStats(): InterruptionStats {
    return {
      turnId: this.turnId,
      bargeInCount: this.bargeInCount,
      ignoredBackchannelCount: this.ignoredBackchannelCount,
      agentSpeaking: this.agentSpeaking,
    };
  }

  reset(): void {
    this.turnId = 0;
    this.agentSpeaking = false;
    this.bargeInCount = 0;
    this.ignoredBackchannelCount = 0;
  }
}

/**
 * Splits a multi-sentence reply into ordered synthesis chunks so audio chunk 1
 * starts playing immediately while subsequent chunks pre-fetch in parallel.
 */
export function splitSentencesForStreaming(text: string): string[] {
  const normalized = text.trim();
  if (!normalized) return [];
  const rawParts = normalized.match(/[^.?!]+[.?!]*/g) || [normalized];
  const merged: string[] = [];

  for (const part of rawParts) {
    const clean = part.trim();
    if (!clean) continue;
    // Merge very short tokens (like "Rs." or "Dr.") cleanly with the previous sentence
    if (merged.length > 0 && clean.split(/\s+/).length <= 2 && merged[merged.length - 1].length < 40) {
      merged[merged.length - 1] = `${merged[merged.length - 1]} ${clean}`;
    } else {
      merged.push(clean);
    }
  }
  return merged.length > 0 ? merged : [normalized];
}
