import { DialogueCore, type TurnResponse } from '../../../shared/dialogueCore.js';
import { formatTime12h } from '../../../shared/nluCore.js';
import { createSeedData, type StorePort } from '../../../shared/seed.js';
import type {
  BookingRecord,
  BusinessProfile,
  CallLogRecord,
  OwnerNotification,
  ProviderStatus,
} from '../../../shared/types.js';

export interface AppSnapshot {
  business: BusinessProfile;
  bookings: BookingRecord[];
  notifications: OwnerNotification[];
  callLogs: CallLogRecord[];
  providers: ProviderStatus;
  runtimeMode: 'server' | 'static_browser';
}

const STORAGE_KEY = 'archana_ai_static_state_v1';

class BrowserStore implements StorePort {
  private state: {
    business: BusinessProfile;
    bookings: BookingRecord[];
    callLogs: CallLogRecord[];
    notifications: OwnerNotification[];
  };

  constructor() {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed?.business && !parsed.business.businessPhone) {
          parsed.business.businessPhone = '+91 79 4001 1223';
        }
        this.state = parsed;
        return;
      } catch {
        // fall through to seed
      }
    }
    this.state = createSeedData();
    this.persist();
  }

  private persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // ignore quota errors
    }
  }

  getBusiness(): BusinessProfile {
    return this.state.business;
  }
  saveBusiness(profile: BusinessProfile): void {
    this.state.business = profile;
    this.persist();
  }
  listBookings(): BookingRecord[] {
    return this.state.bookings;
  }
  saveBooking(booking: BookingRecord): void {
    this.state.bookings = [
      booking,
      ...this.state.bookings.filter((b) => b.id !== booking.id),
    ];
    this.persist();
  }
  listCallLogs(): CallLogRecord[] {
    return this.state.callLogs;
  }
  getCallLog(id: string): CallLogRecord | undefined {
    return this.state.callLogs.find((c) => c.id === id);
  }
  saveCallLog(call: CallLogRecord): void {
    this.state.callLogs = [call, ...this.state.callLogs.filter((c) => c.id !== call.id)];
    this.persist();
  }
  listNotifications(): OwnerNotification[] {
    return this.state.notifications;
  }
  saveNotification(notification: OwnerNotification): void {
    this.state.notifications = [
      notification,
      ...this.state.notifications.filter((n) => n.id !== notification.id),
    ];
    this.persist();
  }
  resetDemo(): void {
    this.state = createSeedData();
    this.persist();
  }
}

async function browserDispatchNotification(params: {
  store: StorePort;
  business: BusinessProfile;
  callId: string;
  booking: BookingRecord;
  reason?: string;
}): Promise<OwnerNotification> {
  const { store, business, callId, booking, reason } = params;
  const nowIso = new Date().toISOString();
  const slotDisplay =
    booking.day && booking.time
      ? `${booking.day} • ${formatTime12h(booking.time)}`
      : booking.day || 'Callback Requested';
  const statusTitle =
    booking.status === 'booked'
      ? 'New Booking Confirmed'
      : booking.status === 'forwarded'
        ? 'Priority Handoff / Forwarded Call'
        : 'Callback Requested';

  const body = [
    `${statusTitle} — ${business.name}`,
    `Customer: ${booking.customerName}`,
    `Phone: ${booking.phone}`,
    `Area: ${booking.area}`,
    `Problem: ${booking.problem}`,
    `Slot: ${slotDisplay}`,
    `Transcript: /?call=${callId}`,
  ].join('\n') + (booking.needsAttention && reason ? `\nNeeds Attention: ${reason}` : '');

  const notification: OwnerNotification = {
    id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    callId,
    bookingId: booking.id,
    title: `${statusTitle} — ${booking.customerName}`,
    body,
    customerName: booking.customerName,
    phone: booking.phone,
    area: booking.area,
    problem: booking.problem,
    slot: slotDisplay,
    transcriptUrl: `/?call=${callId}`,
    needsAttention: booking.needsAttention,
    deliveries: [
      ...(business.notifications.enableWhatsapp
        ? [{ channel: 'whatsapp' as const, status: 'simulated' as const, recipient: business.notifications.ownerWhatsapp, sentAt: nowIso }]
        : []),
      ...(business.notifications.enableTelegram
        ? [{ channel: 'telegram' as const, status: 'simulated' as const, recipient: business.notifications.telegramChatId, sentAt: nowIso }]
        : []),
      ...(business.notifications.enableEmail
        ? [{ channel: 'email' as const, status: 'simulated' as const, recipient: business.notifications.ownerEmail, sentAt: nowIso }]
        : []),
    ],
    createdAt: nowIso,
  };
  store.saveNotification(notification);
  return notification;
}

