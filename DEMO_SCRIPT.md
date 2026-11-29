# Archana AI — 3-Minute YouTube Demo Script

**Target Duration:** 2:45 (under the 3-minute limit)  
**Resolution:** 1080p screen recording with microphone voiceover

---

### [0:00 – 0:25] Hook & Problem
- **Visual:** Show `docker compose up` / `http://localhost:3000` opening cleanly on the **Archana AI Demo Call Screen** (zero keys needed).
- **Voiceover:**
  > "Plumbers, electricians, and AC technicians across India miss customer calls every day because their hands are literally full. Every missed call goes to the next listing on Google. Meet **Archana** — a voice-first AI receptionist built for Bharat with **Wispr Flow**."

### [0:25 – 1:15] Live Mixed-Language Caller Booking (< 3s Owner Alert)
- **Visual:** Click **Call Archana**. Show Gujarati greeting + `Speaking` → `Listening` status chip.
- **Caller speaks (Hindi + English + Gujarati):**
  - *"Mera AC cooling nahi kar raha. Manjalpur mein rehta hoon. Kal 11 baje koi aa sakta hai?"*
  - Point out live extracted fields (`Problem: AC cooling issue`, `Area: Manjalpur`, `Time: 11:00 AM`) and short ≤12-word prompt (`"Aapka naam kya hai?"`).
  - Give name (`Ramesh`) and number (`9876543210`).
  - Archana reads back full summary → *"Haan sahi hai."*
- **Visual:** Switch to **Owner Dashboard**. Show **Ramesh** in Bookings and the **WhatsApp**, **Telegram**, and **Email** alerts already delivered with the clickable **Open Call Transcript** link.

### [1:15 – 1:55] Edge Cases That Matter in Real Bharat Calls
- **Visual:** Quick demo of:
  1. **Slot Conflict:** Caller asks for `Kal 10 baje` (already booked) → Archana offers the **2 nearest free slots** (`9:00 AM` or `11:00 AM`).
  2. **Noisy Street (`< 0.6` confidence):** Toggle Noise → Archana says *"Awaaz thodi saaf nahi aa rahi, kripya dobara boliye."* On 2nd failure → Callback tagged **Needs attention** in Dashboard.
  3. **Barge-in / Single-field fix:** Interrupt Archana or say *"Nahi, time 4 baje karo"* — only the time changes.

### [1:55 – 2:35] Owner Voice Mode (Zero Forms)
- **Visual:** Tap **Owner Mode** → speak *"Sunday ko 10 se 2 khula rakho"* → confirm *"Haan confirm karo"*.
- **Visual:** Show Business Profile on Owner Dashboard immediately updating Sunday from `Closed` to `10:00–14:00`.
- **Visual:** Start a new Customer Call asking for Sunday 11 AM → Archana accepts the slot!

### [2:35 – 2:50] Architecture & Closing
- **Visual:** Briefly highlight `Wispr Flow WebSocket + Dictionary Context`, zero-key browser fallback, and multi-channel WhatsApp/Telegram/Email dispatch.
- **Voiceover:**
  > "No app for the customer, no form for the owner — just voice. Thank you."
