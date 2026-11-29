import type {
  BookingRecord,
  BusinessProfile,
  CallLogRecord,
  CallStatus,
  ExtractedFields,
  LanguageCode,
  OwnerNotification,
  TranscriptTurn,
} from './types.js';
import {
  extractCallerNlu,
  formatTime12h,
  parseOwnerCommand,
  type CallerNluResult,
  type OwnerMutation,
} from './nluCore.js';
import { fuzzyMatchFromText } from './fuzzyMatch.js';
import type { StorePort } from './seed.js';
import {
  applyOwnerMutation,
  createBookingRecord,
  findNearestAvailableSlots,
  formatDayShort,
  isSlotBookable,
  type SlotCandidate,
} from './toolsCore.js';

export type NotificationDispatcher = (params: {
  store: StorePort;
  business: BusinessProfile;
  callId: string;
  booking: BookingRecord;
  reason?: string;
  onEvent?: (event: string, data: unknown) => void;
}) => Promise<OwnerNotification>;

export type LangPreference = 'auto' | 'gu' | 'hi' | 'en';

export interface LlmEnhancerResult extends Partial<CallerNluResult> {
  area?: string;
  conversationalReply?: string;
}

export type LlmEnhancer = (params: {
  text: string;
  business: BusinessProfile;
  now?: Date;
  expectedField?: ActiveCallSession['expectedField'];
  dominantLang?: 'gu' | 'hi' | 'en';
  sessionFields?: ExtractedFields;
  recentTurns?: TranscriptTurn[];
}) => Promise<LlmEnhancerResult | null>;

export interface ActiveCallSession {
  callId: string;
  mode: 'caller' | 'owner';
  status: CallStatus;
  dominantLang: 'gu' | 'hi' | 'en';
  languagePreference: LangPreference;
  expectedField:
  | 'name'
  | 'phone'
  | 'problem'
  | 'area'
  | 'day'
  | 'time'
  | 'confirm'
  | 'confirm_area'
  | 'confirm_out_of_area'
  | 'choose_slot'
  | 'which_field'
  | 'owner_command'
  | 'owner_confirm'
  | null;
  fields: ExtractedFields;
  pendingAreaCandidate?: string;
  offeredSlots?: SlotCandidate[];
  pendingOwnerMutation?: OwnerMutation;
  lowConfidenceStrikes: number;
  transcript: TranscriptTurn[];
  detectedLanguages: Set<LanguageCode>;
  confidenceScores: number[];
  startedAt: string;
  nowOverride?: Date;
}

export interface TurnResponse {
  callId: string;
  reply: string;
  replyLanguage: LanguageCode;
  status: CallStatus;
  ended: boolean;
  extractedFields: ExtractedFields;
  outcome?: CallLogRecord['outcome'];
  needsAttention: boolean;
  latencyMs: number;
  callLog: CallLogRecord;
}

export class DialogueCore {
  private sessions = new Map<string, ActiveCallSession>();

  constructor(
    private store: StorePort,
    private dispatchNotification: NotificationDispatcher,
    private llmEnhancer?: LlmEnhancer,
    private onEvent?: (event: string, data: unknown) => void
  ) { }

