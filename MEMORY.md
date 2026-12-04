# TATKAL SAFARI — Agent Memory

## Project Overview
- **Workspace:** `c:\Users\Pcc\Desktop\safari`
- **Target Site:** `https://forest.mponline.gov.in/*` (ASP.NET WebForms, `LoginUserProfilePage.aspx`)
- **Stack:** Chrome Extension Manifest V3 (Vanilla JS + HTML + CSS, zero build step, strict CSP — no inline `on*` handlers).

## Architecture & Key Files
- `manifest.json`: Loads `["auth.js", "content.js"]` at `document_idle` on `https://forest.mponline.gov.in/*`; exposes `icons/favicon-16x16.png` and `icons/favicon-32x32.png` via `web_accessible_resources`.
- `auth.js`: Shared auth module (`globalThis.YSFillXAuth`).
  - Stores **only** SHA-256 `allowedEmailHash` and PBKDF2-SHA256 `passwordHash` (never plain-text credentials).
  - Supports optional remote Cloudflare Worker (`AUTH_CONFIG.workerUrl`) or local PBKDF2 fallback.
  - Session stored in `chrome.storage.local` under `ysfillxAuthSession`; 5-attempt lockout under `ysfillxAuthLockout`.
- `background.js`: Imports `auth.js`; gates `RUN_AUTOFILL`, `GET_STORED_DATA`, `SAVE_DATA`, `CLEAR_DATA` on `YSFillXAuth.isAuthenticated()`. `purgeTestProfiles()` permanently removes any seeded dummy profiles (`test_safari_profile`, `test_safari_profile_v2`, or `isTestProfile: true`) on install, startup, and worker init. There is **no** test-profile seeder in the active code (only in the legacy `backup.zip`).
- `popup.html` & `popup.js`:
  - Locked state shows a simple **"Please Login →"** button that opens `dashboard.html`.
  - Unlocked state shows Active Profile card + toggle, collapsible Switch Profile list, **Run Auto-Fill Now**, **Open Dashboard**, and Logout button.
- `dashboard.html` & `dashboard.js`:
  - Protected by `#auth-gate` overlay + `#btn-dashboard-logout`.
  - **MPOnline Portal Login Card:** Saved under `ysfillxPortalLogin` (`{ loginEmail, loginPassword, autofillLogin }`), masked inputs with eye toggles and delete button.
  - **Profile Cards (`autofillData`):** `{ profiles: { [id]: profile }, activeProfileId }`. Only Profile Title, Entry Gate, and 1–6 Tourists (no bank/emergency/alert fields; no empty-row padding).
  - **Active State:** Green card highlight + green `Active` badge (hidden when OFF) + round ON/OFF `.toggle-card-active` switch (single active profile at a time, synced via `chrome.storage.onChanged`).
  - **Modal:** Light header, compact sizing, hidden scrollbar (`scrollbar-width: none`).
- `content.js`:
  - `handleAutoFill()` gates on `YSFillXAuth.isAuthenticated()`.
  - `loadActiveProfile()` merges `autofillData` with `ysfillxPortalLogin`.
  - Inline favicon badges attach to Entry Gate, Tourist rows, and Login form fields (`#txtuserName`, `#txtPassword`); clicking any badge triggers full `handleAutoFill()`.
  - Declaration checkbox (`#ChkDeclaration`) is checked both normally and on `isResume` postback.
  - CAPTCHA (`#imgCaptcha` / `#txtCaptchatext`) is **never** auto-solved; `fillMathCaptcha()` scrolls into view and focuses `#txtCaptchatext` for manual entry.
  - RoboForm-style Save Login prompt (`ysfillxPendingSaveLogin`) captures MPOnline login submissions and offers `Save` / `Not Now`.

## Conventions & Rules
- Never store plain-text extension login credentials or comments containing them.
- Never implement or assist with CAPTCHA solving/bypassing.
- Always run `node --check` on modified `.js` files and verify `0` inline event handlers in `.html` files.
