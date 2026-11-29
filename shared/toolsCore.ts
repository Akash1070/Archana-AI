import type {
  BookingRecord,
  BusinessProfile,
  DayName,
  ExtractedFields,
  WorkingHoursDay,
} from './types.js';
import { addDays, formatLocalDate, formatTime12h, getDayName, type OwnerMutation } from './nluCore.js';
import type { StorePort } from './seed.js';

export interface SlotCandidate {
  day: string;
  time: string;
  label: string;
}

export function getWorkingHoursForDate(
  business: BusinessProfile,
  dateStr: string
): WorkingHoursDay {
  if (business.dateOverrides[dateStr]) {
    return business.dateOverrides[dateStr];
  }
  return business.workingHours[getDayName(dateStr)];
}

export function parseHourMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function isSlotBookable(
  store: StorePort,
  dateStr: string,
  timeStr: string,
  now: Date = new Date()
): { ok: boolean; reason?: 'closed' | 'outside_hours' | 'booked' | 'past' } {
  const business = store.getBusiness();
  const hours = getWorkingHoursForDate(business, dateStr);
  if (!hours || hours.closed) {
    return { ok: false, reason: 'closed' };
  }

  const reqMin = parseHourMinutes(timeStr);
  const openMin = parseHourMinutes(hours.open);
  const closeMin = parseHourMinutes(hours.close);

  if (reqMin < openMin || reqMin >= closeMin) {
    return { ok: false, reason: 'outside_hours' };
  }

  const todayStr = formatLocalDate(now);
  if (dateStr < todayStr) return { ok: false, reason: 'past' };
  if (dateStr === todayStr) {
    const nowMin = now.getHours() * 60 + now.getMinutes();
    if (reqMin <= nowMin) return { ok: false, reason: 'past' };
  }

  const existing = store.listBookings().filter((b) => b.status === 'booked' && b.day === dateStr);
  const reqHour = Math.floor(reqMin / 60);
  if (existing.some((b) => Math.floor(parseHourMinutes(b.time) / 60) === reqHour)) {
    return { ok: false, reason: 'booked' };
  }

  return { ok: true };
}

export function formatDayShort(dateStr: string, now: Date = new Date()): string {
  const todayStr = formatLocalDate(now);
  const tomorrowStr = formatLocalDate(addDays(now, 1));
  if (dateStr === todayStr) return 'Aaj';
  if (dateStr === tomorrowStr) return 'Kal';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

export function findNearestAvailableSlots(
  store: StorePort,
  preferredDateStr: string,
  preferredTimeStr: string = '11:00',
  count: number = 2,
  now: Date = new Date()
): SlotCandidate[] {
  const results: SlotCandidate[] = [];
  const business = store.getBusiness();
  const prefMinutes = parseHourMinutes(preferredTimeStr);

  for (let dayOffset = 0; dayOffset < 7 && results.length < count; dayOffset++) {
    const base = new Date(`${preferredDateStr}T00:00:00`);
    const candidateDate = formatLocalDate(addDays(base, dayOffset));
    const hours = getWorkingHoursForDate(business, candidateDate);
    if (!hours || hours.closed) continue;

    const openHour = Math.ceil(parseHourMinutes(hours.open) / 60);
    const closeHour = Math.floor(parseHourMinutes(hours.close) / 60);
    const dayHours: number[] = [];
    for (let h = openHour; h < closeHour; h++) dayHours.push(h);

    if (dayOffset === 0) {
      dayHours.sort((a, b) => Math.abs(a * 60 - prefMinutes) - Math.abs(b * 60 - prefMinutes));
    }

    for (const h of dayHours) {
      const timeStr = `${String(h).padStart(2, '0')}:00`;
      if (isSlotBookable(store, candidateDate, timeStr, now).ok) {
        results.push({
          day: candidateDate,
          time: timeStr,
          label: `${formatDayShort(candidateDate, now)} ${formatTime12h(timeStr)}`,
        });
        if (results.length >= count) break;
      }
    }
  }

  return results;
}

export function createBookingRecord(params: {
  store: StorePort;
  callId: string;
  fields: ExtractedFields;
  status: 'booked' | 'callback' | 'forwarded';
  needsAttention: boolean;
  notes?: string;
}): BookingRecord {
  const { store, callId, fields, status, needsAttention, notes } = params;
  const booking: BookingRecord = {
    id: `bk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    callId,
    customerName: fields.name || 'Customer',
    phone: fields.phone || 'Not provided',
    area: fields.area || 'Outside / Unverified',
    problem: fields.problem || 'AC service request',
    day: fields.day || formatLocalDate(addDays(new Date(), 1)),
    time: fields.time || '',
    status,
    needsAttention,
    notes,
    createdAt: new Date().toISOString(),
  };
  store.saveBooking(booking);
  return booking;
}

export function applyOwnerMutation(store: StorePort, mutation: OwnerMutation): BusinessProfile {
  const business = store.getBusiness();
  if (mutation.type === 'close_date') {
    business.dateOverrides[mutation.date] = { open: '09:00', close: '19:00', closed: true };
  } else if (mutation.type === 'set_day_hours') {
    business.workingHours[mutation.dayName as DayName] = {
      open: mutation.open,
      close: mutation.close,
      closed: mutation.closed,
    };
  } else if (mutation.type === 'add_service') {
    if (!business.services.some((s) => s.toLowerCase() === mutation.service.toLowerCase())) {
      business.services.push(mutation.service);
    }
  } else if (mutation.type === 'add_area') {
    if (!business.serviceAreas.some((a) => a.toLowerCase() === mutation.area.toLowerCase())) {
      business.serviceAreas.push(mutation.area);
    }
  }
  store.saveBusiness(business);
  return business;
}
