import { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Moon,
  PhoneCall,
  Radio,
  Search,
  Sun,
} from 'lucide-react';
import type {
  BookingRecord,
  BusinessProfile,
  CallLogRecord,
  OwnerNotification,
  ProviderStatus,
} from '../../shared/types.js';
import { CallScreen } from './components/CallScreen.js';
import { OwnerDashboard } from './components/OwnerDashboard.js';
import { TranscriptModal } from './components/TranscriptModal.js';
import { archanaClient } from './utils/apiClient.js';

export function App() {
  const [activeTab, setActiveTab] = useState<'call' | 'dashboard'>('call');
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('archana_theme') : null;
    return saved === 'light' ? 'light' : 'dark';
  });
  const [business, setBusiness] = useState<BusinessProfile | null>(null);
  const [bookings, setBookings] = useState<BookingRecord[]>([]);
  const [notifications, setNotifications] = useState<OwnerNotification[]>([]);
  const [callLogs, setCallLogs] = useState<CallLogRecord[]>([]);
  const [providers, setProviders] = useState<ProviderStatus | null>(null);
  const [runtimeMode, setRuntimeMode] = useState<'server' | 'static_browser'>('server');
  const [selectedCall, setSelectedCall] = useState<CallLogRecord | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('archana_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  async function loadState() {
    const snap = await archanaClient.getState();
    setBusiness(snap.business);
    setBookings(snap.bookings);
    setNotifications(snap.notifications);
    setCallLogs(snap.callLogs);
    setProviders(snap.providers);
    setRuntimeMode(snap.runtimeMode);
  }

  async function openCallTranscript(callId: string) {
    const existing = callLogs.find((c) => c.id === callId);
    if (existing) {
      setSelectedCall(existing);
      return;
    }
    const log = await archanaClient.getCallLog(callId);
    if (log) setSelectedCall(log);
  }

  useEffect(() => {
    let sse: EventSource | null = null;
    loadState().then(() => {
      const params = new URLSearchParams(window.location.search);
      const linkedCall = params.get('call');
      if (linkedCall) {
        setActiveTab('dashboard');
        archanaClient.getCallLog(linkedCall).then((log) => {
          if (log) setSelectedCall(log);
        });
      }

      archanaClient.detectMode().then((mode) => {
        if (mode === 'server') {
          sse = new EventSource('/api/events');
          sse.addEventListener('booking_created', (ev) => {
            const b = JSON.parse(ev.data) as BookingRecord;
            setBookings((prev) => [b, ...prev.filter((x) => x.id !== b.id)]);
          });
          sse.addEventListener('notification', (ev) => {
            const n = JSON.parse(ev.data) as OwnerNotification;
            setNotifications((prev) => [n, ...prev.filter((x) => x.id !== n.id)]);
          });
          sse.addEventListener('business_updated', (ev) => {
            setBusiness(JSON.parse(ev.data) as BusinessProfile);
          });
          sse.addEventListener('call_updated', (ev) => {
            const log = JSON.parse(ev.data) as CallLogRecord;
            setCallLogs((prev) => [log, ...prev.filter((x) => x.id !== log.id)]);
          });
          sse.addEventListener('reset', (ev) => {
            const data = JSON.parse(ev.data);
            setBusiness(data.business);
            setBookings(data.bookings);
            setNotifications(data.notifications);
            setCallLogs(data.callLogs);
          });
        }
      });
    });

    return () => {
      sse?.close();
    };
  }, []);

  async function handleResetDemo() {
    const snap = await archanaClient.resetDemo();
    setBusiness(snap.business);
    setBookings(snap.bookings);
    setNotifications(snap.notifications);
    setCallLogs(snap.callLogs);
  }

  if (!business || !providers) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-neutral-50 font-mono text-xs text-neutral-500 dark:bg-black">
        Initializing Archana AI...
      </div>
    );
  }

  const filteredBookings = searchQuery.trim()
    ? bookings.filter((b) =>
        `${b.customerName} ${b.area} ${b.problem} ${b.phone}`
          .toLowerCase()
          .includes(searchQuery.toLowerCase())
      )
    : bookings;

  return (
    <div className="flex min-h-screen bg-neutral-50 text-neutral-950 dark:bg-black dark:text-neutral-50">
      {/* Vercel-style Left Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col justify-between border-r border-neutral-200 bg-white px-3 py-4 lg:flex dark:border-neutral-800 dark:bg-black">
        <div className="space-y-4">
          <div className="flex items-center gap-2.5 px-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-full bg-neutral-950 font-mono text-xs font-bold text-white dark:bg-white dark:text-black">
              ▲
            </div>
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-neutral-950 dark:text-neutral-50">
                {business.name}
              </div>
              <div className="font-mono text-[10px] text-neutral-500">
                Archana AI • Bharat
              </div>
            </div>
          </div>

          <nav className="space-y-1 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab('call')}
              className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 font-medium transition ${
                activeTab === 'call'
                  ? 'bg-neutral-100 text-neutral-950 dark:bg-neutral-900 dark:text-white'
                  : 'text-neutral-600 hover:bg-neutral-100/70 dark:text-neutral-400 dark:hover:bg-neutral-900/60'
              }`}
            >
              <PhoneCall className="h-4 w-4" />
              Demo Call Screen
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('dashboard');
                loadState();
              }}
              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 font-medium transition ${
                activeTab === 'dashboard'
                  ? 'bg-neutral-100 text-neutral-950 dark:bg-neutral-900 dark:text-white'
                  : 'text-neutral-600 hover:bg-neutral-100/70 dark:text-neutral-400 dark:hover:bg-neutral-900/60'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <LayoutDashboard className="h-4 w-4" />
                Owner Dashboard
              </span>
              <span className="rounded-full border border-neutral-200 px-1.5 py-0.2 font-mono text-[10px] dark:border-neutral-700">
                {bookings.length}
              </span>
            </button>
          </nav>
        </div>

        {/* Bottom Environment / Runtime Status Card */}
        <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-3 text-[11px] dark:border-neutral-800 dark:bg-neutral-950">
          <div className="flex items-center gap-1.5 font-semibold text-neutral-900 dark:text-neutral-100">
            <Radio
              className={`h-3.5 w-3.5 ${
                runtimeMode === 'server' &&
                (providers.wisprFlowConfigured || providers.whisperSttConfigured)
                  ? 'text-emerald-500'
                  : 'text-amber-500'
              }`}
            />
            {runtimeMode === 'static_browser' ? 'Static Browser Mode' : 'Live Local Runtime'}
          </div>
          <p className="mt-1 text-neutral-500 dark:text-neutral-400">
            {runtimeMode === 'static_browser'
              ? 'GitHub Pages Browser Demo'
              : providers.wisprFlowConfigured
                ? 'Wispr Flow WS + Neural TTS'
                : providers.whisperSttConfigured
                  ? 'Groq Whisper + Neural TTS Live'
                  : 'Neural TTS + Zero-Key Bharat NLU'}
          </p>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Vercel-style Header */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-neutral-200 bg-white/90 px-4 backdrop-blur-xs sm:px-6 dark:border-neutral-800 dark:bg-black/90">
          <div className="flex items-center gap-3">
            <span className="text-sm font-semibold text-neutral-950 lg:hidden dark:text-neutral-50">
              Archana AI
            </span>
            <div className="flex items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-100 p-0.5 text-xs lg:hidden dark:border-neutral-800 dark:bg-neutral-900">
              <button
                type="button"
                onClick={() => setActiveTab('call')}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  activeTab === 'call'
                    ? 'bg-white text-neutral-950 dark:bg-neutral-800 dark:text-white'
                    : 'text-neutral-500'
                }`}
              >
                Call
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('dashboard');
                  loadState();
                }}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  activeTab === 'dashboard'
                    ? 'bg-white text-neutral-950 dark:bg-neutral-800 dark:text-white'
                    : 'text-neutral-500'
                }`}
              >
                Dashboard ({bookings.length})
              </button>
            </div>
            <span className="hidden text-xs font-medium text-neutral-500 lg:inline">
              {activeTab === 'call' ? 'Voice Receptionist Console' : 'Owner Overview & Alerts'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {activeTab === 'dashboard' && (
              <div className="relative hidden sm:block">
                <Search className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5 text-neutral-400" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search bookings..."
                  className="w-48 rounded-lg border border-neutral-200 bg-neutral-50 py-1 pr-2.5 pl-8 text-xs text-neutral-900 placeholder:text-neutral-400 focus:border-neutral-400 focus:outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
                />
              </div>
            )}

            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              aria-label="Toggle Light/Dark Mode"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-300 dark:hover:bg-neutral-900"
              title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          {activeTab === 'call' ? (
            <CallScreen
              business={business}
              providers={providers}
              runtimeMode={runtimeMode}
              onCallFinished={loadState}
            />
          ) : (
            <OwnerDashboard
              business={business}
              bookings={filteredBookings}
              notifications={notifications}
              callLogs={callLogs}
              providers={providers}
              onOpenCallTranscript={openCallTranscript}
              onBusinessUpdated={setBusiness}
              onRefreshState={loadState}
              onResetDemo={handleResetDemo}
            />
          )}
        </main>
      </div>

      <TranscriptModal callLog={selectedCall} onClose={() => setSelectedCall(null)} />
    </div>
  );
}
export default App;
