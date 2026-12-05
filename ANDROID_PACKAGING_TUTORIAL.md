# Android Packaging & Telegram Alert Tutorial

This guide walks you through **linking Telegram emergency contacts** and **packaging the Sports Alert Monitor into an Android APK** using Capacitor and Android Studio.

---

## Part 1: Linking Telegram & Selecting Contacts

### 1. Create Your Telegram Bot (Get the API Token)
1. Open Telegram and search for **`@BotFather`** (verified with a blue checkmark).
2. Send `/newbot` and follow the prompts to choose a display name (e.g. `Sports Alert Monitor`) and a username ending in `bot` (e.g. `sports_alert_monitor_bot`).
3. `@BotFather` will reply with an HTTP API token like:
   `1234567890:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxx`
4. Keep this token private.

### 2. Get Each Contact's `chat_id`
Telegram bots can only message users who have started a conversation with the bot first:
1. Have each emergency contact open your bot link (`t.me/<your_bot_username>`) and tap **Start** (or send `/start`).
   - *Tip*: You can also add the bot to a shared **Telegram Group** for coaches/family and send a message in the group.
2. To find their `chat_id`, open this URL in your browser (replace `<YOUR_BOT_TOKEN>`):
   ```text
   https://api.telegram.org/bot<YOUR_BOT_TOKEN>/getUpdates
   ```
3. Look for `"chat":{"id":123456789,"first_name":"..."}` (group IDs start with `-`, e.g. `-1001234567890`).

### 3. Configure & Select Contacts in the App
1. Open the **Profile** tab in the app.
2. Under **Telegram Emergency Alerts**:
   - Paste your `@BotFather` token into the **API Token** field (or set `VITE_TELEGRAM_BOT_TOKEN=...` in a `.env` file before building).
   - Toggle the button to **Enabled**.
   - Enter a **Contact Name** and **Chat ID**, then click **Add**.
   - Use the **checkbox** next to each contact to choose which contacts receive alerts.
3. Tap **Send Test Telegram Alert** to confirm delivery.

Whenever `TachycardiaBackend` detects a rapid spike or supramaximal `HRmax` breach, it automatically sends an alert message to every checked contact (with a 30-second cooldown).

---

## Part 2: Packaging as an Android APK (Android Studio)

### Prerequisites
- **Node.js & `pnpm`** installed
- **Android Studio** installed (with Android SDK & Platform Tools)

### Step 1: Install Capacitor Android Tools (One-Time)
From `/home/Lucas/Desktop/Sports Alert Monitor`:

```bash
pnpm add -D @capacitor/cli
pnpm add @capacitor/android
npx cap init "Sports Alert Monitor" com.example.sportsalert --web-dir dist
pnpm build
npx cap add android
```

### Step 2: Verify Android Permissions
Open `android/app/src/main/AndroidManifest.xml` in Android Studio and ensure `<uses-permission android:name="android.permission.INTERNET" />` is present (Capacitor adds it by default; it is required for Telegram HTTPS requests).

If you later add Bluetooth Low Energy (BLE) sensor reading in Kotlin, also include:
```xml
<uses-permission android:name="android.permission.BLUETOOTH_SCAN" />
<uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
```

### Step 3: Build & Open in Android Studio
```bash
pnpm build && npx cap sync android
npx cap open android
```
Wait for Gradle sync in Android Studio to finish.

### Step 4: Run on a Phone or Build the `.apk`
- **Run directly on your Android phone**:
  1. On your phone, enable **Settings → Developer Options → USB Debugging**.
  2. Connect via USB, accept the RSA prompt, select your phone in Android Studio's device bar, and click **Run (▶)**.
- **Generate an installable `.apk` file**:
  1. In Android Studio, click **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
  2. When finished, click **locate** in the notification (or find it at `android/app/build/outputs/apk/debug/app-debug.apk`).
  3. Copy `app-debug.apk` to any Android phone and open it to install.

### Updating the APK After Code Changes
Whenever you edit files in `src/` (or update `.env`):
```bash
pnpm build && npx cap sync android
```
Then rebuild/run in Android Studio.
