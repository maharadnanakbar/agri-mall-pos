# Akbar Sons POS — SaaS

Pesticide, seed & fertilizer shop billing software — sold as a licensed product to agri shops (one-time license: 1-year or lifetime).

- **PC app:** Windows desktop via Tauri v2 (`.msi` / `.exe`)
- **Mobile app:** Android via Capacitor 8 (`.apk`)
- **Offline-first:** full functionality without internet; data lives on the device.
- **Sync (FREE):** each shop's own Google Sheet + Apps Script — no Client ID, no API, no cost.
- **Backup:** daily auto-backup on device + optional Google Drive folder backup (Drive for Desktop, free, no API).

## Repo layout

```
pos-base.html          # shared app — ALL features live here (single file)
build.py               # desktop build: pos-base.html -> src/index.html + Tauri injections
src-tauri/             # PC app shell (Rust, 8 native commands only)
android/ + mobile/     # mobile app (Capacitor)
capacitor.config.json
test-frontend.js       # jsdom test suite (run: node test-frontend.js)
modules/               # feature modules (development) — inlined into pos-base.html at integration
.github/workflows/     # build.yml (Windows) + android.yml (APK)
```

## Build

```sh
npm ci
npx tailwindcss -i src/css/input.css -o src/css/app.css --minify
python3 build.py            # -> src/index.html
npx tauri build             # Windows installer (or push to GitHub Actions)
npx cap sync android        # Android
```

## Tests

```sh
node test-frontend.js
```

All tests must pass before any release. The app must render in jsdom with zero JS errors.

## License model (Phase 4)

Licensed one-time per shop: **1-year** (expires) or **lifetime** (no expiry). Each shop installs the app and activates with a license key issued by Akbar Sons. The license hook lives in `modules/license.js` (inlined into `pos-base.html`); the activation backend is built in Phase 4.

## Data

A fresh install starts with an **empty database** — no demo shop data is bundled. A first-run setup screen collects the shop's name, phones, address, dealer licence number and Admin PIN. An optional demo dataset (clearly fake names) can be loaded from Settings and wiped with one click.

Developed by Mahar Adnan Akbar.
