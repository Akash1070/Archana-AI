import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  BookingRecord,
  BusinessProfile,
  CallLogRecord,
  OwnerNotification,
} from '../shared/types.js';
import { createSeedData, type StorePort } from '../shared/seed.js';
import { config } from './config.js';

export { addDays, formatLocalDate, getDayName } from '../shared/nluCore.js';

export class ArchanaStore implements StorePort {
  private db: DatabaseSync;

  constructor(dbPath?: string) {
    if (!dbPath) {
      fs.mkdirSync(config.dataDir, { recursive: true });
      dbPath = path.join(config.dataDir, 'archana.sqlite');
    } else if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }

    this.db = new DatabaseSync(dbPath);
    this.initSchema();
    this.seedIfEmpty();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS business_profile (
        id TEXT PRIMARY KEY,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS bookings (
        id TEXT PRIMARY KEY,
        call_id TEXT NOT NULL,
        day TEXT NOT NULL,
        time TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS call_logs (
        id TEXT PRIMARY KEY,
        started_at TEXT NOT NULL,
        outcome TEXT NOT NULL,
        json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        call_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        json TEXT NOT NULL
      );
    `);
  }

  private seedIfEmpty(): void {
    const seed = createSeedData();
    if (config.telegramChatId) seed.business.notifications.telegramChatId = config.telegramChatId;
    if (config.ownerEmail) seed.business.notifications.ownerEmail = config.ownerEmail;

    const row = this.db.prepare('SELECT id FROM business_profile LIMIT 1').get();
    if (!row) {
      this.saveBusiness(seed.business);
    }

    const bookingCount = this.db.prepare('SELECT COUNT(*) as c FROM bookings').get() as { c: number };
    if (bookingCount.c === 0) {
      for (const b of seed.bookings) this.saveBooking(b);
      for (const c of seed.callLogs) this.saveCallLog(c);
      for (const n of seed.notifications) this.saveNotification(n);
    }
  }

  getBusiness(): BusinessProfile {
    const row = this.db
      .prepare('SELECT json FROM business_profile WHERE id = ?')
      .get('patel-cooling') as { json: string } | undefined;
    if (!row) {
      const seed = createSeedData().business;
      if (config.telegramChatId) seed.notifications.telegramChatId = config.telegramChatId;
      if (config.ownerEmail) seed.notifications.ownerEmail = config.ownerEmail;
      this.saveBusiness(seed);
      return seed;
    }
    const parsed = JSON.parse(row.json) as BusinessProfile;
    if (!parsed.businessPhone) {
      parsed.businessPhone = '+91 79 4001 1223';
    }
    if (
      config.telegramChatId &&
      (!parsed.notifications.telegramChatId ||
        parsed.notifications.telegramChatId === '@patel_cooling_owner')
    ) {
      parsed.notifications.telegramChatId = config.telegramChatId;
    }
    if (
      config.ownerEmail &&
      (!parsed.notifications.ownerEmail ||
        parsed.notifications.ownerEmail === 'owner@patelcooling.in')
    ) {
      parsed.notifications.ownerEmail = config.ownerEmail;
    }
    return parsed;
  }

  saveBusiness(profile: BusinessProfile): void {
    this.db
      .prepare(
        `INSERT INTO business_profile (id, json) VALUES (?, ?)
         ON CONFLICT(id) DO UPDATE SET json = excluded.json`
      )
      .run(profile.id, JSON.stringify(profile));
  }

  listBookings(limit = 50): BookingRecord[] {
    const rows = this.db
      .prepare('SELECT json FROM bookings ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<{ json: string }>;
    return rows.map((r) => JSON.parse(r.json) as BookingRecord);
  }

  saveBooking(booking: BookingRecord): void {
    this.db
      .prepare(
        `INSERT INTO bookings (id, call_id, day, time, status, created_at, json)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET json = excluded.json, status = excluded.status`
      )
      .run(
        booking.id,
        booking.callId,
        booking.day,
        booking.time,
        booking.status,
        booking.createdAt,
        JSON.stringify(booking)
      );
  }

  listCallLogs(limit = 50): CallLogRecord[] {
    const rows = this.db
      .prepare('SELECT json FROM call_logs ORDER BY started_at DESC LIMIT ?')
      .all(limit) as Array<{ json: string }>;
    return rows.map((r) => JSON.parse(r.json) as CallLogRecord);
  }

  getCallLog(id: string): CallLogRecord | undefined {
    const row = this.db.prepare('SELECT json FROM call_logs WHERE id = ?').get(id) as
      | { json: string }
      | undefined;
    return row ? (JSON.parse(row.json) as CallLogRecord) : undefined;
  }

  saveCallLog(call: CallLogRecord): void {
    this.db
      .prepare(
        `INSERT INTO call_logs (id, started_at, outcome, json)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET json = excluded.json, outcome = excluded.outcome`
      )
      .run(call.id, call.startedAt, call.outcome, JSON.stringify(call));
  }

  listNotifications(limit = 50): OwnerNotification[] {
    const rows = this.db
      .prepare('SELECT json FROM notifications ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<{ json: string }>;
    return rows.map((r) => JSON.parse(r.json) as OwnerNotification);
  }

  saveNotification(notification: OwnerNotification): void {
    this.db
      .prepare(
        `INSERT INTO notifications (id, call_id, created_at, json)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET json = excluded.json`
      )
      .run(
        notification.id,
        notification.callId,
        notification.createdAt,
        JSON.stringify(notification)
      );
  }

  resetDemo(): void {
    this.db.exec(`
      DELETE FROM business_profile;
      DELETE FROM bookings;
      DELETE FROM call_logs;
      DELETE FROM notifications;
    `);
    this.seedIfEmpty();
  }
}
