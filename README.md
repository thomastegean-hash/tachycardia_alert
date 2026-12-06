# Sports Alert Monitor (`tachycardia_alert`)

A mobile-first physiological monitoring web application built with **React 19**, **TypeScript**, **Vite 8**, and **Tailwind CSS v4**, designed for offline-first **Capacitor** deployment with local **SQLite** storage, real-time tachycardia & hypoxemia detection, post-tachycardia fall/fainting escalation, a guided recovery breathing pacer, and **Telegram** emergency notifications.

> For Android APK packaging and Telegram Bot setup instructions, see [ANDROID_PACKAGING_TUTORIAL.md](./ANDROID_PACKAGING_TUTORIAL.md).

---

## Project Architecture

```text
├── demo-data/
│   ├── 862_1hz.json              # 1,799 1 Hz HR samples (MIT-BIH SVT record 862)
│   └── ws-server.mjs             # Local WebSocket server streaming HR + physiological SpO2/PI/BRPM
├── public/sounds/
│   └── README.md                 # Optional custom alarm.mp3 location for critical alerts
├── src/
│   ├── App.tsx                   # Main UI (Live, Alerts, History, Profile), Fall Alert page & Dev Menu
│   ├── index.css                 # Responsive layout, hex background, calming pacer & critical alert styles
│   ├── backend/
│   │   ├── tachycardiaFormulas.ts # Pure, editable 3-stage tachycardia constants & math functions
│   │   ├── tachycardiaBackend.ts  # Stateful 1 Hz telemetry processor + SQLite/Telegram dispatch
│   │   ├── fallDetector.ts        # Accelerometer + gyroscope fall detector (sensitivity 1–10)
│   │   ├── audioNotifier.ts       # Web Audio / WAV / custom MP3 alarm, vibration & MediaSession
│   │   └── telegramNotifier.ts    # Telegram Bot API client & local contact selection storage
│   └── db/
│       └── alertsDb.ts           # Native SQLite (sports_alerts) with browser localStorage fallback
├── .env.example                  # Template for optional VITE_TELEGRAM_BOT_TOKEN
└── package.json
```

---

## Core Features

### 1. Four-Tab Mobile Interface (`src/App.tsx`, `src/index.css`)
- **Live**: Displays real-time `HEART RATE`, `BLOOD OXYGEN`, `RESPIRATION`, and the active supramaximal `CEILING` BPM alongside an SVG heart rate trend chart and a **Recovery Breathing** shortcut.
- **Alerts**: Automatically opens when an anomaly is detected. Shows the active trigger reason, live vitals, **Acknowledge & Dismiss**, and a centered **Recovery Breathing** pacer (`4s INHALE` → `2s HOLD` → `6s EXHALE`) in a calming blue/teal/emerald palette.
- **History**: Displays persisted alerts from local SQLite storage with `All / HR / SpO₂` filters, dynamic `PEAK HR` and `LOWEST SpO₂` session summaries, and **Clear Stored History**.
- **Profile**: Lets the athlete configure `Age` (`10–100`) and `Biological Sex` (`Male` / `Female`, selecting **Tanaka** or **Gulati** regressions), manage **Telegram Emergency Alerts**, and inspect the active local database engine.

### 2. Three-Stage Tachycardia Detection (`src/backend/tachycardiaFormulas.ts`, `src/backend/tachycardiaBackend.ts`)
1. **Stage 1 — Cadence-Lock & Signal Quality Gate**:
   - Checks optical PPG signal quality (`sqiHr >= 0.75`) and rejects wrist-sensor cadence lock (`spm > 130` and `|hrObs - spm| <= 3`).
   - Freezes spike and supramaximal timers when `ValidHR(t)` is false.
2. **Stage 2 — Rapid-Onset Tachycardia Spike**:
   - Compares the 3-second smoothed HR against the median of the lagging `t-15s..t-8s` baseline window.
   - Uses a workload-adjusted threshold (`30 + 15 * clamp(iMet, 0, 1)`) and requires `hrNow > 120 BPM` held for `>= 5` consecutive seconds.
