# TATKAL SAFARI — MPOnline Safari AutoFill Extension

A Chrome / Edge (Manifest V3) browser extension for fast, reliable form auto-fill on `https://forest.mponline.gov.in/*`, built by **Yashsoft Solution**.

## Features
- **Private Extension Lock (`auth.js`):**
  - Protects Popup, Dashboard, Background Worker, and Content Script behind a persistent login session (`chrome.storage.local`).
  - Uses PBKDF2-SHA256 salted verification locally, or optional remote verification via Cloudflare Workers (`auth-worker/worker.js`).
  - Includes 5-attempt brute-force cooldown lockout and 1-click Logout.
- **Dedicated MPOnline Portal Login Card:**
  - Save your MPOnline login ID & password once on the Dashboard (masked by default with eye-icon toggles and delete option).
  - Includes a **RoboForm-style Save Login prompt** (`Save` / `Not Now`) when logging in directly on `forest.mponline.gov.in`.
- **Booking Profiles & Single-Active Switch:**
  - Create, edit, duplicate, search, filter, and delete tourist booking profiles (Profile Title, Entry Gate, and 1–6 Tourists).
  - Round ON/OFF toggle switch on each card highlights the active profile in green (only one active profile at a time, synced in real time with the Popup).
- **Smart Form Auto-Fill (`content.js`):**
  - Trigger via **`Alt + F`**, the extension Popup (**Run Auto-Fill Now**), the floating badge, or any **inline favicon icon** on form fields (including login fields).
  - Automatically checks the **Declaration** checkbox (`#ChkDeclaration`), handles ASP.NET WebForms postbacks, and scrolls/focuses `#txtCaptchatext` for quick manual captcha entry.

## Project Structure
- `manifest.json` — Manifest V3 configuration, permissions, content scripts, and web-accessible icons
- `auth.js` — Shared authentication & session module
- `background.js` — Service worker handling messages, auth gating, and script injection
- `popup.html` / `popup.js` — Compact extension popup with active profile toggle, switcher, and auto-fill trigger
- `dashboard.html` / `dashboard.js` — Admin dashboard for portal login, profile management, and support info
- `content.js` — Page auto-fill engine, inline favicon badges, and save-login prompt
- `auth-worker/` — Optional Cloudflare Worker script for remote multi-device auth control

## Installation (Developer Mode)
1. Open `chrome://extensions` in Chrome or Edge.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select this folder (`safari`).
4. Click the **TATKAL SAFARI** extension icon -> **Please Login →** to sign in on the Dashboard.
