# Android Studio Handoff Guide — Sports Alert Monitor

This document summarizes the current state of the **Sports Alert Monitor** web app and provides instructions for the next agent continuing work in **Android Studio** to compile the Android APK and integrate native data processing.

---

## 1. Project Overview & Tech Stack

- **Framework**: React 19 + TypeScript 5.7 + Vite 8 (`vite.config.ts`)
- **Styling**: Tailwind CSS v4 + custom CSS in `src/index.css`
- **Package Manager**: `pnpm`
- **Native Bridge & Persistence**:
  - `@capacitor/core` (`9.0.0`)
  - `@capacitor-community/sqlite` (`8.1.1`)

### Key Source Files
- `index.html` — App shell (`<title>Physiological Monitor — Alerts</title>`)
- `src/main.tsx` — React entrypoint
- `src/App.tsx` — Main application with 4 navigation tabs (`Live`, `Alerts`, `History`, `Profile`)
- `src/index.css` — Responsive viewport layout, hexagon SVG background, calming teal/blue/green recovery breathing theme, and tab styles
- `src/db/alertsDb.ts` — Local SQLite persistence layer (with `localStorage` fallback when running in a desktop browser)

---

## 2. Implemented Features

### UI & Navigation (`src/App.tsx`, `src/index.css`)
- **Responsive Layout**: Full-viewport (`100%` width, `100dvh` min-height) with no fixed phone-frame clamping; `.metric-grid` expands from 2 columns on mobile to 4 columns at `>= 768px`.
- **Alerts Tab**:
  - Mode selector (`HR`, `SpO₂`, `Both`)
  - Alert banner with `DANGER • 45S` chip and `HEART RATE` / `BLOOD OXYGEN` metrics
  - Centered **Recovery Breathing** card (`"Slow down, do Recovery breathing"`) with a large responsive pacer circle (`4s INHALE` → `2s HOLD` → `6s EXHALE`) in a calming blue/teal/emerald palette
  - **Acknowledge & Dismiss** button that persists the alert to local storage
- **Live Tab**:
  - Simulated real-time telemetry (`HEART RATE`, `BLOOD OXYGEN`, `RESPIRATION`, `HR LIMIT`) updating every 1.5s
  - `Pause Feed` / `Resume Feed` toggle, SVG heart rate trend chart, and **Open Recovery Breathing** shortcut
- **History Tab**:
  - Filterable (`All`, `HR`, `SpO₂`) list of stored alerts loaded from `alertsDb`
  - Dynamic `PEAK HR`, `LOWEST SpO₂`, and event count summary
  - **Clear Stored History** action
- **Profile Tab**:
  - Displays configured athlete thresholds (`156 BPM` max HR, `95.5%` SpO₂ baseline, `< 92.0%` SpO₂ threshold, `4s - 2s - 6s` cadence) and active DB engine (`SQLite (Native APK)` vs `Web Fallback`)

---

## 3. Local SQLite Persistence (`src/db/alertsDb.ts`)

- **No Cloud**: All alert history is stored locally on-device.
- **Native Behavior**: When `Capacitor.isNativePlatform()` is `true`, `alertsDb.ts` opens the native SQLite database `sports_alerts` and creates the `alerts` table if it does not exist:
  ```sql
  CREATE TABLE IF NOT EXISTS alerts (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    severity TEXT NOT NULL,
    badge TEXT NOT NULL,
    time TEXT NOT NULL,
    title TEXT NOT NULL,
    detail TEXT NOT NULL,
    hr INTEGER NOT NULL,
    spo2 INTEGER NOT NULL,
    recovery TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  ```
- **Web Preview Fallback**: When running outside Capacitor (e.g. `localhost:8443`), `alertsDb.ts` automatically uses `localStorage` (`sports_alerts_sqlite_fallback_v1`).
- **API**: `initAlertsDb()`, `getAlerts()`, `insertAlert(record)`, `clearAlerts()`.

---

## 4. Generating & Syncing the Android Project

The `android/` directory has **not** been generated yet. Run the following from the project root to create and open it in Android Studio:

```bash
pnpm add -D @capacitor/cli
pnpm add @capacitor/android
npx cap init "Sports Alert Monitor" com.example.sportsalert --web-dir dist
npx cap add android
pnpm build
npx cap sync android
npx cap open android
```

Whenever web files (`src/`) are updated, rebuild and sync before running the APK in Android Studio:

```bash
pnpm build && npx cap sync android
```

---

## 5. Next Steps for the Android Studio Agent

1. **Verify `@capacitor-community/sqlite` on Android**:
   - Confirm Gradle sync succeeds in Android Studio and that `CapacitorSQLite` initializes cleanly on an emulator or physical device.
   - Check the **Profile** tab in the running APK to confirm `Local Database Engine` reports `SQLite (Native APK)`.
2. **Replace Simulated Telemetry with Real Data Processing**:
   - **If reading Bluetooth (BLE) sensors directly on the phone**: Implement a native **Kotlin Capacitor plugin** + Android **Foreground Service** to read BLE HR/SpO₂ packets, evaluate thresholds (`HR > 156`, `SpO₂ < 92%`), trigger notifications/alerts when backgrounded, and write events to `sports_alerts` SQLite or emit them to the WebView.
   - **If receiving data from an external local hub (e.g. Raspberry Pi / FastAPI WebSocket API)**: Connect the `Live` tab in `src/App.tsx` to the local `ws://<local-ip>:<port>/ws/telemetry` endpoint and persist threshold breaches via `insertAlert()`.
3. **APK Build & Signing**:
   - Configure `applicationId`, app icon, splash screen, and release signing in `android/app/build.gradle` before building the final APK.