class ArchanaClientRuntime {
  private mode: 'server' | 'static_browser' | null = null;
  private apiBase = '';
  private browserStore = new BrowserStore();
  private browserDialogue = new DialogueCore(this.browserStore, browserDispatchNotification);

  getApiUrl(path: string): string {
    return `${this.apiBase}${path}`;
  }

  private async probeOrigin(base: string, timeoutMs: number): Promise<boolean> {
    const ctrl = new AbortController();
    const t = window.setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${base}/api/health`, { signal: ctrl.signal });
      const ct = res.headers.get('content-type') || '';
      return res.ok && ct.includes('application/json');
    } catch {
      return false;
    } finally {
      window.clearTimeout(t);
    }
  }

  async detectMode(): Promise<'server' | 'static_browser'> {
    if (this.mode === 'server') return 'server';

    if (await this.probeOrigin('', 2200)) {
      this.apiBase = '';
      this.mode = 'server';
      return 'server';
    }

    // If opened via GitHub Pages or static preview on the owner's machine, also check local server
    if (
      typeof window !== 'undefined' &&
      window.location.hostname !== 'localhost' &&
      window.location.hostname !== '127.0.0.1'
    ) {
      if (await this.probeOrigin('http://localhost:3000', 1200)) {
        this.apiBase = 'http://localhost:3000';
        this.mode = 'server';
        return 'server';
      }
    }

    this.mode = 'static_browser';
    return 'static_browser';
  }

  async getState(): Promise<AppSnapshot> {
    const mode = await this.detectMode();
    if (mode === 'server') {
      const res = await fetch(this.getApiUrl('/api/state'));
      const data = await res.json();
      return { ...data, runtimeMode: 'server' };
    }

    return {
      business: this.browserStore.getBusiness(),
      bookings: this.browserStore.listBookings(),
      notifications: this.browserStore.listNotifications(),
      callLogs: this.browserStore.listCallLogs(),
      providers: {
        wisprFlowConfigured: false,
        llmConfigured: false,
        whisperSttConfigured: false,
        telegramConfigured: false,
        emailConfigured: false,
        whatsappWebhookConfigured: false,
        modeLabel: 'Static Browser Demo (GitHub Pages • Zero-Key Bharat Engine)',
      },
      runtimeMode: 'static_browser',
    };
  }

  async startCall(
    callMode: 'caller' | 'owner',
    lang: 'auto' | 'gu' | 'hi' | 'en' = 'auto'
  ): Promise<TurnResponse> {
    if ((await this.detectMode()) === 'server') {
      const res = await fetch(this.getApiUrl('/api/call/start'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: callMode, lang }),
      });
      return res.json();
    }
    return this.browserDialogue.startCall(callMode, undefined, lang);
  }

  async setCallLanguage(
    callId: string,
    lang: 'auto' | 'gu' | 'hi' | 'en'
  ): Promise<void> {
    if ((await this.detectMode()) === 'server') {
      await fetch(this.getApiUrl('/api/call/language'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callId, lang }),
      }).catch(() => { });
      return;
    }
    this.browserDialogue.setLanguagePreference(callId, lang);
  }

  async sendTurn(
    callId: string,
    text: string,
    confidence: number,
    preferredLang: 'auto' | 'gu' | 'hi' | 'en' = 'auto'
  ): Promise<TurnResponse> {
    if ((await this.detectMode()) === 'server') {
      const res = await fetch(this.getApiUrl('/api/call/turn'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callId, text, confidence, preferredLang }),
      });
      if (!res.ok) throw new Error('Turn failed');
      return res.json();
    }
    return this.browserDialogue.processTurn({ callId, text, confidence, preferredLang });
  }

  async transcribeAudio(
    audioBlob: Blob,
    languageHint: 'auto' | 'gu' | 'hi' | 'en' = 'auto'
  ): Promise<{ text: string; confidence: number; language?: string } | null> {
    if ((await this.detectMode()) !== 'server') return null;
    try {
      const mime = audioBlob.type || 'audio/webm';
      const res = await fetch(
        this.getApiUrl(
          `/api/stt?lang=${encodeURIComponent(languageHint)}&mime=${encodeURIComponent(mime)}`
        ),
        {
          method: 'POST',
          headers: { 'Content-Type': mime },
          body: audioBlob,
        }
      );
      if (!res.ok) return null;
      return res.json();
    } catch {
      return null;
    }
  }

  async sendTestNotification(): Promise<{
    ok: boolean;
    notification: OwnerNotification;
  }> {
    if ((await this.detectMode()) === 'server') {
      const res = await fetch(this.getApiUrl('/api/notifications/test'), { method: 'POST' });
      if (!res.ok) throw new Error('Test alert failed');
      return res.json();
    }
    const business = this.browserStore.getBusiness();
    const notif = await browserDispatchNotification({
      store: this.browserStore,
      business,
      callId: `call-test-${Date.now()}`,
      booking: {
        id: `bk-test-${Date.now()}`,
        callId: `call-test-${Date.now()}`,
        customerName: 'Test Verification',
        phone: business.businessPhone || business.notifications.ownerWhatsapp,
        area: business.serviceAreas[0] || 'Manjalpur',
        problem: 'Static Browser Demo Test Alert',
        day: new Date().toISOString().slice(0, 10),
        time: '11:00',
        status: 'booked',
        needsAttention: false,
        createdAt: new Date().toISOString(),
      },
    });
    return { ok: true, notification: notif };
  }

  async handleSilence(callId: string, stage: 'warn' | 'timeout'): Promise<TurnResponse> {
    if ((await this.detectMode()) === 'server') {
      const res = await fetch(this.getApiUrl('/api/call/silence'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callId, stage }),
      });
      return res.json();
    }
    return this.browserDialogue.handleSilence(callId, stage);
  }

  async updateBusiness(patch: Partial<BusinessProfile>): Promise<BusinessProfile> {
    if ((await this.detectMode()) === 'server') {
      const res = await fetch(this.getApiUrl('/api/business'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      return res.json();
    }
    const cur = this.browserStore.getBusiness();
    const updated: BusinessProfile = {
      ...cur,
      ...patch,
      notifications: { ...cur.notifications, ...(patch.notifications || {}) },
    };
    this.browserStore.saveBusiness(updated);
    return updated;
  }

  async getCallLog(callId: string): Promise<CallLogRecord | null> {
    if ((await this.detectMode()) === 'server') {
      const res = await fetch(this.getApiUrl(`/api/calls/${encodeURIComponent(callId)}`));
      return res.ok ? res.json() : null;
    }
    return this.browserStore.getCallLog(callId) || null;
  }

  async resetDemo(): Promise<AppSnapshot> {
    if ((await this.detectMode()) === 'server') {
      const res = await fetch(this.getApiUrl('/api/reset'), { method: 'POST' });
      const data = await res.json();
      return { ...data, runtimeMode: 'server' };
    }
    this.browserStore.resetDemo();
    return this.getState();
  }
}

export const archanaClient = new ArchanaClientRuntime();
