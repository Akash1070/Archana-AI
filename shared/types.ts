export type LanguageCode = 'gu' | 'hi' | 'en' | 'mixed';

export type CallStatus =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'handing_off'
  | 'ended';

export type CallOutcome = 'booked' | 'callback' | 'forwarded' | 'owner_updated' | 'in_progress';

export interface WorkingHoursDay {
  open: string;   // "09:00"
  close: string;  // "19:00"
  closed: boolean;
}

export type DayName =
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday';

export interface NotificationSettings {
  ownerWhatsapp: string;
  telegramChatId: string;
  ownerEmail: string;
  enableWhatsapp: boolean;
  enableTelegram: boolean;
  enableEmail: boolean;
}

export interface BusinessProfile {
  id: string;
  name: string;
  category: string;
  city: string;
  businessPhone?: string;
  services: string[];
  serviceAreas: string[];
  workingHours: Record<DayName, WorkingHoursDay>;
  dateOverrides: Record<string, WorkingHoursDay>; // e.g. "2026-11-30": { open: "09:00", close: "19:00", closed: true }
  notifications: NotificationSettings;
}

export interface ExtractedFields {
  name?: string;
  phone?: string;
  problem?: string;
  area?: string;
  areaConfidence?: number;
  day?: string;       // ISO date YYYY-MM-DD
  dayLabel?: string;  // human friendly e.g. "Kal (Mon, 30 Nov)"
  time?: string;      // "11:00"
  timeLabel?: string; // "11:00 AM"
}

export interface TranscriptTurn {
  id: string;
  speaker: 'caller' | 'archana' | 'owner' | 'system';
  text: string;
  language: LanguageCode;
  confidence: number;
  timestamp: string;
  latencyMs?: number;
}

export interface BookingRecord {
  id: string;
  callId: string;
  customerName: string;
  phone: string;
  area: string;
  problem: string;
  day: string;
  time: string;
  status: 'booked' | 'callback' | 'forwarded';
  needsAttention: boolean;
  notes?: string;
  createdAt: string;
}

export interface ChannelDelivery {
  channel: 'whatsapp' | 'telegram' | 'email';
  status: 'sent_live' | 'simulated' | 'failed';
  recipient: string;
  reason?: string;
  sentAt: string;
}

export interface OwnerNotification {
  id: string;
  callId: string;
  bookingId?: string;
  title: string;
  body: string;
  customerName: string;
  phone: string;
  area: string;
  problem: string;
  slot: string;
  transcriptUrl: string;
  needsAttention: boolean;
  deliveries: ChannelDelivery[];
  createdAt: string;
}

export interface CallLogRecord {
  id: string;
  mode: 'caller' | 'owner';
  transcript: TranscriptTurn[];
  detectedLanguages: LanguageCode[];
  extractedFields: ExtractedFields;
  confidenceScores: number[];
  avgConfidence: number;
  outcome: CallOutcome;
  needsAttention: boolean;
  attentionReason?: string;
  summary?: string;
  startedAt: string;
  endedAt?: string;
}

export interface ProviderStatus {
  wisprFlowConfigured: boolean;
  llmConfigured: boolean;
  whisperSttConfigured?: boolean;
  sarvamConfigured?: boolean;
  telegramConfigured: boolean;
  emailConfigured: boolean;
  whatsappWebhookConfigured: boolean;
  modeLabel: string;
}