3. **Stage 3 — Sustained Supramaximal Ceiling Breach**:
   - Computes age-predicted $\text{HR}_{\max}$ via **Gulati** (`206 - 0.88 * age`, females `>= 35`) or **Tanaka** (`208 - 0.7 * age`).
   - Applies a tunable supramaximal multiplier (default `+15%`, adjustable `0%–30%` in the Dev Menu) with a leaky persistence accumulator (`+dt` above ceiling, `-2*dt` below; triggers at `> 15s`).

### 3. $\text{SpO}_2$ & Hemodynamic Decompensation Logic
- Normal $\text{SpO}_2$ (`95%–100%`) never suppresses a tachycardia alert.
- When a confirmed $\text{SpO}_2$ drop (`< 92%` with Perfusion Index `pi >= 2.0`) occurs simultaneously with tachycardia, the alert escalates to **Hemodynamic Decompensation Alert**.

### 4. Post-Tachycardia Fall / Fainting Detector (`src/backend/fallDetector.ts`)
- Listens to `devicemotion` (and `window.pushImuSample`) for high-G impact + rapid rotational velocity (or free-fall `< 0.55g` followed by impact), with tunable sensitivity (`1–10`).
- If a fall is detected **during** or **within 5 minutes after** a tachycardia alert:
  - Opens a dedicated full-screen red **CRITICAL FALL ALERT (`POSSIBLE FAINTING DETECTED`)** page.
  - Plays a loud emergency siren (`startCriticalLoudAlarm`) and heavy vibration.
  - Starts a **15-second countdown**: if not acknowledged in time, automatically sends a **`POSSIBLE FAINTING — EMERGENCY ALERT`** to all selected Telegram contacts. Users can also tap **Send Alert to Emergency Contacts Now** or **Acknowledge & Cancel Alarm**.

### 5. Local SQLite Storage (`src/db/alertsDb.ts`)
- Uses `@capacitor-community/sqlite` (`sports_alerts` database, `alerts` table) when running inside a native Android/iOS APK.
- Automatically falls back to `localStorage` (`sports_alerts_sqlite_fallback_v1`) when running in a desktop or mobile browser.

### 6. Secret Developer Menu (3-Tap on Profile)
Tap the **Profile** tab button **3 times** within 1.2 seconds to toggle the hidden **Developer Data Source** menu:
- Switch between **WebSocket** (`ws://...`) and **BLE Sensor** (Web Bluetooth `heart_rate` `0x180D` / `0x2A37`).
- **Run Demo WebSocket (15s)**: Starts a 15-second countdown, switches to **Live**, and connects to `ws://localhost:8000/ws/telemetry`.
- **Trigger Threshold (`+% HRmax`)** slider (`0%–30%`, default `+15%`).
- **Fall Sensitivity (Fainting)** slider (`1–10`, default `5`).
- **Test Fall / Fainting Alert**, **Test Alarm**, and **Stop Alarm** buttons.

---

## Receiving External Telemetry

In addition to WebSocket and Web Bluetooth, native Android code (e.g. a Kotlin BLE / `SensorManager` Foreground Service) or browser DevTools can push 1 Hz data directly into the app:

```ts
// Physiological telemetry packet
window.pushTelemetry({
  hrObs: 178,
  spo2: 96,
  pi: 2.8,
  brpm: 22,
  spm: 0,
  sqiHr: 0.98,
  iMet: 0.2,
})

// IMU accelerometer + gyroscope packet (m/s^2 and deg/s)
window.pushImuSample({
  ax: 0.2,
  ay: 24.5,
  az: 3.1,
  gx: 180,
  gy: 95,
  gz: 40,
})
```

---

## Development Commands

```bash
# Install dependencies
pnpm install

# Start Vite dev server (default port 8443)
pnpm dev --port 8443

# Start the local 1 Hz demo WebSocket server (ws://localhost:8000/ws/telemetry)
pnpm demo:ws

# Type-check and build production bundle
pnpm exec tsc --noEmit && pnpm build
```
