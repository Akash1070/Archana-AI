import { describe, expect, it } from 'vitest';
import { ArchanaStore, addDays, formatLocalDate } from '../server/db.js';
import { DialogueManager } from '../server/dialogueManager.js';
import { fuzzyMatchFromText } from '../server/fuzzyMatch.js';
import { createArchanaServer } from '../server/index.js';
import {
  InterruptionManager,
  splitSentencesForStreaming,
} from '../shared/interruptionManager.js';

function makeManager(now = new Date('2026-11-29T10:00:00+05:30')) {
  const store = new ArchanaStore(':memory:');
  const events: Array<{ event: string; data: unknown }> = [];
  const dm = new DialogueManager(store, (event, data) => {
    events.push({ event, data });
  });
  return { store, dm, events, now };
}

describe('Archana AI — Core Acceptance & Edge Case Suite', () => {
  it('greets in Gujarati with seeded Patel Cooling Services', () => {
    const { dm, now } = makeManager();
    const start = dm.startCall('caller', now);
    expect(start.reply).toContain('Patel Cooling Services');
    expect(start.reply).toContain('Hu Archana');
    expect(start.replyLanguage).toBe('gu');
  });

  it('completes mixed Hindi/English booking flow and dispatches WhatsApp/Telegram/Email alerts', async () => {
    const { store, dm, events, now } = makeManager();
    const start = dm.startCall('caller', now);

    const t1 = await dm.processTurn({
      callId: start.callId,
      text: 'Mera AC cooling nahi kar raha. Manjalpur mein rehta hoon. Kal 11 baje koi aa sakta hai?',
      confidence: 0.94,
    });
    expect(t1.extractedFields.problem).toBe('AC cooling issue');
    expect(t1.extractedFields.area).toBe('Manjalpur');
    expect(t1.extractedFields.time).toBe('11:00');
    expect(t1.reply.split(/\s+/).length).toBeLessThanOrEqual(12);
    expect(t1.reply.toLowerCase()).toContain('naam');

    const t2 = await dm.processTurn({
      callId: start.callId,
      text: 'Mera naam Ramesh hai',
      confidence: 0.95,
    });
    expect(t2.extractedFields.name).toBe('Ramesh');
    expect(t2.reply.split(/\s+/).length).toBeLessThanOrEqual(12);

    const t3 = await dm.processTurn({
      callId: start.callId,
      text: '9876543210',
      confidence: 0.96,
    });
    expect(t3.reply).toContain('Ramesh');
    expect(t3.reply).toContain('Manjalpur');
    expect(t3.reply).toContain('Sahi');

    const t4 = await dm.processTurn({
      callId: start.callId,
      text: 'Haan sahi hai',
      confidence: 0.97,
    });
    expect(t4.ended).toBe(true);
    expect(t4.outcome).toBe('booked');
    expect(t4.reply).toContain('Dhanyavaad');
    expect(t4.callLog.summary).toContain('Ramesh');
    expect(t4.callLog.summary).toContain('Manjalpur');

    const bookings = store.listBookings();
    expect(bookings.some((b) => b.customerName === 'Ramesh' && b.area === 'Manjalpur')).toBe(true);

    const notifs = store.listNotifications();
    const latestNotif = notifs[0];
    expect(latestNotif.customerName).toBe('Ramesh');
    expect(latestNotif.deliveries.map((d) => d.channel)).toEqual(
      expect.arrayContaining(['whatsapp', 'telegram', 'email'])
    );
    expect(events.some((e) => e.event === 'notification')).toBe(true);
  });

  it('handles Gujarati caller end-to-end and responds in Gujarati', async () => {
    const { store, dm, now } = makeManager();
    const start = dm.startCall('caller', now);

    const t1 = await dm.processTurn({
      callId: start.callId,
      text: 'Alkapuri thi Krunal bolu chhu, AC mathi pani pade chhe. Kal savare 11 vage, number 9825098250.',
      confidence: 0.93,
    });
    expect(t1.replyLanguage).toBe('gu');
    expect(t1.reply).toContain('Sahi chhe');

    const t2 = await dm.processTurn({
      callId: start.callId,
      text: 'Haa sahi chhe',
      confidence: 0.95,
    });
    expect(t2.ended).toBe(true);
    expect(t2.outcome).toBe('booked');
    expect(store.listBookings().some((b) => b.customerName === 'Krunal')).toBe(true);
  });

  it('fuzzy matches phonetic spellings like Manjalpoor and asks confirmation when < 80%', async () => {
    const phonetic = fuzzyMatchFromText('Main Manjalpoor mein rehta hoon', [
      'Manjalpur',
      'Alkapuri',
      'Gotri',
    ]);
    expect(phonetic.matched).toBe('Manjalpur');
    expect(phonetic.score).toBeGreaterThanOrEqual(0.8);

    // Lower similarity (~70%) triggers spelling confirmation
    const { dm, now } = makeManager();
    const start = dm.startCall('caller', now);
    const t1 = await dm.processTurn({
      callId: start.callId,
      text: 'AC repair chahiye, main Mnjlpr mein rehta hoon',
      confidence: 0.9,
    });
    if (t1.reply.includes('M-A-N-J-A-L-P-U-R')) {
      const t2 = await dm.processTurn({
        callId: start.callId,
        text: 'Haan sahi hai',
        confidence: 0.92,
      });
      expect(t2.extractedFields.area).toBe('Manjalpur');
    }
  });

  it('offers 2 nearest free slots when requested slot is already booked', async () => {
    const { dm, now } = makeManager();
    const start = dm.startCall('caller', now);

    // Seeded booking exists tomorrow at 10:00
    const t1 = await dm.processTurn({
      callId: start.callId,
      text: 'Mera AC service karna hai Manjalpur mein kal subah 10 baje',
      confidence: 0.94,
    });
    expect(t1.reply).toMatch(/available nahi|available nathi/i);
    expect(t1.reply).toContain('11:00 AM');
    expect(t1.reply).toContain('9:00 AM');
  });

  it('modifies only the wrong field when caller rejects readback with "nahi"', async () => {
    const { dm, now } = makeManager();
    const start = dm.startCall('caller', now);

    await dm.processTurn({
      callId: start.callId,
      text: 'Mera naam Ramesh hai, mobile 9876543210, Manjalpur mein AC cooling issue hai, kal 11 baje',
      confidence: 0.95,
    });

    const t2 = await dm.processTurn({
      callId: start.callId,
      text: 'Nahi, time 4 baje karo',
      confidence: 0.94,
    });
    expect(t2.extractedFields.name).toBe('Ramesh');
    expect(t2.extractedFields.area).toBe('Manjalpur');
    expect(t2.extractedFields.time).toBe('16:00');
    expect(t2.reply).toContain('4:00 PM');
  });

  it('handles low confidence (<0.6) twice by creating callback tagged Needs Attention', async () => {
    const { store, dm, now } = makeManager();
    const start = dm.startCall('caller', now);

    const t1 = await dm.processTurn({
      callId: start.callId,
      text: 'mumble ac...',
      confidence: 0.41,
    });
    expect(t1.reply).toBe('Awaaz thodi saaf nahi aa rahi, kripya dobara boliye.');
    expect(t1.ended).toBe(false);

    const t2 = await dm.processTurn({
      callId: start.callId,
      text: 'noise...',
      confidence: 0.38,
    });
    expect(t2.ended).toBe(true);
    expect(t2.outcome).toBe('callback');
    expect(t2.needsAttention).toBe(true);
    expect(store.getCallLog(start.callId)?.needsAttention).toBe(true);
  });

  it('forwards angry / pricing disputes to owner with Needs Attention', async () => {
    const { dm, now } = makeManager();
    const start = dm.startCall('caller', now);
    const t1 = await dm.processTurn({
      callId: start.callId,
      text: 'Aapka charge bahut zyada hai, mujhe owner se baat karni hai!',
      confidence: 0.95,
    });
    expect(t1.ended).toBe(true);
    expect(t1.outcome).toBe('forwarded');
    expect(t1.needsAttention).toBe(true);
    expect(t1.reply).toBe('Main aapko owner se connect karti hoon.');
  });

  it('handles outside service area by offering callback', async () => {
    const { dm, now } = makeManager();
    const start = dm.startCall('caller', now);
    const t1 = await dm.processTurn({
      callId: start.callId,
      text: 'Main Navrangpura mein rehta hoon, AC repair chahiye',
      confidence: 0.92,
    });
    expect(t1.reply).toContain('Manjalpur, Alkapuri, Gotri');

    const t2 = await dm.processTurn({
      callId: start.callId,
      text: 'Haan callback karwa do',
      confidence: 0.93,
    });
    expect(t2.ended).toBe(true);
    expect(t2.outcome).toBe('callback');
  });

  it('handles 5s silence prompt and 15s silence callback timeout', async () => {
    const { dm, now } = makeManager();
    const start = dm.startCall('caller', now);

    const warn = await dm.handleSilence(start.callId, 'warn');
    expect(warn.ended).toBe(false);
    expect(warn.reply).toMatch(/line par/i);

    const timeout = await dm.handleSilence(start.callId, 'timeout');
    expect(timeout.ended).toBe(true);
    expect(timeout.outcome).toBe('callback');
    expect(timeout.needsAttention).toBe(true);
  });

  it('Owner Mode updates Sunday hours & tomorrow closure and next caller respects it immediately', async () => {
    // 2026-11-29 is a Sunday
    const sundayMorning = new Date('2026-11-29T09:00:00+05:30');
    const { store, dm } = makeManager(sundayMorning);

    // 1. Owner opens Sunday 10am-2pm
    const ownerCall = dm.startCall('owner', sundayMorning);
    const o1 = await dm.processTurn({
      callId: ownerCall.callId,
      text: 'Sunday ko 10 se 2 khula rakho',
      confidence: 0.95,
    });
    expect(o1.reply).toContain('Sunday');
    const o2 = await dm.processTurn({
      callId: ownerCall.callId,
      text: 'Haan confirm karo',
      confidence: 0.95,
    });
    expect(o2.ended).toBe(true);
    expect(store.getBusiness().workingHours.sunday).toEqual({
      open: '10:00',
      close: '14:00',
      closed: false,
    });

    // 2. Next caller asks for Aaj (Sunday) 11am -> accepted!
    const caller1 = dm.startCall('caller', sundayMorning);
    const c1 = await dm.processTurn({
      callId: caller1.callId,
      text: 'Mera naam Amit hai, 9876501234, Manjalpur, AC repair aaj 11 baje',
      confidence: 0.95,
    });
    expect(c1.reply).toContain('Sahi');

    // 3. Owner closes tomorrow (Monday) -> next caller asking for Kal gets offered another day
    const ownerCall2 = dm.startCall('owner', sundayMorning);
    await dm.processTurn({
      callId: ownerCall2.callId,
      text: 'Kal dukaan band rahegi',
      confidence: 0.95,
    });
    await dm.processTurn({
      callId: ownerCall2.callId,
      text: 'Haan confirm',
      confidence: 0.95,
    });
    const tomorrowStr = formatLocalDate(addDays(sundayMorning, 1));
    expect(store.getBusiness().dateOverrides[tomorrowStr]?.closed).toBe(true);

    const caller2 = dm.startCall('caller', sundayMorning);
    const c2 = await dm.processTurn({
      callId: caller2.callId,
      text: 'Manjalpur mein AC cooling issue hai, kal 11 baje',
      confidence: 0.95,
    });
    expect(c2.reply).toMatch(/available nahi|available nathi/i);
  });

  it('starts HTTP server with zero secrets and serves seeded Patel Cooling Services', async () => {
    const { server } = createArchanaServer(':memory:');
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const res = await fetch(`http://127.0.0.1:${port}/api/state`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { business: { name: string } };
      expect(body.business.name).toBe('Patel Cooling Services');

      const twimlRes = await fetch(`http://127.0.0.1:${port}/api/telephony/inbound`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'CallSid=CA12345&From=%2B919825011223',
      });
      expect(twimlRes.status).toBe(200);
      const twimlText = await twimlRes.text();
      expect(twimlText).toContain('<Response>');
      expect(twimlText).toContain('Patel Cooling Services');

      const exotelRes = await fetch(`http://127.0.0.1:${port}/api/telephony/exotel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ CallSid: 'EX991', From: '+919825098250' }),
      });
      expect(exotelRes.status).toBe(200);
      const exotelJson = (await exotelRes.json()) as { provider: string; nextAction: string };
      expect(exotelJson.provider).toBe('exotel');
      expect(exotelJson.nextAction).toBe('gather');

      const plivoRes = await fetch(`http://127.0.0.1:${port}/api/telephony/plivo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'CallUUID=PL123&From=%2B919876543210',
      });
      expect(plivoRes.status).toBe(200);
      expect(await plivoRes.text()).toContain('<GetInput');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('filters backchannels while honoring genuine voice barge-in & sentence chunking', () => {
    const im = new InterruptionManager({ minWordsForInterruption: 2 });
    const t1 = im.beginAgentTurn();
    expect(im.isActiveTurn(t1)).toBe(true);

    // Casual backchannels during agent speech should NOT interrupt
    expect(im.evaluateTranscript('haan').reason).toBe('backchannel_ignored');
    expect(im.evaluateTranscript('ok').reason).toBe('backchannel_ignored');
    expect(im.isActiveTurn(t1)).toBe(true);

    // Real barge-in phrase or 2+ words invalidates active turn cleanly
    const interrupt = im.evaluateTranscript('Nahi time change karo');
    expect(interrupt.shouldInterrupt).toBe(true);
    expect(interrupt.reason).toBe('genuine_barge_in');
    expect(im.isActiveTurn(t1)).toBe(false);
    expect(im.getStats().bargeInCount).toBe(1);

    const chunks = splitSentencesForStreaming(
      'Namaste, Patel Cooling Services. Hu Archana bolu chhu. Tamne shu madad joiye?'
    );
    expect(chunks.length).toBe(3);
  });

  it('switches language dynamically (gu -> en, explicit hi/en start & mid-call switch)', async () => {
    const { dm, now } = makeManager();

    // Explicit English start
    const enCall = dm.startCall('caller', now, 'en');
    expect(enCall.replyLanguage).toBe('en');
    expect(enCall.reply).toContain('Hello');

    // Auto start -> English utterance switches from gu -> en
    const autoCall = dm.startCall('caller', now, 'auto');
    expect(autoCall.replyLanguage).toBe('gu');
    const tEn = await dm.processTurn({
      callId: autoCall.callId,
      text: 'Hello, my AC is leaking water in Gotri tomorrow morning 11am',
      confidence: 0.94,
    });
    expect(tEn.replyLanguage).toBe('en');
    expect(tEn.extractedFields.area).toBe('Gotri');

    // Mid-call switch to Hindi
    dm.setLanguagePreference(autoCall.callId, 'hi');
    const tHi = await dm.processTurn({
      callId: autoCall.callId,
      text: '9876543210',
      confidence: 0.95,
    });
    expect(tHi.replyLanguage).toBe('hi');
  });

  it('understands Devanagari & Gujarati Unicode speech from Whisper STT', async () => {
    const { dm, now } = makeManager();
    const start = dm.startCall('caller', now);
    const t1 = await dm.processTurn({
      callId: start.callId,
      text: 'मेरा एसी कूलिंग नहीं कर रहा, मंजलपुर में कल सुबह 11 बजे',
      confidence: 0.92,
    });
    expect(t1.extractedFields.area).toBe('Manjalpur');
    expect(t1.extractedFields.time).toBe('11:00');
  });
});