  startCall(
    mode: 'caller' | 'owner' = 'caller',
    nowOverride?: Date,
    preferredLang: LangPreference = 'auto'
  ): TurnResponse {
    const business = this.store.getBusiness();
    const callId = `call-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = (nowOverride || new Date()).toISOString();
    const initialLang: 'gu' | 'hi' | 'en' =
      preferredLang === 'auto' ? 'gu' : preferredLang;

    const greeting =
      mode === 'caller'
        ? this.pickReply(initialLang, {
          gu: `Namaste, ${business.name}. Hu Archana, emna assistant. Tamne shu madad joiye?`,
          hi: `Namaste, ${business.name}. Main Archana bol rahi hoon, bataiye kaise madad kar sakti hoon?`,
          en: `Hello, ${business.name}. This is Archana, how can I help you today?`,
        })
        : this.pickReply(initialLang, {
          gu: `Namaste Owner ji. Hu Archana. ${business.name} ma shu badlav karvo chhe?`,
          hi: `Namaste Owner ji. Main Archana. ${business.name} mein kya update karna hai?`,
          en: `Hello Owner. This is Archana. What would you like to update for ${business.name}?`,
        });

    const session: ActiveCallSession = {
      callId,
      mode,
      status: 'speaking',
      dominantLang: initialLang,
      languagePreference: preferredLang,
      expectedField: mode === 'caller' ? 'problem' : 'owner_command',
      fields: {},
      lowConfidenceStrikes: 0,
      transcript: [
        {
          id: `turn-${Date.now()}-0`,
          speaker: 'archana',
          text: greeting,
          language: initialLang,
          confidence: 1,
          timestamp: nowIso,
          latencyMs: 5,
        },
      ],
      detectedLanguages: new Set<LanguageCode>([initialLang]),
      confidenceScores: [],
      startedAt: nowIso,
      nowOverride,
    };

    this.sessions.set(callId, session);
    const callLog = this.persistSession(session, 'in_progress', false);

    return {
      callId,
      reply: greeting,
      replyLanguage: initialLang,
      status: 'listening',
      ended: false,
      extractedFields: {},
      needsAttention: false,
      latencyMs: 5,
      callLog,
    };
  }

  getSession(callId: string): ActiveCallSession | undefined {
    return this.sessions.get(callId);
  }

  setLanguagePreference(callId: string, preferredLang: LangPreference): { dominantLang: 'gu' | 'hi' | 'en' } | null {
    const session = this.sessions.get(callId);
    if (!session) return null;
    session.languagePreference = preferredLang;
    if (preferredLang !== 'auto') {
      session.dominantLang = preferredLang;
    }
    return { dominantLang: session.dominantLang };
  }

  async processTurn(params: {
    callId: string;
    text: string;
    confidence?: number;
    preferredLang?: LangPreference;
  }): Promise<TurnResponse> {
    const t0 = Date.now();
    const session = this.sessions.get(params.callId);
    if (!session) throw new Error(`Call session ${params.callId} not found`);

    if (params.preferredLang) {
      session.languagePreference = params.preferredLang;
    }

    const confidence = params.confidence ?? 0.92;
    const now = session.nowOverride || new Date();
    const business = this.store.getBusiness();

    if (session.mode === 'owner') {
      return this.processOwnerTurn(session, params.text, confidence, t0, now);
    }

    const nlu = extractCallerNlu({
      text: params.text,
      business,
      expectedField:
        session.expectedField === 'owner_command' ||
          session.expectedField === 'owner_confirm' ||
          session.expectedField === 'confirm_out_of_area' ||
          session.expectedField === 'which_field'
          ? null
          : session.expectedField,
      now,
    });

    if (this.llmEnhancer) {
      const llmBoost = await this.llmEnhancer({
        text: params.text,
        business,
        now,
        expectedField: session.expectedField,
        dominantLang:
          session.languagePreference !== 'auto'
            ? session.languagePreference
            : session.dominantLang,
        sessionFields: session.fields,
        recentTurns: session.transcript.slice(-6),
      });
      if (llmBoost) {
        if (llmBoost.name && !nlu.name) nlu.name = llmBoost.name;
        if (llmBoost.phone && !nlu.phone) nlu.phone = llmBoost.phone;
        if (llmBoost.problem && !nlu.problem) nlu.problem = llmBoost.problem;
        if (llmBoost.day && !nlu.day) nlu.day = llmBoost.day;
        if (llmBoost.time && !nlu.time) nlu.time = llmBoost.time;
        if (llmBoost.affirmation && !nlu.affirmation) nlu.affirmation = llmBoost.affirmation;
        if (llmBoost.handoffReason && !nlu.handoffReason) nlu.handoffReason = llmBoost.handoffReason;
        if (llmBoost.area && !nlu.areaMatch?.matched) {
          const areaFm = fuzzyMatchFromText(llmBoost.area, business.serviceAreas);
          if (areaFm.matched) {
            nlu.areaMatch = areaFm;
            nlu.outOfAreaMention = undefined;
          } else {
            nlu.outOfAreaMention = llmBoost.area;
          }
        }
        if (llmBoost.conversationalReply) {
          nlu.conversationalReply = llmBoost.conversationalReply;
        }
      }
    }

    const isPureNumeric = /^[\d\s+\-]+$/.test(params.text.trim());
    const alphaWordCount = params.text
      .trim()
      .split(/\s+/)
      .filter((w) => /[a-zA-Z]/.test(w)).length;

    if (session.languagePreference !== 'auto') {
      session.dominantLang = session.languagePreference;
    } else if (!isPureNumeric) {
      if (nlu.dominantIndianLang === 'gu' || nlu.dominantIndianLang === 'hi') {
        session.dominantLang = nlu.dominantIndianLang;
      } else if (nlu.dominantIndianLang === 'en' && (nlu.language === 'en' && alphaWordCount >= 2 || session.dominantLang === 'en')) {
        session.dominantLang = 'en';
      }
    }
    session.detectedLanguages.add(nlu.language);
    session.confidenceScores.push(confidence);

    session.transcript.push({
      id: `turn-${Date.now()}-${session.transcript.length}`,
      speaker: 'caller',
      text: params.text,
      language: nlu.language,
      confidence,
      timestamp: new Date().toISOString(),
    });

    if (confidence < 0.6) {
      session.lowConfidenceStrikes += 1;
      if (session.lowConfidenceStrikes >= 2) {
        return this.finalizeAsCallback(
          session,
          'callback',
          true,
          'Low STT confidence twice due to noise',
          this.pickReply(session.dominantLang, {
            gu: 'Maaf karjo, awaaz saaf nathi. Owner tamne jaldi callback karse.',
            hi: 'Maaf kijiyega, awaaz saaf nahi aa rahi. Owner aapko jaldi callback karenge.',
            en: 'Sorry, the audio is unclear. The owner will call you back shortly.',
          }),
          t0
        );
      }
      return this.replyContinue(
        session,
        'Awaaz thodi saaf nahi aa rahi, kripya dobara boliye.',
        'hi',
        false,
        t0
      );
    }
    session.lowConfidenceStrikes = 0;

    if (nlu.handoffReason) {
      return this.finalizeAsCallback(
        session,
        'forwarded',
        true,
        nlu.handoffReason,
        'Main aapko owner se connect karti hoon.',
        t0,
        'handing_off'
      );
    }

    if (session.expectedField === 'confirm_area' && session.pendingAreaCandidate) {
      if (nlu.affirmation === 'yes') {
        session.fields.area = session.pendingAreaCandidate;
        session.fields.areaConfidence = 0.85;
        session.pendingAreaCandidate = undefined;
      } else if (nlu.affirmation === 'no') {
        session.pendingAreaCandidate = undefined;
        session.fields.area = undefined;
        session.expectedField = 'area';
        return this.replyContinue(
          session,
          this.askMissingFieldPrompt('area', session.dominantLang),
          session.dominantLang,
          false,
          t0
        );
      }
    }

    if (session.expectedField === 'confirm_out_of_area') {
      if (nlu.affirmation === 'yes') {
        return this.finalizeAsCallback(
          session,
          'callback',
          true,
          `Requested outside service area (${session.fields.area || 'other'})`,
          this.pickReply(session.dominantLang, {
            gu: 'Dhanyavaad. Owner tamne callback karse.',
            hi: 'Dhanyavaad. Owner aapko jaldi callback karenge.',
            en: 'Thank you. The owner will call you back.',
          }),
          t0
        );
      } else if (nlu.affirmation === 'no') {
        return this.finalizeCloseWithoutBooking(
          session,
          this.pickReply(session.dominantLang, {
            gu: 'Koi vaat nahi, dhanyavaad.',
            hi: 'Koi baat nahi, call karne ke liye dhanyavaad.',
            en: 'No problem, thank you for calling.',
          }),
          t0
        );
      }
    }

    if (session.expectedField === 'choose_slot' && session.offeredSlots?.length) {
      const chosen = this.matchChosenSlot(params.text, session.offeredSlots, nlu);
      if (chosen) {
        session.fields.day = chosen.day;
        session.fields.dayLabel = formatDayShort(chosen.day, now);
        session.fields.time = chosen.time;
        session.fields.timeLabel = formatTime12h(chosen.time);
        session.offeredSlots = undefined;
      }
    }

    if (session.expectedField === 'confirm') {
      if (nlu.affirmation === 'yes') {
        return this.finalizeBooked(session, t0);
      }
      if (nlu.affirmation === 'no') {
        const updatedInline = this.applyExtractedUpdates(session, nlu, now, true);
        if (updatedInline) return await this.advanceFlow(session, t0, now);
        if (nlu.correctionField) {
          session.expectedField = nlu.correctionField;
          return this.replyContinue(
            session,
            this.askMissingFieldPrompt(nlu.correctionField, session.dominantLang),
            session.dominantLang,
            false,
            t0
          );
        }
        session.expectedField = 'which_field';
        return this.replyContinue(
          session,
          this.pickReply(session.dominantLang, {
            gu: 'Shu badalvu chhe: naam, time, area ke problem?',
            hi: 'Kya badalna hai: naam, time, area ya problem?',
            en: 'What should I change: name, time, area, or problem?',
          }),
          session.dominantLang,
          false,
          t0
        );
      }
    }

    if (session.expectedField === 'which_field' && nlu.correctionField) {
      const updatedInline = this.applyExtractedUpdates(session, nlu, now, true);
      if (!updatedInline) {
        session.expectedField = nlu.correctionField;
        return this.replyContinue(
          session,
          this.askMissingFieldPrompt(nlu.correctionField, session.dominantLang),
          session.dominantLang,
          false,
          t0
        );
      }
    }

    if (!session.fields.area && nlu.outOfAreaMention && !nlu.areaMatch) {
      session.fields.area = nlu.outOfAreaMention;
      session.fields.areaConfidence = 0;
      session.expectedField = 'confirm_out_of_area';
      const areasList = business.serviceAreas.join(', ');
      return this.replyContinue(
        session,
        this.pickReply(session.dominantLang, {
          gu: `Ame ${areasList} ma service aapiye chhiye. Owner callback kare?`,
          hi: `Hum sirf ${areasList} mein service dete hain. Owner callback karein?`,
          en: `We serve ${areasList} only. Should owner call back?`,
        }),
        session.dominantLang,
        false,
        t0
      );
    }

    const didUpdateField = this.applyExtractedUpdates(
      session,
      nlu,
      now,
      session.expectedField !== 'confirm'
    );

    if (nlu.areaMatch && nlu.areaMatch.needsConfirmation && nlu.areaMatch.matched) {
      session.pendingAreaCandidate = nlu.areaMatch.matched;
      session.fields.area = undefined;
      session.expectedField = 'confirm_area';
      const spelled = nlu.areaMatch.matched.toUpperCase().split('').join('-');
      return this.replyContinue(
        session,
        this.pickReply(session.dominantLang, {
          gu: `Tamaro area ${nlu.areaMatch.matched} chhe? ${spelled}. Sahi chhe?`,
          hi: `Kya aapka area ${nlu.areaMatch.matched} hai? ${spelled}. Sahi hai?`,
          en: `Is your area ${nlu.areaMatch.matched}? ${spelled}. Correct?`,
        }),
        session.dominantLang,
        false,
        t0
      );
    }

    return await this.advanceFlow(
      session,
      t0,
      now,
      nlu.conversationalReply,
      didUpdateField
    );
  }

  private applyExtractedUpdates(
    session: ActiveCallSession,
    nlu: CallerNluResult,
    now: Date,
    allowOverwrite: boolean
  ): boolean {
    let changed = false;
    if (nlu.problem && (allowOverwrite || !session.fields.problem) && session.fields.problem !== nlu.problem) {
      session.fields.problem = nlu.problem;
      changed = true;
    }
    if (
      nlu.areaMatch?.matched &&
      !nlu.areaMatch.needsConfirmation &&
      (allowOverwrite || !session.fields.area) &&
      session.fields.area !== nlu.areaMatch.matched
    ) {
      session.fields.area = nlu.areaMatch.matched;
      session.fields.areaConfidence = nlu.areaMatch.score;
      changed = true;
    }
    if (nlu.day && (allowOverwrite || !session.fields.day) && session.fields.day !== nlu.day) {
      session.fields.day = nlu.day;
      session.fields.dayLabel = formatDayShort(nlu.day, now);
      changed = true;
    }
    if (nlu.time && (allowOverwrite || !session.fields.time) && session.fields.time !== nlu.time) {
      session.fields.time = nlu.time;
      session.fields.timeLabel = formatTime12h(nlu.time);
      changed = true;
    }
    if (nlu.name && (allowOverwrite || !session.fields.name) && session.fields.name !== nlu.name) {
      session.fields.name = nlu.name;
      changed = true;
    }
    if (nlu.phone && (allowOverwrite || !session.fields.phone) && session.fields.phone !== nlu.phone) {
      session.fields.phone = nlu.phone;
      changed = true;
    }
    return changed;
  }

  private pickNaturalPrompt(
    key: 'name' | 'phone' | 'problem' | 'area' | 'day' | 'time',
    lang: 'gu' | 'hi' | 'en',
    conversationalReply?: string,
    didUpdateField?: boolean
  ): string {
    if (conversationalReply) {
      const words = conversationalReply.trim().split(/\s+/);
      const validLength = words.length >= 2 && words.length <= 12;
      const matchesNameRequirement =
        key !== 'name' || /\b(naam|name|naam\s+kya|what\s+is\s+your\s+name)\b/i.test(conversationalReply);
      if (validLength && matchesNameRequirement) {
        return conversationalReply.trim();
      }
    }
    return this.askMissingFieldPrompt(key, lang, didUpdateField);
  }

  private async advanceFlow(
    session: ActiveCallSession,
    t0: number,
    now: Date,
    conversationalReply?: string,
    didUpdateField?: boolean
  ): Promise<TurnResponse> {
    const f = session.fields;

    for (const key of ['problem', 'area', 'day', 'time'] as const) {
      if (!f[key]) {
        session.expectedField = key;
        return this.replyContinue(
          session,
          this.pickNaturalPrompt(key, session.dominantLang, conversationalReply, didUpdateField),
          session.dominantLang,
          false,
          t0
        );
      }
    }

    const slotCheck = isSlotBookable(this.store, f.day!, f.time!, now);
    if (!slotCheck.ok) {
      const alternatives = findNearestAvailableSlots(this.store, f.day!, f.time!, 2, now);
      if (alternatives.length === 0) {
        return this.finalizeAsCallback(
          session,
          'callback',
          false,
          'No slots open in next 7 days',
          this.pickReply(session.dominantLang, {
            gu: 'Haal koi slot khaali nathi. Owner tamne callback karse.',
            hi: 'Abhi koi slot khaali nahi hai. Owner aapko callback karenge.',
            en: 'No slots are open soon. The owner will call you back.',
          }),
          t0
        );
      }

      session.offeredSlots = alternatives;
      session.expectedField = 'choose_slot';
      const opt1 = alternatives[0].label;
      const opt2 = alternatives[1]?.label;
      const msg = opt2
        ? this.pickReply(session.dominantLang, {
          gu: `Te samay bandh ya book chhe. ${opt1} ke ${opt2} chaalse?`,
          hi: `Wo samay available nahi hai. ${opt1} ya ${opt2} chalega?`,
          en: `That slot is unavailable. Would ${opt1} or ${opt2} work?`,
        })
        : this.pickReply(session.dominantLang, {
          gu: `Te samay available nathi. ${opt1} chaalse?`,
          hi: `Wo samay available nahi hai. ${opt1} chalega?`,
          en: `That slot is unavailable. Would ${opt1} work?`,
        });
      return this.replyContinue(session, msg, session.dominantLang, false, t0);
    }

    for (const key of ['name', 'phone'] as const) {
      if (!f[key]) {
        session.expectedField = key;
        return this.replyContinue(
          session,
          this.pickNaturalPrompt(key, session.dominantLang, conversationalReply, didUpdateField),
          session.dominantLang,
          false,
          t0
        );
      }
    }

    session.expectedField = 'confirm';
    const dayText = f.dayLabel || formatDayShort(f.day!, now);
    const timeText = f.timeLabel || formatTime12h(f.time!);
    const confirmMsg = this.pickReply(session.dominantLang, {
      gu: `${dayText} ${timeText}, ${f.area}, ${f.problem}, naam ${f.name}, number ${f.phone}. Sahi chhe?`,
      hi: `${dayText} ${timeText}, ${f.area}, ${f.problem}, naam ${f.name}, number ${f.phone}. Sahi hai?`,
      en: `${dayText} ${timeText}, ${f.area}, ${f.problem}, name ${f.name}, phone ${f.phone}. Correct?`,
    });
    return this.replyContinue(session, confirmMsg, session.dominantLang, false, t0);
  }

  private matchChosenSlot(
    text: string,
    offered: SlotCandidate[],
    nlu: CallerNluResult
  ): SlotCandidate | undefined {
    const lc = text.toLowerCase();
    if (/\b(1st|first|pehle|pehla|pelu)\b/.test(lc)) return offered[0];
    if (/\b(2nd|second|dusra|doosra|biju)\b/.test(lc) && offered[1]) return offered[1];
    if (nlu.time) {
      const hit = offered.find((o) => o.time === nlu.time);
      if (hit) return hit;
    }
    if (nlu.affirmation === 'yes') return offered[0];
    return undefined;
  }

  private async processOwnerTurn(
    session: ActiveCallSession,
    text: string,
    confidence: number,
    t0: number,
    now: Date
  ): Promise<TurnResponse> {
    const { language, dominantIndianLang, mutation } = parseOwnerCommand(text, now);
    session.dominantLang =
      session.languagePreference !== 'auto'
        ? session.languagePreference
        : dominantIndianLang;
    session.detectedLanguages.add(language);
    session.confidenceScores.push(confidence);

    session.transcript.push({
      id: `turn-${Date.now()}-${session.transcript.length}`,
      speaker: 'owner',
      text,
      language,
      confidence,
      timestamp: new Date().toISOString(),
    });

    if (confidence < 0.6) {
      return this.replyContinue(
        session,
        'Awaaz thodi saaf nahi aa rahi, kripya dobara boliye.',
        'hi',
        false,
        t0
      );
    }

    if (session.expectedField === 'owner_confirm' && session.pendingOwnerMutation) {
      const lc = text.toLowerCase();
      if (/\b(haan|ha|haa|yes|ok|okay|sahi|karo|confirm|barabar)\b/.test(lc)) {
        const updatedBusiness = applyOwnerMutation(this.store, session.pendingOwnerMutation);
        const appliedLabel = session.pendingOwnerMutation.label;
        session.pendingOwnerMutation = undefined;
        session.status = 'ended';
        this.onEvent?.('business_updated', updatedBusiness);

        const doneMsg = this.pickReply(session.dominantLang, {
          gu: `Update thai gayu: ${appliedLabel}. Dhanyavaad Owner ji.`,
          hi: `Update ho gaya: ${appliedLabel}. Dhanyavaad Owner ji.`,
          en: `Updated: ${appliedLabel}. Thank you.`,
        });
        session.transcript.push({
          id: `turn-${Date.now()}-${session.transcript.length}`,
          speaker: 'archana',
          text: doneMsg,
          language: session.dominantLang,
          confidence: 1,
          timestamp: new Date().toISOString(),
          latencyMs: Date.now() - t0,
        });
        const callLog = this.persistSession(session, 'owner_updated', false);
        this.onEvent?.('call_updated', callLog);
        return {
          callId: session.callId,
          reply: doneMsg,
          replyLanguage: session.dominantLang,
          status: 'ended',
          ended: true,
          extractedFields: session.fields,
          outcome: 'owner_updated',
          needsAttention: false,
          latencyMs: Date.now() - t0,
          callLog,
        };
      }
      if (/\b(nahi|no|cancel|na)\b/.test(lc)) {
        session.pendingOwnerMutation = undefined;
        session.expectedField = 'owner_command';
        return this.replyContinue(
          session,
          this.pickReply(session.dominantLang, {
            gu: 'Thik chhe, badlav cancel karyo. Biju koi update chhe?',
            hi: 'Theek hai, badlav cancel kiya. Koi aur update hai?',
            en: 'Okay, cancelled. Any other update?',
          }),
          session.dominantLang,
          false,
          t0
        );
      }
    }

    if (mutation) {
      session.pendingOwnerMutation = mutation;
      session.expectedField = 'owner_confirm';
      return this.replyContinue(
        session,
        this.pickReply(session.dominantLang, {
          gu: `Samjhi gayi: ${mutation.label}. Aa badlav confirm karu?`,
          hi: `Samajh gayi: ${mutation.label}. Kya main yeh badlav confirm karun?`,
          en: `Got it: ${mutation.label}. Should I confirm this change?`,
        }),
        session.dominantLang,
        false,
        t0
      );
    }

    return this.replyContinue(
      session,
      this.pickReply(session.dominantLang, {
        gu: 'Kripya kaho: "Kal dukaan bandh", "Sunday 10 se 2 khula", ke "Naya service add karo".',
        hi: 'Kripya boliye: "Kal dukaan band rahegi", "Sunday ko 10 se 2 khula rakho", ya "Naya service add karo".',
        en: 'Say e.g. "Close tomorrow", "Open Sunday 10 to 2", or "Add service geyser repair".',
      }),
      session.dominantLang,
      false,
      t0
    );
  }

  async handleSilence(callId: string, stage: 'warn' | 'timeout'): Promise<TurnResponse> {
    const t0 = Date.now();
    const session = this.sessions.get(callId);
    if (!session) throw new Error(`Call session ${callId} not found`);

    if (stage === 'warn') {
      return this.replyContinue(
        session,
        this.pickReply(session.dominantLang, {
          gu: 'Hello? Tame line par chho?',
          hi: 'Hello? Kya aap line par hain?',
          en: 'Hello? Are you still on the line?',
        }),
        session.dominantLang,
        false,
        t0
      );
    }

    return this.finalizeAsCallback(
      session,
      'callback',
      true,
      'Caller silent after prompt (15s timeout)',
      this.pickReply(session.dominantLang, {
        gu: 'Koi awaaz nathi aavti. Owner tamne callback karse. Namaste.',
        hi: 'Awaaz nahi aa rahi hai. Owner aapko callback karenge. Namaste.',
        en: 'No response heard. The owner will call you back. Goodbye.',
      }),
      t0
    );
  }

  private async finalizeBooked(session: ActiveCallSession, t0: number): Promise<TurnResponse> {
    const business = this.store.getBusiness();
    const booking = createBookingRecord({
      store: this.store,
      callId: session.callId,
      fields: session.fields,
      status: 'booked',
      needsAttention: false,
    });
    this.onEvent?.('booking_created', booking);

    const nameLabel = session.fields.name || 'ji';
    const closeMsg = this.pickReply(session.dominantLang, {
      gu: `Dhanyavaad, ${nameLabel} ji. Owner tamne jaldi confirm karse.`,
      hi: `Dhanyavaad, ${nameLabel} ji. Owner aapko kal confirm karenge.`,
      en: `Thank you, ${nameLabel}. The owner will confirm your slot shortly.`,
    });

    session.status = 'ended';
    session.transcript.push({
      id: `turn-${Date.now()}-${session.transcript.length}`,
      speaker: 'archana',
      text: closeMsg,
      language: session.dominantLang,
      confidence: 1,
      timestamp: new Date().toISOString(),
      latencyMs: Date.now() - t0,
    });

    const callLog = this.persistSession(session, 'booked', false);
    this.onEvent?.('call_updated', callLog);

    await this.dispatchNotification({
      store: this.store,
      business,
      callId: session.callId,
      booking,
      onEvent: this.onEvent,
    });

    return {
      callId: session.callId,
      reply: closeMsg,
      replyLanguage: session.dominantLang,
      status: 'ended',
      ended: true,
      extractedFields: session.fields,
      outcome: 'booked',
      needsAttention: false,
      latencyMs: Date.now() - t0,
      callLog,
    };
  }

  private async finalizeAsCallback(
    session: ActiveCallSession,
    status: 'callback' | 'forwarded',
    needsAttention: boolean,
    reason: string,
    closeMsg: string,
    t0: number,
    callStatus: CallStatus = 'ended'
  ): Promise<TurnResponse> {
    const business = this.store.getBusiness();
    const booking = createBookingRecord({
      store: this.store,
      callId: session.callId,
      fields: session.fields,
      status,
      needsAttention,
      notes: reason,
    });
    this.onEvent?.('booking_created', booking);

    session.status = callStatus;
    session.transcript.push({
      id: `turn-${Date.now()}-${session.transcript.length}`,
      speaker: 'archana',
      text: closeMsg,
      language: session.dominantLang,
      confidence: 1,
      timestamp: new Date().toISOString(),
      latencyMs: Date.now() - t0,
    });

    const outcome = status === 'forwarded' ? 'forwarded' : 'callback';
    const callLog = this.persistSession(session, outcome, needsAttention, reason);
    this.onEvent?.('call_updated', callLog);

    await this.dispatchNotification({
      store: this.store,
      business,
      callId: session.callId,
      booking,
      reason,
      onEvent: this.onEvent,
    });

    return {
      callId: session.callId,
      reply: closeMsg,
      replyLanguage: session.dominantLang,
      status: callStatus,
      ended: true,
      extractedFields: session.fields,
      outcome,
      needsAttention,
      latencyMs: Date.now() - t0,
      callLog,
    };
  }

  private finalizeCloseWithoutBooking(
    session: ActiveCallSession,
    closeMsg: string,
    t0: number
  ): TurnResponse {
    session.status = 'ended';
    session.transcript.push({
      id: `turn-${Date.now()}-${session.transcript.length}`,
      speaker: 'archana',
      text: closeMsg,
      language: session.dominantLang,
      confidence: 1,
      timestamp: new Date().toISOString(),
      latencyMs: Date.now() - t0,
    });
    const callLog = this.persistSession(session, 'callback', false, 'Outside service area declined');
    this.onEvent?.('call_updated', callLog);

    return {
      callId: session.callId,
      reply: closeMsg,
      replyLanguage: session.dominantLang,
      status: 'ended',
      ended: true,
      extractedFields: session.fields,
      outcome: 'callback',
      needsAttention: false,
      latencyMs: Date.now() - t0,
      callLog,
    };
  }

  private replyContinue(
    session: ActiveCallSession,
    reply: string,
    replyLanguage: LanguageCode,
    ended: boolean,
    t0: number
  ): TurnResponse {
    const latencyMs = Date.now() - t0;
    session.status = ended ? 'ended' : 'listening';
    session.transcript.push({
      id: `turn-${Date.now()}-${session.transcript.length}`,
      speaker: 'archana',
      text: reply,
      language: replyLanguage,
      confidence: 1,
      timestamp: new Date().toISOString(),
      latencyMs,
    });

    const hasLowConf = session.confidenceScores.some((c) => c < 0.6);
    const callLog = this.persistSession(session, 'in_progress', hasLowConf);
    this.onEvent?.('call_updated', callLog);

    return {
      callId: session.callId,
      reply,
      replyLanguage,
      status: session.status,
      ended,
      extractedFields: session.fields,
      needsAttention: hasLowConf,
      latencyMs,
      callLog,
    };
  }

  private buildCallSummary(
    session: ActiveCallSession,
    outcome: CallLogRecord['outcome'],
    attentionReason?: string
  ): string | undefined {
    if (outcome === 'in_progress') return undefined;
    const f = session.fields;
    const langs = Array.from(session.detectedLanguages).join('+') || session.dominantLang;
    if (session.mode === 'owner') {
      const lastArchana = [...session.transcript].reverse().find((t) => t.speaker === 'archana');
      return `Owner Voice Update (${langs}): ${lastArchana?.text || 'Business settings updated.'}`;
    }
    if (outcome === 'booked') {
      const slot = f.day ? `${f.day}${f.time ? ` ${formatTime12h(f.time)}` : ''}` : 'scheduled slot';
      return `Booked ${f.problem || 'service'} in ${f.area || 'service area'} for ${slot} (${f.name || 'Caller'}, ${f.phone || 'no phone'}; lang: ${langs}).`;
    }
    if (outcome === 'forwarded') {
      return `Forwarded call to owner${attentionReason ? ` (${attentionReason})` : ''} for ${f.name || 'Caller'} in ${f.area || 'unspecified area'} (lang: ${langs}).`;
    }
    return `Logged callback for ${f.name || 'Caller'}${f.area ? ` in ${f.area}` : ''}${attentionReason ? ` — ${attentionReason}` : ''} (lang: ${langs}).`;
  }

  private persistSession(
    session: ActiveCallSession,
    outcome: CallLogRecord['outcome'],
    needsAttention: boolean,
    attentionReason?: string
  ): CallLogRecord {
    const avgConfidence =
      session.confidenceScores.length > 0
        ? Number(
          (
            session.confidenceScores.reduce((a, b) => a + b, 0) /
            session.confidenceScores.length
          ).toFixed(2)
        )
        : 1;

    const record: CallLogRecord = {
      id: session.callId,
      mode: session.mode,
      transcript: session.transcript,
      detectedLanguages: Array.from(session.detectedLanguages),
      extractedFields: session.fields,
      confidenceScores: session.confidenceScores,
      avgConfidence,
      outcome,
      needsAttention,
      attentionReason,
      summary: this.buildCallSummary(session, outcome, attentionReason),
      startedAt: session.startedAt,
      endedAt: outcome === 'in_progress' ? undefined : new Date().toISOString(),
    };
    this.store.saveCallLog(record);
    return record;
  }

  private askMissingFieldPrompt(
    field: 'name' | 'phone' | 'problem' | 'area' | 'day' | 'time',
    lang: 'gu' | 'hi' | 'en',
    didUpdate?: boolean
  ): string {
    const prompts: Record<typeof field, { gu: string; hi: string; en: string }> = {
      problem: {
        gu: 'Jee bilkul, tamne AC ma shu problem chhe?',
        hi: 'Jee bataiye, aapko AC mein kya dikkat aa rahi hai?',
        en: 'Sure, what issue are you facing with your AC?',
      },
      area: {
        gu: didUpdate
          ? 'Samjhi gayi. Tame Ahmedabad ma kya area ma raho chho?'
          : 'Tame kya area ma raho chho?',
        hi: didUpdate
          ? 'Samajh gayi! Aapka area kaunsa padega?'
          : 'Aap kis area mein rehte hain?',
        en: didUpdate
          ? 'Got it! Which area are you located in?'
          : 'Which area are you located in?',
      },
      day: {
        gu: didUpdate
          ? 'Thik chhe, tamne kayi tarikh ke kal service joiye?'
          : 'Tamne kayi tarikh ke kal service joiye?',
        hi: didUpdate
          ? 'Bilkul, technician kis din bhejna rahega?'
          : 'Aapko kis din service chahiye?',
        en: didUpdate
          ? 'Sure, which day works best for the visit?'
          : 'Which day would you like service?',
      },
      time: {
        gu: 'Ketla vage technician aave to tamne suvidha rahese?',
        hi: 'Subah ya shaam, kitne baje suvidha rahegi?',
        en: 'What time suits you best for the visit?',
      },
      name: {
        gu: didUpdate
          ? 'Slot free chhe! Tamaro shubh naam shu chhe?'
          : 'Tamaru naam shu chhe?',
        hi: didUpdate
          ? 'Slot available hai! Aapka naam kya likh loon?'
          : 'Aapka naam kya hai?',
        en: didUpdate
          ? 'That slot is open! May I have your name?'
          : 'What is your name?',
      },
      phone: {
        gu: 'Dhanyavaad, confirmation mate tamaro mobile number aapo?',
        hi: 'Ji, confirmation ke liye apna mobile number bata dijiye?',
        en: 'Got it, what is your mobile number for confirmation?',
      },
    };
    return prompts[field][lang];
  }

  private pickReply(
    lang: 'gu' | 'hi' | 'en',
    options: { gu: string; hi: string; en: string }
  ): string {
    return options[lang] || options.hi;
  }
}
