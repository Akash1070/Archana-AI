import nodemailer from 'nodemailer';
import type {
  BookingRecord,
  BusinessProfile,
  ChannelDelivery,
  OwnerNotification,
} from '../shared/types.js';
import { formatTime12h } from '../shared/nluCore.js';
import type { StorePort } from '../shared/seed.js';
import { config } from './config.js';

export { formatTime12h };

export async function dispatchOwnerNotifications(params: {
  store: StorePort;
  business: BusinessProfile;
  callId: string;
  booking: BookingRecord;
  reason?: string;
  onEvent?: (event: string, data: unknown) => void;
}): Promise<OwnerNotification> {
  const { store, business, callId, booking, reason, onEvent } = params;
  const nowIso = new Date().toISOString();
  const slotDisplay =
    booking.day && booking.time
      ? `${booking.day} • ${formatTime12h(booking.time)}`
      : booking.day || 'Callback Requested';

  const statusEmoji =
    booking.status === 'booked' ? '✅' : booking.status === 'forwarded' ? '🚨' : '📞';
  const statusTitle =
    booking.status === 'booked'
      ? 'New Booking Confirmed'
      : booking.status === 'forwarded'
        ? 'Priority Handoff / Forwarded Call'
        : 'Callback Requested';

  const transcriptUrl = `/?call=${callId}`;
  const attentionLine = booking.needsAttention
    ? `\n⚠️ Needs Attention${reason ? `: ${reason}` : ''}`
    : '';

  const callSummary = store.getCallLog(callId)?.summary;
  const messageBody =
    [
      `${statusEmoji} ${statusTitle} — ${business.name}`,
      `Customer: ${booking.customerName || 'Unknown'}`,
      `Phone: ${booking.phone || 'Not provided'}`,
      `Area: ${booking.area || 'Not specified'}`,
      `Problem: ${booking.problem || 'General inquiry'}`,
      `Slot: ${slotDisplay}`,
      ...(callSummary ? [`Summary: ${callSummary}`] : []),
      `Transcript: ${transcriptUrl}`,
    ].join('\n') + attentionLine;

  const isTestEnv = process.env.VITEST === 'true';
  const deliveries: ChannelDelivery[] = [];
  const prefs = business.notifications;
  const tasks: Array<Promise<void>> = [];

  if (prefs.enableWhatsapp) {
    tasks.push(
      (async () => {
        if (!isTestEnv && config.whatsappWebhookUrl) {
          try {
            const res = await fetch(config.whatsappWebhookUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                to: prefs.ownerWhatsapp,
                message: messageBody,
                booking,
                transcriptUrl,
              }),
            });
            deliveries.push({
              channel: 'whatsapp',
              status: res.ok ? 'sent_live' : 'failed',
              recipient: prefs.ownerWhatsapp,
              reason: res.ok ? undefined : `Webhook HTTP ${res.status}`,
              sentAt: nowIso,
            });
          } catch (err) {
            deliveries.push({
              channel: 'whatsapp',
              status: 'failed',
              recipient: prefs.ownerWhatsapp,
              reason: err instanceof Error ? err.message : 'Webhook failed',
              sentAt: nowIso,
            });
          }
        } else {
          deliveries.push({
            channel: 'whatsapp',
            status: 'simulated',
            recipient: prefs.ownerWhatsapp || '+91 98250 11223',
            reason: 'WhatsApp webhook not set (live in dashboard panel + 1-click wa.me)',
            sentAt: nowIso,
          });
        }
      })()
    );
  }

  if (prefs.enableTelegram) {
    const chatId = config.telegramChatId?.trim() || prefs.telegramChatId;
    tasks.push(
      (async () => {
        if (!isTestEnv && config.telegramBotToken && chatId) {
          try {
            const res = await fetch(
              `https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ chat_id: chatId, text: messageBody }),
              }
            );
            deliveries.push({
              channel: 'telegram',
              status: res.ok ? 'sent_live' : 'failed',
              recipient: chatId,
              reason: res.ok ? undefined : `Telegram HTTP ${res.status}`,
              sentAt: nowIso,
            });
          } catch (err) {
            deliveries.push({
              channel: 'telegram',
              status: 'failed',
              recipient: chatId,
              reason: err instanceof Error ? err.message : 'Telegram request failed',
              sentAt: nowIso,
            });
          }
        } else {
          deliveries.push({
            channel: 'telegram',
            status: 'simulated',
            recipient: chatId || '@patel_cooling_owner',
            reason: 'Telegram bot token not set (simulated preview)',
            sentAt: nowIso,
          });
        }
      })()
    );
  }

  if (prefs.enableEmail) {
    const recipientEmail = config.ownerEmail?.trim() || prefs.ownerEmail;
    tasks.push(
      (async () => {
        if (!isTestEnv && config.smtpHost && config.smtpUser && config.smtpPass && recipientEmail) {
          try {
            const transporter = nodemailer.createTransport({
              host: config.smtpHost,
              port: config.smtpPort,
              secure: config.smtpPort === 465,
              auth: { user: config.smtpUser, pass: config.smtpPass },
            });
            await transporter.sendMail({
              from: `"Archana AI Receptionist" <${config.smtpUser}>`,
              to: recipientEmail,
              subject: `${statusTitle}: ${booking.customerName || 'Caller'} (${slotDisplay})`,
              text: messageBody,
            });
            deliveries.push({
              channel: 'email',
              status: 'sent_live',
              recipient: recipientEmail,
              sentAt: nowIso,
            });
          } catch (err) {
            deliveries.push({
              channel: 'email',
              status: 'failed',
              recipient: recipientEmail,
              reason: err instanceof Error ? err.message : 'SMTP send failed',
              sentAt: nowIso,
            });
          }
        } else {
          deliveries.push({
            channel: 'email',
            status: 'simulated',
            recipient: recipientEmail || 'owner@patelcooling.in',
            reason: 'SMTP credentials not set (simulated preview)',
            sentAt: nowIso,
          });
        }
      })()
    );
  }

  await Promise.all(tasks);

  const notification: OwnerNotification = {
    id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    callId,
    bookingId: booking.id,
    title: `${statusTitle} — ${booking.customerName || 'Caller'}`,
    body: messageBody,
    customerName: booking.customerName || 'Unknown',
    phone: booking.phone || 'Not provided',
    area: booking.area || 'Not specified',
    problem: booking.problem || 'General inquiry',
    slot: slotDisplay,
    transcriptUrl,
    needsAttention: booking.needsAttention,
    deliveries,
    createdAt: nowIso,
  };

  store.saveNotification(notification);
  onEvent?.('notification', notification);
  return notification;
}
