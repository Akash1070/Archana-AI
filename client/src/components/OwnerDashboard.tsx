import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CalendarCheck,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  RotateCcw,
  Send as TelegramIcon,
  Wrench,
} from 'lucide-react';
import type {
  BookingRecord,
  BusinessProfile,
  CallLogRecord,
  DayName,
  OwnerNotification,
  ProviderStatus,
} from '../../../shared/types.js';
import { archanaClient } from '../utils/apiClient.js';
import { NumberTicker, SpotlightCard } from './ui/Primitives.js';

interface OwnerDashboardProps {
  business: BusinessProfile;
  bookings: BookingRecord[];
  notifications: OwnerNotification[];
  callLogs: CallLogRecord[];
  providers: ProviderStatus;
  onOpenCallTranscript: (callId: string) => void;
  onBusinessUpdated: (b: BusinessProfile) => void;
  onRefreshState?: () => void;
  onResetDemo: () => void;
}

const ORDERED_DAYS: DayName[] = [
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
];

export function OwnerDashboard({
  business,
  bookings,
  notifications,
  callLogs,
  providers,
  onOpenCallTranscript,
  onBusinessUpdated,
  onRefreshState,
  onResetDemo,
}: OwnerDashboardProps) {
  const [channelTab, setChannelTab] = useState<'whatsapp' | 'telegram' | 'email'>('whatsapp');
  const [businessPhone, setBusinessPhone] = useState(business.businessPhone || '+91 79 4001 1223');
  const [whatsappNum, setWhatsappNum] = useState(business.notifications.ownerWhatsapp);
  const [telegramId, setTelegramId] = useState(business.notifications.telegramChatId);
  const [ownerEmail, setOwnerEmail] = useState(business.notifications.ownerEmail);
  const [enableWhatsapp, setEnableWhatsapp] = useState(business.notifications.enableWhatsapp);
  const [enableTelegram, setEnableTelegram] = useState(business.notifications.enableTelegram);
  const [enableEmail, setEnableEmail] = useState(business.notifications.enableEmail);
  const [savedNotice, setSavedNotice] = useState(false);
  const [testingAlert, setTestingAlert] = useState(false);
  const [testAlertStatus, setTestAlertStatus] = useState<string | null>(null);
  const [telephonyProvider, setTelephonyProvider] = useState<'exotel' | 'twilio' | 'plivo'>('exotel');
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  useEffect(() => {
    setBusinessPhone(business.businessPhone || '+91 79 4001 1223');
    setWhatsappNum(business.notifications.ownerWhatsapp);
    setTelegramId(business.notifications.telegramChatId);
    setOwnerEmail(business.notifications.ownerEmail);
    setEnableWhatsapp(business.notifications.enableWhatsapp);
    setEnableTelegram(business.notifications.enableTelegram);
    setEnableEmail(business.notifications.enableEmail);
  }, [business]);

  async function saveNotificationChannels(e: React.FormEvent) {
    e.preventDefault();
    const updated = await archanaClient.updateBusiness({
      businessPhone,
      notifications: {
        ownerWhatsapp: whatsappNum,
        telegramChatId: telegramId,
        ownerEmail,
        enableWhatsapp,
        enableTelegram,
        enableEmail,
      },
    });
    onBusinessUpdated(updated);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  }

  async function handleSendTestAlert() {
    setTestingAlert(true);
    setTestAlertStatus(null);
    try {
      const res = await archanaClient.sendTestNotification();
      const summary = res.notification.deliveries
        .map((d) => `${d.channel}: ${d.status === 'sent_live' ? 'Sent Live' : d.status}`)
        .join(' • ');
      setTestAlertStatus(summary || 'Alert dispatched');
      onRefreshState?.();
    } catch (err) {
      setTestAlertStatus(err instanceof Error ? err.message : 'Test alert failed');
    } finally {
      setTestingAlert(false);
    }
  }

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/telephony/${telephonyProvider}`
      : `http://localhost:3000/api/telephony/${telephonyProvider}`;

  function copyWebhookUrl() {
    navigator.clipboard?.writeText(webhookUrl);
    setCopiedWebhook(true);
    setTimeout(() => setCopiedWebhook(false), 2000);
  }

  const overrideEntries = Object.entries(business.dateOverrides || {});
  const attentionCount = callLogs.filter((c) => c.needsAttention).length;
  const bookedCount = bookings.filter((b) => b.status === 'booked').length;

  return (
    <div className="space-y-5">
      {/* Vercel-style Usage / Overview Metric Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <SpotlightCard className="p-4">
          <div className="font-mono text-[11px] uppercase text-neutral-500">Total Calls</div>
          <div className="mt-1 text-2xl font-bold text-neutral-950 dark:text-neutral-50">
            <NumberTicker value={callLogs.length} />
          </div>
          <div className="mt-1 text-[11px] text-neutral-500">Multilingual GU / HI / EN</div>
        </SpotlightCard>

        <SpotlightCard className="p-4">
          <div className="font-mono text-[11px] uppercase text-neutral-500">Confirmed Slots</div>
          <div className="mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400">
            <NumberTicker value={bookedCount} />
          </div>
          <div className="mt-1 text-[11px] text-neutral-500">Verified against hours</div>
        </SpotlightCard>

        <SpotlightCard className="p-4">
          <div className="font-mono text-[11px] uppercase text-neutral-500">Owner Alerts</div>
          <div className="mt-1 text-2xl font-bold text-neutral-950 dark:text-neutral-50">
            <NumberTicker value={notifications.length} />
          </div>
          <div className="mt-1 text-[11px] text-neutral-500">WhatsApp • Telegram • Email</div>
        </SpotlightCard>

        <SpotlightCard className="p-4">
          <div className="font-mono text-[11px] uppercase text-neutral-500">Needs Attention</div>
          <div className="mt-1 text-2xl font-bold text-amber-600 dark:text-amber-400">
            <NumberTicker value={attentionCount} />
          </div>
          <div className="mt-1 text-[11px] text-neutral-500">Low conf / handoff calls</div>
        </SpotlightCard>
      </div>

      {/* Middle Row: Business Profile & Multi-Channel Owner Alerts */}
      <div className="grid gap-5 lg:grid-cols-12">
        <SpotlightCard className="space-y-5 p-5 lg:col-span-5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-neutral-500">
                BUSINESS PROFILE
              </span>
              <h2 className="mt-0.5 text-base font-bold text-neutral-950 dark:text-neutral-50">
                {business.name}
              </h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {business.category} • {business.city}
              </p>
            </div>
            <button
              type="button"
              onClick={onResetDemo}
              className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
            >
              <RotateCcw className="h-3 w-3" />
              Reset
            </button>
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-neutral-700 dark:text-neutral-300">
              <Wrench className="h-3.5 w-3.5 text-neutral-500" />
              Services
            </div>
            <div className="flex flex-wrap gap-1.5">
              {business.services.map((svc) => (
                <span
                  key={svc}
                  className="rounded-md border border-neutral-200 bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-800 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200"
                >
                  {svc}
                </span>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-neutral-700 dark:text-neutral-300">
              <MapPin className="h-3.5 w-3.5 text-neutral-500" />
              Service Areas
            </div>
            <div className="flex flex-wrap gap-1.5">
              {business.serviceAreas.map((area) => (
                <span
                  key={area}
                  className="rounded-md border border-neutral-200 bg-neutral-50 px-2 py-0.5 font-mono text-[11px] text-neutral-800 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200"
                >
                  {area}
                </span>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-neutral-700 dark:text-neutral-300">
              <Clock className="h-3.5 w-3.5 text-neutral-500" />
              Working Hours (Updated live via Owner Mode)
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              {ORDERED_DAYS.map((day) => {
                const h = business.workingHours[day];
                return (
                  <div
                    key={day}
                    className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 ${h.closed
                      ? 'border-neutral-200 bg-neutral-50 text-neutral-400 dark:border-neutral-800 dark:bg-neutral-900/40 dark:text-neutral-500'
                      : 'border-emerald-500/25 bg-emerald-500/5 text-neutral-900 dark:text-neutral-100'
                      }`}
                  >
                    <span className="capitalize font-medium">{day.slice(0, 3)}</span>
                    <span className="font-mono text-[11px]">
                      {h.closed ? 'Closed' : `${h.open}–${h.close}`}
                    </span>
                  </div>
                );
              })}
            </div>

            {overrideEntries.length > 0 && (
              <div className="mt-2 space-y-1">
                {overrideEntries.map(([dt, ov]) => (
                  <div
                    key={dt}
                    className="flex items-center justify-between rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 font-mono text-[11px] text-amber-700 dark:text-amber-300"
                  >
                    <span>Override ({dt})</span>
                    <span>{ov.closed ? 'Closed' : `${ov.open}–${ov.close}`}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={saveNotificationChannels}
            className="space-y-2.5 border-t border-neutral-200 pt-4 dark:border-neutral-800"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-mono text-[11px] font-semibold uppercase tracking-wider text-neutral-500">
                Shop Phone &amp; Owner Alert Channels
              </h3>
              {savedNotice && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-500">
                  <Check className="h-3.5 w-3.5" /> Saved
                </span>
              )}
            </div>

            <div className="grid gap-2 text-xs">
              <label className="flex items-center gap-2">
                <Phone className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                <span className="w-20 font-medium text-neutral-700 dark:text-neutral-300">
                  Shop Line
                </span>
                <input
                  type="text"
                  value={businessPhone}
                  onChange={(e) => setBusinessPhone(e.target.value)}
                  placeholder="+91 79 4001 1223"
                  className="flex-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 font-mono text-xs text-neutral-900 dark:border-neutral-800 dark:bg-black dark:text-neutral-100"
                />
              </label>

              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={enableWhatsapp}
                  onChange={(e) => setEnableWhatsapp(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span className="w-20 font-medium text-neutral-700 dark:text-neutral-300">
                  WhatsApp
                </span>
                <input
                  type="text"
                  value={whatsappNum}
                  onChange={(e) => setWhatsappNum(e.target.value)}
                  className="flex-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 font-mono text-xs text-neutral-900 dark:border-neutral-800 dark:bg-black dark:text-neutral-100"
                />
              </label>

              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={enableTelegram}
                  onChange={(e) => setEnableTelegram(e.target.checked)}
                  className="accent-sky-500"
                />
                <span className="w-20 font-medium text-neutral-700 dark:text-neutral-300">
                  Telegram
                </span>
                <input
                  type="text"
                  value={telegramId}
                  onChange={(e) => setTelegramId(e.target.value)}
                  className="flex-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 font-mono text-xs text-neutral-900 dark:border-neutral-800 dark:bg-black dark:text-neutral-100"
                />
              </label>

              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={enableEmail}
                  onChange={(e) => setEnableEmail(e.target.checked)}
                  className="accent-neutral-500"
                />
                <span className="w-20 font-medium text-neutral-700 dark:text-neutral-300">
                  Email
                </span>
                <input
                  type="email"
                  value={ownerEmail}
                  onChange={(e) => setOwnerEmail(e.target.value)}
                  className="flex-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 font-mono text-xs text-neutral-900 dark:border-neutral-800 dark:bg-black dark:text-neutral-100"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="font-mono text-[10px] text-neutral-500">
                {providers.telegramConfigured || providers.emailConfigured
                  ? 'Live server credentials detected'
                  : 'Server keys not set — simulated + 1-click wa.me'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={testingAlert}
                  onClick={handleSendTestAlert}
                  className="inline-flex items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-100 px-2.5 py-1.5 text-xs font-medium text-neutral-800 hover:bg-neutral-200 disabled:opacity-50 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-200 dark:hover:bg-neutral-800"
                >
                  <BellRing className="h-3 w-3 text-emerald-500" />
                  {testingAlert ? 'Sending...' : 'Test Alert'}
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-neutral-950 px-3 py-1.5 text-xs font-semibold text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
                >
                  Save
                </button>
              </div>
            </div>

            {testAlertStatus && (
              <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1.5 font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                {testAlertStatus}
              </div>
            )}

            {/* Connect Real Phone Number / Call Forwarding Gateway */}
            <div className="mt-3 rounded-xl border border-neutral-200 bg-neutral-50/70 p-3 dark:border-neutral-800 dark:bg-neutral-900/40">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-neutral-600 dark:text-neutral-300">
                  Connect Real Shop Phone
                </span>
                <div className="flex items-center gap-1.5">
                  <div className="inline-flex rounded border border-neutral-200 bg-white p-0.5 text-[10px] font-mono dark:border-neutral-800 dark:bg-black">
                    {(['exotel', 'twilio', 'plivo'] as const).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setTelephonyProvider(p)}
                        className={`rounded px-1.5 py-0.5 uppercase transition ${
                          telephonyProvider === p
                            ? 'bg-neutral-950 text-white dark:bg-white dark:text-black'
                            : 'text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-200'
                        }`}
                      >
                        {p}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={copyWebhookUrl}
                    className="inline-flex items-center gap-1 rounded border border-neutral-200 bg-white px-2 py-0.5 font-mono text-[10px] text-neutral-700 hover:bg-neutral-100 dark:border-neutral-700 dark:bg-black dark:text-neutral-300"
                  >
                    <Copy className="h-2.5 w-2.5" />
                    {copiedWebhook ? 'Copied!' : 'Copy'}
                  </button>
                </div>
              </div>
              <div className="mt-1.5 truncate rounded border border-neutral-200 bg-white px-2 py-1 font-mono text-[10px] text-neutral-700 dark:border-neutral-800 dark:bg-black dark:text-neutral-300">
                POST {webhookUrl}
              </div>
              <p className="mt-1.5 text-[11px] leading-snug text-neutral-500 dark:text-neutral-400">
                Forward unanswered calls from your shop SIM (<code className="font-mono">**67*DID#</code>) to your {telephonyProvider.charAt(0).toUpperCase() + telephonyProvider.slice(1)} number pointed at this endpoint — Archana answers live calls directly.
              </p>
            </div>
          </form>
        </SpotlightCard>

        {/* Simulated WhatsApp / Telegram / Email Notification Feed */}
        <SpotlightCard className="flex flex-col lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 px-5 py-3.5 dark:border-neutral-800">
            <div>
              <h3 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
                Owner Alerts (WhatsApp • Telegram • Email)
              </h3>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Dispatched immediately on call completion with transcript link
              </p>
            </div>

            <div className="inline-flex rounded-lg border border-neutral-200 bg-neutral-100 p-0.5 text-xs dark:border-neutral-800 dark:bg-neutral-900">
              {(['whatsapp', 'telegram', 'email'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setChannelTab(tab)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium capitalize transition ${channelTab === tab
                    ? 'bg-neutral-950 text-white dark:bg-white dark:text-black'
                    : 'text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100'
                    }`}
                >
                  {tab === 'whatsapp' && <MessageCircle className="h-3.5 w-3.5" />}
                  {tab === 'telegram' && <TelegramIcon className="h-3.5 w-3.5" />}
                  {tab === 'email' && <Mail className="h-3.5 w-3.5" />}
                  {tab}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between border-b border-neutral-200 bg-neutral-50 px-5 py-2 font-mono text-[11px] text-neutral-600 dark:border-neutral-800 dark:bg-neutral-900/50 dark:text-neutral-400">
            <span>
              {channelTab === 'whatsapp'
                ? `To: ${business.notifications.ownerWhatsapp}`
                : channelTab === 'telegram'
                  ? `To: ${business.notifications.telegramChatId || '@owner'}`
                  : `To: ${business.notifications.ownerEmail}`}
            </span>
            <span>
              {channelTab === 'whatsapp'
                ? providers.whatsappWebhookConfigured
                  ? 'Live Webhook'
                  : 'Simulated + wa.me ready'
                : channelTab === 'telegram'
                  ? providers.telegramConfigured
                    ? 'Live Bot API'
                    : 'Token not set (Simulated)'
                  : providers.emailConfigured
                    ? 'Live SMTP'
                    : 'SMTP not set (Simulated)'}
            </span>
          </div>

          <div
            className="flex-1 space-y-3 overflow-y-auto p-4"
            style={{ maxHeight: '440px', minHeight: '320px' }}
          >
            {notifications.map((n) => {
              const deliv = n.deliveries.find((d) => d.channel === channelTab);
              const waDigits = business.notifications.ownerWhatsapp.replace(/\D/g, '');
              const waHref = `https://wa.me/${waDigits}?text=${encodeURIComponent(n.body)}`;

              return (
                <div
                  key={n.id}
                  className={`rounded-xl border p-3.5 ${channelTab === 'whatsapp'
                    ? 'border-emerald-500/25 bg-emerald-500/5'
                    : 'border-neutral-200 bg-neutral-50/70 dark:border-neutral-800 dark:bg-neutral-900/50'
                    }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-neutral-950 dark:text-neutral-50">
                      {n.title}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {n.needsAttention && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-600 dark:text-amber-400">
                          <AlertTriangle className="h-3 w-3" /> Needs attention
                        </span>
                      )}
                      {deliv && (
                        <span className="rounded-full border border-neutral-200 bg-white px-2 py-0.5 font-mono text-[10px] text-neutral-600 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-400">
                          {deliv.status === 'sent_live' ? 'Sent Live' : 'Simulated'}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-neutral-700 sm:grid-cols-3 dark:text-neutral-300">
                    <div>
                      <span className="text-neutral-500">Name:</span>{' '}
                      <strong className="text-neutral-950 dark:text-neutral-100">
                        {n.customerName}
                      </strong>
                    </div>
                    <div>
                      <span className="text-neutral-500">Phone:</span>{' '}
                      <strong className="font-mono text-neutral-950 dark:text-neutral-100">
                        {n.phone}
                      </strong>
                    </div>
                    <div>
                      <span className="text-neutral-500">Area:</span>{' '}
                      <strong className="text-neutral-950 dark:text-neutral-100">{n.area}</strong>
                    </div>
                    <div className="col-span-2">
                      <span className="text-neutral-500">Problem:</span>{' '}
                      <strong className="text-neutral-950 dark:text-neutral-100">
                        {n.problem}
                      </strong>
                    </div>
                    <div>
                      <span className="text-neutral-500">Slot:</span>{' '}
                      <strong className="font-mono text-neutral-950 dark:text-neutral-100">
                        {n.slot}
                      </strong>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-neutral-200 pt-2 text-[11px] dark:border-neutral-800">
                    <span className="font-mono text-neutral-500">
                      {new Date(n.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    <div className="flex items-center gap-3">
                      {channelTab === 'whatsapp' && waDigits.length >= 10 && (
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-emerald-600 hover:underline dark:text-emerald-400"
                        >
                          Send on WhatsApp <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenCallTranscript(n.callId)}
                        className="inline-flex items-center gap-1 font-semibold text-neutral-900 hover:underline dark:text-neutral-100"
                      >
                        Open Transcript <ExternalLink className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </SpotlightCard>
      </div>

      {/* Bottom Row: Bookings & Call Logs */}
      <div className="grid gap-5 lg:grid-cols-12">
        <SpotlightCard className="p-5 lg:col-span-7">
          <div className="mb-4 flex items-center gap-2">
            <CalendarCheck className="h-4 w-4 text-emerald-500" />
            <h3 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
              Bookings &amp; Callbacks ({bookings.length})
            </h3>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-neutral-200 font-mono text-[11px] text-neutral-500 dark:border-neutral-800">
                  <th className="pb-2 font-medium">CUSTOMER</th>
                  <th className="pb-2 font-medium">AREA / ISSUE</th>
                  <th className="pb-2 font-medium">SLOT</th>
                  <th className="pb-2 font-medium">STATUS</th>
                  <th className="pb-2 font-medium text-right">LOG</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
                {bookings.map((b) => (
                  <tr key={b.id} className="hover:bg-neutral-50 dark:hover:bg-neutral-900/50">
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-neutral-950 dark:text-neutral-100">
                        {b.customerName}
                      </div>
                      <div className="font-mono text-[11px] text-neutral-500">{b.phone}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-neutral-800 dark:text-neutral-200">
                        {b.area}
                      </div>
                      <div className="text-[11px] text-neutral-500">{b.problem}</div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-neutral-700 dark:text-neutral-300">
                      {b.day} {b.time || '(Callback)'}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="flex flex-wrap items-center gap-1">
                        <span
                          className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium capitalize ${b.status === 'booked'
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                            : b.status === 'forwarded'
                              ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-400'
                              : 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-400'
                            }`}
                        >
                          {b.status}
                        </span>
                        {b.needsAttention && (
                          <span className="inline-flex items-center gap-0.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[10px] text-amber-700 dark:text-amber-400">
                            <AlertTriangle className="h-3 w-3" /> Attention
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => onOpenCallTranscript(b.callId)}
                        className="rounded-md border border-neutral-200 px-2.5 py-1 font-medium text-neutral-700 hover:bg-neutral-100 dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-800"
                      >
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SpotlightCard>

        <SpotlightCard className="p-5 lg:col-span-5">
          <div className="mb-4 flex items-center gap-2">
            <Phone className="h-4 w-4 text-neutral-500" />
            <h3 className="text-sm font-semibold text-neutral-950 dark:text-neutral-50">
              Recent Call Logs ({callLogs.length})
            </h3>
          </div>

          <div className="space-y-2">
            {callLogs.slice(0, 8).map((log) => (
              <button
                key={log.id}
                type="button"
                onClick={() => onOpenCallTranscript(log.id)}
                className="flex w-full items-center justify-between rounded-lg border border-neutral-200 bg-neutral-50/70 px-3 py-2 text-left transition hover:border-neutral-400 dark:border-neutral-800 dark:bg-neutral-900/50 dark:hover:border-neutral-600"
              >
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                    <span>
                      {log.extractedFields.name ||
                        (log.mode === 'owner' ? 'Owner Session' : 'Caller')}
                    </span>
                    <span className="rounded border border-neutral-200 px-1 py-0.2 font-mono text-[10px] uppercase text-neutral-600 dark:border-neutral-700 dark:text-neutral-400">
                      {log.detectedLanguages.join('+')}
                    </span>
                    {log.needsAttention && (
                      <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.2 font-mono text-[10px] text-amber-600 dark:text-amber-400">
                        Attention
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-neutral-500">
                    {log.outcome} • {Math.round(log.avgConfidence * 100)}% conf •{' '}
                    {log.transcript.length} turns
                  </div>
                  {log.summary && (
                    <div className="mt-1 line-clamp-1 text-[11px] text-neutral-600 dark:text-neutral-400">
                      {log.summary}
                    </div>
                  )}
                </div>
                <ExternalLink className="h-3.5 w-3.5 text-neutral-400" />
              </button>
            ))}
          </div>
        </SpotlightCard>
      </div>
    </div>
  );
}
