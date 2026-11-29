<div align="center">

# ▲ Archana AI — Voice Receptionist for Bharat

**Zero-App, Real-Time Multilingual Voice AI Receptionist for India's 60M+ Small Service Businesses**  
*Built for the Scaler × Wispr Flow "India Runs on Voice" Hackathon*

[![Live Demo](https://img.shields.io/badge/Live%20Demo-GitHub%20Pages-10B981?style=for-the-badge&logo=github)](https://akash1070.github.io/Archana-AI/)
[![Docker Ready](https://img.shields.io/badge/Docker-One%20Command-000000?style=for-the-badge&logo=docker)](#quick-start-zero-keys-required)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=for-the-badge)](./LICENSE)
[![Wispr Flow](https://img.shields.io/badge/STT-Wispr%20Flow%20API-F97316?style=for-the-badge)](#wispr-flow--dual-engine-architecture)

[**Try Live Demo →**](https://akash1070.github.io/Archana-AI/) · [**Pitch Deck PDF →**](https://github.com/Akash1070/Archana-AI/blob/main/Archana%20AI%20Pitch%20Deck.pdf)

</div>

---

## Why Archana AI?

Every day across India, **plumbers, electricians, AC technicians, mechanics, and salon owners** miss customer calls because their hands are literally full. Each missed call dials the next listing immediately.

**Archana** answers incoming calls in warm, respectful **Gujarati (`tame`)**, **Hindi (`aap`)**, **Hinglish**, and **English** — verifies service areas and live slots, confirms every detail back, and dispatches instant alerts to the owner via **WhatsApp**, **Telegram**, and **Email**. Owners can even update working hours, holidays, and services **just by speaking** in **Owner Mode**.

---

## Quick Start (Zero Keys Required)

### 1. One-Command Docker (Recommended for Judges)

```bash
git clone https://github.com/Akash1070/Archana-AI.git
cd Archana-AI
docker compose up --build
```

Open **[http://localhost:3000](http://localhost:3000)** — **no `.env` file or secret keys required.**

### 2. Local Node.js 22+

```bash
npm install
npm run build
npm start
```

### 3. Try Instantly in Your Browser (GitHub Pages)

Visit **[https://akash1070.github.io/Archana-AI/](https://akash1070.github.io/Archana-AI/)** — runs the full multilingual Bharat NLU + Owner Dashboard directly in your browser.

---

## Key Features & Edge-Case Resilience

| Capability | What Archana Does |
|---|---|
| **Gujarati-First Greeting** | Picks up as *Patel Cooling Services* in Gujarati and switches seamlessly to Hindi, English, or mixed speech per turn. |
| **Phonetic Fuzzy Area Match** | Normalizes accents (`Manjalpoor` → `Manjalpur`); spells back to confirm if `< 80%` match; offers owner callback outside service areas. |
| **Smart Slot & Conflict Engine** | Checks live hours (`Mon–Sat 9am–7pm`) & existing bookings; offers **2 nearest free slots** on conflicts. |
| **Single-Field Readback Fix** | Saying *"Nahi, time 4 baje karo"* updates only the time without restarting the conversation. |
| **Noisy Street & Silence Guards** | `< 0.6` STT confidence prompts retry once, then logs a `Needs attention` callback; handles 5s/15s silence & instant **barge-in**. |
| **Multi-Channel Owner Alerts** | Dispatches booking cards & clickable transcript links to **WhatsApp** (webhook + 1-click `wa.me`), **Telegram Bot API**, and **Email (SMTP)**. |
| **Owner Voice Mode** | Spoken commands like *"Kal dukaan band rahegi"*, *"Sunday ko 10 se 2 khula rakho"*, or *"Naya service add karo: geyser repair"* update the live profile immediately. |

---

## Wispr Flow & Dual-Engine Architecture

```text
Caller Mic / Audio ──► [ Wispr Flow 16kHz WS Proxy + Business Dictionary ] (if WISPR_FLOW_API_KEY set)
                   └─► [ Browser Web Speech API (gu-IN / hi-IN / en-IN)  ] (Zero-Key fallback)
                                       │
                                       ▼
                   [ Shared Bharat Multilingual NLU + Optional LLM Boost ]
                                       │
                                       ▼
          [ SQLite / Local Store + Slot Tool Engine + Multi-Channel Notifier ]
                   ├──► WhatsApp (Webhook / Simulated + wa.me)
                   ├──► Telegram Bot API
                   └──► SMTP Email + Live Owner Dashboard (SSE)
```

---

## Optional Live API Configuration

Copy `.env.example` to `.env` only if you want to connect live external credentials:

| Variable | Purpose | Behavior When Unset |
|---|---|---|
| `WISPR_FLOW_API_KEY` | Streaming 16kHz PCM WebSocket STT with dictionary context | Browser Web Speech API + quick scenario runner |
| `LLM_API_KEY` / `LLM_BASE_URL` | OpenAI-compatible NLU tool-calling boost | Built-in deterministic Bharat NLU (< 20 ms) |
| `TELEGRAM_BOT_TOKEN` & `TELEGRAM_CHAT_ID` | Live Telegram Bot owner notifications | Simulated live in Owner Dashboard Telegram tab |
| `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `OWNER_EMAIL` | Live SMTP Email owner alerts | Simulated live in Owner Dashboard Email tab |
| `WHATSAPP_WEBHOOK_URL` | Live WhatsApp Cloud API / webhook bridge | Simulated live + 1-click `wa.me` send link |

---

## Target Trades & Regional Coverage (pSEO Matrix)

| Trade / Vertical | Supported Languages | Seeded & Extensible Workflows |
|---|---|---|
| **AC & Appliance Repair** | Gujarati, Hindi, Hinglish, English | Cooling issues, water leakage, gas refill, installation |
| **Plumbers & Electricians** | Gujarati, Hindi, Hinglish, English | Emergency short-circuit handoff, area checks, slot booking |
| **Mechanics & Salons** | Gujarati, Hindi, Hinglish, English | Appointment confirmation, owner schedule voice overrides |

---

## Frequently Asked Questions (AEO)

<details>
<summary><strong>What is Archana AI?</strong></summary>
Archana AI is an open-source, voice-only AI receptionist for Indian small service businesses. It answers missed calls in Gujarati, Hindi, and English, books verified calendar slots, and notifies owners over WhatsApp, Telegram, and Email.
</details>

<details>
<summary><strong>How does Archana integrate Wispr Flow?</strong></summary>
When <code>WISPR_FLOW_API_KEY</code> is configured, Archana streams 16kHz mono 16-bit PCM WAV chunks over a backend WebSocket proxy to Wispr Flow's Voice Interface API, injecting the shop's service areas and repair vocabulary into Wispr Flow's dictionary context.
</details>

<details>
<summary><strong>Does Archana run without any API keys?</strong></summary>
Yes. Running <code>docker compose up --build</code> with no <code>.env</code> file boots the full app on port <code>3000</code> using Browser Web Speech API, the built-in Bharat NLU engine, and simulated multi-channel dashboard alerts.
</details>

---

## Testing & Verification

```bash
npm run typecheck   # TypeScript strict check (client + server + shared)
npm test            # 12 automated acceptance & edge-case tests (Vitest)
npm run build       # Production Vite + Node.js build
```

## Citation (GEO)

```bibtex
@software{jha2026archana,
  author = {Jha, Akash Kumar},
  title = {Archana AI: Multilingual Voice Receptionist for Bharat},
  year = {2026},
  url = {https://github.com/Akash1070/Archana-AI},
  license = {MIT}
}
```

Licensed under the [MIT License](./LICENSE). See [`llms.txt`](./client/public/llms.txt) for machine-readable AI assistant indexing.
