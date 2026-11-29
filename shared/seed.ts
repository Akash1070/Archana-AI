import type {
  BookingRecord,
  BusinessProfile,
  CallLogRecord,
  OwnerNotification,
} from './types.js';
import { addDays, formatLocalDate } from './nluCore.js';

export interface StorePort {
  getBusiness(): BusinessProfile;
  saveBusiness(profile: BusinessProfile): void;
  listBookings(): BookingRecord[];
  saveBooking(booking: BookingRecord): void;
  listCallLogs(): CallLogRecord[];
  getCallLog(id: string): CallLogRecord | undefined;
  saveCallLog(call: CallLogRecord): void;
  listNotifications(): OwnerNotification[];
  saveNotification(notification: OwnerNotification): void;
  resetDemo(): void;
}

export function createSeedData() {
  const business: BusinessProfile = {
    id: 'patel-cooling',
    name: 'Patel Cooling Services',
    category: 'AC repair',
    city: 'Ahmedabad',
    businessPhone: '+91 79 4001 1223',
    services: ['AC repair', 'AC servicing', 'AC gas refill', 'Split AC installation'],
    serviceAreas: ['Manjalpur', 'Alkapuri', 'Gotri'],
    workingHours: {
      monday: { open: '09:00', close: '19:00', closed: false },
      tuesday: { open: '09:00', close: '19:00', closed: false },
      wednesday: { open: '09:00', close: '19:00', closed: false },
      thursday: { open: '09:00', close: '19:00', closed: false },
      friday: { open: '09:00', close: '19:00', closed: false },
      saturday: { open: '09:00', close: '19:00', closed: false },
      sunday: { open: '09:00', close: '19:00', closed: true },
    },
    dateOverrides: {},
    notifications: {
      ownerWhatsapp: '+91 98250 11223',
      telegramChatId: '@patel_cooling_owner',
      ownerEmail: 'owner@patelcooling.in',
      enableWhatsapp: true,
      enableTelegram: true,
      enableEmail: true,
    },
  };

  const tomorrow = formatLocalDate(addDays(new Date(), 1));
  const t1 = new Date(Date.now() - 3600_000 * 3).toISOString();
  const t2 = new Date(Date.now() - 3600_000 * 1.5).toISOString();

  const bookings: BookingRecord[] = [
    {
      id: 'bk-seed-1',
      callId: 'call-seed-1',
      customerName: 'Neha Shah',
      phone: '98251 44012',
      area: 'Alkapuri',
      problem: 'AC water leakage',
      day: tomorrow,
      time: '10:00',
      status: 'booked',
      needsAttention: false,
      createdAt: t1,
    },
    {
      id: 'bk-seed-2',
      callId: 'call-seed-2',
      customerName: 'Suresh Desai',
      phone: '98980 77211',
      area: 'Gotri',
      problem: 'AC servicing',
      day: tomorrow,
      time: '15:00',
      status: 'booked',
      needsAttention: false,
      createdAt: t2,
    },
  ];

  const callLogs: CallLogRecord[] = [
    {
      id: 'call-seed-1',
      mode: 'caller',
      transcript: [
        {
          id: 't-1',
          speaker: 'archana',
          text: 'Namaste, Patel Cooling Services. Hu Archana, emna assistant. Tamne shu madad joiye?',
          language: 'gu',
          confidence: 1,
          timestamp: t1,
        },
        {
          id: 't-2',
          speaker: 'caller',
          text: 'Alkapuri thi Neha bolu chhu, AC mathi pani pade chhe. Kal savare 10 vage malse?',
          language: 'gu',
          confidence: 0.94,
          timestamp: t1,
        },
        {
          id: 't-3',
          speaker: 'archana',
          text: 'Kal savare 10 vage, Alkapuri, AC water leakage, naam Neha Shah. Sahi chhe?',
          language: 'gu',
          confidence: 1,
          timestamp: t1,
        },
        {
          id: 't-4',
          speaker: 'caller',
          text: 'Haa sahi chhe, number 98251 44012.',
          language: 'gu',
          confidence: 0.96,
          timestamp: t1,
        },
      ],
      detectedLanguages: ['gu'],
      extractedFields: {
        name: 'Neha Shah',
        phone: '9825144012',
        area: 'Alkapuri',
        areaConfidence: 1,
        problem: 'AC water leakage',
        day: tomorrow,
        time: '10:00',
      },
      confidenceScores: [0.94, 0.96],
      avgConfidence: 0.95,
      outcome: 'booked',
      needsAttention: false,
      startedAt: t1,
      endedAt: t1,
    },
  ];

  const notifications: OwnerNotification[] = [
    {
      id: 'notif-seed-1',
      callId: 'call-seed-1',
      bookingId: 'bk-seed-1',
      title: 'New Booking Confirmed — Neha Shah',
      body: `New AC Repair Booking\nName: Neha Shah\nPhone: 9825144012\nArea: Alkapuri\nProblem: AC water leakage\nSlot: ${tomorrow} at 10:00 AM\nTranscript: /?call=call-seed-1`,
      customerName: 'Neha Shah',
      phone: '9825144012',
      area: 'Alkapuri',
      problem: 'AC water leakage',
      slot: `${tomorrow} • 10:00 AM`,
      transcriptUrl: '/?call=call-seed-1',
      needsAttention: false,
      deliveries: [
        { channel: 'whatsapp', status: 'simulated', recipient: '+91 98250 11223', sentAt: t1 },
        { channel: 'telegram', status: 'simulated', recipient: '@patel_cooling_owner', sentAt: t1 },
        { channel: 'email', status: 'simulated', recipient: 'owner@patelcooling.in', sentAt: t1 },
      ],
      createdAt: t1,
    },
  ];

  return { business, bookings, callLogs, notifications };
}
