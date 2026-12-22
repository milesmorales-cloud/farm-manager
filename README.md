# Farm Manager

![React](https://img.shields.io/badge/React-TypeScript-61DAFB?logo=react&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-Tailwind_v4-646CFF?logo=vite&logoColor=white)
![Capacitor](https://img.shields.io/badge/Capacitor_8-Android-119EFF?logo=capacitor&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-Postgres_%2B_RLS-3ECF8E?logo=supabase&logoColor=white)
![Dexie.js](https://img.shields.io/badge/Dexie.js-Offline--First-0F6FBF)

Farm Manager is a field-ready Android app for tracking farm sales, debtors, budgets, losses and reminders. It works fully offline with Dexie.js and syncs to Supabase Postgres whenever a connection is available.

## Download (Android APK)

[**Download FarmManager-v1.0.0.apk**](https://github.com/milesmorales-cloud/farm-manager/releases/latest/download/FarmManager-v1.0.0.apk)

Open the file on your phone and allow **Install unknown apps** for your browser or file manager when prompted. Future updates arrive automatically via OTA, so you don't need to reinstall.

## Key Features

- **Offline-first sync:** Dexie.js local database with Supabase Postgres sync.
- **Offline-safe Google OAuth:** deep link `com.farmmanager.app://auth-callback`.
- **Expandable catalog:** Categories → Activities → Products with preset unit pricing.
- **Daily Sales:** price snapshots and a Debtors ledger (partial payments, owner approval, WhatsApp/SMS share).
- **Budgets:** Seasonal/Monthly budgets with 80%/100% overspend alerts and Loss logging.
- **Offline Reminders:** instructions, label photos and native local notifications.
- **Offline PDF Reports:** generated on-device with `jsPDF`.
- **Field-ready UI:** `glisse` liquid-glass design, ≥44px tap targets, no-zoom lock and Android backstack.

## Tech Stack

| Layer | Technology |
| --- | --- |
| Frontend | React, TypeScript, Vite, Tailwind CSS v4, `glisse` |
| Offline DB | Dexie.js (IndexedDB) |
| Backend | Supabase (Postgres, Auth, Row Level Security) |
| Mobile & OTA | `Capacitor 8` + `@capgo/capacitor-updater` |
| PDF Export | `jsPDF` + `jspdf-autotable` |

## Local Development

1. Clone the repo and install dependencies:

   ```bash
   git clone https://github.com/milesmorales-cloud/farm-manager.git
   cd farm-manager
   npm install
   ```

2. Set up Supabase. Run `001_initial_schema.sql` in the Supabase SQL Editor, then grant API access:

   ```sql
   GRANT USAGE ON SCHEMA public TO authenticated;
   GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
   ```

   Then enable the **Google** provider under Authentication → Providers, and add both redirect URLs under Authentication → URL Configuration:

   ```text
   http://localhost:5173
   com.farmmanager.app://auth-callback
   ```

3. Create `.env.local` in the project root:

   ```bash
   VITE_SUPABASE_URL=https://<your-project>.supabase.co
   VITE_SUPABASE_ANON_KEY=<your-anon-key>
   VITE_OTA_MANIFEST_URL=https://github.com/milesmorales-cloud/farm-manager/releases/latest/download/version.json
   ```

4. Start the dev server:

   ```bash
   npm run dev
   ```

## Android Build & OTA Releases

### One-time APK build (Gradle)

Gradle is only needed for the first install or native changes (plugins, manifest, Java). It requires **JDK 21**; set it via `org.gradle.java.home` in `android/gradle.properties`.

```bash
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
# Output: android/app/build/outputs/apk/debug/app-debug.apk
```

### Web OTA update (no Gradle)

```bash
OTA_BASE_URL="https://github.com/milesmorales-cloud/farm-manager/releases/latest/download" npm run ota:pack 1.0.1
```

Upload `releases/version.json` and `releases/farm-manager-1.0.1.zip` to a new GitHub Release (`v1.0.1`).

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite dev server |
| `npm run build` | Typecheck and build for production |
| `npm run lint` | Run ESLint |
| `npm run ota:pack <ver>` | Package a web OTA bundle and `version.json` |
