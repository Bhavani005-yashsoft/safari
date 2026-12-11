/**
 * MPOnline TATKAL SAFARI - Content Script (ASP.NET WebForms Edition)
 *
 * Target: https://forest.mponline.gov.in/*
 * Purpose: Reliable auto-filler for ASP.NET WebForms with postback handling
 *
 * Features:
 * - ONE config object (SELECTORS) at the top for easy maintenance
 * - Fills ONLY these sections from the active profile:
 *     1. LOGIN FORM (when on LoginUserProfilePage.aspx showing login view):
 *        - Email/User ID input, Password input, focus Captcha answer input
 *        - Does NOT auto-click LOGIN button
 *     2. BOOKING FORM (when on LoginUserProfilePage.aspx showing booking view):
 *        - Entry Gate dropdown (with change / ASP.NET events)
 *        - Tourist rows (up to 6): Name, Gender, Age, Father/Husband,
 *          Nationality, ID Proof, ID Proof No.
 *        - Declaration Checkbox
 *        - Simple math Captcha (focuses answer input for manual entry)
 * - Bank details and all other fields are intentionally left untouched
 * - Reads active profile from chrome.storage.local
 * - Smart mode detection: distinguishes Login form vs Booking form
 */

(function() {
  'use strict';

  // ============================================
  // SELECTOR MAP (single place to update if the portal changes)
  // ============================================
  // This is the ONLY place selectors are defined. Everything below reads
  // from this object, so updating a portal field means editing one line here.
  const SELECTORS = {
    // ---- 0. SEAT SELECTION ----
    // Live DOM: div.jeep_dv (vehicle container), div.seat_dv[name^="V"] (seat elements)
    // Inside each seat_dv: seat buttons/inputs with onclick handlers like SecondVechile(...)
    // Seats to ignore: disabled, booked (red/#FF0000/rgb(255, 0, 0)), already selected (green/rgb(29, 192, 29))
    seatSelection: {
      vehicleContainer: 'div.jeep_dv, div.jeep_div, .jeep_dv, div.bus-dv, .bus-dv',
      seatElement: 'div.seat_dv[name^="V"], div.bus-seat, .bus-seat, div.seat, .seat',
      seatButton: 'div.bus-seat[onclick], div.seat[onclick], .bus-seat[onclick], .seat[onclick], [onclick], button, input[type="button"], a, div.bus-seat, div.seat',
      // Seat state detection via inline style/color
      bookedColor: ['rgb(255, 0, 0)', '#FF0000', '#ff0000', 'red'],
      selectedColor: ['rgb(29, 192, 29)', '#1DC01D', '#1dc01d', 'green'],
      // Vehicle identifier attribute
      vehicleNameAttr: 'name'
    },

    // ---- 1. ENTRY GATE ----
    // Live DOM: select#DDLEntryGate (or select[name$="$DDLEntryGate"])
    // inside table#Table2, in the row containing "Please Select Entry Gate".
    entryGateTable: '#Table2',
    entryGateRowText: 'Please Select Entry Gate',
    entryGate: [
      'select#DDLEntryGate',
      'select[name$="DDLEntryGate"]',
      'select[name$="$DDLEntryGate"]',
      '#Table2 select',
      'select[id$="ddlEntryGate"]',
      'select[name$="ddlEntryGate"]',
      'select[id*="EntryGate"]',
      'select[name*="EntryGate"]'
    ].join(', '),

    // ---- 1b. DECLARATION CHECKBOX ----
    // Live DOM: input#ChkDeclaration[type="checkbox"] (or input[name$="$ChkDeclaration"])
    declarationCheckbox: [
      'input#ChkDeclaration[type="checkbox"]',
      'input[name$="ChkDeclaration"]',
      'input[name$="$ChkDeclaration"]',
      'input[id$="ChkDeclaration"][type="checkbox"]',
      'input[id*="ChkDeclaration"][type="checkbox"]',
      'input[name*="ChkDeclaration"][type="checkbox"]'
    ].join(', '),

    // ---- 2. TOURIST ROWS (up to 6) ----
    // Live DOM: table#VisitorTableFull (Full Vehicle) or #VisitorTable (Single/Seat).
    // Field selectors are evaluated INSIDE each tourist row, so they stay relative
    // and keep working even if surrounding page IDs change.
    touristRows: {
      // Exact live containers for each booking mode.
      exactContainerFull: '#VisitorTableFull',
      exactContainerSingle: '#VisitorTable',

      // Optional fallback container. If it is not found we auto-detect rows
      // from the tourist Name inputs below.
      container: [
        '#VisitorTableFull',
        '#VisitorTable',
        'table[id*="Tourist"]',
        'table[id*="tourist"]',
        'table[id*="gvTourist"]',
        'table[id*="grdTourist"]',
        'div[id*="Tourist"]',
        'div[id*="tourist"]'
      ].join(', '),

      // A single row inside the tourist table.
      row: 'tr',

      // Field selectors, relative to the row element.
      // Name selector covers both Full Vehicle (TouristName, TouristFullName, txtTouristName)
      // and Single/Seat (VisitorName, VisitorFullName, txtVisitorName, txtVisitorNameFull) modes,
      // using case-insensitive matching and excluding Father/Husband/Guardian inputs.
      name: 'input[id*="TouristName" i], input[name*="TouristName" i], input[id*="txtTouristName" i], input[id*="TouristFullName" i], input[name*="TouristFullName" i], input[id*="VisitorsName" i], input[name*="VisitorsName" i], input[id*="txtVisitorsName" i], input[id*="VisitorName" i], input[name*="VisitorName" i], input[id*="txtVisitorName" i], input[id*="VisitorFullName" i], input[name*="VisitorFullName" i], input[id*="txtVisitorNameFull" i], input[id*="txtName" i]:not([id*="Father" i]):not([id*="Husband" i]):not([id*="Guardian" i]), input[name*="txtName" i]:not([name*="Father" i]):not([name*="Husband" i]):not([name*="Guardian" i])',
      gender: 'select[id*="drpGender" i], select[id*="TouristGender" i], select[name*="TouristGender" i], select[id*="ddlGender" i], select[name*="Gender" i], select[id*="Sex" i], select[name*="Sex" i], input[type="radio"][id*="Gender" i], input[type="radio"][name*="Gender" i], input[type="radio"][id*="Sex" i], input[type="radio"][name*="Sex" i]',
      age: 'input[id*="TouristAge" i], input[name*="TouristAge" i], input[id*="txtAge" i], input[id*="txtage" i], input[name*="Age" i], input[id*="age" i]',
      fatherHusbandName: 'input[id*="FatherHusband"], input[id*="FatherOrHusband"], input[name*="Father"], input[id*="Husband"], input[id*="txtFatherName"], input[id*="Guardian"], input[name*="Guardian"]',
      nationality: 'select[id*="Nationality" i], select[name*="Nationality" i], select[id*="Country" i], select[name*="Country" i]',
      idProof: 'select[id*="Proof" i], select[name*="Proof" i], select[id*="IDType" i], select[id*="IdType" i], select[name*="IDType" i], select[id*="DocumentType" i], select[name*="DocumentType" i]',
      idProofNo: 'input[id*="IDProofNo" i], input[id*="ProofNo" i], input[id*="IDNumber" i], input[name*="IDProofNo" i], input[name*="ProofNo" i], input[id*="DocumentNo" i], input[name*="DocumentNo" i], input[id*="DocumentNumber" i]',
    },

    // ---- 2b. BOOKING MODE CONTAINERS ----
    // Visibility-aware detection of Single vs Full Vehicle booking sections.
    bookingMode: {
      fullVehicleContainer: '#divFullVehicle',
      singleSeatContainer: '#divAdVSingle, #divFDivSingle, #divSingle',
      fullVehicleTable: '#VisitorTableFull',
      singleSeatTable: '#VisitorTable',
      fullVehicleRowPrefix: 'TrVisitors',
      singleSeatRowPrefix: 'TrVisitor'
    },

    // ---- 3. MATH CAPTCHA ----
    mathCaptcha: {
      // The "Answer" box. Live DOM uses onkeypress="isNumber(...)" and/or
      // placeholder="Answer" inside the "Verify! You are human" block.
      answerInput: [
        'input[onkeypress*="isNumber"]',
        'input[placeholder*="Answer" i]',
        'input[placeholder*="answer"]',
        'input[id$="txtAnswer"]',
        'input[name$="txtAnswer"]',
        'input[id*="Answer"]',
        'input[name*="Answer"]',
        'input[id*="Captcha"]',
        'input[name*="Captcha"]'
      ].join(', '),

      // Elements that may hold the math question text.
      // Priority: "Verify! You are human" container → captcha/math elements.
      questionSources: [
        '[class*="verify"]',
        '[id*="verify"]',
        'label',
        'span[id*="Captcha"]',
        'span[id*="Math"]',
        'div[id*="Captcha"]',
        'div[id*="Math"]',
        '[id*="lblCaptcha"]',
        '[id*="lblMath"]',
        '[class*="captcha"]',
        '[class*="math"]'
      ].join(', '),

      // Text to look for in the captcha container to identify it.
      containerText: 'Verify! You are human'
    },

    // ---- 4. LOGIN FORM (LoginUserProfilePage.aspx - Login view) ----
    // Live DOM on Login page: txtuserName (Email Id), txtPassword, btnLogin, txtCaptchatext
    loginForm: {
      // Email / User ID input - exact inspected selectors
      userId: [
        'input#txtuserName',
        'input[name$="$txtuserName"]',
        'input[placeholder="Email Id"]',
        'input[name$="txtuserName"]',
        'input[id$="txtuserName"]',
        'input[type="email"]',
        'input[type="text"][name*="email" i]',
        'input[type="text"][id*="email" i]'
      ].join(', '),

      // Password input - exact inspected selectors
      password: [
        'input#txtPassword',
        'input[name$="$txtPassword"]',
        'input[placeholder="Password"][type="password"]',
        'input[name$="txtPassword"]',
        'input[id$="txtPassword"]',
        'input[name*="Password" i][type="password"]',
        'input[id*="Password" i][type="password"]',
        'input[type="password"]'
      ].join(', '),

      // LOGIN button (for detection only - we do NOT auto-click)
      loginButton: [
        'input#btnLogin[type="submit"]',
        'input[name$="btnLogin"]',
        'input[id$="btnLogin"]',
        'button[id*="Login" i]',
        'input[type="submit"][value*="Login" i]',
        'input[type="button"][value*="Login" i]'
      ].join(', '),

      // Captcha answer input on login page (same as booking page)
      captchaAnswer: [
        'input#txtCaptchatext',
        'input[id$="txtCaptchatext"]',
        'input[name$="txtCaptchatext"]',
        'input[placeholder*="Answer" i]',
        'input[id*="Answer" i]',
        'input[name*="Answer" i]'
      ].join(', '),

      // Image captcha element (for detection)
      captchaImage: [
        'img#imgCaptcha',
        'img[id$="imgCaptcha"]',
        'img[id*="Captcha" i]'
      ].join(', ')
    },

    // ---- 4b. KIOSK LOGIN FORM (forest.mponline.gov.in/KioskLogin.aspx) ----
    // Live DOM: input#txtLoginId, input#txtPwd, input#btnSubmit
    kioskLogin: {
      userId: [
        'input#txtLoginId',
        'input[name="ctl00$ContentPlaceHolder1$txtLoginId"]',
        'input[name$="$txtLoginId"]',
        'input[id$="txtLoginId"]'
      ].join(', '),
      password: [
        'input#txtPwd',
        'input[name="ctl00$ContentPlaceHolder1$txtPwd"]',
        'input[name$="$txtPwd"]',
        'input[id$="txtPwd"]'
      ].join(', '),
      submitButton: [
        'input#btnSubmit',
        'input[name="ctl00$ContentPlaceHolder1$btnSubmit"]',
        'input[name$="$btnSubmit"]',
        'input[id$="btnSubmit"]'
      ].join(', ')
    },

    // ---- 4c. PAYMENT LOGIN FORM (mponline.gov.in/Portal/Services/CommonPayment/frmPaymentLogin.aspx) ----
    // Live DOM: KIOSK radio, div#Divkiosk (or #DivKiosk), input#userid, input#passwd (or #psswd),
    // Login image button input#Image1 (src="/quick_links/images/button_02.png")
    paymentLogin: {
      container: '#Divkiosk, #DivKiosk, .media-login',
      kioskRadio: [
        'input[type="radio"][id*="kiosk" i]',
        'input[type="radio"][name*="kiosk" i]',
        'input[type="radio"][value*="kiosk" i]'
      ].join(', '),
      userId: [
        '#Divkiosk input#userid',
        '#Divkiosk input[name="userid"]',
        '#DivKiosk input#userId',
        '#DivKiosk input[name="userId"]',
        'input#userid[name="userid"]',
        'input#userId[name="userId"]'
      ].join(', '),
      password: [
        '#Divkiosk input#passwd',
        '#Divkiosk input[name="passwd"]',
        '#Divkiosk input#psswd',
        '#Divkiosk input[name="psswd"]',
        '#Divkiosk input[type="password"]',
        '#DivKiosk input#passwd',
        '#DivKiosk input[name="passwd"]',
        '#DivKiosk input#psswd',
        '#DivKiosk input[name="psswd"]',
        '#DivKiosk input[type="password"]',
        'input#passwd[name="passwd"]',
        'input#psswd[name="psswd"]'
      ].join(', '),
      loginButton: [
        '#Divkiosk input#Image1',
        '#Divkiosk input[name="Image1"]',
        '#Divkiosk input[type="image"][src*="button_02" i]',
        '#Divkiosk input[type="image"][onclick*="validate" i]',
        '#Divkiosk input[type="submit"][value*="Login" i]',
        '#Divkiosk input[type="button"][value*="Login" i]',
        '#Divkiosk button',
        '#DivKiosk input#Image1',
        '#DivKiosk input[name="Image1"]',
        '#DivKiosk input[type="image"][src*="button_02" i]',
        '#DivKiosk input[type="image"][onclick*="validate" i]',
        '#DivKiosk input[type="submit"][value*="Login" i]',
        '#DivKiosk input[type="button"][value*="Login" i]',
        '#DivKiosk button',
        '.media-login input#Image1',
        '.media-login input[type="image"][src*="button_02" i]',
        '.media-login input[type="submit"][value*="Login" i]',
        '.media-login input[type="button"][value*="Login" i]',
        '.media-login button',
        'form#form1 input#Image1[type="image"]',
        'input#Image1[type="image"][name="Image1"]'
      ].join(', ')
    },

    // ---- 4d. PAYMENT METHOD SELECTION (ConfirmPaymentMethod.aspx) ----
    // Live DOM: table#rdKioskPaymentMethod, radio#rdKioskPaymentMethod_0 (name="rdKioskPaymentMethod",
    // value="CSH", "Pay using MPOnline Kiosk"), submit button input#cmdMethod[name="cmdMethod"][value="Proceed to Payment"]
    paymentMethod: {
      container: '#rdKioskPaymentMethod, #rdkioskpaymentmethod, table.radiotable',
      kioskPayRadio: [
        'input#rdKioskPaymentMethod_0',
        'input[name="rdKioskPaymentMethod"][value="CSH"]',
        'input[name="rdKioskPaymentMethod"][value="CGM"]',
        'input#rdkioskpaymentmethod_0',
        'input[name="rdkioskpaymentmethod"][value="CSH"]',
        'input[name="rdkioskpaymentmethod"][value="CGM"]',
        'input[type="radio"][name*="kioskpaymentmethod" i][value="CSH" i]',
        'input[type="radio"][name*="kioskpaymentmethod" i][value="CGM" i]'
      ].join(', '),
      proceedButton: [
        'input#cmdMethod',
        'input[name="cmdMethod"]',
        'input#cmdmethod',
        'input[name="cmdmethod"]',
        'input[type="submit"][value*="Proceed to Payment" i]',
        'input.confirm-pay-button[type="submit"]'
      ].join(', ')
    },

    // ---- 4e. CONFIRM PAYMENT PAGE (ConfirmPayment.aspx / Server.Transfer on ConfirmPaymentMethod.aspx) ----
    // Live DOM: form#frmConfirmPayment, input#passwd[name="passwd"] (Re-enter Password)
    // Confirm Payment button MUST remain manual (never auto-clicked).
    confirmPayment: {
      form: 'form#frmConfirmPayment, form[name="frmConfirmPayment"]',
      password: [
        'form#frmConfirmPayment input#passwd',
        'form#frmConfirmPayment input[name="passwd"]',
        'input#passwd[name="passwd"][type="password"]',
        'input#passwd[type="password"]'
      ].join(', ')
    },

    // ---- 5. BOOKING FORM DETECTION (LoginUserProfilePage.aspx - Booking view) ----
    // Used to distinguish between Login form and Booking form
    bookingFormIndicators: [
      'select#DDLEntryGate',
      'select[name$="DDLEntryGate"]',
      'table#VisitorTableFull',
      'table#VisitorTable',
      '#divAdVSingle',
      '#divFDivSingle',
      'div.jeep_dv',
      'div.seat_dv[name^="V"]',
      'input#ChkDeclaration',
      'input[name$="ChkDeclaration"]',
      'input[id*="TouristName"]',
      'input[id*="txtVisitorName" i]',
      'select[id*="drpGenderfuLL"]'
    ].join(', ')
  };

  // ============================================
  // CONFIGURATION & CONSTANTS
  // ============================================
  const CONFIG = {
    buttonId: 'mponline-autofill-btn',
    buttonLabel: '⚡ Auto-Fill',
    shortcutKey: 'f',
    shortcutAlt: true,
    messageType: 'RUN_AUTOFILL',
    storageKey: 'autofillData',
    extensionEnabledKey: 'ysfillxExtensionEnabled',

    // Postback handling
    postbackStabilizeDelay: 800,  // ms to wait after dropdown change for postback
    maxTouristRows: 6,
    selectorTimeout: 3000,  // ms to wait for elements

    // Resume-after-postback support. If the Entry Gate change causes a full
    // ASP.NET postback, the page reloads and this flag lets the content
    // script finish the tourist + captcha fill on the fresh page.
    resumeKey: 'autofillResumePending',
    resumeMaxAgeMs: 120000,       // ignore stale flags older than 2 minutes
    resumeDelayMs: 600,           // wait for the fresh DOM before resuming

    // Captcha auto-solve via Python API.
    // Base URL comes from .env (API_BASE_URL) or Dashboard -> Server Setup.
    captchaSolve: {
      enabled: true,         // auto-solve + fill the captcha answer via the API
      requestTimeoutMs: 8000
    },

    // Gmail OTP auto-fetch + auto-verify for ProcessToPayment.aspx
    // Base URL comes from .env (API_BASE_URL) or Dashboard -> Server Setup.
    gmailOtp: {
      enabled: true,
      requestTimeoutMs: 48000,  // 48 seconds – comfortably longer than server's ~35s IMAP poll window
      targetUrl: 'https://forest.mponline.gov.in/ProcessToPayment.aspx',
      autoClickSendOtp: true,
      mobileRowSelector: '#TrMobile',
      otpInputSelector: 'input#txtOTP[name="ctl00$ContentPlaceHolder1$txtOTP"]',
      verifyButtonSelector: 'input#btnVerifyServer[name="ctl00$ContentPlaceHolder1$btnVerifyServer"]',
      otpContainerSelectors: ['#divSenOTP', '#TrOTP'],
      resendButtonSelector: 'a#btnlinkresend',  // Resend OTP link
      maxAutoResends: 2,  // Auto-click Resend OTP if no email arrives within poll timeout
      errorContainerSelector: '#diverror.error, #diverror',  // Error message container
      autoClickProceedToPayment: true,
      proceedToPaymentSelector: 'input#btnprocesstopayment, input[name="ctl00$ContentPlaceHolder1$btnprocesstopayment"]',
      successContainerSelector: '#diverror.success, #divsuccess, div.success'
    },

    // Auto-submit booking form after captcha is solved (defaults to OFF for safety)
    autoClickSubmit: {
      enabled: true,
      submitButtonSelector: '#btnsubmit',
      delayMsAfterCaptcha: 300  // wait for captcha answer to register before clicking
    },

    // UI Enhancement settings
    badgeId: 'mponline-badge',
    highlightDuration: 1500,  // ms to show field highlight
    doubleClickGuardMs: 800,   // ms to debounce rapid clicks

    // Inline badge settings
    inlineBadgeClass: 'mponline-inline-badge',
    inlineBadgeContainerClass: 'mponline-inline-badge-container',
    inlineBadgeEnabled: true,
    inlineBadgeScanInterval: 1000,  // ms between scans for new fields
    inlineBadgeRepositionThrottle: 100  // ms throttle for reposition on scroll/resize
  };

  // ============================================
  // API SERVER CONFIG (dynamic, set in Dashboard -> Server Setup)
  // ============================================
  const SERVER_CONFIG_KEY = 'ysfillxServerConfig';
  const DEFAULT_API_BASE_URL = 'http://localhost:8765';

  function normalizeApiBaseUrl(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    return raw.replace(/\/+$/, '');
  }

  async function getApiBaseUrl() {
    // 1. Dashboard -> Server Setup override (chrome.storage).
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        const res = await chrome.storage.local.get(SERVER_CONFIG_KEY);
        const cfg = res && res[SERVER_CONFIG_KEY];
        const stored = cfg && normalizeApiBaseUrl(cfg.apiBaseUrl);
        if (stored) {
          log('[API] Base URL source: Dashboard ->', stored);
          return stored;
        }
      }
    } catch (err) {
      log('[API] Failed to read Dashboard server config:', err);
    }

    // 2. Bundled .env (API_BASE_URL) via the background worker.
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
        const resp = await chrome.runtime.sendMessage({ type: 'GET_API_BASE_URL' });
        const fromEnv = resp && normalizeApiBaseUrl(resp.apiBaseUrl);
        if (fromEnv) {
          log(`[API] Base URL source: ${resp.source || '.env'} ->`, fromEnv);
          return fromEnv;
        }
      }
    } catch (err) {
      log('[API] Failed to read API_BASE_URL from background/.env:', err);
    }

    log('[API] Base URL source: built-in default ->', DEFAULT_API_BASE_URL);
    return DEFAULT_API_BASE_URL;
  }

  async function getApiEndpoint(path) {
    return (await getApiBaseUrl()) + path;
  }

  // ============================================
  // STATE MANAGEMENT
  // ============================================
  let isButtonInjected = false;
  let activeProfile = null;
  let activeProfileMeta = null; // { id, title, updatedAt }
  let isFilling = false;        // Prevents duplicate auto-fill runs
  let lastFillTime = 0;         // Timestamp of last fill for debouncing
  let availableProfiles = [];   // All profiles for switch dropdown
  let badgeMenuOpen = false;    // Track menu state
  let modalObserver = null;     // Watches for Attention/overlay popups
  let isAutomationActive = false;
  let loginCaptureSetup = false;
  let expiryLockTimer = null;

  // Inline badge state
  let inlineBadges = new Map();  // element -> badge element mapping
  let inlineBadgeObserver = null;
  let inlineBadgeScanTimer = null;
  let inlineBadgeRepositionTimer = null;
  let isInlineBadgeScanRunning = false;

  // Gmail OTP Auto-Fill state
  let otpWatcherActive = false;
  let otpWatcherObserver = null;
  let otpLastFilledValue = null;
  let otpFilledTimestamp = 0;
  let otpIsProcessing = false;
  let otpVerifyInProgress = false;  // True during the ASP.NET verify postback window
  let proceedToPaymentClicked = false;  // Guard against double-clicking Proceed To Payment
  let sendOtpAutoClicked = false;  // Guard against double-clicking Send OTP on page load
  let otpAutoResendCount = 0;  // Number of automatic Resend OTP clicks on timeout
  let otpRequestedAtMs = 0;  // Timestamp when OTP was requested (for filtering stale emails)
                              // 0 = not yet set; set once by checkAndProcessOtp() with lookback
  let otpFetchController = null;  // AbortController for current in-flight OTP fetch
  const OTP_COOLDOWN_MS = 60000; // 60 second cooldown before re-checking

  /**
   * Safely triggers an ASP.NET WebForms __doPostBack by extracting it from a javascript: href
   * instead of clicking the link (which violates CSP).
   * @param {HTMLElement} el - Anchor or element with onclick/href containing __doPostBack
   * @returns {boolean} True if postback was triggered
   */
  function triggerAspNetPostback(el) {
    if (!el) return false;

    // Try onclick attribute first
    const onclick = el.getAttribute('onclick') || el.onclick?.toString() || '';
    // Try href attribute
    const href = el.getAttribute('href') || '';

    // Pattern to extract __doPostBack('eventTarget', 'eventArgument')
    // Handles: escaped quotes, different spacing, single/double quotes
    const postbackRegex = /__doPostBack\s*\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]*)['"]\s*\)/;

    let match = onclick.match(postbackRegex);
    if (!match) {
      match = href.match(postbackRegex);
    }

    if (match && typeof window.__doPostBack === 'function') {
      const eventTarget = match[1];
      const eventArgument = match[2] || '';
      log('[GmailOTP] Triggering __doPostBack:', eventTarget, eventArgument);
      try {
        window.__doPostBack(eventTarget, eventArgument);
        return true;
      } catch (e) {
        log('[GmailOTP] __doPostBack call failed:', e);
        return false;
      }
    }

    // If we have a javascript: href but no __doPostBack pattern matched,
    // it might be a different JS call - don't click it (CSP violation)
    if (href.startsWith('javascript:')) {
      log('[GmailOTP] Skipping javascript: href click (CSP protection):', href.substring(0, 100));
      return false;
    }

    // Fallback: if no __doPostBack pattern found and not a javascript: href,
    // try native click (safe for regular buttons/inputs)
    // BUT: don't click anchor tags as they might have javascript: handlers we didn't detect
    try {
      if (el.tagName === 'INPUT' || el.tagName === 'BUTTON') {
        HTMLInputElement.prototype.click.call(el);
      } else if (el.tagName === 'A') {
        // Don't click anchor tags - they might have onclick handlers with javascript:
        log('[GmailOTP] Skipping anchor tag click (potential CSP issue)');
        return false;
      } else {
        el.click();
      }
      return true;
    } catch (e) {
      log('[GmailOTP] Fallback click failed:', e);
      return false;
    }
  }

  /**
   * Tries to extract and trigger __doPostBack from any element's onclick/href.
   * Useful for elements that don't match the expected selectors.
   * @param {HTMLElement} el
   * @returns {boolean}
   */
  function tryTriggerAspNetPostbackFromElement(el) {
    if (!el) return false;
    return triggerAspNetPostback(el);
  }

  // ============================================
  // UTILITY FUNCTIONS
  // ============================================

  /**
   * Logs with consistent prefix
   */
  function log(...args) {
    console.log('[TATKAL SAFARI]', ...args);
  }

  /**
   * Best-effort visibility check that also works in test environments where
   * offsetParent is not implemented.
   */
  function isElementVisible(el) {
    if (!el) return false;
    if (el.offsetParent !== null) return true;
    try {
      if (el.getClientRects().length > 0) return true;
    } catch (error) {
      // ignore
    }
    return false;
  }

  /**
   * Returns true when the current page is a Search page (Search.aspx or SingleSeatSearch.aspx)
   * where Permit Type and Date must remain strictly manual.
   * @returns {boolean}
   */
  function isSearchPage() {
    try {
      const path = (window.location.pathname || '').toLowerCase();
      const href = (window.location.href || '').toLowerCase();
      return /\/(singleseat)?search\.aspx$/i.test(path) ||
             /\/(singleseat)?search\.aspx(\?|$|#)/i.test(href);
    } catch (_) {
      return false;
    }
  }

  /**
   * Safely clicks a modal close control without triggering CSP errors on javascript: hrefs.
   * @param {HTMLElement} btn
   * @returns {boolean}
   */
  function clickModalCloseControl(btn) {
    if (!btn) return false;
    const href = (btn.getAttribute('href') || '').trim().toLowerCase();
    const hasOnclick = !!btn.getAttribute('onclick');
    if (btn.tagName === 'A' && href.startsWith('javascript:') && !hasOnclick) {
      return false;
    }
    try {
      btn.click();
      return true;
    } catch (e) {
      log('[Modal] Close click failed:', e);
      return false;
    }
  }

  /**
   * Closes "Attention" / modal popups that block interaction on
   * LoginUserProfilePage.aspx (e.g. #AddOnInitialAlert, #popupNotice, #popupNoticeZone).
   * Only inspects visible modal/overlay containers so page buttons like
   * "Book Your Permit" are never clicked accidentally.
   * @returns {boolean} True if a modal was found and closed
   */
  function closeAttentionModal() {
    if (isSearchPage()) {
      return false;
    }

    const modalSelectors = [
      '#AddOnInitialAlert',
      '#popupNotice',
      '#popupNoticeZone',
      '#divAttention',
      '#divAlert',
      '#divMessage',
      '[id*="Attention" i]',
      '[id*="Alert" i]',
      '[id*="MessageBox" i]',
      '[id*="popup" i]',
      '[class*="attention" i]',
      '.overlay',
      '.ui-dialog',
      '.modal-dialog',
      '.popup-container',
      '[role="dialog"]',
      '.modal',
      '.popup',
      '[id*="modal" i]',
      '[class*="modal" i]'
    ];

    const closeControlSelector = [
      'input[id*="btnClose" i]',
      'input[id*="btnCancel" i]',
      'button[id*="btnClose" i]',
      'button[id*="btnCancel" i]',
      'a[id*="btnClose" i]',
      'a[id*="btnCancel" i]',
      'button.close',
      'a.close',
      'span.close',
      'div.close',
      '.close',
      '[aria-label*="Close" i]',
      '[title*="Close" i]',
      '[onclick*="close" i]',
      '[onclick*="hide" i]',
      '[onclick*="dismiss" i]',
      'input[value*="Close" i]',
      'input[value*="Cancel" i]'
    ].join(', ');

    const exactCloseLabelRe = /^(×|✕|✖|x|close|cancel|ok|dismiss)$/i;
    const seenModals = new Set();

    for (const sel of modalSelectors) {
      const modals = document.querySelectorAll(sel);
      for (const modal of modals) {
        if (seenModals.has(modal)) continue;
        seenModals.add(modal);

        // Never touch extension UI elements
        if (modal.id && (modal.id.startsWith('mponline-') || modal.id.startsWith('ysfillx-'))) {
          continue;
        }
        if (!isElementVisible(modal)) continue;

        // 1. Try explicit close control inside this visible modal
        const explicitBtns = modal.querySelectorAll(closeControlSelector);
        for (const btn of explicitBtns) {
          if (btn === modal || !isElementVisible(btn)) continue;
          log('[Modal] Closing modal via explicit close selector inside', sel);
          if (clickModalCloseControl(btn)) return true;
        }

        // 2. Fallback: look for a small exact-match close button/icon (e.g. "×", "Close", "OK")
        // inside this modal only (prefers deepest matching element).
        const candidates = Array.from(
          modal.querySelectorAll('button, input[type="button"], input[type="submit"], a, span, div')
        ).reverse();
        for (const el of candidates) {
          if (el === modal || !isElementVisible(el)) continue;
          const label = (el.value || el.textContent || '').replace(/\s+/g, ' ').trim();
          if (!label || label.length > 20) continue;
          if (exactCloseLabelRe.test(label)) {
            log('[Modal] Closing modal via exact control match:', label, 'inside', sel);
            if (clickModalCloseControl(el)) return true;
          }
        }
      }
    }

    return false;
  }

  /**
   * Injects the external (web-accessible) seat selection helper. CSP blocks
   * inline scripts and eval, so the helper is loaded from the extension origin
   * (allowed by script-src) and selects seats by calling the page's debugger-free
   * addRemoveVisitors directly, avoiding the debugger statement in Busds1.
   */
  let seatSelectScriptInjected = false;
  let seatSelectScriptInjecting = null;
  function injectSeatSelectScript() {
    if (seatSelectScriptInjecting) return seatSelectScriptInjecting;
    if (seatSelectScriptInjected) return Promise.resolve();
    seatSelectScriptInjecting = new Promise((resolve) => {
      try {
        const script = document.createElement('script');
        script.src = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL)
          ? chrome.runtime.getURL('seat_select.js')
          : 'seat_select.js';
        script.async = false;
        script.onload = () => {
          seatSelectScriptInjected = true;
          log('[SeatSelection] Injected external seat_select.js');
          resolve();
        };
        script.onerror = () => {
          log('[SeatSelection] Failed to load seat_select.js');
          resolve();
        };
        (document.head || document.documentElement).appendChild(script);
        setTimeout(() => { seatSelectScriptInjected = true; resolve(); }, 1000);
      } catch (e) {
        log('injectSeatSelectScript error:', e);
        resolve();
      }
    });
    return seatSelectScriptInjecting;
  }

  // Debounced version of closeAttentionModal for MutationObserver
  let modalCloseDebounceTimer = null;
  function closeAttentionModalDebounced() {
    if (modalCloseDebounceTimer) return; // Already scheduled
    modalCloseDebounceTimer = setTimeout(() => {
      modalCloseDebounceTimer = null;
      closeAttentionModal();
    }, 100); // 100ms debounce
  }

  /**
   * Returns true for controls we are allowed to fill (skips hidden,
   * checkbox, radio, button, submit, file inputs).
   */
  function isFillableControl(el) {
    if (!el) return false;

    const tag = el.tagName ? el.tagName.toLowerCase() : '';
    if (tag === 'select' || tag === 'textarea') return true;

    if (tag === 'input') {
      const type = (el.type || 'text').toLowerCase();
      return !['hidden', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image'].includes(type);
    }

    return false;
  }

  /**
   * Waits for an element to exist in DOM
   * @param {string} selector - CSS selector
   * @param {Element} [root=document] - Root element
   * @param {number} [timeout=CONFIG.selectorTimeout] - Timeout in ms
   * @returns {Promise<Element|null>}
   */
  function waitForElement(selector, root = document, timeout = CONFIG.selectorTimeout) {
    return new Promise((resolve) => {
      const element = root.querySelector(selector);
      if (element) return resolve(element);

      const observer = new MutationObserver(() => {
        const el = root.querySelector(selector);
        if (el) {
          observer.disconnect();
          resolve(el);
        }
      });

      observer.observe(root, { childList: true, subtree: true });

      setTimeout(() => {
        observer.disconnect();
        resolve(null);
      }, timeout);
    });
  }

  /**
   * Waits for multiple elements
   * @param {string} selector - CSS selector
   * @param {Element} [root=document] - Root element
   * @returns {Promise<NodeList>}
   */
  function waitForElements(selector, root = document) {
    return new Promise((resolve) => {
      const elements = root.querySelectorAll(selector);
      if (elements.length > 0) return resolve(elements);

      const observer = new MutationObserver(() => {
        const els = root.querySelectorAll(selector);
        if (els.length > 0) {
          observer.disconnect();
          resolve(els);
        }
      });

      observer.observe(root, { childList: true, subtree: true });

      setTimeout(() => {
        observer.disconnect();
        resolve(document.querySelectorAll(selector));
      }, CONFIG.selectorTimeout);
    });
  }

  /**
   * Sleeps for specified milliseconds
   * @param {number} ms - Milliseconds
   * @returns {Promise<void>}
   */
  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // ============================================
  // HELPER FUNCTIONS (Core Requirements)
  // ============================================

  /**
   * Sets a value using the native prototype setter when possible.
   * This keeps framework value-trackers (React/Vue/custom JS) in sync and
   * prevents React-style inputs from reverting to blank.
   */
  function setNativeValue(el, value) {
    const tagName = el.tagName.toLowerCase();
    const proto = tagName === 'textarea'
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;

    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor && typeof descriptor.set === 'function') {
      descriptor.set.call(el, value);
    } else {
      el.value = value;
    }
  }

  /**
   * Dispatches the real DOM event sequence: input → change → blur.
   * Uses InputEvent when supported so listeners reading event.data work.
   */
  function dispatchFieldEvents(el, value) {
    try {
      if (typeof InputEvent === 'function') {
        el.dispatchEvent(new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          data: value,
          inputType: 'insertText'
        }));
      } else {
        el.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
      }
    } catch (error) {
      el.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    }

    el.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true }));
  }

  /**
   * Sets input value and dispatches input, change, and blur events.
   * Verifies the value actually stuck (retries once via native setter) so
   * fields never silently remain blank.
   * @param {HTMLInputElement|HTMLTextAreaElement} el - Input element
   * @param {string|number} val - Value to set
   * @returns {boolean} True if the value was actually applied
   */
  function setInputValue(el, val) {
    if (!el || el.disabled || el.readOnly) {
      log('setInputValue: Element disabled/readonly or null', el);
      return false;
    }

    try {
      const strVal = String(val);
      const tagName = el.tagName.toLowerCase();
      const type = (el.type || '').toLowerCase();

      // Handle different input types
      if (tagName === 'input') {
        if (type === 'checkbox' || type === 'radio') {
          const desired = (strVal === 'true' || strVal === '1' || strVal === 'on' || strVal === 'yes');
          el.checked = desired;
          el.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
          el.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true }));
          highlightField(el);
          return el.checked === desired;
        } else if (type === 'file') {
          log('setInputValue: Cannot set file input', el);
          return false;
        } else {
          // text, email, password, number, date, tel, hidden, etc.
          setNativeValue(el, strVal);
        }
      } else if (tagName === 'textarea') {
        setNativeValue(el, strVal);
      } else {
        log('setInputValue: Unsupported element type', tagName, el);
        return false;
      }

      // Retry once with the plain setter if the native setter did not stick.
      if (String(el.value) !== strVal) {
        el.value = strVal;
      }

      // Dispatch events for ASP.NET WebForms / React / Vue detection
      dispatchFieldEvents(el, strVal);

      const applied = String(el.value) === strVal;
      log(`setInputValue: ${tagName}[${el.name || el.id || 'no-id'}] = "${strVal}" ${applied ? '✓' : '(NOT APPLIED)'}`);

      // Highlight the filled field for visual feedback
      highlightField(el);

      return applied;
    } catch (error) {
      log('setInputValue error:', error, el);
      return false;
    }
  }

  /**
   * Sets select dropdown by matching option TEXT (case-insensitive)
   * Dispatches change event for postback handling
   * @param {HTMLSelectElement} selectEl - Select element
   * @param {string} text - Option text to match (case-insensitive)
   * @returns {boolean} True if matched and selected
   */
  function setSelectByText(selectEl, text) {
    if (!selectEl || selectEl.disabled) {
      log('setSelectByText: Element disabled or null', selectEl);
      return false;
    }

    try {
      const targetText = String(text).trim().toLowerCase();
      const options = selectEl.options;
      let matchedIndex = -1;

      if (!targetText) return false;

      const tokenize = (value) => String(value || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);

      const targetTokens = tokenize(targetText);

      // First pass: exact text match (case-insensitive)
      for (let i = 0; i < options.length; i++) {
        if (options[i].text.trim().toLowerCase() === targetText) {
          matchedIndex = i;
          break;
        }
      }

      // Second pass: token match - every target word must be present.
      // (Avoids "Female".includes("Male") style false positives.)
      if (matchedIndex === -1 && targetTokens.length > 0) {
        for (let i = 0; i < options.length; i++) {
          const optionTokens = tokenize(options[i].text);
          if (targetTokens.every((token) => optionTokens.includes(token))) {
            matchedIndex = i;
            break;
          }
        }
      }

      // Third pass: value match (exact text or token based)
      if (matchedIndex === -1) {
        for (let i = 0; i < options.length; i++) {
          const valueText = String(options[i].value).trim().toLowerCase();
          const valueTokens = tokenize(valueText);
          if (valueText === targetText ||
              (targetTokens.length > 0 && targetTokens.every((token) => valueTokens.includes(token)))) {
            matchedIndex = i;
            break;
          }
        }
      }

      // Fourth pass: common abbreviations (e.g. Male ↔ M, Female ↔ F)
      if (matchedIndex === -1) {
        const aliases = { male: ['m'], female: ['f'], other: ['o'] };
        const wanted = aliases[targetText];
        if (wanted) {
          for (let i = 0; i < options.length; i++) {
            const optText = options[i].text.trim().toLowerCase();
            const optValue = String(options[i].value).trim().toLowerCase();
            if (wanted.includes(optText) || wanted.includes(optValue)) {
              matchedIndex = i;
              break;
            }
          }
        }
      }

      if (matchedIndex === -1) {
        log(`setSelectByText: No match for "${text}" in`, selectEl);
        log('Available options:', Array.from(options).map(o => o.text));
        return false;
      }

      selectEl.selectedIndex = matchedIndex;
      // Also assign value for frameworks that listen to the value property.
      if (selectEl.value !== options[matchedIndex].value) {
        selectEl.value = options[matchedIndex].value;
      }

      // Dispatch events - CRITICAL for ASP.NET postback / __doPostBack.
      // Dispatching "change" also runs any inline onchange="__doPostBack(...)".
      selectEl.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
      selectEl.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
      selectEl.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true }));

      const applied = selectEl.selectedIndex === matchedIndex;
      log(`setSelectByText: ${selectEl.name || selectEl.id || 'no-id'} → "${options[matchedIndex].text}" (index ${matchedIndex}) ${applied ? '✓' : '(NOT APPLIED)'}`);

      // Highlight the filled dropdown for visual feedback
      highlightField(selectEl);

      return applied;
    } catch (error) {
      log('setSelectByText error:', error, selectEl);
      return false;
    }
  }

  /**
   * Sets select dropdown by VALUE (exact match)
   * @param {HTMLSelectElement} selectEl - Select element
   * @param {string} value - Option value to match
   * @returns {boolean}
   */
  function setSelectByValue(selectEl, value) {
    if (!selectEl || selectEl.disabled) return false;

    try {
      const targetValue = String(value).trim();
      for (let i = 0; i < selectEl.options.length; i++) {
        if (String(selectEl.options[i].value).trim() === targetValue) {
          selectEl.selectedIndex = i;
          selectEl.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
          selectEl.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
          selectEl.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true }));
          log(`setSelectByValue: ${selectEl.name || selectEl.id} → value="${targetValue}"`);

          // Highlight the filled dropdown for visual feedback
          highlightField(selectEl);

          return true;
        }
      }
      log(`setSelectByValue: No match for value "${value}"`);
      return false;
    } catch (error) {
      log('setSelectByValue error:', error);
      return false;
    }
  }

  // ============================================
  // STORAGE - Read Active Profile
  // ============================================

  /**
   * Loads the active profile from chrome.storage.local
   * Supports multiple storage formats:
   * 1. Dashboard format: { profiles: { profileId: {...} }, activeProfileId: '...' }
   * 2. Legacy format: { activeProfile: 'profileName', profiles: { profileName: {...} } }
   * 3. Flat format: { fieldKey: value, ... }
   * @returns {Promise<Object>} Normalized profile data with flat keys for filling functions
   */
  async function loadActiveProfile() {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
        activeProfile = {};
        return {};
      }
      const result = await chrome.storage.local.get([CONFIG.storageKey, 'ysfillxPortalLogin']);
      const stored = result[CONFIG.storageKey] || {};
      const portalLogin = result.ysfillxPortalLogin || null;

      let rawProfile = null;

      // Format 1: Dashboard format { profiles, activeProfileId }
      if (stored.profiles && stored.activeProfileId) {
        rawProfile = stored.profiles[stored.activeProfileId] || null;
        if (rawProfile) {
          log('Loaded active profile (dashboard format):', stored.activeProfileId, rawProfile);
        }
      }
      // Format 2: Legacy format { activeProfile, profiles }
      else if (stored.profiles && stored.activeProfile) {
        rawProfile = stored.profiles[stored.activeProfile] || null;
        if (rawProfile) {
          log('Loaded active profile (legacy format):', stored.activeProfile, rawProfile);
        }
      }
      // Format 3: Flat structure - use as-is
      else if (Object.keys(stored).length > 0) {
        rawProfile = stored;
        log('Loaded flat profile data:', rawProfile);
      }

      if (!rawProfile && !portalLogin) {
        activeProfile = {};
        return {};
      }

      // Normalize dashboard profile to flat keys expected by filling functions
      activeProfile = rawProfile ? normalizeProfileForFilling(rawProfile) : {};

      // Overlay global MPOnline Portal/Kiosk Login credentials if configured
      if (portalLogin && (portalLogin.loginEmail || portalLogin.loginPassword)) {
        if (portalLogin.loginEmail) activeProfile.loginEmail = String(portalLogin.loginEmail).trim();
        if (portalLogin.loginPassword) activeProfile.loginPassword = String(portalLogin.loginPassword).trim();
        activeProfile.autofillLogin = portalLogin.autofillLogin !== false;
      }

      log('Normalized profile for filling:', activeProfile);

      return activeProfile;
    } catch (error) {
      log('Error loading profile:', error);
      activeProfile = {};
      return {};
    }
  }

  /**
   * Normalizes the active dashboard profile into the structure used by the
   * fillers. ONLY Entry Gate, Tourist data, and Login Credentials are normalized
   * - bank details and every other field are intentionally ignored.
   *
   * Dashboard profile shape:
   *   { entryGate, tourists: [{ name, gender, age, fatherOrHusbandName,
   *                             nationality, idType, idNumber }],
   *     loginEmail, loginPassword, autofillLogin }
   */
  function normalizeProfileForFilling(profile) {
    const normalized = {};

    // Entry Gate
    if (profile.entryGate) {
      normalized.entryGate = String(profile.entryGate).trim();
    }

    // Login Credentials
    if (profile.loginEmail) {
      normalized.loginEmail = String(profile.loginEmail).trim();
    }
    if (profile.loginPassword) {
      normalized.loginPassword = String(profile.loginPassword).trim();
    }
    if (typeof profile.autofillLogin === 'boolean') {
      normalized.autofillLogin = profile.autofillLogin;
    }

    // Tourist rows (up to 6)
    const tourists = Array.isArray(profile.tourists) ? profile.tourists : [];
    normalized.tourists = tourists.slice(0, CONFIG.maxTouristRows).map((tourist) => ({
      name: (tourist && tourist.name) || '',
      gender: (tourist && tourist.gender) || '',
      age: (tourist && tourist.age) || '',
      fatherOrHusbandName: (tourist && (tourist.fatherOrHusbandName || tourist.fatherName)) || '',
      nationality: (tourist && tourist.nationality) || '',
      idType: (tourist && (tourist.idType || tourist.idProof)) || '',
      idNumber: (tourist && (tourist.idNumber || tourist.idProofNo)) || ''
    }));

    // Also expose indexed keys so inline badges can resolve individual fields.
    normalized.tourists.forEach((t, idx) => {
      normalized[`touristName_${idx}`] = t.name;
      normalized[`touristGender_${idx}`] = t.gender;
      normalized[`touristAge_${idx}`] = t.age;
      normalized[`touristFatherName_${idx}`] = t.fatherOrHusbandName;
      normalized[`touristNationality_${idx}`] = t.nationality;
      normalized[`touristIDProof_${idx}`] = t.idType;
      normalized[`touristIDProofNo_${idx}`] = t.idNumber;
    });

    return normalized;
  }

  // ============================================
  // PROFILE MANAGEMENT FOR BADGE MENU
  // ============================================

  /**
   * Loads all profiles from storage for the badge dropdown
   * @returns {Promise<Array>} Array of profile objects with id, title, updatedAt
   */
  async function loadAllProfiles() {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
        return [];
      }
      const result = await chrome.storage.local.get(CONFIG.storageKey);
      const stored = result[CONFIG.storageKey] || {};

      let profiles = {};

      // Format 1: Dashboard format { profiles, activeProfileId }
      if (stored.profiles && stored.activeProfileId !== undefined) {
        profiles = stored.profiles;
      }
      // Format 2: Legacy format { activeProfile, profiles }
      else if (stored.profiles) {
        profiles = stored.profiles;
      }

      // Convert to array
      const profileList = Object.entries(profiles).map(([id, data]) => ({
        id,
        title: data.profileTitle || `Profile ${id.slice(-6)}`,
        updatedAt: data.updatedAt || data.createdAt || 0
      }));

      // Sort: active first, then by updatedAt descending
      profileList.sort((a, b) => {
        const aActive = a.id === activeProfileMeta?.id;
        const bActive = b.id === activeProfileMeta?.id;
        if (aActive && !bActive) return -1;
        if (!aActive && bActive) return 1;
        return b.updatedAt - a.updatedAt;
      });

      availableProfiles = profileList;
      return profileList;
    } catch (error) {
      log('Error loading all profiles:', error);
      availableProfiles = [];
      return [];
    }
  }

  /**
   * Gets the active profile metadata (id, title) from storage
   * @returns {Promise<Object|null>} Profile metadata or null
   */
  async function loadActiveProfileMeta() {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
        return null;
      }
      const result = await chrome.storage.local.get(CONFIG.storageKey);
      const stored = result[CONFIG.storageKey] || {};

      // Format 1: Dashboard format { profiles, activeProfileId }
      if (stored.profiles && stored.activeProfileId) {
        const profile = stored.profiles[stored.activeProfileId];
        if (profile) {
          activeProfileMeta = {
            id: stored.activeProfileId,
            title: profile.profileTitle || 'Untitled',
            updatedAt: profile.updatedAt || 0
          };
          return activeProfileMeta;
        }
      }
      // Format 2: Legacy format { activeProfile, profiles }
      else if (stored.profiles && stored.activeProfile) {
        const profile = stored.profiles[stored.activeProfile];
        if (profile) {
          activeProfileMeta = {
            id: stored.activeProfile,
            title: profile.profileTitle || 'Untitled',
            updatedAt: profile.updatedAt || 0
          };
          return activeProfileMeta;
        }
      }

      activeProfileMeta = null;
      return null;
    } catch (error) {
      log('Error loading active profile meta:', error);
      activeProfileMeta = null;
      return null;
    }
  }

  // ============================================
  // FIELD HIGHLIGHTING (Visual Feedback)
  // ============================================

  /**
   * Highlights a filled field with a subtle animation
   * @param {Element} el - Element that was filled
   */
  function highlightField(el) {
    if (!el) return;

    const originalStyles = {
      boxShadow: el.style.boxShadow,
      borderColor: el.style.borderColor,
      transition: el.style.transition,
      outline: el.style.outline
    };

    // Apply highlight
    el.style.transition = 'all 0.2s ease';
    el.style.boxShadow = '0 0 0 3px rgba(37, 99, 235, 0.4)';
    el.style.borderColor = '#2563eb';
    el.style.outline = 'none';

    // Add a pulsing animation class
    el.classList.add('mponline-filled');

    // Restore after duration
    setTimeout(() => {
      el.style.boxShadow = originalStyles.boxShadow;
      el.style.borderColor = originalStyles.borderColor;
      el.style.transition = originalStyles.transition;
      el.style.outline = originalStyles.outline;
      el.classList.remove('mponline-filled');
    }, CONFIG.highlightDuration);
  }

  /**
   * Injects highlight animation styles
   */
  function injectHighlightStyles() {
    if (document.getElementById('mponline-highlight-styles')) return;

    const style = document.createElement('style');
    style.id = 'mponline-highlight-styles';
    style.textContent = `
      .mponline-filled {
        animation: mponline-pulse 1.5s ease-out;
      }
      @keyframes mponline-pulse {
        0% { box-shadow: 0 0 0 0 rgba(37, 99, 235, 0.5); }
        50% { box-shadow: 0 0 0 6px rgba(37, 99, 235, 0.2); }
        100% { box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.4); }
      }
    `;
    document.head.appendChild(style);
  }

  // ============================================
  // INLINE AUTO-FILL BADGES (RoboForm-style)
  // ============================================

  /**
   * Injects inline badge styles
   */
  function injectInlineBadgeStyles() {
    if (document.getElementById('mponline-inline-badge-styles')) return;

    const style = document.createElement('style');
    style.id = 'mponline-inline-badge-styles';
    style.textContent = `
      .${CONFIG.inlineBadgeClass} {
        position: absolute;
        top: 0;
        left: 0;
        transform: translateY(-50%);
        width: 20px;
        height: 20px;
        padding: 0;
        border: none;
        border-radius: 50%;
        background: transparent;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        z-index: 10000;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.2);
        transition: opacity 0.15s ease, box-shadow 0.15s ease;
        line-height: 1;
        pointer-events: auto;
        overflow: hidden;
      }
      .${CONFIG.inlineBadgeClass} img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        border-radius: 50%;
        display: block;
        pointer-events: none;
      }
      .${CONFIG.inlineBadgeClass}:hover {
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3), 0 0 0 2px rgba(37, 99, 235, 0.35);
        transform: translateY(-50%) scale(1.12);
      }
      .${CONFIG.inlineBadgeClass}:active {
        transform: translateY(-50%) scale(0.95);
      }
      .${CONFIG.inlineBadgeClass}:focus {
        outline: 2px solid #3b82f6;
        outline-offset: 2px;
      }
      .${CONFIG.inlineBadgeClass}.mponline-badge-filling {
        background: linear-gradient(135deg, #10b981 0%, #059669 100%);
        animation: mponline-badge-spin 0.8s linear infinite;
      }
      .${CONFIG.inlineBadgeClass}.mponline-badge-filled {
        background: linear-gradient(135deg, #10b981 0%, #059669 100%);
      }
      .${CONFIG.inlineBadgeClass}.mponline-badge-hidden {
        opacity: 0;
        pointer-events: none;
      }
      @keyframes mponline-badge-spin {
        from { transform: translateY(-50%) rotate(0deg); }
        to { transform: translateY(-50%) rotate(360deg); }
      }
      /* Ensure badges don't break table layouts */
      table .${CONFIG.inlineBadgeContainerClass} {
        display: inline-flex;
      }
      td .${CONFIG.inlineBadgeContainerClass} {
        width: auto;
      }
    `;
    document.head.appendChild(style);
  }

  /**
   * Gets the profile data value for a given field key
   * @param {string} fieldKey - The normalized field key (e.g., 'entryGate', 'touristName_0')
   * @returns {string|null} The value from activeProfile or null
   */
  function getProfileValueForField(fieldKey) {
    if (!activeProfile) return null;

    // Direct match
    if (activeProfile[fieldKey] !== undefined && activeProfile[fieldKey] !== '') {
      return activeProfile[fieldKey];
    }

    // Try alternate key formats
    const altKeys = [
      fieldKey.toLowerCase(),
      fieldKey.replace(/_/g, ''),
      fieldKey.replace(/([A-Z])/g, '_$1').toLowerCase(),
    ];

    for (const altKey of altKeys) {
      if (activeProfile[altKey] !== undefined && activeProfile[altKey] !== '') {
        return activeProfile[altKey];
      }
    }

    return null;
  }

  /**
   * Determines the field key for a given input/select element based on its selector match
   * @param {Element} el - The input/select element
   * @returns {string|null} The field key or null if not mappable
   */
  function getFieldKeyForElement(el) {
    const tagName = el.tagName.toLowerCase();
    const type = (el.type || '').toLowerCase();
    const id = el.id || '';
    const name = el.name || '';

    // Check against SELECTORS mapping
    for (const [fieldKey, selector] of Object.entries(SELECTORS)) {
      // Skip complex objects (touristRows)
      if (typeof selector === 'object' && selector !== null) continue;

      try {
        if (el.matches(selector)) {
          return fieldKey;
        }
      } catch (e) {
        // Invalid selector, skip
      }
    }

    // Check tourist row fields
    if (SELECTORS.touristRows && typeof SELECTORS.touristRows === 'object') {
      const row = el.closest(SELECTORS.touristRows.row);
      if (row) {
        // Map row field names to the indexed profile keys.
        const keyMap = {
          name: 'touristName',
          gender: 'touristGender',
          age: 'touristAge',
          fatherHusbandName: 'touristFatherName',
          nationality: 'touristNationality',
          idProof: 'touristIDProof',
          idProofNo: 'touristIDProofNo'
        };

        for (const [fieldKey, selector] of Object.entries(SELECTORS.touristRows)) {
          if (fieldKey === 'container' || fieldKey === 'row') continue;
          try {
            if (el.matches(selector)) {
              const rows = Array.from(collectTouristRows());
              const rowIndex = rows.indexOf(row);
              const prefix = keyMap[fieldKey] || fieldKey;
              return `${prefix}_${rowIndex}`;
            }
          } catch (e) {
            // Invalid selector, skip
          }
        }
      }
    }

    // Fallback: derive from id/name
    const idSuffix = id.match(/(?:txt|ddl|ddl|dd|txt)([A-Za-z]+)/);
    if (idSuffix) {
      return idSuffix[1].charAt(0).toLowerCase() + idSuffix[1].slice(1);
    }

    const nameSuffix = name.match(/(?:txt|ddl|ddl|dd|txt)([A-Za-z]+)/);
    if (nameSuffix) {
      return nameSuffix[1].charAt(0).toLowerCase() + nameSuffix[1].slice(1);
    }

    return null;
  }

  /**
   * Creates an inline badge element for a given input/select
   * @param {HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement} el - The form element
   * @returns {HTMLElement} The badge element
   */
  function createInlineBadge(el) {
    const badge = document.createElement('button');
    badge.type = 'button';
    badge.className = CONFIG.inlineBadgeClass;
    badge.setAttribute('aria-label', 'Auto-fill entire form');
    badge.setAttribute('title', 'Click to auto-fill entire form (Alt+F)');
    badge.tabIndex = -1; // Don't add to tab order

    const img = document.createElement('img');
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
      img.src = chrome.runtime.getURL('icons/favicon-32x32.png');
    }
    img.alt = 'Auto-fill';
    badge.appendChild(img);

    const triggerFullAutoFill = async () => {
      badge.classList.add('mponline-badge-filling');
      try {
        await handleAutoFill();
      } finally {
        badge.classList.remove('mponline-badge-filling');
      }
    };

    // Click handler - auto-fill the entire form
    badge.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      await triggerFullAutoFill();
    });

    // Keyboard handler
    badge.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        await triggerFullAutoFill();
      }
    });

    return badge;
  }

  /**
   * Attaches a floating inline badge to a form element without modifying or wrapping
   * its parent/child DOM hierarchy (so MPOnline table scripts keep direct access to inputs).
   * @param {HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement} el - The form element
   */
  function attachInlineBadge(el) {
    // Skip if already has badge
    if (inlineBadges.has(el)) return;

    // Skip hidden, disabled, or readonly elements
    if (el.type === 'hidden' || el.disabled || el.readOnly) return;
    if (!isElementVisible(el)) return;

    // Create and attach badge to document.body (never wrap el inside <span>)
    const badge = createInlineBadge(el);
    document.body.appendChild(badge);
    inlineBadges.set(el, badge);

    // Position badge immediately
    positionInlineBadge(el, badge);
  }

  /**
   * Positions an inline badge over the right edge of its target element using viewport/scroll coords.
   * @param {Element} el - The form element
   * @param {HTMLElement} badge - The badge element
   */
  function positionInlineBadge(el, badge) {
    if (!el || !badge) return;

    if (!isElementVisible(el)) {
      badge.classList.add('mponline-badge-hidden');
      return;
    }

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      badge.classList.add('mponline-badge-hidden');
      return;
    }

    badge.classList.remove('mponline-badge-hidden');
    const isSelect = el.tagName && el.tagName.toLowerCase() === 'select';
    const rightInset = isSelect ? 36 : 24;
    const top = rect.top + window.scrollY + rect.height / 2;
    const left = Math.max(rect.left + window.scrollX + 4, rect.right + window.scrollX - rightInset);

    badge.style.top = `${top}px`;
    badge.style.left = `${left}px`;
  }

  /**
   * Repositions all inline badges (called on scroll/resize)
   */
  function repositionAllInlineBadges() {
    inlineBadges.forEach((badge, el) => {
      if (document.body.contains(el) && document.body.contains(badge)) {
        positionInlineBadge(el, badge);
      } else {
        // Element removed, clean up
        removeInlineBadge(el);
      }
    });
  }

  /**
   * Removes an inline badge from an element
   * @param {Element} el - The form element
   */
  function removeInlineBadge(el) {
    const badge = inlineBadges.get(el);
    if (badge) {
      badge.remove();
      inlineBadges.delete(el);
    }
  }

  /**
   * Fills a single field when its inline badge is clicked
   * @param {Element} el - The form element
   * @param {HTMLElement} badge - The badge element
   */
  async function fillSingleField(el, badge) {
    if (!activeProfile) {
      showNotification('No active profile. Please select a profile first.', 'warning');
      return;
    }

    if (isFilling) return;

    const fieldKey = getFieldKeyForElement(el);
    if (!fieldKey) {
      log('fillSingleField: Could not determine field key for', el);
      showNotification('Could not map this field to profile data', 'warning');
      return;
    }

    const value = getProfileValueForField(fieldKey);
    if (value === null || value === '') {
      showNotification(`No data for "${fieldKey}" in active profile`, 'warning');
      return;
    }

    // Mark as filling
    isFilling = true;
    badge.classList.add('mponline-badge-filling');
    badge.disabled = true;

    try {
      log(`fillSingleField: Filling ${fieldKey} = "${value}"`);

      const tagName = el.tagName.toLowerCase();
      const type = (el.type || '').toLowerCase();

      let success = false;

      if (tagName === 'select') {
        success = setSelectByText(el, value);
      } else if (tagName === 'input' || tagName === 'textarea') {
        if (type === 'checkbox' || type === 'radio') {
          el.checked = (value === 'true' || value === '1' || value === 'on' || value === 'yes');
          el.dispatchEvent(new Event('change', { bubbles: true }));
          el.dispatchEvent(new Event('blur', { bubbles: true }));
          success = true;
        } else {
          success = setInputValue(el, value);
        }
      }

      if (success) {
        badge.classList.remove('mponline-badge-filling');
        badge.classList.add('mponline-badge-filled');
        highlightField(el);
        showNotification(`Filled ${fieldKey}`, 'success');

        // Reset badge state after delay
        setTimeout(() => {
          badge.classList.remove('mponline-badge-filled');
        }, 1500);
      } else {
        showNotification('Failed to fill field', 'error');
      }
    } catch (error) {
      log('fillSingleField error:', error);
      showNotification('Error filling field: ' + error.message, 'error');
    } finally {
      isFilling = false;
      badge.classList.remove('mponline-badge-filling');
      badge.disabled = false;
    }
  }

  /**
   * Scans the page for fillable inputs/selects and attaches inline badges
   */
  function scanAndAttachInlineBadges() {
    if (!CONFIG.inlineBadgeEnabled) return;
    if (isInlineBadgeScanRunning) return;

    isInlineBadgeScanRunning = true;

    try {
      // Build list of all selectors that can be filled
      const fillableSelectors = [];

      // Add simple selectors from SELECTORS
      for (const [fieldKey, selector] of Object.entries(SELECTORS)) {
        if (typeof selector === 'string') {
          fillableSelectors.push(selector);
        }
      }

      // Add login & payment form selectors so our favicon badge also shows on MPOnline Login/Payment fields
      if (SELECTORS.loginForm && typeof SELECTORS.loginForm === 'object') {
        if (typeof SELECTORS.loginForm.userId === 'string') {
          fillableSelectors.push(SELECTORS.loginForm.userId);
        }
        if (typeof SELECTORS.loginForm.password === 'string') {
          fillableSelectors.push(SELECTORS.loginForm.password);
        }
      }
      if (SELECTORS.paymentLogin) {
        if (typeof SELECTORS.paymentLogin.userId === 'string') {
          fillableSelectors.push(SELECTORS.paymentLogin.userId);
        }
        if (typeof SELECTORS.paymentLogin.password === 'string') {
          fillableSelectors.push(SELECTORS.paymentLogin.password);
        }
      }
      if (SELECTORS.confirmPayment && typeof SELECTORS.confirmPayment.password === 'string') {
        fillableSelectors.push(SELECTORS.confirmPayment.password);
      }

      // Add tourist row field selectors
      if (SELECTORS.touristRows && typeof SELECTORS.touristRows === 'object') {
        for (const [fieldKey, selector] of Object.entries(SELECTORS.touristRows)) {
          if (fieldKey !== 'container' && fieldKey !== 'row' && typeof selector === 'string') {
            fillableSelectors.push(selector);
          }
        }
      }

      if (fillableSelectors.length === 0) return;

      const combinedSelector = fillableSelectors.join(', ');

      // Allow badges on Entry Gate and Login/Payment form fields; skip tourist table cells
      // (#VisitorTable / #VisitorTableFull) so table layout and portal JS stay untouched.
      const isAllowedElement = (el) => {
        if (el.closest('#VisitorTable, #VisitorTableFull')) return false;
        try {
          if (el.matches(SELECTORS.entryGate)) return true;
          if (SELECTORS.loginForm?.userId && el.matches(SELECTORS.loginForm.userId)) return true;
          if (SELECTORS.loginForm?.password && el.matches(SELECTORS.loginForm.password)) return true;
          if (SELECTORS.paymentLogin?.userId && el.matches(SELECTORS.paymentLogin.userId)) return true;
          if (SELECTORS.paymentLogin?.password && el.matches(SELECTORS.paymentLogin.password)) return true;
          if (SELECTORS.confirmPayment?.password && el.matches(SELECTORS.confirmPayment.password)) return true;
        } catch (e) {
          // invalid selector - ignore
        }
        return false;
      };

      const isFieldAlreadyFilled = (el) => {
        const tagName = el.tagName.toLowerCase();
        if (tagName === 'select') {
          return !!(el.value && el.value !== '' && el.value !== '0' && !/^--?select/i.test(el.value));
        }
        return !!(el.value && el.value.trim() !== '');
      };

      // Find all matching elements
      const elements = document.querySelectorAll(combinedSelector);

      elements.forEach(el => {
        if (!isAllowedElement(el)) return;

        // Skip if already has badge
        if (inlineBadges.has(el)) return;

        // Skip hidden, disabled, readonly, or non-visible
        if (el.type === 'hidden') return;
        // Radios/checkboxes are groups; don't wrap them with a single badge
        if (el.type === 'radio' || el.type === 'checkbox') return;
        if (el.disabled) return;
        if (el.readOnly) return;
        if (!isElementVisible(el)) return;

        // Skip if already filled
        if (isFieldAlreadyFilled(el)) return;

        attachInlineBadge(el);
      });

      // Clean up badges for removed, hidden, or newly filled elements
      const toRemove = [];
      inlineBadges.forEach((badge, el) => {
        if (!document.body.contains(el) || !document.body.contains(badge) ||
            !isElementVisible(el) || isFieldAlreadyFilled(el)) {
          toRemove.push(el);
        } else {
          positionInlineBadge(el, badge);
        }
      });
      toRemove.forEach(el => removeInlineBadge(el));

    } finally {
      isInlineBadgeScanRunning = false;
    }
  }

  /**
   * Starts periodic scanning for new form fields (handles ASP.NET postbacks)
   */
  function startInlineBadgeScanner() {
    if (inlineBadgeScanTimer) return;

    // Initial scan
    scanAndAttachInlineBadges();

    // Periodic scan
    inlineBadgeScanTimer = setInterval(() => {
      scanAndAttachInlineBadges();
    }, CONFIG.inlineBadgeScanInterval);

    log('Inline badge scanner started');
  }

  /**
   * Stops the inline badge scanner
   */
  function stopInlineBadgeScanner() {
    if (inlineBadgeScanTimer) {
      clearInterval(inlineBadgeScanTimer);
      inlineBadgeScanTimer = null;
      log('Inline badge scanner stopped');
    }
  }

  /**
   * Sets up MutationObserver to detect DOM changes (postbacks, dynamic content)
   */
  function setupInlineBadgeObserver() {
    if (inlineBadgeObserver) return;

    inlineBadgeObserver = new MutationObserver((mutations) => {
      let shouldScan = false;

      for (const mutation of mutations) {
        // Check for added nodes that might be form elements
        if (mutation.type === 'childList' && mutation.addedNodes.length > 0) {
          for (const node of mutation.addedNodes) {
            if (node.nodeType === Node.ELEMENT_NODE) {
              // Check if it's a form element or contains form elements
              if (node.matches && (
                node.matches('input, select, textarea') ||
                node.querySelector('input, select, textarea')
              )) {
                shouldScan = true;
                break;
              }
            }
          }
        }
        // Check for attribute changes that might affect visibility
        if (mutation.type === 'attributes' &&
            (mutation.attributeName === 'style' ||
             mutation.attributeName === 'class' ||
             mutation.attributeName === 'hidden' ||
             mutation.attributeName === 'disabled')) {
          shouldScan = true;
        }
      }

      if (shouldScan) {
        // Debounce scan
        clearTimeout(inlineBadgeScanTimer);
        inlineBadgeScanTimer = setTimeout(() => {
          scanAndAttachInlineBadges();
        }, 100);
      }
    });

    inlineBadgeObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'hidden', 'disabled', 'readonly']
    });

    log('Inline badge observer started');
  }

  /**
   * Cleans up inline badge observer
   */
  function cleanupInlineBadgeObserver() {
    if (inlineBadgeObserver) {
      inlineBadgeObserver.disconnect();
      inlineBadgeObserver = null;
      log('Inline badge observer cleaned up');
    }
  }

  /**
   * Sets up scroll/resize listeners for badge repositioning
   */
  function setupInlineBadgeReposition() {
    // Throttled reposition on scroll/resize
    let repositionScheduled = false;

    const handleScrollResize = () => {
      if (repositionScheduled) return;
      repositionScheduled = true;

      setTimeout(() => {
        repositionAllInlineBadges();
        repositionScheduled = false;
      }, CONFIG.inlineBadgeRepositionThrottle);
    };

    window.addEventListener('scroll', handleScrollResize, { passive: true });
    window.addEventListener('resize', handleScrollResize, { passive: true });

    // Store for cleanup
    window.mponlineInlineBadgeReposition = handleScrollResize;
  }

  /**
   * Cleans up scroll/resize listeners
   */
  function cleanupInlineBadgeReposition() {
    if (window.mponlineInlineBadgeReposition) {
      window.removeEventListener('scroll', window.mponlineInlineBadgeReposition);
      window.removeEventListener('resize', window.mponlineInlineBadgeReposition);
      window.mponlineInlineBadgeReposition = null;
    }
  }

  /**
   * Shows/hides all inline badges based on active profile state
   */
  function updateInlineBadgesVisibility() {
    const hasProfile = !!activeProfile;

    inlineBadges.forEach((badge, el) => {
      if (hasProfile) {
        badge.classList.remove('mponline-badge-hidden');
      } else {
        badge.classList.add('mponline-badge-hidden');
      }
    });

    if (hasProfile) {
      startInlineBadgeScanner();
    } else {
      stopInlineBadgeScanner();
      // Hide all badges
      inlineBadges.forEach(badge => badge.classList.add('mponline-badge-hidden'));
    }
  }

  // ============================================
  // ROBOFORM-STYLE CORNER BADGE
  // ============================================

  /**
   * Injects the corner badge with dropdown menu
   */
  function injectBadge() {
    if (document.getElementById(CONFIG.badgeId)) return;

    injectHighlightStyles();

    const badge = document.createElement('div');
    badge.id = CONFIG.badgeId;
    badge.innerHTML = `
      <div class="mponline-badge-trigger" tabindex="0" aria-label="TATKAL SAFARI AutoFill" role="button">
        <span class="mponline-badge-icon">🛡️</span>
        <span class="mponline-badge-text" id="mponline-badge-profile">No Profile</span>
        <span class="mponline-badge-chevron">▼</span>
      </div>
      <div class="mponline-badge-menu" id="mponline-badge-menu" role="menu" hidden>
        <div class="mponline-badge-menu-header">
          <strong>TATKAL SAFARI</strong>
          <span class="mponline-badge-version">v1.0.0</span>
        </div>
        <div class="mponline-badge-menu-divider"></div>
        <button class="mponline-badge-menu-item mponline-badge-action" id="mponline-btn-fill" role="menuitem">
          <span class="mponline-badge-item-icon">⚡</span>
          <span>Fill All (Alt+F)</span>
          <kbd class="mponline-badge-shortcut">Alt+F</kbd>
        </button>
        <button class="mponline-badge-menu-item mponline-badge-action" id="mponline-btn-switch" role="menuitem">
          <span class="mponline-badge-item-icon">🔄</span>
          <span>Switch Profile</span>
        </button>
        <div class="mponline-badge-menu-divider"></div>
        <div class="mponline-badge-profile-list" id="mponline-badge-profile-list" role="menu">
          <!-- Profiles populated dynamically -->
        </div>
        <div class="mponline-badge-menu-divider"></div>
        <button class="mponline-badge-menu-item mponline-badge-action mponline-badge-danger" id="mponline-btn-dashboard" role="menuitem">
          <span class="mponline-badge-item-icon">📊</span>
          <span>Open Dashboard</span>
        </button>
      </div>
    `;

    // Styles for badge
    const style = document.createElement('style');
    style.id = 'mponline-badge-styles';
    style.textContent = `
      #${CONFIG.badgeId} {
        position: fixed;
        bottom: 20px;
        right: 20px;
        z-index: 2147483647;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 13px;
        /* Completely hide the bottom-right "No Profile" badge as requested */
        display: none !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }
      .mponline-badge-trigger {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px 14px;
        background: #1e293b;
        color: #f1f5f9;
        border-radius: 10px;
        box-shadow: 0 4px 20px rgba(0, 0, 0, 0.25), 0 0 0 1px rgba(255, 255, 255, 0.05);
        cursor: pointer;
        user-select: none;
        white-space: nowrap;
        transition: all 0.2s ease;
        border: none;
        font: inherit;
      }
      .mponline-badge-trigger:hover {
        background: #334155;
        box-shadow: 0 6px 24px rgba(0, 0, 0, 0.3), 0 0 0 1px rgba(59, 130, 246, 0.3);
        transform: translateY(-1px);
      }
      .mponline-badge-trigger:focus {
        outline: 2px solid #3b82f6;
        outline-offset: 2px;
      }
      .mponline-badge-icon { font-size: 16px; }
      .mponline-badge-text {
        font-weight: 500;
        max-width: 180px;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .mponline-badge-chevron {
        font-size: 10px;
        color: #94a3b8;
        transition: transform 0.2s ease;
      }
      #${CONFIG.badgeId}.mponline-badge-open .mponline-badge-chevron {
        transform: rotate(180deg);
      }

      /* Menu */
      .mponline-badge-menu {
        position: absolute;
        bottom: 120%;
        right: 0;
        margin-bottom: 8px;
        min-width: 260px;
        max-width: 320px;
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 12px;
        box-shadow: 0 10px 40px rgba(0, 0, 0, 0.15), 0 0 0 1px rgba(0, 0, 0, 0.05);
        overflow: hidden;
        opacity: 0;
        visibility: hidden;
        transform: translateY(10px);
        transition: all 0.2s ease;
        pointer-events: none;
      }
      #${CONFIG.badgeId}.mponline-badge-open .mponline-badge-menu {
        opacity: 1;
        visibility: visible;
        transform: translateY(0);
        pointer-events: auto;
      }
      .mponline-badge-menu-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 12px 14px;
        background: #f8fafc;
        border-bottom: 1px solid #e2e8f0;
      }
      .mponline-badge-menu-header strong { color: #1e293b; font-size: 13px; }
      .mponline-badge-version { color: #94a3b8; font-size: 11px; font-weight: 500; }
      .mponline-badge-menu-divider { height: 1px; background: #e2e8f0; margin: 4px 0; }
      .mponline-badge-menu-item {
        display: flex;
        align-items: center;
        gap: 10px;
        width: 100%;
        padding: 10px 14px;
        background: none;
        border: none;
        font: inherit;
        color: #334155;
        text-align: left;
        cursor: pointer;
        transition: background 0.15s ease;
        white-space: nowrap;
      }
      .mponline-badge-menu-item:hover { background: #f1f5f9; }
      .mponline-badge-menu-item:focus { outline: 2px solid #3b82f6; outline-offset: -2px; }
      .mponline-badge-item-icon { font-size: 14px; width: 20px; text-align: center; }
      .mponline-badge-shortcut {
        margin-left: auto;
        font-size: 10px;
        padding: 2px 6px;
        background: #e2e8f0;
        color: #64748b;
        border-radius: 4px;
        font-family: monospace;
      }
      .mponline-badge-danger { color: #ef4444; }
      .mponline-badge-danger:hover { background: #fef2f2; }

      /* Profile list */
      .mponline-badge-profile-list {
        max-height: 240px;
        overflow-y: auto;
        padding: 4px 0;
      }
      .mponline-badge-profile-item {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 10px 14px;
        cursor: pointer;
        transition: background 0.15s ease;
        border-left: 3px solid transparent;
      }
      .mponline-badge-profile-item:hover { background: #f1f5f9; }
      .mponline-badge-profile-item.mponline-active {
        background: #eff6ff;
        border-left-color: #3b82f6;
      }
      .mponline-badge-profile-info { flex: 1; min-width: 0; }
      .mponline-badge-profile-title { font-weight: 500; color: #1e293b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .mponline-badge-profile-meta { font-size: 11px; color: #94a3b8; }
      .mponline-badge-profile-badge {
        font-size: 9px;
        padding: 2px 6px;
        background: #3b82f6;
        color: white;
        border-radius: 999px;
        font-weight: 600;
        text-transform: uppercase;
      }

      /* Highlight pulse */
      @keyframes mponline-pulse {
        0% { box-shadow: 0 0 0 0 rgba(37, 99, 235, 0.5); }
        50% { box-shadow: 0 0 0 6px rgba(37, 99, 235, 0.2); }
        100% { box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.4); }
      }
      .mponline-filled { animation: mponline-pulse 1.5s ease-out; }
    `;
    document.head.appendChild(style);

    document.body.appendChild(badge);

    // Event listeners
    setupBadgeEvents(badge);
    log('Corner badge injected');
  }

  /**
   * Sets up event listeners for the badge
   */
  function setupBadgeEvents(badge) {
    const trigger = badge.querySelector('.mponline-badge-trigger');
    const menu = badge.querySelector('.mponline-badge-menu');
    const fillBtn = badge.querySelector('#mponline-btn-fill');
    const switchBtn = badge.querySelector('#mponline-btn-switch');
    const dashboardBtn = badge.querySelector('#mponline-btn-dashboard');
    const profileList = badge.querySelector('#mponline-badge-profile-list');

    // Toggle menu
    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleBadgeMenu(badge);
    });

    trigger.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleBadgeMenu(badge);
      } else if (e.key === 'Escape') {
        closeBadgeMenu(badge);
      }
    });

    // Close on outside click
    document.addEventListener('click', (e) => {
      if (!badge.contains(e.target)) closeBadgeMenu(badge);
    });

    // Keyboard navigation in menu
    menu.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeBadgeMenu(badge);
    });

    // Fill All action
    fillBtn.addEventListener('click', () => {
      closeBadgeMenu(badge);
      handleAutoFill();
    });

    // Switch Profile - opens profile list
    switchBtn.addEventListener('click', () => {
      populateProfileList(profileList);
    });

    // Open Dashboard
    dashboardBtn.addEventListener('click', () => {
      closeBadgeMenu(badge);
      openDashboard();
    });

    // Profile selection delegation
    profileList.addEventListener('click', async (e) => {
      const item = e.target.closest('.mponline-badge-profile-item');
      if (item && item.dataset.profileId) {
        await switchProfile(item.dataset.profileId);
        closeBadgeMenu(badge);
      }
    });
  }

  /**
   * Toggles the badge menu open/closed
   */
  function toggleBadgeMenu(badge) {
    const isOpen = badge.classList.toggle('mponline-badge-open');
    const menu = badge.querySelector('.mponline-badge-menu');
    if (isOpen) {
      menu.hidden = false;
      // Force reflow for animation
      menu.offsetHeight;
      badgeMenuOpen = true;
      populateProfileList(badge.querySelector('#mponline-badge-profile-list'));
    } else {
      closeBadgeMenu(badge);
    }
  }

  /**
   * Closes the badge menu
   */
  function closeBadgeMenu(badge) {
    badge.classList.remove('mponline-badge-open');
    badgeMenuOpen = false;
    // Hide after animation
    setTimeout(() => {
      if (!badgeMenuOpen) {
        const menu = badge.querySelector('.mponline-badge-menu');
        if (menu) menu.hidden = true;
      }
    }, 200);
  }

  /**
   * Populates the profile list in the badge menu
   */
  function populateProfileList(profileList) {
    if (!profileList) return;

    if (availableProfiles.length === 0) {
      profileList.innerHTML = '<div style="padding: 12px 14px; color: #94a3b8; font-size: 12px;">No profiles saved</div>';
      return;
    }

    profileList.innerHTML = availableProfiles.map(p => `
      <div class="mponline-badge-profile-item${p.id === activeProfileMeta?.id ? ' mponline-active' : ''}"
           data-profile-id="${p.id}"
           role="menuitem"
           tabindex="0">
        <div class="mponline-badge-profile-info">
          <div class="mponline-badge-profile-title">${escapeHtml(p.title)}</div>
          <div class="mponline-badge-profile-meta">Updated ${formatDate(p.updatedAt)}</div>
        </div>
        ${p.id === activeProfileMeta?.id ? '<span class="mponline-badge-profile-badge">Active</span>' : ''}
      </div>
    `).join('');
  }

  /**
   * Updates the badge with active profile info
   */
  function updateBadgeProfile() {
    const badge = document.getElementById(CONFIG.badgeId);
    if (!badge) return;

    const textEl = badge.querySelector('#mponline-badge-profile');
    if (activeProfileMeta) {
      textEl.textContent = activeProfileMeta.title;
      badge.title = `Active: ${activeProfileMeta.title} (Alt+F to fill)`;
    } else {
      textEl.textContent = 'No Profile';
      badge.title = 'No active profile (Open Dashboard to create)';
    }
  }

  /**
   * Switches active profile via storage
   */
  async function switchProfile(profileId) {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
        log('Chrome storage not available');
        return;
      }
      const result = await chrome.storage.local.get(CONFIG.storageKey);
      const stored = result[CONFIG.storageKey] || {};

      if (!stored.profiles || !stored.profiles[profileId]) {
        log('Profile not found:', profileId);
        return;
      }

      // Update storage
      await chrome.storage.local.set({
        [CONFIG.storageKey]: {
          ...stored,
          activeProfileId: profileId
        }
      });

      // Reload profile data and update UI
      await loadActiveProfileMeta();
      await loadAllProfiles();
      await loadActiveProfile();
      updateBadgeProfile();
      updateInlineBadgesVisibility();

      showNotification(`Switched to "${activeProfileMeta?.title}"`, 'info');
    } catch (error) {
      log('Error switching profile:', error);
      showNotification('Failed to switch profile', 'error');
    }
  }

  /**
   * Opens dashboard in new tab
   */
  function openDashboard() {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
        const dashboardUrl = chrome.runtime.getURL('dashboard.html');
        window.open(dashboardUrl, '_blank');
      }
    } catch (error) {
      log('Failed to open dashboard:', error);
    }
  }

  /**
   * Escapes HTML for safe insertion
   */
  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  /**
   * Formats timestamp for display
   */
  function formatDate(ts) {
    if (!ts) return 'Unknown';
    try {
      return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    } catch {
      return 'Unknown';
    }
  }

  // ============================================
  // DOUBLE-FILL PREVENTION
  // ============================================

  /**
   * Checks if auto-fill should proceed (debounce guard)
   * @returns {boolean} True if can proceed, false if blocked
   */
  function canAutoFill() {
    const now = Date.now();
    if (isFilling) {
      log('Auto-fill already in progress, skipping');
      return false;
    }
    if (now - lastFillTime < CONFIG.doubleClickGuardMs) {
      log('Double-click guard: too soon since last fill');
      showNotification('Please wait before filling again', 'warning');
      return false;
    }
    return true;
  }

  /**
   * Marks auto-fill as started
   */
  function markFillingStarted() {
    isFilling = true;
    lastFillTime = Date.now();
  }

  /**
   * Marks auto-fill as completed
   */
  function markFillingDone() {
    isFilling = false;
    lastFillTime = Date.now();
  }

  // ============================================
  // RESUME-AFTER-POSTBACK FLAG
  // ============================================

  /**
   * Marks that an autofill run is in progress and should be resumed on the
   * next page load if the Entry Gate change causes a full postback.
   */
  async function setResumePending(reason) {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
        return;
      }
      await chrome.storage.local.set({
        [CONFIG.resumeKey]: { pending: true, reason: reason || 'entryGate', ts: Date.now() }
      });
    } catch (error) {
      log('Could not set resume flag:', error);
    }
  }

  /**
   * Clears the resume flag after a successful run.
   */
  async function clearResumePending() {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
        return;
      }
      await chrome.storage.local.remove(CONFIG.resumeKey);
    } catch (error) {
      log('Could not clear resume flag:', error);
    }
  }

  /**
   * Reads and consumes a fresh resume flag.
   * @returns {Promise<boolean>} True if the run should resume
   */
  async function consumeResumePending() {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
        return false;
      }
      const result = await chrome.storage.local.get(CONFIG.resumeKey);
      const flag = result[CONFIG.resumeKey];

      if (!flag) return false;

      // Always remove so it only triggers once.
      await chrome.storage.local.remove(CONFIG.resumeKey);

      if (!flag.pending) return false;
      if (Date.now() - (flag.ts || 0) > CONFIG.resumeMaxAgeMs) {
        log('Ignoring stale resume flag');
        return false;
      }

      return flag.reason === 'entryGate';
    } catch (error) {
      log('Could not read resume flag:', error);
      return false;
    }
  }

  // ============================================
  // POSTBACK-SAFE DROPDOWN HANDLING
  // ============================================

  /**
   * Handles ASP.NET dropdown with postback:
   * 1. Selects the dropdown value
   * 2. Waits for postback to complete (stabilization delay)
   * 3. Then continues with dependent fields
   * @param {HTMLSelectElement} selectEl - Dropdown element
   * @param {string} text - Text to match
   * @param {number} [delay=CONFIG.postbackStabilizeDelay] - Extra delay after change
   * @returns {Promise<boolean>}
   */
  async function handlePostbackDropdown(selectEl, text, delay = CONFIG.postbackStabilizeDelay) {
    if (!selectEl) return false;

    log('handlePostbackDropdown: Selecting', text, 'on', selectEl.id || selectEl.name);

    const success = setSelectByText(selectEl, text);
    if (!success) return false;

    // Wait for ASP.NET partial postback (UpdatePanel) or full postback
    // Give time for DOM to update with dependent fields
    await sleep(delay);

    // Additional: wait for any UpdatePanel to finish
    if (typeof Sys !== 'undefined' && Sys.WebForms && Sys.WebForms.PageRequestManager) {
      const prm = Sys.WebForms.PageRequestManager.getInstance();
      if (prm.get_isInAsyncPostBack()) {
        log('handlePostbackDropdown: Waiting for async postback...');
        await new Promise(resolve => {
          const handler = () => {
            prm.remove_endRequest(handler);
            resolve();
          };
          prm.add_endRequest(handler);
          // Fallback timeout
          setTimeout(() => {
            prm.remove_endRequest(handler);
            resolve();
          }, 5000);
        });
      }
    }

    log('handlePostbackDropdown: Stabilized');
    return true;
  }

  // ============================================
  // FIELD FILLING - STRUCTURED SECTIONS
  // ============================================

  /**
   * Finds the live Entry Gate <select>.
   * Live DOM: select#DDLEntryGate (or select[name$="$DDLEntryGate"])
   * inside table#Table2, in the row that contains
   * "Please Select Entry Gate". Falls back to the first visible select in
   * #Table2, then to the generic selector map.
   * @returns {HTMLSelectElement|null}
   */
  function findEntryGateSelect() {
    // Priority 1: Exact ID/name match for live DOM
    const prioritySelectors = [
      'select#DDLEntryGate',
      'select[name$="DDLEntryGate"]',
      'select[name$="$DDLEntryGate"]'
    ];

    for (const sel of prioritySelectors) {
      const el = document.querySelector(sel);
      if (el && isElementVisible(el)) {
        log(`[EntryGate] Found via priority selector: ${sel}`);
        return el;
      }
    }

    const table = document.querySelector(SELECTORS.entryGateTable);
    if (table) {
      const rows = Array.from(table.querySelectorAll('tr'));

      // Preferred: the row that labels the Entry Gate dropdown.
      const wanted = SELECTORS.entryGateRowText.toLowerCase();
      for (const row of rows) {
        const text = (row.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        if (!text) continue;
        if (text.includes(wanted) || text.includes('entry gate')) {
          const select = row.querySelector('select');
          if (select) {
            log(`[EntryGate] Found via row text match: "${wanted}"`);
            return select;
          }
        }
      }

      // Fallback: the first visible select in #Table2.
      const selects = Array.from(table.querySelectorAll('select'));
      const visible = selects.find(isElementVisible);
      if (visible) {
        log('[EntryGate] Found via first visible select in #Table2');
        return visible;
      }
      if (selects.length > 0) {
        log('[EntryGate] Found via first select in #Table2 (not visible check)');
        return selects[0];
      }
    }

    const generic = document.querySelector(SELECTORS.entryGate);
    if (generic) {
      log('[EntryGate] Found via generic SELECTORS.entryGate');
    }
    return generic;
  }

  /**
   * 1. Fills the Entry Gate dropdown from the active profile.
   * Uses the postback-safe helper so ASP.NET change / __doPostBack events
   * fire and the dependent tourist section can render.
   * Fallback: if no profile match, selects first non-zero valid option (value !== '0').
   * @param {Object} data - Normalized profile data
   * @returns {Promise<number>} 1 if filled, 0 otherwise
   */
  async function fillEntryGate(data) {
    log('=== Filling ENTRY GATE ===');

    const value = data.entryGate;
    if (!value) {
      log('[EntryGate] No entryGate in active profile');
      return 0;
    }

    const el = findEntryGateSelect();
    if (!el) {
      log('[EntryGate] Dropdown not found inside', SELECTORS.entryGateTable,
          'or via selector:', SELECTORS.entryGate);
      return 0;
    }

    log(`[EntryGate] Dropdown found: id="${el.id}" name="${el.name}" options=${el.options.length}`);
    log(`[EntryGate] Profile value to match: "${value}"`);

    const success = await handlePostbackDropdown(el, value);

    if (!success) {
      log('[EntryGate] Profile match failed — attempting fallback to first non-zero option');
      // Fallback: find first option with value !== '0' and value !== ''
      for (let i = 0; i < el.options.length; i++) {
        const opt = el.options[i];
        if (opt.value !== '0' && opt.value !== '' && opt.value !== '-1') {
          log(`[EntryGate] Fallback: selecting option[${i}] value="${opt.value}" text="${opt.text}"`);
          const fallbackSuccess = await handlePostbackDropdown(el, opt.value);
          log(`[EntryGate] Fallback ${fallbackSuccess ? 'succeeded' : 'failed'}`);
          return fallbackSuccess ? 1 : 0;
        }
      }
      log('[EntryGate] No valid non-zero fallback option found');
      return 0;
    }

    log(`[EntryGate] Successfully filled with profile value: "${value}"`);
    return 1;
  }

  /**
   * Checks whether the Entry Gate dropdown currently holds the profile value.
   * Used when resuming after a postback to count the already-applied value.
   * @returns {number} 1 if selected, 0 otherwise
   */
  function isEntryGateSelected(data) {
    const value = data && data.entryGate;
    if (!value) return 0;

    const el = findEntryGateSelect();
    if (!el || el.selectedIndex < 0) return 0;

    const selected = el.options[el.selectedIndex];
    if (!selected) return 0;

    const target = String(value).trim().toLowerCase();
    const text = String(selected.text || '').trim().toLowerCase();
    const val = String(selected.value || '').trim().toLowerCase();

    if (text === target || val === target) return 1;

    const tokenize = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const targetTokens = tokenize(target);
    const textTokens = tokenize(text);

    return targetTokens.length > 0 && targetTokens.every(t => textTokens.includes(t)) ? 1 : 0;
  }

  // ============================================
  // SEAT SELECTION (MPOnline Safari Booking)
  // ============================================

  /**
   * Checks whether an element carries a booked (red), selected (green),
   * or unavailable (grey) inline/computed color.
   * @param {HTMLElement} el
   * @returns {string|null} Reason label if unavailable, null otherwise
   */
  function getSeatUnavailableColorReason(el) {
    if (!el) return null;

    const styleLower = (el.getAttribute('style') || '').toLowerCase();
    if (styleLower.includes('#d0d1d3') || styleLower.includes('208, 209, 211') ||
        styleLower.includes('gray') || styleLower.includes('grey')) {
      return 'grey color';
    }

    const bookedColors = SELECTORS.seatSelection.bookedColor || ['rgb(255, 0, 0)', '#ff0000', '#FF0000', 'red'];
    for (const color of bookedColors) {
      if (styleLower.includes(color.toLowerCase())) {
        return 'booked (red color)';
      }
    }

    const selectedColors = SELECTORS.seatSelection.selectedColor || ['rgb(29, 192, 29)', '#1dc01d', '#1DC01D', 'green'];
    for (const color of selectedColors) {
      if (styleLower.includes(color.toLowerCase())) {
        return 'already selected (green color)';
      }
    }

    try {
      const computedStyle = window.getComputedStyle(el);
      const bgColor = computedStyle.backgroundColor || '';
      if (bgColor) {
        const rgbMatch = bgColor.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
        if (rgbMatch) {
          const r = parseInt(rgbMatch[1], 10);
          const g = parseInt(rgbMatch[2], 10);
          const b = parseInt(rgbMatch[3], 10);
          if (r > 200 && g < 100 && b < 100) return 'booked (computed red bg)';
          if (g > 150 && r < 100 && b < 100) return 'already selected (computed green bg)';
          if (Math.abs(r - g) < 10 && Math.abs(g - b) < 10 && r > 120 && r < 240) {
            return 'unavailable (computed grey bg)';
          }
        }
      }
    } catch (_) {
      // Ignore computed style errors
    }

    return null;
  }

  /**
   * Checks if a seat element is available for selection.
   * Ignores: disabled, booked (red/#FF0000/rgb(255, 0, 0)), already selected (green/rgb(29, 192, 29))
   * @param {HTMLElement} seatEl - The seat element (div.seat or div.seat_dv)
   * @returns {boolean} True if seat is available
   */
  function isSeatAvailable(seatEl) {
    if (!seatEl) return false;

    // Note: div.seat_dv wraps ALL seats of a vehicle (e.g., MySecondDiv1..6),
    // so never check sibling seats or the parent div.seat_dv here — check only this seat element and its children.
    const elementsSet = new Set([seatEl]);
    seatEl
      .querySelectorAll('div.seat, [onclick], button, input[type="button"], a, span, img')
      .forEach((child) => elementsSet.add(child));

    for (const el of elementsSet) {
      if (el.disabled || el.hasAttribute('disabled') || el.getAttribute('disabled') === 'disabled') {
        log('[SeatSelection] Seat disabled:', el);
        return false;
      }
      const colorReason = getSeatUnavailableColorReason(el);
      if (colorReason) {
        log(`[SeatSelection] Seat ${colorReason}:`, el);
        return false;
      }
    }

    try {
      const computedStyle = window.getComputedStyle(seatEl);
      if (computedStyle.display === 'none' || computedStyle.visibility === 'hidden') {
        return false;
      }
    } catch (_) {
      // Ignore computed style errors
    }

    return true;
  }

  /**
   * Extracts the vehicle name/ID (e.g., "V1", "V3") from a seat element or its wrapper.
   * Live DOM places name="V1" on div.seat_dv[name^="V"] wrapping div.seat[onclick].
   * @param {HTMLElement} seatEl - The seat element (div.seat or div.seat_dv)
   * @returns {string|null} Vehicle identifier (e.g., "V1") or null
   */
  function getVehicleFromSeat(seatEl) {
    if (!seatEl) return null;

    const attrName = SELECTORS.seatSelection.vehicleNameAttr || 'name';
    const extractVehicleId = (raw) => {
      if (!raw) return null;
      const match = String(raw).trim().match(/^(V\d+)(?:\b|[-_]|$)/i);
      return match ? match[1].toUpperCase() : null;
    };

    const directId = extractVehicleId(seatEl.getAttribute(attrName));
    if (directId) return directId;

    // Live DOM: inner div.seat[onclick] sits inside div.seat_dv[name^="V"]
    const seatDv = seatEl.closest(`div.seat_dv[${attrName}]`);
    if (seatDv) {
      const dvId = extractVehicleId(seatDv.getAttribute(attrName));
      if (dvId) return dvId;
    }

    // Check onclick text (e.g., V1/V2/V3 or FirstVechile/SecondVechile/ThirdVechile)
    const onclickTarget = seatEl.getAttribute('onclick')
      ? seatEl
      : seatEl.querySelector('[onclick]');
    const onclickText = onclickTarget ? (onclickTarget.getAttribute('onclick') || '') : '';
    const onclickVehicleMatch = onclickText.match(/\b(V\d+)\b/i);
    if (onclickVehicleMatch) {
      return onclickVehicleMatch[1].toUpperCase();
    }

    // Fallback: check parent vehicle container (div.jeep_dv)
    const vehicleContainer = seatEl.closest(SELECTORS.seatSelection.vehicleContainer);
    if (vehicleContainer) {
      const containerId = extractVehicleId(
        vehicleContainer.getAttribute(attrName) || vehicleContainer.getAttribute('id')
      );
      if (containerId) return containerId;

      const allJeeps = Array.from(document.querySelectorAll(SELECTORS.seatSelection.vehicleContainer));
      const jeepIdx = allJeeps.indexOf(vehicleContainer);
      if (jeepIdx >= 0) {
        return `V${jeepIdx + 1}`;
      }
    }

    return null;
  }

  /**
   * Gets all available seats grouped by vehicle.
   * @returns {Map<string, HTMLElement[]>} Map of vehicle name -> array of available seat elements
   */
  function getAvailableSeatsByVehicle() {
    const seatsByVehicle = new Map();

    // Live DOM: div.jeep_dv[name="V2"] > div.seat_dv[name="V2"] > div.seat[onclick]#MySecondDiv1..6
    let rawElements = Array.from(
      document.querySelectorAll(
        'div.jeep_dv .bus-seat, div.jeep_dv .seat, div.jeep_dv [onclick], div.bus-dv .bus-seat, div.bus-dv .seat, div.bus-dv [onclick], .jeep_dv .bus-seat, .jeep_dv .seat, .jeep_dv [onclick]'
      )
    );
    if (rawElements.length === 0) {
      rawElements = Array.from(
        document.querySelectorAll('div.seat_dv[name^="V"] [onclick], div.jeep_dv [onclick], .bus-seat[onclick], [onclick*="Busds"], [onclick*="Vechile"], [onclick*="Vehicle"]')
      );
    }

    const isSeatLike = (el) => {
      if (!el || !el.tagName) return false;
      const tag = el.tagName.toLowerCase();
      if (tag !== 'div' && tag !== 'span' && tag !== 'a' && tag !== 'button' && tag !== 'input' && tag !== 'td') return false;
      const cls = (el.className || '').toString().toLowerCase();
      if (/jeep_dv|bus_seat_container|bus-seat-container|\btop\b|\bbottom\b|\blast\b/.test(cls)) return false;
      if (el.id && /container|wrapper/i.test(el.id)) return false;
      const onclick = el.getAttribute('onclick') || '';
      const hasSeatClass = /bus-seat|\bseat\b/.test(cls);
      const hasOnclickSeat = /Busds|Vechile|Vehicle|seat/i.test(onclick);
      // Accept if it has a seat class OR an onclick that looks like a seat handler
      if (!hasSeatClass && !hasOnclickSeat) return false;
      // Exclude elements that contain other seat-like children with onclick (containers)
      if (el.querySelector('.bus-seat[onclick], .seat[onclick], [onclick*="Busds"]')) return false;
      return true;
    };

    const seenSeats = new Set();
    const seatElements = [];
    for (const el of rawElements) {
      if (seenSeats.has(el)) continue;
      if (!isSeatLike(el)) continue;
      seenSeats.add(el);
      seatElements.push(el);
    }
    log(`[SeatSelection] Found ${seatElements.length} total seat elements`);

    seatElements.forEach((seatEl) => {
      if (isSeatAvailable(seatEl)) {
        const vehicle = getVehicleFromSeat(seatEl);
        if (vehicle) {
          if (!seatsByVehicle.has(vehicle)) {
            seatsByVehicle.set(vehicle, []);
          }
          seatsByVehicle.get(vehicle).push(seatEl);
          log(`[SeatSelection] Available seat in ${vehicle}:`, seatEl.id || seatEl);
        } else {
          log('[SeatSelection] Could not determine vehicle for seat:', seatEl);
        }
      } else {
        log(`[SeatSelection] Seat not available:`, seatEl.id || seatEl);
      }
    });

    // Log summary
    seatsByVehicle.forEach((seats, vehicle) => {
      log(`[SeatSelection] Vehicle ${vehicle}: ${seats.length} available seat(s)`);
    });

    return seatsByVehicle;
  }

  /**
   * Selects seats based on the active profile's tourist count.
   * STRICT: Selects exactly as many seats as there are tourists with data (no more, no less).
   * Priority: Single vehicle first, then spillover to next vehicle(s).
   * Clicks each chosen seat to trigger its onclick handler (e.g., SecondVechile(...)).
   * @param {Object} data - Normalized profile data with tourists array
   * @returns {Promise<number>} Number of seats successfully selected
   */
  /**
   * Returns non-empty tourists from normalized profile data (up to CONFIG.maxTouristRows).
   * @param {Object} data
   * @returns {Object[]}
   */
  function getNonEmptyTourists(data) {
    const tourists = Array.isArray(data && data.tourists)
      ? data.tourists.slice(0, CONFIG.maxTouristRows)
      : [];
    return tourists.filter((t) => t && (
      t.name || t.gender || t.age || t.fatherOrHusbandName ||
      t.nationality || t.idType || t.idNumber
    ));
  }

  /**
   * Selects seats based on the active profile's tourist count.
   * STRICT: Selects only as many additional seats as needed so total rows match targetCount.
   * Priority: Single vehicle first, then spillover to next vehicle(s).
   * Waits for each seat click to render its row before clicking the next seat.
   * @param {Object} data - Normalized profile data with tourists array
   * @returns {Promise<number>} Number of seats/rows present after selection
   */
  async function selectSeats(data) {
    log('=== SELECTING SEATS ===');

    const nonEmptyTourists = getNonEmptyTourists(data);
    const targetCount = nonEmptyTourists.length;

    if (targetCount === 0) {
      log('[SeatSelection] No tourists in profile, skipping seat selection');
      return 0;
    }

    log(`[SeatSelection] Target seat count from profile: ${targetCount} (STRICT: exactly this many)`);

    const activeTable = getActiveTouristTable();
    const activeContainerSelector = getActiveExactContainerSelector();
    const existingRows = activeTable ? collectExactVisitorRowsForTable(activeTable) : [];
    const existingCount = existingRows.length;

    if (existingCount >= targetCount) {
      log(`[SeatSelection] Active table (${activeContainerSelector}) already has ${existingCount} row(s) (>= ${targetCount}), skipping seat clicks`);
      return existingCount;
    }

    const neededCount = targetCount - existingCount;
    log(`[SeatSelection] Existing rows: ${existingCount}, need ${neededCount} more seat(s)`);

    // Get available seats grouped by vehicle
    const seatsByVehicle = getAvailableSeatsByVehicle();

    if (seatsByVehicle.size === 0) {
      log('[SeatSelection] No available seats found via DOM scan; deferring to external helper');
    }

    let totalAvailable = 0;
    seatsByVehicle.forEach((seats) => { totalAvailable += seats.length; });
    log(`[SeatSelection] Total available seats: ${totalAvailable}`);

    const actualTarget = Math.min(neededCount, totalAvailable);
    log(`[SeatSelection] Actual seats to click: ${actualTarget} (needed: ${neededCount})`);

    // Sort vehicles by name (V1, V2, V3...) for consistent ordering
    const sortedVehicles = Array.from(seatsByVehicle.keys()).sort((a, b) => {
      const aNum = parseInt(a.replace('V', ''), 10) || 0;
      const bNum = parseInt(b.replace('V', ''), 10) || 0;
      return aNum - bNum;
    });

    // First priority: find a single vehicle with enough seats
    let selectedSeats = [];
    for (const vehicle of sortedVehicles) {
      const seats = seatsByVehicle.get(vehicle);
      if (seats.length >= actualTarget) {
        log(`[SeatSelection] Single-vehicle fit: ${vehicle} has ${seats.length} seats (need ${actualTarget})`);
        selectedSeats = seats.slice(0, actualTarget);
        break;
      }
    }

    // Fallback: spillover across vehicles
    if (selectedSeats.length === 0) {
      log('[SeatSelection] No single vehicle has enough seats, using spillover strategy');
      let remaining = actualTarget;
      for (const vehicle of sortedVehicles) {
        if (remaining <= 0) break;
        const seats = seatsByVehicle.get(vehicle);
        const take = Math.min(seats.length, remaining);
        selectedSeats.push(...seats.slice(0, take));
        log(`[SeatSelection] Taking ${take} seat(s) from ${vehicle} (remaining: ${remaining - take})`);
        remaining -= take;
      }
    }

    if (selectedSeats.length === 0) {
      log('[SeatSelection] No seats could be selected');
      return existingCount;
    }

    if (selectedSeats.length > neededCount) {
      selectedSeats = selectedSeats.slice(0, neededCount);
    }

        log(`[SeatSelection] Selecting ${neededCount} seat(s) via helper (existing: ${existingCount}, target total: ${targetCount})`);

    // Ensure the external (CSP-safe) helper is loaded into the page
    await injectSeatSelectScript();

    // Dispatch the selection request to the page-world helper
    let selectedCount = 0;
    const donePromise = new Promise((resolve) => {
      const handler = (ev) => {
        document.removeEventListener('tatkal-seats-done', handler);
        try { selectedCount = (ev.detail && ev.detail.selected) ? parseInt(ev.detail.selected, 10) : 0; } catch (err) {}
        resolve(selectedCount);
      };
      document.addEventListener('tatkal-seats-done', handler);
      // Timeout fallback
      setTimeout(() => {
        document.removeEventListener('tatkal-seats-done', handler);
        resolve(selectedCount);
      }, 5000);
    });

    document.dispatchEvent(new CustomEvent('tatkal-select-seats', { detail: { count: neededCount } }));
    await donePromise;

    log(`[SeatSelection] Helper selected ${selectedCount} seat(s)`);

    // Final wait to ensure all selected seats have rendered their rows
    const finalRows = await waitForVisitorTableRows(existingCount + selectedCount, 5000);
    log(`[SeatSelection] Table now has ${finalRows} row(s)`);
    if (finalRows < targetCount) {
      log(`[SeatSelection] WARNING: Profile has ${targetCount} tourist(s), but only ${finalRows} row(s) rendered. Portal may limit seats or a seat was rejected.`);
    }
    return finalRows;
  }

  /**
   * Waits for the active tourist table rows to render after seat selection.
   * @param {number} expectedRows - Expected number of rows
   * @param {number} [maxWaitMs=5000] - Maximum wait time in ms
   * @returns {Promise<number>} Current row count found in active table
   */
  async function waitForVisitorTableRows(expectedRows, maxWaitMs = 5000) {
    const startTime = Date.now();
    const tableSelector = getActiveExactContainerSelector();
    let currentRows = 0;

    log(`[SeatSelection] Waiting for ${tableSelector} to have ${expectedRows} row(s)...`);

    while (Date.now() - startTime < maxWaitMs) {
      const visitorTable = document.querySelector(tableSelector);
      if (visitorTable) {
        const rows = collectExactVisitorRowsForTable(visitorTable);
        currentRows = rows.length;
        if (currentRows >= expectedRows) {
          log(`[SeatSelection] ${tableSelector} has ${currentRows} data row(s) (expected ${expectedRows})`);
          return currentRows;
        }
      }
      await new Promise(r => setTimeout(r, 100));
    }

    log(`[SeatSelection] Timeout waiting for ${tableSelector} rows (have ${currentRows}, expected ${expectedRows})`);
    return currentRows;
  }

  /**
   * Returns true if an input element is an editable text-like field.
   * @param {Element} el
   * @returns {boolean}
   */
  function isEditableTextInput(el) {
    if (!el || !el.tagName || el.tagName.toLowerCase() !== 'input') return false;
    const type = (el.type || 'text').toLowerCase();
    return (type === 'text' || type === 'search' || type === '') && !el.disabled && !el.readOnly;
  }

  /**
   * Resolves a tourist form control inside a table row, using SELECTORS first
   * and structural/header fallbacks for Tourist Name across Full Vehicle and Single Seat tables.
   * @param {HTMLTableRowElement} row
   * @param {string} fieldKey - Logical field key ('name', 'gender', 'age', ...)
   * @param {string} selector - CSS selector from SELECTORS.touristRows
   * @returns {Element|null}
   */
  function findTouristFieldControl(row, fieldKey, selector) {
    if (!row) return null;

    if (selector) {
      const direct = row.querySelector(selector);
      if (direct) return direct;
    }

    if (fieldKey !== 'name') return null;

    const textInputs = Array.from(row.querySelectorAll('input')).filter(isEditableTextInput);
    if (textInputs.length === 0) return null;

    // 1. Any editable text input whose id/name includes "name" (excluding Father/Husband/Guardian)
    const byNameAttr = textInputs.find((el) => {
      const marker = `${el.id || ''} ${el.name || ''}`.toLowerCase();
      return marker.includes('name') &&
        !/father|husband|guardian|age|proof|doc|mobile|phone|email/.test(marker);
    });
    if (byNameAttr) return byNameAttr;

    // 2. Match table header column containing "Tourist Name" / "Visitor Name" / "Name"
    const table = row.closest('table');
    if (table) {
      const headerRow = Array.from(table.querySelectorAll('tr')).find((tr) => {
        if (tr === row) return false;
        const txt = (tr.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
        return /tourist\s*name|visitor\s*name/.test(txt) && /gender/.test(txt);
      });
      if (headerRow) {
        const headerCells = Array.from(headerRow.children).filter(
          (c) => c.tagName && (c.tagName.toLowerCase() === 'th' || c.tagName.toLowerCase() === 'td')
        );
        const nameColIdx = headerCells.findIndex((cell) => {
          const txt = (cell.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
          return /tourist\s*name|visitor\s*name|^name$/.test(txt) && !/father|husband|guardian/.test(txt);
        });
        if (nameColIdx >= 0) {
          const rowCells = getDirectCells(row);
          if (rowCells[nameColIdx]) {
            const cellInput = Array.from(rowCells[nameColIdx].querySelectorAll('input')).find(isEditableTextInput);
            if (cellInput) return cellInput;
          }
        }
      }
    }

    // 3. Structural lookup: cell immediately before the Gender <select> cell
    const genderEl = row.querySelector(SELECTORS.touristRows.gender);
    if (genderEl) {
      const cells = getDirectCells(row);
      const genderCellIdx = cells.findIndex((c) => c.contains(genderEl));
      if (genderCellIdx > 0) {
        const prevInput = Array.from(cells[genderCellIdx - 1].querySelectorAll('input')).find(isEditableTextInput);
        if (prevInput) return prevInput;
      }
    }

    // 4. First editable text input that is not Age, Father/Husband, or ID Proof No.
    return textInputs.find((el) => {
      try {
        if (SELECTORS.touristRows.age && el.matches(SELECTORS.touristRows.age)) return false;
        if (SELECTORS.touristRows.fatherHusbandName && el.matches(SELECTORS.touristRows.fatherHusbandName)) return false;
        if (SELECTORS.touristRows.idProofNo && el.matches(SELECTORS.touristRows.idProofNo)) return false;
      } catch (_) {
        // ignore selector match errors
      }
      return true;
    }) || null;
  }

  /**
   * Fills tourist details into the active tourist table rows after seat selection.
   * Waits for any late-rendering rows so all non-empty tourists are filled, and
   * delegates row filling to fillVisitorRowByColumns().
   * @param {Object} data - Normalized profile data
   * @returns {Promise<number>} Number of fields filled
   */
  async function fillVisitorTableRows(data) {
    log('=== Filling VISITOR TABLE ROWS ===');

    const nonEmptyTourists = getNonEmptyTourists(data);

    if (nonEmptyTourists.length === 0) {
      log('[VisitorTable] No tourists with data in profile');
      return 0;
    }

    const activeContainerSelector = getActiveExactContainerSelector();
    let rows = collectExactVisitorRows();

    // If seats were just clicked or DOM is still updating, wait for expected rows.
    // In Single Seat mode when fewer seats than tourists are available, don't stall waiting for unavailable seats.
    if (rows.length < nonEmptyTourists.length) {
      let waitTarget = nonEmptyTourists.length;
      if (detectBookingMode() === 'singleSeat') {
        const remainingMap = getAvailableSeatsByVehicle();
        let remainingAvailable = 0;
        remainingMap.forEach((s) => { remainingAvailable += s.length; });
        waitTarget = Math.min(nonEmptyTourists.length, rows.length + remainingAvailable);
      }
      if (rows.length < waitTarget) {
        log(`[VisitorTable] Found ${rows.length} row(s), waiting for ${waitTarget} row(s)...`);
        await waitForVisitorTableRows(waitTarget, 4000);
        rows = collectExactVisitorRows();
      }
    }

    log(`[VisitorTable] Found ${rows.length} data row(s) in ${activeContainerSelector}, ${nonEmptyTourists.length} tourist(s) with data`);

    if (rows.length === 0) {
      log('[VisitorTable] No data rows in table');
      return 0;
    }

    let filledCount = 0;

    // Fill each tourist into corresponding row by index — one row per tourist.
    const fillCount = Math.min(nonEmptyTourists.length, rows.length);

    for (let i = 0; i < fillCount; i++) {
      const tourist = nonEmptyTourists[i];
      const row = rows[i];

      log(`[VisitorTable] Filling row ${i + 1} for tourist: ${tourist.name || '(unnamed)'}`);
      let rowFilled = fillVisitorRowByColumns(row, tourist);
      if (rowFilled === 0) {
        await sleep(200);
        rowFilled = fillVisitorRowByColumns(row, tourist);
      }
      filledCount += rowFilled;
    }

    log(`[VisitorTable] Total fields filled: ${filledCount} (${fillCount}/${nonEmptyTourists.length} rows processed)`);
    return filledCount;
  }

  /**
   * Verifies that all expected tourist rows exist and have their provided fields populated
   * before auto-submitting the booking form.
   * @param {Object} data - Normalized profile data
   * @returns {{ok: boolean, reason: string, expected: number, populated: number}}
   */
  function verifyAllTouristRowsPopulated(data) {
    const nonEmptyTourists = getNonEmptyTourists(data);
    if (nonEmptyTourists.length === 0) {
      return { ok: true, reason: '', expected: 0, populated: 0 };
    }

    const rows = collectExactVisitorRows();
    if (rows.length === 0) {
      return {
        ok: false,
        reason: `0 of ${nonEmptyTourists.length} tourist row(s) present in table`,
        expected: nonEmptyTourists.length,
        populated: 0
      };
    }

    let expectedToVerify = nonEmptyTourists.length;
    if (rows.length < nonEmptyTourists.length) {
      if (detectBookingMode() === 'singleSeat') {
        const remainingMap = getAvailableSeatsByVehicle();
        let remainingAvailable = 0;
        remainingMap.forEach((s) => { remainingAvailable += s.length; });
        if (remainingAvailable === 0) {
          // Fewer seats were available than tourists in profile; book all available seats cleanly.
          expectedToVerify = rows.length;
          log(`[VerifyRows] Single Seat partial availability: verifying ${expectedToVerify} available row(s) (profile has ${nonEmptyTourists.length})`);
        } else {
          return {
            ok: false,
            reason: `Only ${rows.length} of ${nonEmptyTourists.length} tourist row(s) present in table (${remainingAvailable} seat(s) still available)`,
            expected: nonEmptyTourists.length,
            populated: rows.length
          };
        }
      } else {
        return {
          ok: false,
          reason: `Only ${rows.length} of ${nonEmptyTourists.length} tourist row(s) present in table`,
          expected: nonEmptyTourists.length,
          populated: rows.length
        };
      }
    }

    const requiredKeys = [
      ['name', 'name', 'Tourist Name'],
      ['gender', 'gender', 'Gender'],
      ['age', 'age', 'Age'],
      ['fatherOrHusbandName', 'fatherHusbandName', "Father's/Husband's Name"],
      ['nationality', 'nationality', 'Nationality'],
      ['idType', 'idProof', 'ID Proof'],
      ['idNumber', 'idProofNo', 'ID Proof No.']
    ];

    let populatedRows = 0;
    for (let i = 0; i < expectedToVerify; i++) {
      const tourist = nonEmptyTourists[i];
      const row = rows[i];
      for (const [profileKey, selectorKey, label] of requiredKeys) {
        const expectedVal = tourist[profileKey];
        if (expectedVal === undefined || expectedVal === null || String(expectedVal).trim() === '') {
          continue;
        }
        const control = findTouristFieldControl(row, profileKey, SELECTORS.touristRows[selectorKey]);
        if (!control) {
          return {
            ok: false,
            reason: `Row ${i + 1}: missing ${label} control`,
            expected: expectedToVerify,
            populated: populatedRows
          };
        }
        const rawVal = (control.value || '').trim();
        if (!rawVal || rawVal === '0' || /^--?select/i.test(rawVal)) {
          return {
            ok: false,
            reason: `Row ${i + 1}: ${label} is blank`,
            expected: expectedToVerify,
            populated: populatedRows
          };
        }
      }
      populatedRows++;
    }

    return { ok: true, reason: '', expected: expectedToVerify, populated: populatedRows };
  }

  /**
   * 1b. Fills the Declaration Checkbox.
   * Live DOM: input#ChkDeclaration[type="checkbox"] (or input[name$="$ChkDeclaration"])
   * Sets checked=true, triggers input, change, and click events for ASP.NET compatibility.
   * Re-verifies el.checked === true after a short delay.
   * Logs exact reason if not checked or not found.
   * @returns {Promise<number>} 1 if filled/checked, 0 otherwise
   */
  async function fillDeclarationCheckbox() {
    log('=== Filling DECLARATION CHECKBOX ===');

    // Priority 1: Exact ID match
    let el = document.getElementById('ChkDeclaration');
    let foundVia = 'getElementById(\'ChkDeclaration\')';

    if (!el) {
      // Priority 2: Exact ASP.NET name (live DOM)
      el = document.querySelector('input[name="ctl00$ContentPlaceHolder1$ChkDeclaration"]');
      foundVia = 'querySelector(input[name="ctl00$ContentPlaceHolder1$ChkDeclaration"])';
    }

    if (!el) {
      // Priority 2b: Attribute-ends-with selector for ASP.NET naming variations (user requested)
      el = document.querySelector('input[name$="$ChkDeclaration"]');
      foundVia = 'querySelector(input[name$="$ChkDeclaration"])';
    }

    if (!el) {
      // Priority 3: Selector with type checkbox and id/name containing ChkDeclaration
      el = document.querySelector('input[type="checkbox"][id*="ChkDeclaration"], input[type="checkbox"][name*="ChkDeclaration"]');
      foundVia = 'querySelector(input[type="checkbox"][id*="ChkDeclaration"], input[type="checkbox"][name*="ChkDeclaration"])';
    }

    if (!el) {
      log('[DeclarationCheckbox] NOT FOUND — tried: getElementById(\'ChkDeclaration\'), querySelector(name="ctl00$ContentPlaceHolder1$ChkDeclaration"), querySelector(name$="$ChkDeclaration"), querySelector(checkbox with ChkDeclaration in id/name)');
      return 0;
    }

    log(`[DeclarationCheckbox] FOUND via ${foundVia}: id="${el.id}" name="${el.name}" type="${el.type}" checked=${el.checked}`);

    if (el.checked) {
      log('[DeclarationCheckbox] Already checked — no action needed');
      return 1;
    }

    // Set checked property
    el.checked = true;

    // Dispatch input and change events for ASP.NET WebForms compatibility
    // (Avoid dispatching synthetic click after setting checked=true, as native click can toggle it back to false)
    const events = [
      new Event('input', { bubbles: true }),
      new Event('change', { bubbles: true })
    ];

    for (const evt of events) {
      el.dispatchEvent(evt);
      log(`[DeclarationCheckbox] Dispatched: ${evt.type}`);
    }

    // Short delay to allow any page handler to run
    await new Promise(r => setTimeout(r, 100));

    // If still unchecked, try native click() as a fallback
    if (!el.checked) {
      log('[DeclarationCheckbox] Still unchecked after input/change — trying native el.click() fallback');
      el.click();
      await new Promise(r => setTimeout(r, 100));
    }

    // Re-verify: log exact reason if not checked
    const finalChecked = el.checked;
    if (!finalChecked) {
      log('[DeclarationCheckbox] FAILED — element found and events dispatched, but el.checked === false after delay. Page handler may have reverted it.');
    } else {
      log('[DeclarationCheckbox] SUCCESS — verified checked=true after delay');
    }
    return finalChecked ? 1 : 0;
  }

  /**
   * Collects data rows from the active tourist table based on booking mode.
   * A data row is a <tr> that contains form controls; header rows (with <th>
   * or header-like text) are skipped. Returns at most CONFIG.maxTouristRows.
   * @returns {HTMLTableRowElement[]}
   */
  function collectExactVisitorRows() {
    const table = getActiveTouristTable();
    const containerSelector = getActiveExactContainerSelector();
    if (!table) {
      log(`collectExactVisitorRows: Active tourist table not found (mode: ${detectBookingMode()}, selector: ${containerSelector})`);
      return [];
    }

    const rows = collectExactVisitorRowsForTable(table);
    log(`collectExactVisitorRows: Found ${rows.length} visible data row(s) in ${containerSelector}`);
    return rows;
  }

  /**
   * Finds all tourist rows on the page.
   * Prefers the exact active tourist table based on booking mode, then the configured
   * container, then falls back to locating the tourist "Name" inputs and
   * walking up to their row element.
   * @returns {HTMLElement[]}
   */
  function collectTouristRows() {
    // Exact live DOM path first: active tourist table based on booking mode.
    const exactRows = collectExactVisitorRows();
    if (exactRows.length > 0) {
      const mode = detectBookingMode();
      const container = getActiveExactContainerSelector();
      log(`collectTouristRows: using active table (${container}, mode: ${mode}, ${exactRows.length} data row(s))`);
      return exactRows;
    }

    const rows = [];
    const seen = new Set();

    const addRow = (row) => {
      if (row && !seen.has(row)) {
        seen.add(row);
        rows.push(row);
      }
    };

    // A tourist row must have a Name input AND at least one tourist-specific
    // field (age / nationality / id proof / gender), which keeps other rows
    // such as "Emergency Contact" out.
    const looksLikeTouristRow = (row) => {
      const nameInput = row.querySelector(SELECTORS.touristRows.name);
      if (!nameInput) return false;

      const marker = `${nameInput.id || ''} ${nameInput.name || ''}`.toLowerCase();
      if (marker.includes('tourist')) return true;

      return !!(
        row.querySelector(SELECTORS.touristRows.age) ||
        row.querySelector(SELECTORS.touristRows.nationality) ||
        row.querySelector(SELECTORS.touristRows.idProof) ||
        row.querySelector(SELECTORS.touristRows.idProofNo) ||
        row.querySelector(SELECTORS.touristRows.gender)
      );
    };

    // 1. Rows inside the configured container (filtered to real tourist rows)
    if (SELECTORS.touristRows.container) {
      const container = document.querySelector(SELECTORS.touristRows.container);
      if (container) {
        container.querySelectorAll(SELECTORS.touristRows.row).forEach((row) => {
          if (looksLikeTouristRow(row)) addRow(row);
        });
      }
    }

    // 2. Derive rows from the tourist Name inputs.
    const nameInputs = Array.from(document.querySelectorAll(SELECTORS.touristRows.name));

    const isTouristContext = (input) => {
      const marker = `${input.id || ''} ${input.name || ''}`.toLowerCase();
      if (marker.includes('tourist')) return true;
      const scope = input.closest('table, div');
      return scope ? /tourist/i.test(`${scope.id || ''} ${scope.className || ''}`) : false;
    };

    const addRowFromInput = (input) => {
      const row = input.closest(SELECTORS.touristRows.row) || input.closest('tr');
      if (row && looksLikeTouristRow(row)) addRow(row);
    };

    const strongInputs = nameInputs.filter(isTouristContext);
    strongInputs.forEach(addRowFromInput);

    // Last resort: only when no tourist rows were found at all.
    if (rows.length === 0) {
      nameInputs.forEach(addRowFromInput);
    }

    // Preserve document order
    rows.sort((a, b) => {
      if (a === b) return 0;
      return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });

    return rows;
  }

  /**
   * Returns readable label text for a radio option.
   */
  function getRadioLabelText(radio) {
    const parts = [];

    if (radio.id) {
      try {
        const lbl = document.querySelector(`label[for="${CSS.escape(radio.id)}"]`);
        if (lbl) parts.push(lbl.textContent);
      } catch (e) {
        // CSS.escape unavailable or invalid id - ignore
      }
    }

    const wrapper = radio.closest('label');
    if (wrapper) parts.push(wrapper.textContent);

    return parts.join(' ').toLowerCase();
  }

  /**
   * Selects a radio option by matching its value or label text.
   * Token-based matching avoids "Female".includes("Male") style bugs.
   */
  function setRadioByText(root, selector, text) {
    const radios = Array.from(root.querySelectorAll(selector)).filter(r => r.type === 'radio');
    if (radios.length === 0) return false;

    const normalizeToken = (token) => {
      const aliases = { m: 'male', f: 'female', o: 'other' };
      return aliases[token] || token;
    };

    const target = normalizeToken(String(text).trim().toLowerCase());

    const matches = (value) => {
      const tokens = String(value || '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);

      return tokens.some((token) => normalizeToken(token) === target);
    };

    const chosen = radios.find((radio) =>
      matches(radio.value) || matches(getRadioLabelText(radio))
    );

    if (!chosen) return false;

    chosen.checked = true;
    chosen.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
    chosen.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
    chosen.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true }));
    highlightField(chosen);
    return true;
  }

  /**
   * Compares text/token values safely ("Female" never matches "Male").
   */
  function textMatches(candidate, target) {
    const a = String(candidate || '').trim().toLowerCase();
    const b = String(target || '').trim().toLowerCase();
    if (!b) return false;
    if (a === b) return true;

    const tokenize = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const targetTokens = tokenize(b);
    const candidateTokens = tokenize(a);

    return targetTokens.length > 0 && targetTokens.every(t => candidateTokens.includes(t));
  }

  /**
   * Returns true when a row field already holds the desired value.
   * Used to avoid re-dispatching change events (and postbacks) on resume.
   */
  function fieldValueMatches(row, selector, value) {
    const el = row.querySelector(selector);
    if (!el) return false;

    const tag = el.tagName.toLowerCase();
    const type = (el.type || '').toLowerCase();

    if (type === 'radio') {
      const radios = Array.from(row.querySelectorAll(selector)).filter(r => r.type === 'radio');
      return radios.some(radio => radio.checked &&
        (textMatches(radio.value, value) || textMatches(getRadioLabelText(radio), value)));
    }

    if (tag === 'select') {
      const option = el.options[el.selectedIndex];
      if (!option) return false;
      return textMatches(option.text, value) || textMatches(option.value, value);
    }

    if (tag === 'input' || tag === 'textarea') {
      return String(el.value || '').trim().toLowerCase() === String(value).trim().toLowerCase();
    }

    return false;
  }

  /**
   * Returns true when a specific control already holds the desired value.
   */
  function controlValueMatches(el, value) {
    if (!el) return false;

    const tag = el.tagName.toLowerCase();

    if (tag === 'select') {
      const option = el.options[el.selectedIndex];
      if (!option) return false;
      return textMatches(option.text, value) || textMatches(option.value, value);
    }

    if (tag === 'input' || tag === 'textarea') {
      return String(el.value || '').trim().toLowerCase() === String(value).trim().toLowerCase();
    }

    return false;
  }

  /**
   * Returns the direct <td> cells of a table row (ignores nested tables).
   */
  function getDirectCells(row) {
    return Array.from(row.children).filter((child) =>
      child.tagName && child.tagName.toLowerCase() === 'td'
    );
  }

  /**
   * Gets the control for a given column index in the exact live table.
   * Prefers the control inside the matching <td>; falls back to the nth
   * fillable control in the row when the cell is missing/empty.
   */
  function getColumnControl(row, index, expectedTag) {
    const cells = getDirectCells(row);
    const cell = cells[index];

    if (cell) {
      if (expectedTag === 'select') {
        const select = cell.querySelector('select');
        if (select) return select;
      } else {
        const input = cell.querySelector('textarea, input');
        if (isFillableControl(input)) return input;
        // If no fillable input, log what's in the cell
        const allInputs = cell.querySelectorAll('input, textarea');
        if (allInputs.length > 0) {
          log(`getColumnControl: Cell ${index} has non-fillable inputs:`, Array.from(allInputs).map(el => el.tagName + (el.id ? '#'+el.id : '') + (el.name ? '['+el.name+']' : '') + (el.type ? ' type='+el.type : '') + (el.readOnly ? ' readonly' : '') + (el.disabled ? ' disabled' : '')));
        } else {
          log(`getColumnControl: Cell ${index} has no input/textarea elements`);
        }
      }
    } else {
      log(`getColumnControl: Cell ${index} not found (row has ${cells.length} cells)`);
    }

    const controls = Array.from(row.querySelectorAll('select, textarea, input'))
      .filter(isFillableControl);

    if (controls[index]) {
      log(`getColumnControl: Fallback to nth fillable control (index ${index})`);
    }

    return controls[index] || null;
  }

  // ============================================
  // MPOnline EXACT VALUE MATCHING (ISO codes & exact dropdown values)
  // ============================================

  /**
   * Normalizes nationality to exact ISO code for MPOnline #DrpNationalityFULL.
   * Matches exact value="in" for India, prevents "British Indian Ocean Territory" (io) false match.
   * @returns {string} Lowercase ISO code or empty string
   */
  function normalizeNationality(value) {
    const compact = String(value || '').trim().toLowerCase();

    // Direct ISO code match (2-letter)
    if (/^[a-z]{2}$/.test(compact)) {
      return compact;
    }

    // Map common country names to ISO codes (exact matches only)
    const countryToISO = {
      india: 'in',
      unitedstates: 'us',
      unitedstate: 'us',
      usa: 'us',
      unitedkingdom: 'gb',
      uk: 'gb',
      britain: 'gb',
      australia: 'au',
      canada: 'ca',
      uae: 'ae',
      unitedarabemirates: 'ae',
      germany: 'de',
      france: 'fr',
      singapore: 'sg',
      malaysia: 'my',
      japan: 'jp',
      china: 'cn',
      hongkong: 'hk',
      newzealand: 'nz',
      southafrica: 'za',
      brazil: 'br',
      mexico: 'mx',
      saudiarabia: 'sa',
      qatar: 'qa',
      kuwait: 'kw',
      bahrain: 'bh',
      oman: 'om',
      thailand: 'th',
      indonesia: 'id',
      philippines: 'ph',
      vietnam: 'vn',
      southkorea: 'kr',
      korea: 'kr',
      taiwan: 'tw',
      israel: 'il',
      switzerland: 'ch',
      netherlands: 'nl',
      belgium: 'be',
      austria: 'at',
      sweden: 'se',
      norway: 'no',
      denmark: 'dk',
      finland: 'fi',
      ireland: 'ie',
      portugal: 'pt',
      spain: 'es',
      italy: 'it',
      greece: 'gr',
      poland: 'pl',
      czechrepublic: 'cz',
      hungary: 'hu',
      romania: 'ro',
      bulgaria: 'bg',
      croatia: 'hr',
      slovakia: 'sk',
      slovenia: 'si',
      estonia: 'ee',
      latvia: 'lv',
      lithuania: 'lt',
      luxembourg: 'lu',
      malta: 'mt',
      cyprus: 'cy',
      russia: 'ru',
      ukraine: 'ua',
      turkey: 'tr',
      egypt: 'eg',
      nigeria: 'ng',
      kenya: 'ke',
      ghana: 'gh',
      tanzania: 'tz',
      uganda: 'ug',
      zimbabwe: 'zw',
      mauritius: 'mu',
      seychelles: 'sc',
      maldives: 'mv',
      srilanka: 'lk',
      bangladesh: 'bd',
      nepal: 'np',
      bhutan: 'bt',
      myanmar: 'mm',
      laos: 'la',
      cambodia: 'kh',
      mongolia: 'mn',
      kazakhstan: 'kz',
      uzbekistan: 'uz',
      kyrgyzstan: 'kg',
      tajikistan: 'tj',
      turkmenistan: 'tm',
      afghanistan: 'af',
      pakistan: 'pk',
      britishindianoceanterritory: 'io'
    };

    return countryToISO[compact] || '';
  }

  /**
   * Normalizes gender to exact MPOnline dropdown values ("M"/"F").
   * Maps: "male"/"m" → "M", "female"/"f" → "F", anything else → ""
   * @returns {string} "M", "F", or empty string
   */
  function normalizeGender(value) {
    const v = String(value || '').trim().toLowerCase();
    if (v === 'm' || v === 'male') return 'M';
    if (v === 'f' || v === 'female') return 'F';
    return '';
  }

  /**
   * Normalizes ID type text to exact MPOnline dropdown values.
   * Exact values: Driving Licence, PAN Card, VoterID Card, Ration Card, Passport, Others
   * Supports aliases: PAN→PAN Card, Voter ID→VoterID Card, DL→Driving Licence, Aadhaar→Others
   * @returns {string} Exact MPOnline value or empty string
   */
  function normalizeIdType(value) {
    const compact = String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');

    // Exact MPOnline values (normalized for comparison)
    const exactValues = {
      drivinglicence: 'Driving Licence',
      pancard: 'PAN Card',
      voteridcard: 'VoterID Card',
      rationcard: 'Ration Card',
      passport: 'Passport',
      others: 'Others'
    };

    // Direct exact match
    if (exactValues[compact]) {
      return exactValues[compact];
    }

    // Aliases mapping to exact MPOnline values
    const aliases = {
      // Driving Licence
      dl: 'Driving Licence',
      drivinglicense: 'Driving Licence',
      drivinglicence: 'Driving Licence',
      license: 'Driving Licence',
      licence: 'Driving Licence',

      // PAN Card
      pan: 'PAN Card',

      // VoterID Card
      voterid: 'VoterID Card',
      voter: 'VoterID Card',
      epic: 'VoterID Card',
      voteridepic: 'VoterID Card',

      // Ration Card
      ration: 'Ration Card',
      rc: 'Ration Card',

      // Passport
      ppt: 'Passport',

      // Others (Aadhaar and anything else)
      aadhaar: 'Others',
      aadhar: 'Others',
      uid: 'Others',
      other: 'Others'
    };

    return aliases[compact] || '';
  }

  /**
   * Selects an ID type option by exact MPOnline dropdown values.
   * Exact values: Driving Licence, PAN Card, VoterID Card, Ration Card, Passport, Others
   * Does NOT blind overwrite with "Passport" when a match exists.
   * Dispatches input, change and blur.
   */
  function setSelectByIdType(selectEl, value) {
    if (!selectEl || selectEl.disabled) return false;

    // Get the exact MPOnline value from the profile data
    const exactMPOnlineValue = normalizeIdType(value);
    if (!exactMPOnlineValue) {
      log(`setSelectByIdType: No valid MPOnline ID type for "${value}"`);
      return false;
    }

    log(`setSelectByIdType: Looking for exact match "${exactMPOnlineValue}" in dropdown`);

    // First: try exact match on option TEXT (case-insensitive)
    const targetText = exactMPOnlineValue.trim().toLowerCase();
    for (let i = 0; i < selectEl.options.length; i++) {
      if (selectEl.options[i].text.trim().toLowerCase() === targetText) {
        selectEl.selectedIndex = i;
        selectEl.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        selectEl.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
        selectEl.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true }));
        highlightField(selectEl);
        log(`setSelectByIdType: Exact text match → "${selectEl.options[i].text}" (index ${i}) ✓`);
        return true;
      }
    }

    // Second: try exact match on option VALUE
    for (let i = 0; i < selectEl.options.length; i++) {
      if (String(selectEl.options[i].value).trim().toLowerCase() === targetText) {
        selectEl.selectedIndex = i;
        selectEl.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        selectEl.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
        selectEl.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true }));
        highlightField(selectEl);
        log(`setSelectByIdType: Exact value match → "${selectEl.options[i].text}" (index ${i}) ✓`);
        return true;
      }
    }

    // Third: log available options for debugging
    log(`setSelectByIdType: No exact match for "${exactMPOnlineValue}"`);
    log('Available options:', Array.from(selectEl.options).map(o => `value="${o.value}" text="${o.text}"`));

    // DO NOT fall back to "Passport" or any other value - return false
    // This prevents blind overwriting with wrong values
    return false;
  }

  /**
   * Selects a nationality option by exact ISO code value (e.g., "in" for India).
   * Prevents "British Indian Ocean Territory" (io) false match via substring.
   * Dispatches input, change and blur.
   */
  function setSelectByNationality(selectEl, value) {
    if (!selectEl || selectEl.disabled) return false;

    const isoCode = normalizeNationality(value);
    if (!isoCode) {
      log(`setSelectByNationality: No valid ISO code for "${value}"`);
      return false;
    }

    log(`setSelectByNationality: Looking for exact ISO value="${isoCode}"`);

    // Exact match on option VALUE (ISO code)
    for (let i = 0; i < selectEl.options.length; i++) {
      if (String(selectEl.options[i].value).trim().toLowerCase() === isoCode) {
        selectEl.selectedIndex = i;
        selectEl.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        selectEl.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
        selectEl.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true }));
        highlightField(selectEl);
        log(`setSelectByNationality: Exact ISO value match → "${selectEl.options[i].text}" (value="${isoCode}", index ${i}) ✓`);
        return true;
      }
    }

    // Fallback: exact match on option TEXT (case-insensitive) for non-ISO dropdowns
    const targetText = String(value).trim().toLowerCase();
    for (let i = 0; i < selectEl.options.length; i++) {
      if (selectEl.options[i].text.trim().toLowerCase() === targetText) {
        selectEl.selectedIndex = i;
        selectEl.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        selectEl.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
        selectEl.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true }));
        highlightField(selectEl);
        log(`setSelectByNationality: Exact text match → "${selectEl.options[i].text}" (index ${i}) ✓`);
        return true;
      }
    }

    log(`setSelectByNationality: No match for ISO="${isoCode}" or text="${value}"`);
    log('Available options:', Array.from(selectEl.options).map(o => `value="${o.value}" text="${o.text}"`));
    return false;
  }

  /**
   * Selects a gender option by exact MPOnline value ("M" or "F").
   * Matches option VALUE first ("M"/"F"), then option TEXT ("Male"/"Female").
   * Dispatches input, change and blur.
   */
  function setSelectByGender(selectEl, value) {
    if (!selectEl || selectEl.disabled) return false;

    const normalizedGender = normalizeGender(value);
    if (!normalizedGender) {
      log(`setSelectByGender: No valid gender for "${value}"`);
      return false;
    }

    log(`setSelectByGender: Looking for exact value="${normalizedGender}"`);

    // First: try exact match on option VALUE (M/F)
    for (let i = 0; i < selectEl.options.length; i++) {
      if (String(selectEl.options[i].value).trim().toUpperCase() === normalizedGender) {
        selectEl.selectedIndex = i;
        selectEl.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        selectEl.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
        selectEl.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true }));
        highlightField(selectEl);
        log(`setSelectByGender: Exact value match → "${selectEl.options[i].text}" (value="${normalizedGender}", index ${i}) ✓`);
        return true;
      }
    }

    // Second: try exact match on option TEXT (Male/Female)
    const targetText = normalizedGender === 'M' ? 'male' : 'female';
    for (let i = 0; i < selectEl.options.length; i++) {
      if (selectEl.options[i].text.trim().toLowerCase() === targetText) {
        selectEl.selectedIndex = i;
        selectEl.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        selectEl.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
        selectEl.dispatchEvent(new Event('blur', { bubbles: true, cancelable: true }));
        highlightField(selectEl);
        log(`setSelectByGender: Exact text match → "${selectEl.options[i].text}" (index ${i}) ✓`);
        return true;
      }
    }

    log(`setSelectByGender: No match for "${normalizedGender}"`);
    log('Available options:', Array.from(selectEl.options).map(o => `value="${o.value}" text="${o.text}"`));
    return false;
  }

  /**
 * Fills one row of the exact live table (#VisitorTableFull) using
 * SELECTOR-BASED matching within the row (NOT column index).
 * This avoids the column-shift bug: if the table layout changes (e.g.
 * Vehicle Type at col 0, Name at col 1), each field is still found by
 * its name/id pattern rather than assumed column position.
 *
 * Field order inside the row:
 *   1. Name (input)
 *   2. Gender (select)
 *   3. Age (input)
 *   4. Father's/Husband's Name (input)
 *   5. Nationality (select, ISO codes)
 *   6. ID Type (select, exact MPOnline values)
 *   7. ID Number (input)
 *
 * Dispatches input, change and blur on every filled field.
 * @returns {number} Count of fields filled (or already correct)
 */
function fillVisitorRowByColumns(row, tourist) {
  const columns = [
    { key: 'name', label: 'Name', tag: 'input', selectorKey: 'name' },
    { key: 'gender', label: 'Gender', tag: 'select', selectorKey: 'gender' },
    { key: 'age', label: 'Age', tag: 'input', selectorKey: 'age' },
    { key: 'fatherOrHusbandName', label: "Father's/Husband's Name", tag: 'input', selectorKey: 'fatherHusbandName' },
    { key: 'nationality', label: 'Nationality', tag: 'select', selectorKey: 'nationality', nationality: true },
    { key: 'idType', label: 'ID Type', tag: 'select', selectorKey: 'idProof', idType: true },
    { key: 'idNumber', label: 'ID Number', tag: 'input', selectorKey: 'idProofNo' }
  ];

  let count = 0;

  for (const column of columns) {
    const value = tourist[column.key];

    if (value === undefined || value === null || String(value).trim() === '') {
      log(`  Column ${column.label}: skipping (empty value)`);
      continue;
    }

    log(`  Column ${column.label}: attempting to fill "${value}"`);

    // Use selector + structural fallback within the row (not brittle column index).
    const fallbackSelector = SELECTORS.touristRows[column.selectorKey];
    const control = findTouristFieldControl(row, column.key, fallbackSelector);
    if (control) {
      log(`  Column ${column.label}: found control (id="${control.id}" name="${control.name}" type="${control.type}" readonly="${control.readOnly}" disabled="${control.disabled}")`);
    } else {
      log(`  Column ${column.label}: control not found (selector "${fallbackSelector}") - SKIPPED`);
      continue;
    }

    const tag = control.tagName.toLowerCase();

    // Debug: log control details for input fields
    if (column.tag === 'input' && (column.key === 'name' || column.key === 'age' || column.key === 'fatherOrHusbandName' || column.key === 'idNumber')) {
      log(`  Column ${column.label}: control details - tag=${tag} id="${control.id}" name="${control.name}" type="${control.type}" readonly="${control.readOnly}" disabled="${control.disabled}" value="${control.value}"`);
    }

    // Skip fields that already hold the correct value (e.g. after a
    // postback) so we do not re-fire change events unnecessarily.
    if (column.idType) {
      const current = tag === 'select' && control.options[control.selectedIndex]
        ? control.options[control.selectedIndex].text
        : control.value;
      if (normalizeIdType(current) === normalizeIdType(value)) {
        log(`  Column ${column.label}: already has correct value`);
        count++;
        continue;
      }
    } else if (column.nationality) {
      const current = tag === 'select' && control.options[control.selectedIndex]
        ? control.options[control.selectedIndex].value
        : control.value;
      if (normalizeNationality(current) === normalizeNationality(value)) {
        log(`  Column ${column.label}: already has correct value`);
        count++;
        continue;
      }
    } else if (controlValueMatches(control, value)) {
      log(`  Column ${column.label}: already has correct value`);
      count++;
      continue;
    }

    let filled = false;
    if (tag === 'select') {
      if (column.nationality) {
        filled = setSelectByNationality(control, value);
      } else if (column.idType) {
        filled = setSelectByIdType(control, value);
      } else if (column.key === 'gender') {
        filled = setSelectByGender(control, value);
      } else {
        filled = setSelectByText(control, value);
      }
    } else if (tag === 'input' && (control.type || '').toLowerCase() === 'radio') {
      filled = setRadioByText(row, fallbackSelector, value);
    } else if (tag === 'input' || tag === 'textarea') {
      filled = setInputValue(control, value);
    }

    if (filled) {
      count++;
      log(`  Column ${column.label}: SUCCESS`);
    } else {
      log(`  Column ${column.label}: FAILED - could not fill "${value}"`);
    }
  }

  return count;
}

  /**
   * Fills a single tourist field within a row.
   * Handles text inputs, textareas, selects and radio groups.
   * @returns {boolean} True if the value was set (or already correct)
   */
  function fillRowField(row, selector, value) {
    if (!row || value === undefined || value === null || String(value).trim() === '') {
      return false;
    }

    const fieldKey = selector === SELECTORS.touristRows.name ? 'name' : '';
    const el = findTouristFieldControl(row, fieldKey, selector);
    if (!el) return false;

    const tag = el.tagName.toLowerCase();
    const type = (el.type || '').toLowerCase();

    // Already correct (e.g. ViewState restored it after a postback) - don't
    // re-fire change events, which could trigger another postback.
    if (type === 'radio' ? fieldValueMatches(row, selector, value) : controlValueMatches(el, value)) {
      log(`  Already set, keeping value: ${String(value)}`);
      return true;
    }

    if (type === 'radio') {
      return setRadioByText(row, selector, value);
    }
    if (tag === 'select') {
      return setSelectByText(el, value);
    }
    if (tag === 'input' || tag === 'textarea') {
      if (type === 'checkbox') return false;
      return setInputValue(el, value);
    }
    return false;
  }

  /**
   * 2. Fills tourist rows (up to 6) for every non-empty tourist.
   * Each field dispatches input, change and blur via the helpers.
   * @param {Object} data - Normalized profile data
   * @returns {number} Count of filled fields
   */
  function fillTouristRows(data) {
    log('=== Filling TOURIST ROWS ===');

    const tourists = (data.tourists || []).slice(0, CONFIG.maxTouristRows);

    const touristHasData = (tourist) => !!tourist && [
      'name', 'gender', 'age', 'fatherOrHusbandName',
      'nationality', 'idType', 'idNumber'
    ].some((key) => String(tourist[key] || '').trim() !== '');

    // Keep the original index so a filled tourist lands in the matching row.
    const nonEmpty = tourists
      .map((tourist, index) => ({ tourist, index }))
      .filter(({ tourist }) => touristHasData(tourist));

    if (nonEmpty.length === 0) {
      log('No non-empty tourists in active profile');
      return 0;
    }

    const rows = collectTouristRows();
    log(`Found ${rows.length} tourist row(s) on page; ${nonEmpty.length} non-empty tourist(s) in profile`);

    if (rows.length === 0) {
      log('No tourist rows found. Update SELECTORS.touristRows if needed.');
      return 0;
    }

    // Field order matters: ID Proof dropdown before its ID Proof No. text box.
    const fields = [
      ['Name', SELECTORS.touristRows.name, 'name'],
      ['Gender', SELECTORS.touristRows.gender, 'gender'],
      ['Age', SELECTORS.touristRows.age, 'age'],
      ["Father's/Husband's Name", SELECTORS.touristRows.fatherHusbandName, 'fatherOrHusbandName'],
      ['Nationality', SELECTORS.touristRows.nationality, 'nationality'],
      ['ID Proof', SELECTORS.touristRows.idProof, 'idType'],
      ['ID Proof No.', SELECTORS.touristRows.idProofNo, 'idNumber']
    ];

    let count = 0;

    for (const { tourist, index } of nonEmpty) {
      if (index >= CONFIG.maxTouristRows) continue;

      const row = rows[index];
      if (!row) {
        log(`Tourist #${index + 1} (${tourist.name}): no matching row on page`);
        continue;
      }

      log(`--- Tourist row ${index + 1}: ${tourist.name || '(unnamed)'} ---`);

      // Exact live table: fill by fixed column order.
      // Check against both possible exact containers based on booking mode.
      const exactContainerFull = SELECTORS.touristRows.exactContainerFull;
      const exactContainerSingle = SELECTORS.touristRows.exactContainerSingle;
      const activeContainerSelector = getActiveExactContainerSelector();
      if (row.closest(exactContainerFull) || row.closest(exactContainerSingle)) {
        log(`  Using column-based filling (active container: ${activeContainerSelector})`);
        count += fillVisitorRowByColumns(row, tourist);
        continue;
      }

      // Generic fallback: fill by field selectors inside the row.
      for (const [label, selector, key] of fields) {
        const value = tourist[key];
        if (value === undefined || value === null || String(value).trim() === '') continue;

        if (fillRowField(row, selector, value)) {
          count++;
        } else {
          log(`  Could not fill ${label} (selector: ${selector})`);
        }
      }
    }

    log(`Tourist fields filled: ${count}`);
    return count;
  }

  /**
   * Locates the Captcha "Answer" input box.
   * Priority 1 (HIGHEST): #txtCaptchatext / input[id$="txtCaptchatext"] - live DOM
   * Priority 2: input[placeholder*="Answer" i], input[id*="Answer" i], input[name*="Answer" i]
   * Priority 3: Any visible text input inside container with 'Verify! You are human' or 'Verify Captcha'
   * Priority 4: Original selector list + label-based fallback
   * @returns {HTMLInputElement|null}
   */
  function findCaptchaAnswerInput() {
    log('[MathCaptcha] Searching for Answer input...');

    // Priority 1 (HIGHEST): Live DOM specific - #txtCaptchatext
    const liveSelectors = [
      '#txtCaptchatext',
      'input[id$="txtCaptchatext"]',
      'input[name$="txtCaptchatext"]'
    ];

    for (const sel of liveSelectors) {
      const el = document.querySelector(sel);
      if (el && isElementVisible(el) && (el.type || '').toLowerCase() !== 'hidden') {
        log(`[MathCaptcha] Found Answer input via LIVE DOM selector: ${sel} (id="${el.id}" name="${el.name}" placeholder="${el.placeholder}")`);
        return el;
      }
    }

    // Priority 2: Explicit answer input selectors
    const prioritySelectors = [
      'input[placeholder*="Answer" i]',
      'input[id*="Answer" i]',
      'input[name*="Answer" i]'
    ];

    for (const sel of prioritySelectors) {
      const el = document.querySelector(sel);
      if (el && isElementVisible(el) && (el.type || '').toLowerCase() !== 'hidden') {
        log(`[MathCaptcha] Found Answer input via priority selector: ${sel} (id="${el.id}" name="${el.name}" placeholder="${el.placeholder}")`);
        return el;
      }
    }

    // Priority 3: Find container with "Verify! You are human" or "Verify Captcha" text
    const verifyTexts = ['Verify! You are human', 'Verify Captcha'];
    for (const verifyText of verifyTexts) {
      const allElements = document.querySelectorAll('*');
      for (const container of allElements) {
        const text = (container.textContent || '').replace(/\s+/g, ' ').trim();
        if (text.includes(verifyText) && text.length <= 500) {
          log(`[MathCaptcha] Found verify container: "${text.substring(0, 100)}"`);
          // Find any visible text input inside this container
          const inputs = container.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"])');
          for (const input of inputs) {
            if (isElementVisible(input)) {
              log(`[MathCaptcha] Found Answer input inside verify container: id="${input.id}" name="${input.name}" placeholder="${input.placeholder}" type="${input.type}"`);
              return input;
            }
          }
        }
      }
    }

    // Priority 4: Original selector list
    const direct = document.querySelector(SELECTORS.mathCaptcha.answerInput);
    if (direct && isElementVisible(direct)) {
      log(`[MathCaptcha] Found Answer input via SELECTORS.mathCaptcha.answerInput: id="${direct.id}" name="${direct.name}"`);
      return direct;
    }

    // Fallback: find a short label/element that says "Answer" and use the
    // input it labels or the input immediately after it.
    const candidates = document.querySelectorAll('label, span, div, td, th');
    for (const candidate of candidates) {
      const text = (candidate.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (!text || text.length > 40 || !text.includes('answer')) continue;

      if (candidate.tagName.toLowerCase() === 'label' && candidate.htmlFor) {
        try {
          const forInput = document.getElementById(candidate.htmlFor);
          if (forInput && forInput.tagName.toLowerCase() === 'input' && isElementVisible(forInput)) {
            log(`[MathCaptcha] Found Answer input via label[for]: id="${forInput.id}" name="${forInput.name}"`);
            return forInput;
          }
        } catch (e) {
          // ignore
        }
      }

      const inside = candidate.querySelector('input:not([type="hidden"])');
      if (inside && isElementVisible(inside)) {
        log(`[MathCaptcha] Found Answer input inside label: id="${inside.id}" name="${inside.name}"`);
        return inside;
      }

      const next = candidate.nextElementSibling;
      if (next && next.tagName && next.tagName.toLowerCase() === 'input' &&
          (next.type || '').toLowerCase() !== 'hidden' && isElementVisible(next)) {
        log(`[MathCaptcha] Found Answer input next to label: id="${next.id}" name="${next.name}"`);
        return next;
      }
    }

    log('[MathCaptcha] Answer input NOT FOUND');
    return null;
  }

  /**
   * Scrolls to and focuses #txtCaptchatext for immediate manual CAPTCHA entry.
   * Never captures or auto-solves CAPTCHA images.
   * @returns {boolean} True if #txtCaptchatext was found and focused
   */
  function focusCaptchaInput() {
    const answerEl = findCaptchaAnswerInput();
    if (!answerEl) {
      log('[CaptchaFocus] #txtCaptchatext not found');
      return false;
    }

    try {
      answerEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      answerEl.focus({ preventScroll: true });
    } catch (e) {
      try { answerEl.focus(); } catch (_) {}
    }
    highlightField(answerEl);
    log('[CaptchaFocus] Focused #txtCaptchatext for manual entry');
    return true;
  }

  /**
   * Detects any visible MPOnline validation or error banner on the current page
   * so automatic reload/submit loops pause for user inspection.
   * @returns {string|null} Visible error text or null
   */
  function getVisiblePortalError() {
    const errorSelectors = [
      '#diverror.error',
      '#diverror',
      '.error',
      '[id*="ValidationSummary" i]',
      '[id*="lblError" i]',
      '[id*="divError" i]',
      '[class*="validation" i]'
    ];

    const errorPattern = /please\s+(?:enter|fill|select|accept|check)|validation\s+error|rectify|wrong\s+captcha|invalid\s+captcha|incorrect|already\s+booked|maximum\s+\d+\s+seat|session\s+expired|not\s+available/i;
    const seen = new Set();

    for (const sel of errorSelectors) {
      const nodes = document.querySelectorAll(sel);
      for (const el of nodes) {
        if (seen.has(el)) continue;
        seen.add(el);
        if (el.id && (el.id.startsWith('mponline-') || el.id.startsWith('ysfillx-'))) continue;
        if (el.closest('#Table2, #VisitorTable, #VisitorTableFull')) continue;
        if (!isElementVisible(el)) continue;

        const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!text || text.length > 400) continue;
        if (/this number will be used for booking confirmation/i.test(text)) continue;

        if (errorPattern.test(text)) {
          return text;
        }
      }
    }

    return null;
  }

  // ============================================
  // MODE DETECTION (Login form vs Booking form)
  // ============================================

  /**
   * Detects whether the current page is showing the Login form or the Booking form
   * on LoginUserProfilePage.aspx.
   *
   * @returns {string} 'login' | 'booking' | 'unknown'
   */
  function detectPageMode() {
    // First, check if we're on the target domain (forest.mponline.gov.in or mponline.gov.in)
    const host = (window.location.hostname || '').toLowerCase();
    const href = (window.location.href || '').toLowerCase();
    if (!/(?:^|\.)mponline\.gov\.in$/.test(host) && !href.includes('mponline.gov.in')) {
      log('[ModeDetection] Not on target domain');
      return 'unknown';
    }

    // Never auto-fill or alter controls on Search pages (Permit Type & Date are manual)
    if (isSearchPage()) {
      log('[ModeDetection] Search page detected — keeping Permit Type and Date manual');
      return 'search';
    }

    // Check for MPOnline CommonPayment Login page (frmPaymentLogin.aspx)
    const isPaymentLoginUrl = /frmpaymentlogin\.aspx/i.test(href);
    const hasPaymentLoginDom = !!(
      document.querySelector(SELECTORS.paymentLogin.userId) ||
      document.querySelector(SELECTORS.paymentLogin.container)
    );
    if (isPaymentLoginUrl || (host === 'mponline.gov.in' && hasPaymentLoginDom)) {
      log('[ModeDetection] Detected PAYMENT LOGIN page (frmPaymentLogin.aspx)');
      return 'payment_login';
    }

    // Check for Select Payment Method page (ConfirmPaymentMethod.aspx) vs Confirm Payment page.
    // Note: BOTH pages share form#frmConfirmPayment, so distinguish by visible #passwd vs
    // #rdKioskPaymentMethod / #cmdMethod.
    const payMethodContainer = document.querySelector(SELECTORS.paymentMethod.container);
    const payMethodBtn = document.querySelector(SELECTORS.paymentMethod.proceedButton);
    const confirmPaymentPassEl = document.querySelector(SELECTORS.confirmPayment.password);

    if (confirmPaymentPassEl && isElementVisible(confirmPaymentPassEl)) {
      log('[ModeDetection] Detected CONFIRM PAYMENT page (ConfirmPayment.aspx)');
      return 'confirm_payment';
    }

    if (
      (payMethodContainer && isElementVisible(payMethodContainer)) ||
      (payMethodBtn && isElementVisible(payMethodBtn)) ||
      (/confirmpaymentmethod\.aspx/i.test(href) && (payMethodContainer || payMethodBtn))
    ) {
      log('[ModeDetection] Detected PAYMENT METHOD page (ConfirmPaymentMethod.aspx)');
      return 'payment_method';
    }

    // Check for Forest Kiosk Login page (KioskLogin.aspx)
    const kioskUserEl = document.querySelector(SELECTORS.kioskLogin.userId);
    const kioskPassEl = document.querySelector(SELECTORS.kioskLogin.password);
    const kioskBtnEl = document.querySelector(SELECTORS.kioskLogin.submitButton);
    if (/kiosklogin\.aspx/i.test(href) || (kioskUserEl && kioskPassEl && kioskBtnEl)) {
      log('[ModeDetection] Detected KIOSK LOGIN page (KioskLogin.aspx)');
      return 'kiosk_login';
    }

    // Check for OTP verification page (ProcessToPayment.aspx)
    const isOtpPage = window.location.href.includes('ProcessToPayment.aspx');
    if (isOtpPage) {
      // Check if we're past the OTP verification step
      // Indicators: #divSenOTP is hidden, and verified success banner is visible
      const cfg = CONFIG.gmailOtp;
      if (cfg && cfg.enabled) {
        // Check if OTP section is hidden (we've moved past the OTP step)
        const otpContainer = document.querySelector('#divSenOTP');
        const otpSectionHidden = otpContainer && !isElementVisible(otpContainer);

        // Check if verified success banner is visible
        const successNodes = Array.from(document.querySelectorAll(cfg.successContainerSelector));
        const hasVerifiedBanner = successNodes.some(
          (el) => isElementVisible(el) && /verified/i.test(el.textContent || '')
        );

        // If OTP section is hidden AND verified banner is visible, we're past OTP step
        if (otpSectionHidden && hasVerifiedBanner) {
          log('[ModeDetection] Past OTP verification step (OTP section hidden, verified banner visible)');
          return 'booking';
        }

        // Check for OTP container elements to confirm we're at the OTP step
        for (const sel of cfg.otpContainerSelectors) {
          const container = document.querySelector(sel);
          if (container && isElementVisible(container)) {
            log('[ModeDetection] Detected OTP verification page (ProcessToPayment.aspx with visible OTP container)');
            return 'otp_verification';
          }
        }
      }
      // On ProcessToPayment.aspx but OTP container not yet visible
      log('[ModeDetection] On ProcessToPayment.aspx but OTP container not visible');
      return 'otp_verification';
    }

    // Check for Login form indicators (Email/User ID, Password, LOGIN button)
    const loginUserId = document.querySelector(SELECTORS.loginForm.userId);
    const loginPassword = document.querySelector(SELECTORS.loginForm.password);
    const loginButton = document.querySelector(SELECTORS.loginForm.loginButton);

    const hasLoginForm = loginUserId && loginPassword && loginButton;

    // Check for Booking form indicators (Entry Gate, Tourist table, Seat selection, Declaration)
    const bookingIndicators = Array.from(document.querySelectorAll(SELECTORS.bookingFormIndicators));
    const hasBookingForm = bookingIndicators.length > 0;

    if (hasLoginForm && !hasBookingForm) {
      log('[ModeDetection] Detected LOGIN form (Email/User ID + Password + LOGIN button found, no booking indicators)');
      return 'login';
    }

    if (hasBookingForm && !hasLoginForm) {
      log('[ModeDetection] Detected BOOKING form (Entry Gate / Tourist table / Declaration found, no login form)');
      return 'booking';
    }

    if (hasLoginForm && hasBookingForm) {
      // Both present - check which one is actually visible
      const loginVisible = isElementVisible(loginUserId) && isElementVisible(loginPassword) && isElementVisible(loginButton);
      const bookingVisible = bookingIndicators.some(isElementVisible);

      if (loginVisible && !bookingVisible) {
        log('[ModeDetection] Detected LOGIN form (visible, booking form hidden)');
        return 'login';
      }
      if (bookingVisible && !loginVisible) {
        log('[ModeDetection] Detected BOOKING form (visible, login form hidden)');
        return 'booking';
      }
      // Both visible - default to booking since that's the main use case after login
      log('[ModeDetection] Both forms visible, defaulting to BOOKING form');
      return 'booking';
    }

    log('[ModeDetection] Could not determine mode - neither form clearly detected');
    return 'unknown';
  }

  /**
   * Detects which booking mode is active: 'fullVehicle' or 'singleSeat'.
   * Uses visibility-aware detection (offsetParent !== null, display !== 'none')
   * on the mode-specific containers and tables.
   * @returns {string} 'fullVehicle' | 'singleSeat' | 'unknown'
   */
  function detectBookingMode() {
    const bm = SELECTORS.bookingMode;

    // Check Full Vehicle mode container visibility
    const fullContainers = Array.from(document.querySelectorAll(bm.fullVehicleContainer));
    const fullTable = document.querySelector(bm.fullVehicleTable);
    const fullVisible = fullContainers.some(isElementVisible) ||
                        (fullTable && isElementVisible(fullTable));

    // Check Single/Seat mode container visibility (live DOM uses #divAdVSingle / #divFDivSingle / #VisitorTable / seat_dv)
    const singleContainers = Array.from(document.querySelectorAll(bm.singleSeatContainer));
    const singleTable = document.querySelector(bm.singleSeatTable);
    const seatControls = Array.from(document.querySelectorAll(
      `${SELECTORS.seatSelection.vehicleContainer}, ${SELECTORS.seatSelection.seatElement}`
    ));
    const singleVisible = singleContainers.some(isElementVisible) ||
                          (singleTable && isElementVisible(singleTable)) ||
                          seatControls.some(isElementVisible);

    if (fullVisible && !singleVisible) {
      log('[BookingMode] Detected FULL VEHICLE mode (visible)');
      return 'fullVehicle';
    }
    if (singleVisible && !fullVisible) {
      log('[BookingMode] Detected SINGLE/SEAT mode (visible)');
      return 'singleSeat';
    }
    if (fullVisible && singleVisible) {
      // Both visible - check which table has data rows
      const fullRows = fullTable ? collectExactVisitorRowsForTable(fullTable) : [];
      const singleRows = singleTable ? collectExactVisitorRowsForTable(singleTable) : [];
      if (singleRows.length > fullRows.length || (seatControls.some(isElementVisible) && fullRows.length === 0)) {
        log('[BookingMode] Both visible, defaulting to SINGLE/SEAT');
        return 'singleSeat';
      }
      log('[BookingMode] Both visible, defaulting to FULL VEHICLE');
      return 'fullVehicle';
    }

    log('[BookingMode] Could not determine booking mode');
    return 'unknown';
  }

  /**
   * Returns true if a tourist table row is hidden (e.g. Single Seat's
   * hidden template row #VisitorRow1 with style="display: none;").
   * @param {HTMLTableRowElement} row
   * @returns {boolean}
   */
  function isVisitorRowHidden(row) {
    if (!row) return true;
    if (row.hidden) return true;

    const inlineDisplay = ((row.style && row.style.display) || '').trim().toLowerCase();
    if (inlineDisplay === 'none') return true;

    const inlineVisibility = ((row.style && row.style.visibility) || '').trim().toLowerCase();
    if (inlineVisibility === 'hidden') return true;

    try {
      const computed = window.getComputedStyle(row);
      if (computed && (computed.display === 'none' || computed.visibility === 'hidden')) {
        return true;
      }
    } catch (_) {
      // Ignore computed style errors in non-browser environments
    }

    const table = row.closest('table');
    if (table && isElementVisible(table) && !isElementVisible(row)) {
      return true;
    }

    return false;
  }

  /**
   * Helper to collect visible data rows from a specific tourist table.
   * @param {HTMLTableElement} table
   * @returns {HTMLTableRowElement[]}
   */
  function collectExactVisitorRowsForTable(table) {
    if (!table) return [];

    const isHeaderLike = (row) => {
      if (row.querySelector('th')) return true;
      const text = (row.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (!text) return false;
      return /tourist\s*name/.test(text) &&
        /gender/.test(text) &&
        /age/.test(text) &&
        /(id|proof)/.test(text);
    };

    const allRows = Array.from(table.querySelectorAll('tr'));
    let firstDataRowLogged = false;
    const rows = allRows.filter((row) => {
      if (isHeaderLike(row)) return false;
      if (isVisitorRowHidden(row)) {
        log('collectExactVisitorRowsForTable: Skipping hidden row', row.id || row);
        return false;
      }
      const controls = row.querySelectorAll(
        'select, textarea, input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"])'
      );
      if (!firstDataRowLogged && controls.length > 0) {
        firstDataRowLogged = true;
        const cells = getDirectCells(row);
        log('collectExactVisitorRowsForTable: First data row cells:', cells.length, cells.map(c => c.tagName + (c.id ? '#'+c.id : '') + (c.name ? '['+c.name+']' : '')));
      }
      return controls.length > 0;
    });

    log(`collectExactVisitorRowsForTable: Found ${rows.length} visible data row(s)`);
    return rows.slice(0, CONFIG.maxTouristRows);
  }

  /**
   * Returns the active tourist table element based on booking mode.
   * @returns {HTMLTableElement|null}
   */
  function getActiveTouristTable() {
    const mode = detectBookingMode();
    const bm = SELECTORS.bookingMode;
    if (mode === 'fullVehicle') {
      return document.querySelector(bm.fullVehicleTable);
    }
    if (mode === 'singleSeat') {
      return document.querySelector(bm.singleSeatTable);
    }
    // Fallback: try both
    return document.querySelector(bm.fullVehicleTable) || document.querySelector(bm.singleSeatTable);
  }

  /**
   * Returns the exactContainer selector for the active booking mode.
   * @returns {string}
   */
  function getActiveExactContainerSelector() {
    const mode = detectBookingMode();
    if (mode === 'fullVehicle') {
      return SELECTORS.touristRows.exactContainerFull;
    }
    if (mode === 'singleSeat') {
      return SELECTORS.touristRows.exactContainerSingle;
    }
    return SELECTORS.touristRows.exactContainerFull; // default
  }

  /**
   * Robustly sets an input value using native setter + fallback, dispatches events,
   * and retries if the page clears the value (common with autocomplete="new-password" or ASP.NET).
   * @param {HTMLInputElement} el - Input element
   * @param {string} value - Value to set
   * @param {string} fieldName - Field name for logging
   * @returns {Promise<boolean>} True if value persisted
   */
  async function robustSetInputValue(el, value, fieldName) {
    if (!el || !value) return false;

    const maxRetries = 3;
    const retryDelay = 100; // ms

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        // Focus first (helps with autocomplete="new-password")
        // Use bound call to avoid Illegal invocation
        try {
          HTMLInputElement.prototype.focus.call(el, { preventScroll: true });
        } catch (_) {
          // Fallback
          el.focus();
        }

        // Use native value setter (bypasses React/Vue/ASP.NET controlled input wrappers)
        const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        if (descriptor && descriptor.set) {
          descriptor.set.call(el, value);
        } else {
          // Fallback
          el.value = value;
        }

        // Dispatch events with bound call to avoid Illegal invocation
        const inputEvent = new Event('input', { bubbles: true, cancelable: true });
        const changeEvent = new Event('change', { bubbles: true, cancelable: true });
        const blurEvent = new Event('blur', { bubbles: true, cancelable: true });

        try {
          EventTarget.prototype.dispatchEvent.call(el, inputEvent);
        } catch (_) {
          el.dispatchEvent(inputEvent);
        }
        try {
          EventTarget.prototype.dispatchEvent.call(el, changeEvent);
        } catch (_) {
          el.dispatchEvent(changeEvent);
        }
        try {
          EventTarget.prototype.dispatchEvent.call(el, blurEvent);
        } catch (_) {
          el.dispatchEvent(blurEvent);
        }

        // Brief wait to let any page scripts react
        await new Promise(r => setTimeout(r, retryDelay));

        // Verify value persisted
        if (el.value === value) {
          log(`[LoginForm] ${fieldName} value set and persisted: "${value}"`);
          highlightField(el);
          return true;
        }

        log(`[LoginForm] ${fieldName} value cleared by page (attempt ${attempt}/${maxRetries}), retrying...`);
      } catch (e) {
        log(`[LoginForm] Error setting ${fieldName} (attempt ${attempt}/${maxRetries}):`, e);
      }
    }

    log(`[LoginForm] Failed to persist ${fieldName} after ${maxRetries} attempts`);
    return false;
  }

  async function getMailSetup() {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return null;
      const res = await chrome.storage.local.get('ysfillxGmailSetup');
      const raw = res && res.ysfillxGmailSetup;
      if (!raw) return null;

      const secure = typeof globalThis !== 'undefined' ? globalThis.YS_Secure : null;
      if (secure && secure.isEncryptedBlob && secure.isEncryptedBlob(raw)) {
        const data = await secure.decryptJson(raw);
        if (data && data.email && data.password) {
          return { provider: String(data.provider || 'gmail'), gmailUser: String(data.email), gmailAppPassword: String(data.password) };
        }
        return null;
      }

      if (raw.gmailUser && raw.gmailAppPassword) {
        return { provider: 'gmail', gmailUser: raw.gmailUser, gmailAppPassword: raw.gmailAppPassword };
      }
    } catch (err) {
      log('[GmailOTP] Failed to read Mail setup:', err);
    }
    return null;
  }

  /**
   * Fetches OTP from Gmail via local API and auto-fills + verifies on ProcessToPayment.aspx
   * @returns {Promise<{success: boolean, otp?: string, error?: string}>}
   */
  async function fetchAndFillGmailOtp() {
    const cfg = CONFIG.gmailOtp;
    if (!cfg || !cfg.enabled) {
      log('[GmailOTP] Auto-fetch is disabled in config');
      return { success: false, error: 'Gmail OTP auto-fetch is disabled' };
    }

    // Prevent concurrent processing
    if (otpIsProcessing) {
      log('[GmailOTP] Already processing, skipping');
      return { success: false, error: 'Already processing' };
    }
    otpIsProcessing = true;

    // Check if we're on the target URL
    const currentUrl = window.location.href;
    if (!currentUrl.includes(cfg.targetUrl.replace('https://', '').replace('http://', ''))) {
      log('[GmailOTP] Not on target URL, skipping:', currentUrl);
      otpIsProcessing = false;
      return { success: false, error: 'Not on OTP verification page' };
    }

    // Check for OTP container elements (indicates OTP step is shown)
    let otpContainer = null;
    for (const sel of cfg.otpContainerSelectors) {
      const candidate = document.querySelector(sel);
      if (candidate && isElementVisible(candidate)) {
        otpContainer = candidate;
        log('[GmailOTP] Found OTP container via selector:', sel);
        break;
      }
    }

    if (!otpContainer) {
      log('[GmailOTP] OTP container not visible (may not be at OTP step yet)');
      otpIsProcessing = false;
      return { success: false, error: 'OTP container not found or not visible' };
    }

    // Find OTP input element
    const otpInput = document.querySelector(cfg.otpInputSelector);
    if (!otpInput) {
      log('[GmailOTP] OTP input not found. Selector:', cfg.otpInputSelector);
      otpIsProcessing = false;
      return { success: false, error: 'OTP input element not found' };
    }

    // Find verify button
    const verifyButton = document.querySelector(cfg.verifyButtonSelector);
    if (!verifyButton) {
      log('[GmailOTP] Verify button not found. Selector:', cfg.verifyButtonSelector);
      otpIsProcessing = false;
      return { success: false, error: 'Verify button not found' };
    }

    // Find resend OTP link and error container
    const resendButton = document.querySelector(cfg.resendButtonSelector);
    const errorContainer = document.querySelector(cfg.errorContainerSelector);

    // NOTE: otpRequestedAtMs is intentionally NOT updated here.
    // It is set once by checkAndProcessOtp() when the OTP container first appears,
    // and updated by the resend-button listener when the user clicks Resend.
    // Advancing it on every retry would push since_timestamp past the actual OTP email.
    log('[GmailOTP] Using OTP requested timestamp:', new Date(otpRequestedAtMs).toISOString());

    // Abort any stale in-flight fetch (otpFetchController is non-null but
    // otpIsProcessing is false → it belongs to a previous cycle that never cleaned up).
    if (otpFetchController && !otpIsProcessing) {
      log('[GmailOTP] Aborting stale in-flight OTP fetch from a previous cycle');
      otpFetchController.abort();
    }

    // Create new AbortController for this fetch (stored globally so resend can cancel it)
    otpFetchController = new AbortController();
    const controller = otpFetchController;
    const timeoutId = setTimeout(() => controller.abort(), cfg.requestTimeoutMs);

    // Use skew buffer on client side too (5 seconds) to tolerate clock drift
    const skewBufferSeconds = 5;
    const sinceTimestamp = Math.floor(otpRequestedAtMs / 1000);

    // otpCode will hold the validated 6-digit string extracted from the API response
    let otpCode = '';

    const mailSetup = await getMailSetup();
    const otpEndpoint = await getApiEndpoint('/fetch-otp');

    try {
      const resp = await fetch(otpEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Include timestamp, skew buffer, and saved Gmail credentials so server can filter this inbox
        body: JSON.stringify({
          since_timestamp: sinceTimestamp,
          skew_buffer_seconds: skewBufferSeconds,
          ...(mailSetup
            ? { mail_provider: mailSetup.provider, gmail_user: mailSetup.gmailUser, gmail_app_password: mailSetup.gmailAppPassword }
            : {})
        }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      log('[GmailOTP] API response status:', resp.status);

      if (!resp.ok) {
        const errData = await resp.json().catch(() => ({}));
        log('[GmailOTP] API error:', errData);
        if (otpFetchController === controller) {
          otpFetchController = null;
          otpIsProcessing = false;
          if (otpWatcherActive && resp.status === 404) {
            handleOtpTimeoutAndMaybeResend(resendButton);
          }
        }
        return { success: false, error: errData.error || `HTTP ${resp.status}` };
      }

      const data = await resp.json();
      log('[GmailOTP] API response:', data);

      // Safely extract OTP from response – supports { otp: "123456" } or { data: { otp: "123456" } }
      otpCode = String(data?.otp ?? data?.data?.otp ?? '').trim();

      if (!(data.ok && otpCode)) {
        if (otpFetchController === controller) {
          otpFetchController = null;
          otpIsProcessing = false;
        }
        return { success: false, error: data.error || 'No OTP in response' };
      }
    } catch (err) {
      clearTimeout(timeoutId);
      // If a newer fetch (e.g. from Resend click) replaced this controller, do not clobber its state
      if (otpFetchController !== controller) {
        log('[GmailOTP] Previous fetch cancelled by newer request');
        return { success: false, error: 'Superseded by newer OTP request' };
      }
      otpFetchController = null;
      otpIsProcessing = false;

      // Handle AbortError (timeout) gracefully - auto-resend or continue monitoring email
      if (err.name === 'AbortError') {
        log('[GmailOTP] Request timed out (AbortError)');
        if (otpWatcherActive) {
          handleOtpTimeoutAndMaybeResend(resendButton);
        }
        return { success: false, error: 'Request timed out', retry: true };
      }
      log('[GmailOTP] Fetch exception:', err);
      return { success: false, error: err.message || String(err) };
    }

    if (otpFetchController === controller) {
      otpFetchController = null;
    }

    if (!otpCode || !/^\d{6}$/.test(otpCode)) {
      log('[GmailOTP] Invalid OTP format:', otpCode);
      otpIsProcessing = false;
      return { success: false, error: 'Invalid OTP format' };
    }

    log('[GmailOTP] Fetched OTP:', otpCode);

    // Fill OTP input using native HTMLInputElement.prototype value setter + input & change events
    // Use setInputValue which calls setNativeValue (bound descriptor.set) internally
    const filled = await robustSetInputValue(otpInput, otpCode, 'OTP');
    if (!filled) {
      log('[GmailOTP] Failed to persist OTP value');
      otpIsProcessing = false;
      return { success: false, error: 'Failed to fill OTP input' };
    }

    // Verify value persisted
    await new Promise(r => setTimeout(r, 50));
    if (otpInput.value !== otpCode) {
      log('[GmailOTP] WARNING: OTP value was cleared by page scripts, retrying...');
      const retryFilled = await robustSetInputValue(otpInput, otpCode, 'OTP (retry)');
      await new Promise(r => setTimeout(r, 50));
      if (otpInput.value !== otpCode) {
        otpIsProcessing = false;
        return { success: false, error: 'OTP value cleared by page after retry' };
      }
    }

    log('[GmailOTP] OTP filled and verified in txtOTP:', otpInput.value);

    // Track the filled OTP and mark verify postback in progress so DOM churn
    // during ASP.NET postback does not re-trigger another OTP fetch.
    otpLastFilledValue = otpCode;
    otpFilledTimestamp = Date.now();
    otpVerifyInProgress = true;

    // Click verify button
    log('[GmailOTP] Clicking verify button...');
    try {
      // Use bound call to avoid Illegal invocation
      try {
        HTMLInputElement.prototype.click.call(verifyButton);
      } catch (_) {
        verifyButton.click();
      }
      log('[GmailOTP] Verify button clicked successfully');

      // Wait a moment for postback/validation to complete
      await new Promise(r => setTimeout(r, 1500));

      // Check for error message (invalid/expired OTP) - do NOT auto-resend;
      // user can click Resend OTP manually and the resend listener will watch for the new email.
      if (errorContainer && isElementVisible(errorContainer)) {
        const errorText = (errorContainer.textContent || '').toLowerCase();
        if (/invalid|expired|incorrect|wrong/.test(errorText)) {
          log('[GmailOTP] Invalid/expired OTP detected (auto-resend disabled):', errorText);
          otpLastFilledValue = null;
          otpFilledTimestamp = 0;
          otpVerifyInProgress = false;
          otpIsProcessing = false;
          return { success: false, error: 'Invalid/expired OTP - please click Resend OTP manually' };
        }
      }

      otpVerifyInProgress = false;
      otpIsProcessing = false;

      // Auto-click "Proceed To Payment" once OTP is verified
      const clickedPayment = tryAutoClickProceedToPayment();
      if (clickedPayment || !cfg.autoClickProceedToPayment) {
        // Stop the watcher once Proceed To Payment has been clicked
        stopOtpWatcher();
      } else {
        // Postback may still be finishing; keep watcher active so MutationObserver
        // clicks Proceed To Payment as soon as #divsuccess + #btnprocesstopayment appear.
        log('[GmailOTP] Proceed To Payment not yet visible; keeping watcher active for it');
      }

      return { success: true, otp: otpCode };
    } catch (err) {
      log('[GmailOTP] Error clicking verify button:', err);
      otpVerifyInProgress = false;
      otpIsProcessing = false;
      return { success: false, error: err.message || String(err) };
    }
  }

  /**
   * Handles OTP poll timeout: if maxAutoResends has not been reached and the
   * Resend OTP link is visible, clicks Resend OTP and updates otpRequestedAtMs.
   * Otherwise continues monitoring Gmail with the current timestamp.
   */
  function handleOtpTimeoutAndMaybeResend(resendButton) {
    const cfg = CONFIG.gmailOtp;
    const maxResends = Number(cfg?.maxAutoResends ?? 0);
    const liveResendBtn = resendButton || document.querySelector(cfg?.resendButtonSelector);

    if (maxResends > 0 && otpAutoResendCount < maxResends && liveResendBtn && isElementVisible(liveResendBtn)) {
      otpAutoResendCount += 1;
      log(`[GmailOTP] OTP not received within timeout – auto-clicking Resend OTP (${otpAutoResendCount}/${maxResends})...`);
      showNotification(`OTP timeout – auto-resending OTP (${otpAutoResendCount}/${maxResends})...`, 'info');
      otpRequestedAtMs = Date.now();
      otpLastFilledValue = null;
      otpFilledTimestamp = 0;
      otpVerifyInProgress = false;
      // Use safe postback trigger to avoid CSP violation from javascript: href
      triggerAspNetPostback(liveResendBtn);
      setTimeout(() => {
        if (otpWatcherActive && !otpLastFilledValue) {
          checkAndProcessOtp();
        }
      }, 1500);
      return;
    }

    log('[GmailOTP] OTP not yet arrived, continuing email monitoring...');
    setTimeout(() => {
      if (otpWatcherActive && !otpLastFilledValue) {
        checkAndProcessOtp();
      }
    }, 2000);
  }

  /**
   * Auto-clicks the "Send OTP" button inside #TrMobile on ProcessToPayment.aspx
   * as soon as the page loads at the mobile confirmation step.
   * @returns {boolean} True if Send OTP was clicked
   */
  function tryAutoClickSendOtp() {
    if (sendOtpAutoClicked) return false;

    const cfg = CONFIG.gmailOtp;
    if (!cfg || !cfg.autoClickSendOtp) return false;

    const currentUrl = window.location.href;
    if (!currentUrl.includes(cfg.targetUrl.replace('https://', '').replace('http://', ''))) {
      return false;
    }

    // Do not click Send OTP if OTP input is already visible
    const otpInput = document.querySelector(cfg.otpInputSelector);
    if (otpInput && isElementVisible(otpInput)) {
      return false;
    }

    const mobileRow = document.querySelector(cfg.mobileRowSelector || '#TrMobile');
    if (!mobileRow || !isElementVisible(mobileRow)) {
      return false;
    }

    const candidates = Array.from(mobileRow.querySelectorAll('input[type="submit"], input[type="button"], button'));
    let sendBtn = candidates.find((el) => {
      const label = `${el.value || ''} ${el.textContent || ''}`.trim();
      return /send\s*otp/i.test(label) && isElementVisible(el) && !el.disabled;
    });

    if (!sendBtn) {
      sendBtn = document.querySelector('input[id*="SendOTP" i], input[name*="SendOTP" i]');
    }

    if (!sendBtn || !isElementVisible(sendBtn) || sendBtn.disabled) {
      return false;
    }

    sendOtpAutoClicked = true;
    otpRequestedAtMs = Date.now();
    log('[GmailOTP] Send OTP button detected – auto-clicking at', new Date(otpRequestedAtMs).toISOString());
    showNotification('Auto-clicking Send OTP...', 'info');

    try {
      HTMLInputElement.prototype.click.call(sendBtn);
    } catch (_) {
      sendBtn.click();
    }
    return true;
  }

  /**
   * Auto-clicks the "Proceed To Payment" button (#btnprocesstopayment) once
   * OTP verification succeeds (#diverror.success / #divsuccess is visible with verified text,
   * or #divSenOTP is hidden while #btnprocesstopayment is visible).
   * @returns {boolean} True if the button was clicked
   */
  function tryAutoClickProceedToPayment() {
    if (proceedToPaymentClicked) return false;

    const cfg = CONFIG.gmailOtp;
    if (!cfg || !cfg.autoClickProceedToPayment) return false;

    const currentUrl = window.location.href;
    if (!currentUrl.includes(cfg.targetUrl.replace('https://', '').replace('http://', ''))) {
      return false;
    }

    const proceedBtn = document.querySelector(cfg.proceedToPaymentSelector);
    if (!proceedBtn || !isElementVisible(proceedBtn) || proceedBtn.disabled) {
      return false;
    }

    const successNodes = Array.from(document.querySelectorAll(cfg.successContainerSelector));
    const hasVerifiedBanner = successNodes.some(
      (el) => isElementVisible(el) && /verified/i.test(el.textContent || '')
    );

    const otpContainer = document.querySelector('#divSenOTP');
    const otpSectionHidden = otpContainer && !isElementVisible(otpContainer);

    if (!hasVerifiedBanner && !otpSectionHidden) {
      return false;
    }

    proceedToPaymentClicked = true;
    log('[GmailOTP] OTP verified – auto-clicking Proceed To Payment button...');
    showNotification('OTP verified! Clicking Proceed To Payment...', 'success');

    try {
      HTMLInputElement.prototype.click.call(proceedBtn);
    } catch (_) {
      proceedBtn.click();
    }
    log('[GmailOTP] Proceed To Payment button clicked');
    return true;
  }

  /**
   * Checks if we should skip OTP processing due to cooldown or already processed
   */
  function shouldSkipOtpProcessing() {
    // Skip if currently processing
    if (otpIsProcessing) {
      log('[GmailOTP] Already processing, skipping');
      return true;
    }
    // Skip if we recently filled an OTP (cooldown)
    const timeSinceLastFill = Date.now() - otpFilledTimestamp;
    if (otpLastFilledValue && timeSinceLastFill < OTP_COOLDOWN_MS) {
      log(`[GmailOTP] Cooldown active (${Math.round(timeSinceLastFill/1000)}s since last fill), skipping`);
      return true;
    }
    return false;
  }

  /**
   * Checks if OTP input is cleared (user may need new OTP)
   */
  function isOtpInputCleared() {
    const otpInput = document.querySelector(CONFIG.gmailOtp?.otpInputSelector);
    return otpInput && otpInput.value === '';
  }

  /**
   * Resets OTP tracking state (called when OTP input is cleared)
   */
  function resetOtpTracking() {
    otpLastFilledValue = null;
    otpFilledTimestamp = 0;
    log('[GmailOTP] Tracking state reset (input cleared)');
  }

  /**
   * Main Gmail OTP watcher - automatically fetches and fills OTP when elements appear
   */
  async function startGmailOtpWatcher() {
    const subGate = await getSubscriptionGate();
    if (!subGate.active) {
      log('[GmailOTP] Blocked: subscription inactive');
      return;
    }
    if (otpWatcherActive) {
      log('[GmailOTP] Watcher already active');
      return;
    }

    const cfg = CONFIG.gmailOtp;
    if (!cfg || !cfg.enabled) {
      log('[GmailOTP] Auto-fetch disabled in config');
      return;
    }

    // Only run on ProcessToPayment.aspx
    const currentUrl = window.location.href;
    if (!currentUrl.includes(cfg.targetUrl.replace('https://', '').replace('http://', ''))) {
      log('[GmailOTP] Not on target URL, watcher not started');
      return;
    }

    log('[GmailOTP] Starting automatic OTP watcher...');
    otpWatcherActive = true;

    // ── Resend button listener ────────────────────────────────────────────────
    // Attach a click handler to the Resend OTP link so that whenever the user
    // (or the content script) triggers a resend, we:
    //   1. Update otpRequestedAtMs to NOW (new cutoff for the new OTP email)
    //   2. Reset tracking so the new OTP is not blocked by cooldown
    //   3. Reset otpVerifyInProgress in case a previous postback guard is still set
    const attachResendListener = () => {
      const resendBtn = document.querySelector(cfg.resendButtonSelector);
      if (resendBtn && !resendBtn._otpListenerAttached) {
        resendBtn._otpListenerAttached = true;
        resendBtn.addEventListener('click', () => {
          // Cancel any stale in-flight OTP fetch from before Resend was clicked
          if (otpFetchController) {
            const staleController = otpFetchController;
            otpFetchController = null;
            staleController.abort();
          }
          otpRequestedAtMs = Date.now();
          otpIsProcessing = false;
          otpLastFilledValue = null;
          otpFilledTimestamp = 0;
          otpVerifyInProgress = false;
          log('[GmailOTP] Resend OTP clicked – new cutoff timestamp:',
              new Date(otpRequestedAtMs).toISOString());
          // Start watching for the newly sent OTP email
          setTimeout(() => {
            if (otpWatcherActive) {
              checkAndProcessOtp();
            }
          }, 300);
        }, { passive: true });
        log('[GmailOTP] Resend button listener attached');
      }
    };
    attachResendListener();
    // ─────────────────────────────────────────────────────────────────────────

    // If page already loaded in verified state (e.g. full postback after Verify OTP),
    // auto-click Proceed To Payment immediately.
    if (tryAutoClickProceedToPayment()) {
      stopOtpWatcher();
      return;
    }

    // If page loaded at the "Registered Mobile Number -> Send OTP" step, auto-click Send OTP.
    tryAutoClickSendOtp();

    // Check if OTP elements are already present
    await checkAndProcessOtp();

    // Set up MutationObserver to watch for OTP container/input appearing
    const containerSelectors = cfg.otpContainerSelectors.join(', ');
    const inputSelector = cfg.otpInputSelector;

    otpWatcherObserver = new MutationObserver((mutations) => {
      // Check if OTP was just verified and Proceed To Payment is ready
      if (tryAutoClickProceedToPayment()) {
        stopOtpWatcher();
        return;
      }

      // Check if Send OTP button just became visible
      tryAutoClickSendOtp();

      // Debounce: only check once per mutation batch
      if (otpIsProcessing) return;

      // Check if any mutation added nodes or changed visibility attributes
      let shouldCheck = false;
      for (const mutation of mutations) {
        if ((mutation.type === 'childList' && mutation.addedNodes.length > 0) ||
            mutation.type === 'attributes') {
          shouldCheck = true;
          break;
        }
      }

      if (shouldCheck) {
        // Re-attach resend listener in case the DOM was replaced by postback
        attachResendListener();
        // Small delay to let DOM settle
        setTimeout(() => checkAndProcessOtp(), 100);
      }
    });

    // Observe document body for OTP elements appearing and visibility style changes
    otpWatcherObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class']
    });

    log('[GmailOTP] MutationObserver attached for OTP elements');
  }

  /**
   * Checks for OTP elements and processes if found.
   * - Sets otpRequestedAtMs ONCE (with a 90s lookback) on first detection so that
   *   OTP emails that arrived while the page was loading are not skipped.
   * - Ignores the "input cleared" signal while a verify postback is in progress,
   *   preventing the postback DOM churn from launching a duplicate fetch.
   */
  async function checkAndProcessOtp() {
    // Skip if already processing or in cooldown
    if (shouldSkipOtpProcessing()) return;

    // Check if OTP input was cleared (new OTP needed).
    // Guard: ignore transient clears that happen during the ASP.NET verify postback
    // (otpVerifyInProgress stays true for the postback window so we don't re-trigger).
    if (otpLastFilledValue && isOtpInputCleared()) {
      if (!otpVerifyInProgress) {
        resetOtpTracking();
        // A manual clear means a new OTP cycle starts – reset the timestamp too
        // so the next fetch uses a fresh cutoff.
        otpRequestedAtMs = 0;
        log('[GmailOTP] txtOTP manually cleared – timestamp reset for new OTP cycle');
      } else {
        // Postback-clear: ignore and keep existing tracking/timestamp
        log('[GmailOTP] txtOTP cleared during verify postback – ignoring (otpVerifyInProgress)');
        return;
      }
    }

    // Skip if already filled and not cleared
    if (otpLastFilledValue && !isOtpInputCleared()) {
      return;
    }

    const cfg = CONFIG.gmailOtp;
    if (!cfg || !cfg.enabled) return;

    // Check for OTP container visibility
    let otpContainer = null;
    for (const sel of cfg.otpContainerSelectors) {
      const candidate = document.querySelector(sel);
      if (candidate && isElementVisible(candidate)) {
        otpContainer = candidate;
        break;
      }
    }

    if (!otpContainer) {
      return; // OTP step not visible yet
    }

    // Check for OTP input
    const otpInput = document.querySelector(cfg.otpInputSelector);
    if (!otpInput || !isElementVisible(otpInput)) {
      return;
    }

    // Check for verify button
    const verifyButton = document.querySelector(cfg.verifyButtonSelector);
    if (!verifyButton || !isElementVisible(verifyButton)) {
      return;
    }

    // ── Set otpRequestedAtMs ONCE per OTP cycle ──────────────────────────────
    // The portal sends the OTP email at the same instant it shows the OTP
    // container.  By the time content.js detects the container, the email may
    // already be in the inbox.  Use a 90-second lookback so we never skip it.
    if (!otpRequestedAtMs) {
      otpRequestedAtMs = Date.now() - 90000;
      log('[GmailOTP] First OTP trigger – using 90s lookback timestamp:',
          new Date(otpRequestedAtMs).toISOString());
    }
    // ─────────────────────────────────────────────────────────────────────────

    log('[GmailOTP] OTP elements detected, starting auto-fill...');
    await fetchAndFillGmailOtp();
  }

  /**
   * Stops the OTP watcher
   */
  function stopOtpWatcher() {
    if (otpWatcherObserver) {
      otpWatcherObserver.disconnect();
      otpWatcherObserver = null;
    }
    otpWatcherActive = false;
    otpVerifyInProgress = false;
    // Reset the timestamp so the next OTP cycle (new page load / new booking) starts fresh
    otpRequestedAtMs = 0;
    log('[GmailOTP] Watcher stopped');
  }

  /**
   * Fills the Login form (Email/User ID + Password) and focuses the Captcha answer input.
   * Does NOT auto-click the LOGIN button.
   * @param {Object} profile - Active profile data
   * @returns {number} Count of fields filled
   */
  async function fillLoginForm(profile) {
    log('=== Filling LOGIN FORM ===');

    if (!profile.autofillLogin) {
      log('[LoginForm] Auto-fill login is disabled in profile');
      return { loginFields: 0, captcha: 0 };
    }

    if (!profile.loginEmail && !profile.loginPassword) {
      log('[LoginForm] No login credentials saved in profile');
      return { loginFields: 0, captcha: 0 };
    }

    let loginFields = 0;

    // Fill Email / User ID
    const userIdEl = document.querySelector(SELECTORS.loginForm.userId);
    if (userIdEl && profile.loginEmail) {
      const success = await robustSetInputValue(userIdEl, profile.loginEmail, 'Email/User ID');
      if (success) loginFields++;
    } else if (!userIdEl) {
      log('[LoginForm] Email/User ID input not found');
    }

    // Fill Password
    const passwordEl = document.querySelector(SELECTORS.loginForm.password);
    if (passwordEl && profile.loginPassword) {
      const success = await robustSetInputValue(passwordEl, profile.loginPassword, 'Password');
      if (success) loginFields++;
    } else if (!passwordEl) {
      log('[LoginForm] Password input not found');
    }

    // Snapshot the already-rendered captcha image via canvas (no reload) into chrome.storage.local
    getCaptchaInfo();

    // Auto-solve captcha if elements are present
    let captcha = 0;
    const solveResult = await trySolveCaptchaIfPresent();
    if (solveResult.success) {
      log('[LoginForm] Captcha auto-solved and filled:', solveResult.answer);
      captcha = 1;
    } else {
      log('[LoginForm] Captcha auto-solve failed or not applicable:', solveResult.error);
      // Still focus for manual entry
      focusCaptchaInput();
    }

    // DO NOT auto-click the LOGIN button - user must click manually
    log('[LoginForm] Login form filled. User must manually click LOGIN.');

    return { loginFields, captcha };
  }

  /**
   * Checks whether a login page has a visible authentication error or recent auto-submit
   * cooldown in sessionStorage to avoid infinite submit loops on bad credentials.
   * @param {string} cooldownKey - sessionStorage key
   * @param {string[]} errorSelectors - CSS selectors to check for login errors
   * @returns {boolean} True if safe to auto-submit
   */
  function canAutoSubmitLogin(cooldownKey, errorSelectors) {
    try {
      const lastTs = parseInt(sessionStorage.getItem(cooldownKey) || '0', 10);
      if (lastTs && Date.now() - lastTs < 3000) {
        log(`[AutoLogin] Skipping auto-submit (cooldown active for ${cooldownKey})`);
        return false;
      }
    } catch (_) {
      // Ignore sessionStorage errors
    }

    const errRe = /invalid|incorrect|wrong|failed|locked|expired|not\s+match|not\s+found|unauthori|please\s+enter/i;
    for (const sel of errorSelectors) {
      const nodes = document.querySelectorAll(sel);
      for (const node of nodes) {
        if (!isElementVisible(node)) continue;
        const txt = (node.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt && errRe.test(txt)) {
          log('[AutoLogin] Visible login error detected — pausing auto-submit:', txt);
          return false;
        }
      }
    }

    return true;
  }

  /**
   * Reliably clicks a submit / image submit control (dispatches pointer/mouse events with
   * coordinates, triggers native .click(), and falls back to form.requestSubmit if needed).
   * @param {HTMLElement} btn
   * @param {string} label
   * @param {() => boolean} [canFallbackSubmit]
   */
  async function clickSubmitControl(btn, label, canFallbackSubmit) {
    if (!btn || btn.disabled) return false;

    try {
      btn.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    } catch (_) {
      // ignore
    }

    const rect = btn.getBoundingClientRect();
    const cx = Math.round(rect.left + Math.max(1, rect.width / 2));
    const cy = Math.round(rect.top + Math.max(1, rect.height / 2));
    const mouseOpts = {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: cx,
      clientY: cy,
      button: 0
    };

    for (const evtName of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
      try {
        btn.dispatchEvent(new MouseEvent(evtName, mouseOpts));
      } catch (_) {
        // ignore
      }
    }

    try {
      HTMLElement.prototype.click.call(btn);
    } catch (_) {
      btn.click();
    }

    // If an <input type="image"> / submit button click did not start navigation, fall back to requestSubmit
    setTimeout(() => {
      try {
        if (!document.body || !document.body.contains(btn) || btn.disabled) return;
        if (typeof canFallbackSubmit === 'function' && !canFallbackSubmit()) return;
        const form = btn.form || btn.closest('form');
        if (form && typeof form.requestSubmit === 'function') {
          log(`[${label}] Click did not navigate yet — calling form.requestSubmit fallback`);
          form.requestSubmit(btn);
        }
      } catch (e) {
        log(`[${label}] requestSubmit fallback error:`, e);
      }
    }, 450);

    return true;
  }

  /**
   * Shared helper to fill Kiosk ID + Password and auto-click the submit button.
   * @param {Object} opts
   * @returns {Promise<{loginFields: number, submitted: boolean}>}
   */
  async function fillAndAutoSubmitKioskCredentials(opts) {
    const {
      profile,
      label,
      userSelector,
      passSelector,
      findSubmitBtn,
      cooldownKey,
      errorSelectors
    } = opts;

    if (profile.autofillLogin === false) {
      log(`[${label}] Auto-fill login is disabled`);
      return { loginFields: 0, submitted: false };
    }

    let loginFields = 0;
    const userEl = document.querySelector(userSelector);
    const passEl = document.querySelector(passSelector);

    if (profile.loginEmail && profile.loginPassword) {
      if (userEl) {
        if (await robustSetInputValue(userEl, profile.loginEmail, `${label} Kiosk ID`)) {
          loginFields++;
        }
      } else {
        log(`[${label}] Kiosk ID input not found (${userSelector})`);
      }

      if (passEl) {
        if (await robustSetInputValue(passEl, profile.loginPassword, `${label} Password`)) {
          loginFields++;
        }
      } else {
        log(`[${label}] Password input not found (${passSelector})`);
      }
    } else if (userEl && passEl && userEl.value && userEl.value.trim() && passEl.value) {
      // Allow auto-submit when browser autofill or user already populated both fields
      log(`[${label}] Using pre-filled credentials in DOM`);
      loginFields = 2;
    } else {
      log(`[${label}] Missing saved Kiosk ID or Password`);
      return { loginFields: 0, submitted: false };
    }

    let submitted = false;
    if (loginFields >= 2 && canAutoSubmitLogin(cooldownKey, errorSelectors)) {
      const submitBtn = typeof findSubmitBtn === 'function' ? findSubmitBtn() : null;
      if (submitBtn && !submitBtn.disabled) {
        try {
          sessionStorage.setItem(cooldownKey, String(Date.now()));
        } catch (_) {
          // ignore
        }
        await sleep(200);
        log(`[${label}] Auto-clicking submit button:`, submitBtn.id || submitBtn.name || submitBtn.value);
        submitted = await clickSubmitControl(
          submitBtn,
          label,
          () => !!(userEl && userEl.value.trim() && passEl && passEl.value)
        );
      } else {
        log(`[${label}] Submit button not found or disabled`);
      }
    }

    return { loginFields, submitted };
  }

  /**
   * Auto-fills Kiosk ID & Password on forest.mponline.gov.in/KioskLogin.aspx and submits.
   * @param {Object} profile
   */
  async function fillKioskLoginForm(profile) {
    log('=== Filling KIOSK LOGIN FORM ===');
    return fillAndAutoSubmitKioskCredentials({
      profile,
      label: 'KioskLogin',
      userSelector: SELECTORS.kioskLogin.userId,
      passSelector: SELECTORS.kioskLogin.password,
      findSubmitBtn: () => document.querySelector(SELECTORS.kioskLogin.submitButton),
      cooldownKey: 'ysfillxKioskLoginSubmittedAt',
      errorSelectors: ['#ctl00_divlogger', '#diverror', '.error', '[id*="lblError" i]', '[id*="lblMsg" i]']
    });
  }

  /**
   * Finds the KIOSK radio button on MPOnline CommonPayment frmPaymentLogin.aspx.
   * @returns {HTMLInputElement|null}
   */
  function findPaymentKioskRadio() {
    const scope = document.querySelector('.media-login') || document;
    const direct = scope.querySelector(SELECTORS.paymentLogin.kioskRadio);
    if (direct) return direct;

    const radios = Array.from(scope.querySelectorAll('input[type="radio"]'));
    for (const radio of radios) {
      if (/kiosk/i.test(`${radio.id || ''} ${radio.name || ''} ${radio.value || ''}`)) {
        return radio;
      }
      if (radio.id) {
        try {
          const lbl = document.querySelector(`label[for="${CSS.escape(radio.id)}"]`);
          if (lbl && /^\s*kiosk\s*$/i.test(lbl.textContent || '')) return radio;
        } catch (_) {
          // ignore
        }
      }
      const parentLbl = radio.closest('label');
      if (parentLbl && /^\s*kiosk\s*$/i.test(parentLbl.textContent || '')) return radio;

      const nextText = (radio.nextSibling && radio.nextSibling.nodeType === 3)
        ? radio.nextSibling.textContent
        : (radio.nextElementSibling ? radio.nextElementSibling.textContent : '');
      if (/^\s*kiosk\b/i.test(nextText || '')) return radio;
    }
    return null;
  }

  /**
   * Finds the Login button inside the Payment Login panel (ignoring Reset and top header Login).
   * Handles both <input type="image" id="Image1"> and standard submit/button controls.
   * @returns {HTMLElement|null}
   */
  function findPaymentLoginButton() {
    const candidates = Array.from(document.querySelectorAll(SELECTORS.paymentLogin.loginButton));
    return candidates.find((el) => {
      if (!isElementVisible(el)) return false;
      if (el.tagName === 'INPUT' && (el.type || '').toLowerCase() === 'image') {
        const src = el.getAttribute('src') || '';
        const onclick = el.getAttribute('onclick') || '';
        return (
          /^image1$/i.test(el.id || '') ||
          /^image1$/i.test(el.name || '') ||
          /button_02/i.test(src) ||
          /validate/i.test(onclick)
        );
      }
      const txt = (el.value || el.textContent || '').replace(/\s+/g, ' ').trim();
      return /^login$/i.test(txt) || /submit/i.test(txt);
    }) || null;
  }

  /**
   * Selects KIOSK radio, fills Kiosk ID & Password on frmPaymentLogin.aspx, and auto-logs in.
   * @param {Object} profile
   */
  async function fillPaymentLoginForm(profile) {
    log('=== Filling PAYMENT LOGIN FORM ===');
    if (profile.autofillLogin === false) {
      log('[PaymentLogin] Auto-fill login is disabled');
      return { loginFields: 0, submitted: false };
    }

    const kioskRadio = findPaymentKioskRadio();
    if (kioskRadio) {
      if (!kioskRadio.checked) {
        log('[PaymentLogin] Selecting KIOSK radio button:', kioskRadio.id || kioskRadio.name || kioskRadio.value);
        try {
          HTMLElement.prototype.click.call(kioskRadio);
        } catch (_) {
          kioskRadio.click();
        }
        kioskRadio.checked = true;
        kioskRadio.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
        await waitForElement(SELECTORS.paymentLogin.userId, document, 2000);
        await sleep(150);
      } else {
        log('[PaymentLogin] KIOSK radio already selected');
      }
    } else {
      log('[PaymentLogin] KIOSK radio not found; checking #Divkiosk directly');
    }

    return fillAndAutoSubmitKioskCredentials({
      profile,
      label: 'PaymentLogin',
      userSelector: SELECTORS.paymentLogin.userId,
      passSelector: SELECTORS.paymentLogin.password,
      findSubmitBtn: findPaymentLoginButton,
      cooldownKey: 'ysfillxPaymentLoginSubmittedAt',
      errorSelectors: ['.media-login .error', '#diverror', '.error', '[id*="lblError" i]', '[id*="lblMsg" i]', '#Divkiosk span[style*="red" i]', '#DivKiosk span[style*="red" i]']
    });
  }

  /**
   * Finds the "Pay using MPOnline Kiosk" radio button on ConfirmPaymentMethod.aspx.
   * @returns {HTMLInputElement|null}
   */
  function findKioskPaymentMethodRadio() {
    const direct = document.querySelector(SELECTORS.paymentMethod.kioskPayRadio);
    if (direct && isElementVisible(direct)) return direct;

    const scope = document.querySelector(SELECTORS.paymentMethod.container) || document;
    const labels = Array.from(scope.querySelectorAll('label'));
    for (const lbl of labels) {
      if (!/pay\s+using\s+mponline\s+kiosk/i.test(lbl.textContent || '')) continue;
      if (lbl.htmlFor) {
        const target = document.getElementById(lbl.htmlFor);
        if (target && target.type === 'radio') return target;
      }
      const nested = lbl.querySelector('input[type="radio"]');
      if (nested) return nested;
    }

    return direct || null;
  }

  /**
   * Auto-selects "Pay using MPOnline Kiosk" and clicks "Proceed to Payment" on ConfirmPaymentMethod.aspx.
   * @returns {Promise<{selected: number, submitted: boolean}>}
   */
  async function fillPaymentMethodForm() {
    log('=== Filling PAYMENT METHOD FORM ===');
    let radio = findKioskPaymentMethodRadio();
    if (!radio) {
      await waitForElement(SELECTORS.paymentMethod.kioskPayRadio, document, 1500);
      radio = findKioskPaymentMethodRadio();
    }
    if (!radio) {
      log('[PaymentMethod] Kiosk payment radio not found');
      return { selected: 0, submitted: false };
    }

    if (!radio.checked) {
      log('[PaymentMethod] Selecting "Pay using MPOnline Kiosk" radio:', radio.id || radio.value);
      try {
        HTMLElement.prototype.click.call(radio);
      } catch (_) {
        radio.click();
      }
      if (!radio.checked && radio.id) {
        try {
          const lbl = document.querySelector(`label[for="${CSS.escape(radio.id)}"]`);
          if (lbl) lbl.click();
        } catch (_) {
          // ignore
        }
      }
      radio.checked = true;
      radio.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
      radio.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
    } else {
      log('[PaymentMethod] "Pay using MPOnline Kiosk" radio already selected');
    }

    const selected = radio.checked ? 1 : 0;
    if (selected) highlightField(radio);

    let submitted = false;
    const proceedBtn = document.querySelector(SELECTORS.paymentMethod.proceedButton);
    if (
      selected &&
      proceedBtn &&
      isElementVisible(proceedBtn) &&
      !proceedBtn.disabled &&
      canAutoSubmitLogin('ysfillxPaymentMethodSubmittedAt', ['#diverror', '.error', '[id*="lblError" i]', '[id*="lblMsg" i]'])
    ) {
      try {
        sessionStorage.setItem('ysfillxPaymentMethodSubmittedAt', String(Date.now()));
      } catch (_) {
        // ignore
      }
      await sleep(200);
      log('[PaymentMethod] Auto-clicking Proceed to Payment button:', proceedBtn.id || proceedBtn.name || proceedBtn.value);
      submitted = await clickSubmitControl(proceedBtn, 'PaymentMethod', () => !!radio.checked);
    } else if (!proceedBtn) {
      log('[PaymentMethod] Proceed to Payment button not found');
    } else {
      log('[PaymentMethod] Proceed to Payment button not clicked (selected=' + selected + ', disabled=' + proceedBtn.disabled + ')');
    }

    return { selected, submitted };
  }

  /**
   * Auto-fills the Re-enter Password field (#passwd) on ConfirmPayment.aspx.
   * NEVER auto-clicks the Confirm Payment button — leaves it for manual user click.
   * @param {Object} profile
   * @returns {Promise<{filled: number}>}
   */
  async function fillConfirmPaymentForm(profile) {
    log('=== Filling CONFIRM PAYMENT FORM ===');
    if (profile.autofillLogin === false) {
      log('[ConfirmPayment] Auto-fill login is disabled');
      return { filled: 0 };
    }

    if (!profile.loginPassword) {
      log('[ConfirmPayment] Missing saved Kiosk Password');
      return { filled: 0 };
    }

    const passEl = document.querySelector(SELECTORS.confirmPayment.password);
    if (!passEl) {
      log('[ConfirmPayment] Password input (#passwd) not found');
      return { filled: 0 };
    }

    const ok = await robustSetInputValue(passEl, profile.loginPassword, 'ConfirmPayment Password');
    log('[ConfirmPayment] Password filled; leaving Confirm Payment button for manual click.');
    return { filled: ok ? 1 : 0 };
  }

  // ============================================
  // MAIN AUTO-FILL ORCHESTRATOR
  // ============================================

  /**
   * Main auto-fill handler - fills based on detected page mode:
   *   LOGIN MODE: Email/User ID + Password, focus Captcha (no auto-click LOGIN)
   *   BOOKING MODE: Entry Gate + Declaration + Tourist rows + Captcha focus
   *
   * If the Entry Gate change causes a full ASP.NET postback, a resume flag is
   * stored; on the reloaded page the script resumes at the tourist/captcha
   * steps so the fields are not left blank.
   *
   * @param {{resume?: boolean}} [options]
   * @returns {Promise<{success: boolean, filled: number, details?: Object}>}
   */
  /**
   * Mirrors extension enabled state to the DOM for MAIN-world scripts (auto_confirm.js).
   * @param {boolean} enabled
   */
  function syncExtensionDomFlag(enabled) {
    try {
      if (document.documentElement) {
        document.documentElement.setAttribute('data-ysfillx-enabled', enabled ? 'true' : 'false');
      }
    } catch (_) {
      // ignore
    }
  }

  /**
   * Returns true only when the master ON/OFF switch in the popup is active.
   * @returns {Promise<boolean>}
   */
  async function isExtensionEnabled() {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
        syncExtensionDomFlag(false);
        return false;
      }
      const res = await chrome.storage.local.get(CONFIG.extensionEnabledKey);
      const enabled = res[CONFIG.extensionEnabledKey] === true;
      const gate = enabled ? await getSubscriptionGate() : { active: false };
      syncExtensionDomFlag(enabled && gate.active === true);
      return enabled;
    } catch (e) {
      syncExtensionDomFlag(false);
      return false;
    }
  }

  /**
   * Returns the stored subscription state (fast, no network) for gating features.
   * @returns {Promise<{active: boolean, message?: string}>}
   */
  async function getSubscriptionGate() {
    try {
      if (typeof window !== 'undefined' && window.YS_Subscription) {
        const state = await window.YS_Subscription.getSubscriptionState({ skipRecheck: true });
        if (state && typeof state.active === 'boolean') return state;
      }
    } catch (_) {
      // fall through to locked state
    }
    return {
      active: false,
      message: 'Active subscription required. Please log in to TATKAL SAFARI.'
    };
  }

  async function handleAutoFill(options = {}) {
    const isResume = !!options.resume;

    // Require master ON/OFF switch to be ON
    if (!(await isExtensionEnabled())) {
      log('Auto-fill blocked: extension master switch is OFF');
      showNotification('TATKAL SAFARI is OFF. Turn ON the top switch in the popup.', 'warning');
      return { success: false, filled: 0, disabled: true };
    }

    // Require an active subscription before auto-filling any data
    const gate = await getSubscriptionGate();
    if (!gate.active) {
      log('Auto-fill blocked: subscription inactive');
      showNotification(
        gate.message || 'Active subscription required. Please log in to TATKAL SAFARI.',
        'warning'
      );
      return { success: false, filled: 0, authRequired: true };
    }

    // Double-fill prevention
    if (!canAutoFill()) {
      return { success: false, filled: 0 };
    }

    markFillingStarted();
    log(isResume ? '═══ Auto-fill RESUMED after postback ═══' : '═══ Auto-fill triggered ═══');

    const counts = {
      entryGate: 0,
      declarationCheckbox: 0,
      tourists: 0,
      captcha: 0,
      loginFields: 0,
      seats: 0,
      visitorTableRows: 0,
      total: 0,
      resumed: isResume,
      mode: 'unknown'
    };

    try {
      // Load active profile
      await loadActiveProfile();

      // Detect page mode (login vs booking vs payment)
      const pageMode = detectPageMode();
      counts.mode = pageMode;
      log(`[AutoFill] Page mode detected: ${pageMode}`);

      if (
        pageMode !== 'payment_method' &&
        pageMode !== 'payment_login' &&
        (!activeProfile || Object.keys(activeProfile).length === 0)
      ) {
        log('No profile data available');
        showNotification('No saved profile data. Please save data first via dashboard.', 'warning');
        return { success: false, filled: 0 };
      }

      log('Active profile keys:', Object.keys(activeProfile || {}));

      if (pageMode === 'search') {
        log('[AutoFill] Search page detected — leaving Permit Type and Date for manual selection');
        showNotification('Search page: select Permit Type and Date manually.', 'info');
      } else if (pageMode === 'kiosk_login') {
        if (!isResume) {
          try {
            const kioskRes = await fillKioskLoginForm(activeProfile);
            counts.loginFields = kioskRes.loginFields;
            counts.captcha = kioskRes.submitted ? 1 : 0;
          } catch (e) {
            log('[KioskLogin] Error during fill:', e);
            counts.loginFields = 0;
            counts.captcha = 0;
          }
        }
      } else if (pageMode === 'payment_login') {
        if (!isResume) {
          try {
            const payRes = await fillPaymentLoginForm(activeProfile);
            counts.loginFields = payRes.loginFields;
            counts.captcha = payRes.submitted ? 1 : 0;
          } catch (e) {
            log('[PaymentLogin] Error during fill:', e);
            counts.loginFields = 0;
            counts.captcha = 0;
          }
        }
      } else if (pageMode === 'payment_method') {
        if (!isResume) {
          try {
            const pmRes = await fillPaymentMethodForm();
            counts.loginFields = pmRes.selected;
            counts.captcha = pmRes.submitted ? 1 : 0;
          } catch (e) {
            log('[PaymentMethod] Error during fill:', e);
            counts.loginFields = 0;
            counts.captcha = 0;
          }
        }
      } else if (pageMode === 'confirm_payment') {
        if (!isResume) {
          try {
            const cpRes = await fillConfirmPaymentForm(activeProfile);
            counts.loginFields = cpRes.filled;
            counts.captcha = 0;
          } catch (e) {
            log('[ConfirmPayment] Error during fill:', e);
            counts.loginFields = 0;
            counts.captcha = 0;
          }
        }
      } else if (pageMode === 'login') {
        // LOGIN MODE: Fill login form and auto-solve captcha
        if (!isResume) {
          try {
            const loginResult = await fillLoginForm(activeProfile);
            counts.loginFields = loginResult.loginFields;
            counts.captcha = loginResult.captcha;
          } catch (e) {
            log('[LoginForm] Error during fill:', e);
            counts.loginFields = 0;
            counts.captcha = 0;
          }
        }
        // On resume after login postback, we don't re-fill login form
        // (the page would have navigated away to booking form)
      } else if (pageMode === 'otp_verification') {
        // OTP VERIFICATION MODE: Fetch OTP from Gmail, fill and verify
        log('[AutoFill] OTP verification mode - fetching OTP from Gmail...');
        try {
          const otpResult = await fetchAndFillGmailOtp();
          if (otpResult.success) {
            log('[AutoFill] OTP fetched, filled, and verified successfully:', otpResult.otp);
            counts.captcha = 1; // Reuse captcha counter for OTP success
            showNotification('OTP auto-filled and verified successfully!', 'success');
          } else {
            log('[AutoFill] OTP auto-fill failed:', otpResult.error);
            showNotification('OTP auto-fill failed: ' + otpResult.error, 'warning');
            counts.captcha = 0;
          }
        } catch (e) {
          log('[AutoFill] OTP verification exception:', e);
          showNotification('OTP verification error: ' + e.message, 'error');
          counts.captcha = 0;
        }
      } else if (pageMode === 'booking') {
        // Dismiss any Attention/overlay popup (e.g., #AddOnInitialAlert) before interacting
        closeAttentionModal();
        // Inject the external seat selection helper (CSP-safe)
        await injectSeatSelectScript();

        // BOOKING MODE: Entry Gate → Seat Selection (Single Seat) → Declaration → Tourist Rows → Captcha
        // Entry Gate runs before Seat Selection so an ASP.NET postback cannot wipe client-side seat rows,
        // and Seat Selection runs on both initial load and postback resume if needed.
        if (isResume) {
          // Entry Gate was already changed before the postback. Verify it stuck
          // instead of firing change again (which could loop forever).
          counts.entryGate = isEntryGateSelected(activeProfile);
          log(`Resume: Entry Gate selected = ${counts.entryGate ? 'yes' : 'no'}`);
        } else if (isEntryGateSelected(activeProfile)) {
          counts.entryGate = 1;
          log('[EntryGate] Already selected to profile value — skipping redundant postback');
        } else {
          const entryGateEl = activeProfile.entryGate
            ? findEntryGateSelect()
            : null;

          // Flag first, so a full postback can resume on the fresh page.
          if (entryGateEl) {
            await setResumePending('entryGate');
          }

          // 1. Entry Gate first (may trigger an ASP.NET postback).
          try {
            counts.entryGate = await fillEntryGate(activeProfile);
          } catch (e) {
            log('[EntryGate] Error during fill:', e);
            counts.entryGate = 0;
          }
        }

        // 1b. Seat Selection (only in Single Seat mode — runs after Entry Gate / postback settles)
        if (detectBookingMode() === 'singleSeat') {
          try {
            counts.seats = await selectSeats(activeProfile);
          } catch (e) {
            log('[SeatSelection] Error during fill:', e);
            counts.seats = 0;
          }
        }

        // 1c. Declaration Checkbox (after Entry Gate & Seat Selection, before Tourist rows)
        try {
          counts.declarationCheckbox = await fillDeclarationCheckbox();
        } catch (e) {
          log('[DeclarationCheckbox] Error during fill:', e);
          counts.declarationCheckbox = 0;
        }

        // 2. Active Visitor Table rows (#VisitorTableFull or #VisitorTable)
        try {
          counts.visitorTableRows = await fillVisitorTableRows(activeProfile);
        } catch (e) {
          log('[VisitorTableRows] Error during fill:', e);
          counts.visitorTableRows = 0;
        }

        // 3. Fallback: legacy/alternate tourist rows only if active table had 0 rows filled
        if (counts.visitorTableRows === 0) {
          try {
            counts.tourists = fillTouristRows(activeProfile);
          } catch (e) {
            log('[TouristRows] Error during fill:', e);
            counts.tourists = 0;
          }
        }

        // 4. Auto-solve captcha if elements are present
        try {
          const solveResult = await trySolveCaptchaIfPresent();
          if (solveResult.success) {
            log('[BookingForm] Captcha auto-solved and filled:', solveResult.answer);
            counts.captcha = 1;

            // Verify all expected tourist rows are populated before auto-clicking Submit
            let touristCheck = verifyAllTouristRowsPopulated(activeProfile);
            if (!touristCheck.ok) {
              log('[BookingForm] Tourist rows incomplete before submit (' + touristCheck.reason + '), retrying row fill...');
              await sleep(300);
              counts.visitorTableRows = await fillVisitorTableRows(activeProfile);
              touristCheck = verifyAllTouristRowsPopulated(activeProfile);
            }

            if (!touristCheck.ok) {
              log('[BookingForm] Submit auto-click skipped — incomplete tourist rows:', touristCheck.reason);
              showNotification(`Auto-submit paused: ${touristCheck.reason}`, 'warning');
            } else {
              // Verify Entry Gate & Declaration before clicking Submit
              const entryGateEl = findEntryGateSelect();
              const entryGateValid = !entryGateEl || (entryGateEl.value && entryGateEl.value !== '0' && entryGateEl.value !== '-1');
              const declEl = document.getElementById('ChkDeclaration') ||
                             document.querySelector('input[name$="$ChkDeclaration"]');
              const declValid = !declEl || declEl.checked;

              if (!entryGateValid) {
                log('[BookingForm] Submit auto-click skipped — Entry Gate not selected');
                showNotification('Auto-submit paused: Please select Entry Gate.', 'warning');
              } else if (!declValid) {
                log('[BookingForm] Submit auto-click skipped — Declaration checkbox unchecked');
                showNotification('Auto-submit paused: Please check Declaration.', 'warning');
              } else {
                // Auto-click submit button after captcha is solved (if enabled)
                try {
                  const clickResult = await autoClickSubmitButton();
                  if (clickResult.success) {
                    log('[BookingForm] Submit button auto-clicked after captcha solve');
                  } else {
                    log('[BookingForm] Submit auto-click skipped:', clickResult.error);
                  }
                } catch (e) {
                  log('[BookingForm] Submit auto-click exception:', e);
                }
              }
            }
          } else {
            log('[BookingForm] Captcha auto-solve failed or not applicable:', solveResult.error);
            // Still focus for manual entry
            focusCaptchaInput();
            counts.captcha = 0;
          }
        } catch (e) {
          log('[CaptchaSolve] Error during auto-solve:', e);
          focusCaptchaInput();
          counts.captcha = 0;
        }
      } else {
        log('[AutoFill] Unknown page mode, skipping auto-fill');
        showNotification('Could not detect page mode (login/booking). Check SELECTORS.', 'warning');
      }

      counts.total = counts.entryGate + counts.declarationCheckbox + counts.tourists + counts.captcha + counts.loginFields + counts.seats + counts.visitorTableRows;

      // Clear 4-line console summary (includes loginFields for login mode)
      log('═══ AUTO-FILL SUMMARY ═══');
      log(`  mode: ${counts.mode}`);
      log(`  entryGate: ${counts.entryGate}`);
      log(`  declarationCheckbox: ${counts.declarationCheckbox}`);
      log(`  tourists: ${counts.tourists}`);
      log(`  captcha: ${counts.captcha}`);
      log(`  loginFields: ${counts.loginFields}`);
      log(`  seats: ${counts.seats}`);
      log(`  visitorTableRows: ${counts.visitorTableRows}`);

      // Normal run finished without navigating away - clear the resume flag.
      if (!isResume) {
        await clearResumePending();
      }

      if (counts.total > 0) {
        log(`═══ Success: ${counts.total} field(s) filled ═══`, counts);

        let notificationMsg = '';
        let notificationType = counts.captcha ? 'success' : 'warning';
        if (counts.mode === 'kiosk_login') {
          notificationMsg = counts.captcha
            ? `Kiosk Login: filled ${counts.loginFields} field(s) & submitting...`
            : `Kiosk Login: filled ${counts.loginFields} field(s)`;
        } else if (counts.mode === 'payment_login') {
          notificationMsg = counts.captcha
            ? `Payment Login (KIOSK): filled ${counts.loginFields} field(s) & logging in...`
            : `Payment Login (KIOSK): filled ${counts.loginFields} field(s)`;
        } else if (counts.mode === 'payment_method') {
          notificationMsg = counts.captcha
            ? 'Payment Method: MPOnline Kiosk selected & proceeding...'
            : 'Payment Method: MPOnline Kiosk selected';
        } else if (counts.mode === 'confirm_payment') {
          notificationMsg = 'Confirm Payment: Password filled. Click "Confirm Payment" manually.';
          notificationType = 'success';
        } else if (counts.mode === 'login') {
          if (counts.captcha) {
            notificationMsg = `Login form: filled ${counts.loginFields} field(s), Captcha auto-solved`;
          } else {
            notificationMsg = `Login form: filled ${counts.loginFields} field(s), focused Captcha for manual entry`;
          }
        } else if (counts.mode === 'otp_verification') {
          notificationMsg = counts.captcha
            ? 'OTP auto-filled and verified successfully!'
            : 'OTP auto-fill failed - check console for details';
        } else {
          notificationMsg = `${isResume ? 'Resumed — ' : ''}Auto-filled ${counts.total} field(s) — Seats: ${counts.seats}, Entry Gate: ${counts.entryGate}, ` +
            `Declaration: ${counts.declarationCheckbox}, Tourists: ${counts.tourists}, VisitorTable: ${counts.visitorTableRows}, Captcha: ${counts.captcha}`;
        }

        showNotification(notificationMsg, notificationType);
      } else {
        log('═══ No matching fields found ═══');
        // In otp_verification and search modes, do not show a misleading "no fields found" error.
        if (counts.mode !== 'otp_verification' && counts.mode !== 'search') {
          showNotification('No matching form fields found. Check the SELECTORS config.', 'info');
        }
      }

      return { success: true, filled: counts.total, details: counts };
    } catch (error) {
      log('═══ Auto-fill error:', error);
      showNotification('Auto-fill failed: ' + error.message, 'error');
      return { success: false, filled: counts.total, details: counts, error: error.message };
    } finally {
      markFillingDone();
    }
  }

  // ============================================
  // NOTIFICATION SYSTEM (unchanged)
  // ============================================

  function showNotification(message, type = 'info') {
    const existing = document.getElementById('mponline-notification');
    if (existing) existing.remove();

    const notification = document.createElement('div');
    notification.id = 'mponline-notification';
    notification.textContent = message;

    const colors = {
      success: '#10b981',
      error: '#ef4444',
      warning: '#f59e0b',
      info: '#3b82f6'
    };

    Object.assign(notification.style, {
      position: 'fixed',
      bottom: '80px',
      right: '20px',
      zIndex: '2147483647',
      padding: '12px 20px',
      fontSize: '13px',
      fontWeight: '500',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      color: '#ffffff',
      backgroundColor: colors[type] || colors.info,
      borderRadius: '8px',
      boxShadow: '0 4px 12px rgba(0, 0, 0, 0.15)',
      animation: 'slideIn 0.3s ease',
      maxWidth: '300px'
    });

    if (!document.getElementById('mponline-styles')) {
      const style = document.createElement('style');
      style.id = 'mponline-styles';
      style.textContent = `
        @keyframes slideIn { from { opacity: 0; transform: translateX(100px); } to { opacity: 1; transform: translateX(0); } }
        @keyframes slideOut { from { opacity: 1; transform: translateX(0); } to { opacity: 0; transform: translateX(100px); } }
      `;
      document.head.appendChild(style);
    }

    document.body.appendChild(notification);

    setTimeout(() => {
      notification.style.animation = 'slideOut 0.3s ease';
      setTimeout(() => notification.remove(), 300);
    }, 3000);
  }

  // ============================================
  // KEYBOARD SHORTCUT (unchanged)
  // ============================================

  function handleKeydown(event) {
    if (event.altKey && event.key.toLowerCase() === CONFIG.shortcutKey.toLowerCase()) {
      event.preventDefault();
      event.stopPropagation();
      log('Alt+F shortcut triggered');
      handleAutoFill();
    }
  }

  // ============================================
  // MESSAGE LISTENER (unchanged)
  // ============================================

  /**
   * Extracts the currently rendered CAPTCHA image (via canvas dataURL so we do
   * NOT re-fetch /Captcha/frmCaptcha.aspx and overwrite the server session)
   * along with its src URL.
   */
  function getCaptchaInfo() {
    let imgEl = null;
    for (const sel of SELECTORS.loginForm.captchaImage) {
      const candidate = document.querySelector(sel);
      if (candidate) {
        imgEl = candidate;
        break;
      }
    }

    if (!imgEl) {
      return {
        success: false,
        error: 'Captcha image (#imgCaptcha) not found on this page.'
      };
    }

    const src = imgEl.currentSrc || imgEl.src || imgEl.getAttribute('src') || '';
    let dataUrl = '';

    if (imgEl.complete && imgEl.naturalWidth > 0) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = imgEl.naturalWidth;
        canvas.height = imgEl.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(imgEl, 0, 0);
          dataUrl = canvas.toDataURL('image/png');
        }
      } catch (err) {
        log('[CaptchaInfo] Canvas export failed:', err);
      }
    }

    let inputEl = null;
    for (const sel of SELECTORS.loginForm.captchaAnswer) {
      const candidate = document.querySelector(sel);
      if (candidate) {
        inputEl = candidate;
        break;
      }
    }

    const info = {
      success: true,
      src,
      dataUrl,
      pageUrl: window.location.href,
      hasInput: !!inputEl,
      currentAnswer: inputEl ? (inputEl.value || '') : '',
      capturedAt: Date.now()
    };

    if (dataUrl && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({
        ysfillxLastCaptcha: {
          src: info.src,
          dataUrl: info.dataUrl,
          pageUrl: info.pageUrl,
          capturedAt: info.capturedAt
        }
      }).catch((err) => log('[CaptchaInfo] Storage save failed:', err));
    }

    return info;
  }

  /**
   * Fills the user-provided CAPTCHA answer into #txtCaptchatext without
   * auto-clicking LOGIN.
   * @param {string} answer - Answer typed manually by the user
   */
  async function fillCaptchaAnswer(answer) {
    const cleanAnswer = String(answer ?? '').trim();
    if (!cleanAnswer) {
      log('[CaptchaSolve] fillCaptchaAnswer: empty answer provided');
      return { success: false, error: 'Please enter the captcha answer.' };
    }

    let inputEl = null;
    let matchedSelector = '';
    for (const sel of SELECTORS.loginForm.captchaAnswer) {
      const candidate = document.querySelector(sel);
      if (candidate) {
        inputEl = candidate;
        matchedSelector = sel;
        break;
      }
    }

    if (!inputEl) {
      log('[CaptchaSolve] fillCaptchaAnswer: captcha input NOT found. Selectors tried:', SELECTORS.loginForm.captchaAnswer);
      return {
        success: false,
        error: 'Captcha input (#txtCaptchatext) not found on this page.'
      };
    }

    log('[CaptchaSolve] fillCaptchaAnswer: found input via selector:', matchedSelector, 'element:', inputEl);
    const filled = await robustSetInputValue(inputEl, cleanAnswer, 'Captcha Answer');
    if (filled) {
      // Use bound call to avoid Illegal invocation
      try {
        HTMLInputElement.prototype.focus.call(inputEl);
      } catch (_) {
        inputEl.focus();
      }
    }
    log('[CaptchaSolve] fillCaptchaAnswer: robustSetInputValue returned:', filled);
    return { success: filled, filled };
  }

  /**
   * Checks if captcha elements are present and auto-solves if enabled.
   * This works on ANY page where #imgCaptcha and #txtCaptchatext exist.
   * @returns {Promise<{success: boolean, answer?: string, error?: string, filled?: boolean}>}
   */
  async function trySolveCaptchaIfPresent() {
    const cfg = CONFIG.captchaSolve;
    if (!cfg || cfg.enabled === false) {
      log('[CaptchaSolve] Auto-solve disabled in config');
      return { success: false, error: 'Auto-solve is disabled' };
    }

    // Check for captcha image AND answer input
    let imgEl = null;
    for (const sel of SELECTORS.loginForm.captchaImage) {
      const candidate = document.querySelector(sel.trim());
      if (candidate) {
        imgEl = candidate;
        break;
      }
    }

    let inputEl = null;
    for (const sel of SELECTORS.loginForm.captchaAnswer) {
      const candidate = document.querySelector(sel.trim());
      if (candidate) {
        inputEl = candidate;
        break;
      }
    }

    if (!imgEl || !inputEl) {
      log('[CaptchaSolve] Captcha elements not both present (img:', !!imgEl, 'input:', !!inputEl, ')');
      return { success: false, error: 'Captcha elements not found on this page' };
    }

    log('[CaptchaSolve] Both captcha image and answer input detected, starting auto-solve...');
    return await solveAndFillCaptcha();
  }

  /**
   * Auto-clicks the booking submit button (#btnsubmit) after captcha is solved.
   * Only active if CONFIG.autoClickSubmit.enabled === true.
   * @returns {Promise<{success: boolean, error?: string}>}
   */
  async function autoClickSubmitButton() {
    const cfg = CONFIG.autoClickSubmit;
    if (!cfg || cfg.enabled !== true) {
      log('[AutoClickSubmit] Auto-click submit is disabled in config');
      return { success: false, error: 'Auto-click submit is disabled' };
    }

    let btn = null;
    const selectors = cfg.submitButtonSelector.split(',');
    for (const sel of selectors) {
      const candidate = document.querySelector(sel.trim());
      if (candidate) {
        btn = candidate;
        break;
      }
    }

    if (!btn) {
      log('[AutoClickSubmit] Submit button not found. Selectors tried:', cfg.submitButtonSelector);
      return { success: false, error: 'Submit button not found' };
    }

    log('[AutoClickSubmit] Found submit button:', btn.id || btn.name || btn.tagName, '— clicking after delay');
    await new Promise(r => setTimeout(r, cfg.delayMsAfterCaptcha));

    try {
      btn.click();
      log('[AutoClickSubmit] Submit button clicked successfully');
      return { success: true };
    } catch (e) {
      log('[AutoClickSubmit] Error clicking submit button:', e);
      return { success: false, error: e.message || String(e) };
    }
  }

  /**
   * Waits for captcha image to fully load (complete && naturalWidth > 0),
   * then captures it to base64 via canvas.
   * @param {number} maxWaitMs - Maximum time to wait for image load
   * @returns {Promise<{success: boolean, dataUrl?: string, src?: string, pageUrl?: string, error?: string}>}
   */
  async function waitForCaptchaImageAndCapture(maxWaitMs = 10000) {
    const startTime = Date.now();
    const selectors = SELECTORS.loginForm.captchaImage.split(', ');

    log('[CaptchaSolve] Waiting for captcha image to load...');

    let lastCaptureError = null;

    while (Date.now() - startTime < maxWaitMs) {
      for (const sel of selectors) {
        const imgEl = document.querySelector(sel.trim());
        if (imgEl && imgEl.complete && imgEl.naturalWidth > 0) {
          const src = imgEl.currentSrc || imgEl.src || imgEl.getAttribute('src') || '';
          try {
            const canvas = document.createElement('canvas');
            canvas.width = imgEl.naturalWidth;
            canvas.height = imgEl.naturalHeight;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              throw new Error('Canvas 2D context unavailable');
            }
            ctx.drawImage(imgEl, 0, 0);
            const dataUrl = canvas.toDataURL('image/png');
            log('[CaptchaSolve] Captcha image loaded & captured:', { selector: sel, width: imgEl.naturalWidth, height: imgEl.naturalHeight, dataUrlLength: dataUrl.length });
            return { success: true, dataUrl, src, pageUrl: window.location.href };
          } catch (err) {
            lastCaptureError = err;
            log('[CaptchaSolve] Canvas capture failed:', err);
          }
        }
      }
      // Wait a bit before retrying
      await new Promise(r => setTimeout(r, 200));
    }

    log('[CaptchaSolve] Timeout waiting for captcha image');
    if (lastCaptureError) {
      return {
        success: false,
        error: `Captcha image found but capture failed: ${lastCaptureError.message || lastCaptureError}`
      };
    }
    return { success: false, error: 'Captcha image did not load in time' };
  }

  /**
   * Reads the rendered captcha image (waits for load, then canvas to base64),
   * POSTs { image_base64, page_url } to the local solve API,
   * and writes the returned answer into #txtCaptchatext.
   * @returns {Promise<{success: boolean, answer?: string, error?: string, filled?: boolean}>}
   */
  async function solveAndFillCaptcha() {
    const cfg = CONFIG.captchaSolve;
    if (!cfg || !cfg.enabled) {
      log('[CaptchaSolve] Auto-solve disabled in config');
      return { success: false, error: 'Auto-solve is disabled' };
    }

    // 1. Wait for captcha image to load, then capture to base64
    const capture = await waitForCaptchaImageAndCapture(15000);
    if (!capture.success || !capture.dataUrl) {
      log('[CaptchaSolve] Could not capture captcha image:', capture.error);
      return { success: false, error: capture.error || 'Captcha image not captured' };
    }

    // Extract base64 payload (strip "data:image/png;base64," prefix if present)
    const imageBase64 = capture.dataUrl.includes(',')
      ? capture.dataUrl.split(',')[1]
      : capture.dataUrl;

    // 2. POST to the configured solve API
    let captchaEndpoint = '';
    try {
      captchaEndpoint = await getApiEndpoint('/solve-captcha');
    } catch (err) {
      return { success: false, error: `Could not resolve API endpoint: ${err.message || err}` };
    }
    log('[CaptchaSolve] POSTing to', captchaEndpoint, { pageUrl: capture.pageUrl, base64Length: imageBase64.length });
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), cfg.requestTimeoutMs);

      let resp;
      try {
        resp = await fetch(captchaEndpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            image_base64: imageBase64,
            page_url: capture.pageUrl || window.location.href
          }),
          signal: controller.signal
        });
      } catch (fetchErr) {
        clearTimeout(timeoutId);
        const isAbort = fetchErr && fetchErr.name === 'AbortError';
        return {
          success: false,
          error: isAbort
            ? 'Captcha API request timed out'
            : `Captcha API unreachable: ${fetchErr.message || fetchErr}`
        };
      }
      clearTimeout(timeoutId);

      const rawText = await resp.text().catch(() => '');

      let data = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch (_) {
        return { success: false, error: `Invalid JSON from API: ${rawText.slice(0, 120)}` };
      }

      if (!resp.ok) {
        return {
          success: false,
          error: (data && (data.detail || data.error)) || `HTTP ${resp.status} ${resp.statusText}`
        };
      }

      // Log full response for debugging misread cases
      log('[CaptchaSolve] Parsed JSON response:', {
        status: resp.status,
        ok: data.ok,
        answer: data.answer,
        verified: data.verified,
        errors: data.errors,
        candidates: data.candidates,
        question_normalized: data.question_normalized,
        expression_type: data.expression_type,
        ocr_engine: data.ocr_engine
      });

      // Do NOT reject on verified=false if we have a valid numeric answer or candidates
      // This handles misread equations like "3*4=7" where solver returns LHS=12 as fallback
      let answer = null;
      if (data.answer != null) {
        // Primary answer field
        const rawAnswer = String(data.answer).trim();
        const cleanAnswer = rawAnswer.replace(/[^0-9]/g, '');
        if (cleanAnswer) {
          answer = cleanAnswer;
        }
      }

      // Fallback: check candidates for any valid numeric answer
      if (!answer && Array.isArray(data.candidates)) {
        for (const cand of data.candidates) {
          if (cand.answer != null && (typeof cand.answer === 'number' || String(cand.answer).trim().match(/^\d+$/))) {
            const candAnswer = String(cand.answer).replace(/[^0-9]/g, '');
            if (candAnswer) {
              log('[CaptchaSolve] Using candidate answer:', candAnswer, 'from method:', cand.method, 'type:', cand.type, 'passed:', cand.passed);
              answer = candAnswer;
              break;
            }
          }
        }
      }

      // Also check question_normalized for a pure arithmetic expression we can evaluate
      if (!answer && data.question_normalized) {
        const norm = data.question_normalized.trim();
        // If it's a pure arithmetic expression like "3*4" or "6-5", evaluate it
        const arithmeticMatch = norm.match(/^[\d\s+\-*/]+$/);
        if (arithmeticMatch) {
          try {
            // Safe eval for simple arithmetic
            const evaluated = Function('"use strict"; return (' + norm + ')')();
            if (Number.isInteger(evaluated) && evaluated >= 0) {
              log('[CaptchaSolve] Evaluated normalized expression:', norm, '=', evaluated);
              answer = String(evaluated);
            }
          } catch (_) {
            // Ignore eval errors
          }
        }
      }

      // Explicit handling for misread_fallback expression type:
      // When solver detects OCR misread (e.g., "3*4=7" where lhs=12, rhs=7),
      // it returns expression_type: "misread_fallback" with the LHS value as answer.
      // This should be used even though verified: false, because the LHS is a valid
      // arithmetic result that the user likely intended.
      if (!answer && data.expression_type === "misread_fallback" && data.answer != null) {
        const rawAnswer = String(data.answer).trim();
        const cleanAnswer = rawAnswer.replace(/[^0-9]/g, '');
        if (cleanAnswer) {
          answer = cleanAnswer;
          log('[CaptchaSolve] Using misread_fallback answer:', answer, '(verified:', data.verified, ')');
        }
      }

      if (!answer) {
        log('[CaptchaSolve] No valid numeric answer found in response:', data);
        return { success: false, error: 'No valid numeric answer in API response' };
      }

      log('[CaptchaSolve] Final answer to fill:', answer);

      // 3. Fill the answer into #txtCaptchatext using direct bound value setter
      // (respects maxlength="3" and onkeypress="return isNumber(event)" by setting value directly)
      let inputEl = null;
      let matchedSelector = '';
      for (const sel of SELECTORS.loginForm.captchaAnswer) {
        const candidate = document.querySelector(sel);
        if (candidate) {
          inputEl = candidate;
          matchedSelector = sel;
          break;
        }
      }

      if (!inputEl) {
        log('[CaptchaSolve] Captcha input NOT found. Selectors tried:', SELECTORS.loginForm.captchaAnswer);
        return { success: false, error: 'Captcha input (#txtCaptchatext) not found on this page.' };
      }

      log('[CaptchaSolve] Found captcha input via selector:', matchedSelector);

      // Direct bound value setter (bypasses onkeypress/maxlength restrictions)
      try {
        const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        if (descriptor && descriptor.set) {
          descriptor.set.call(inputEl, answer);
        } else {
          inputEl.value = answer;
        }
      } catch (_) {
        inputEl.value = answer;
      }

      // Dispatch input + change events (bound calls)
      const inputEvent = new Event('input', { bubbles: true, cancelable: true });
      const changeEvent = new Event('change', { bubbles: true, cancelable: true });
      try { EventTarget.prototype.dispatchEvent.call(inputEl, inputEvent); } catch (_) { inputEl.dispatchEvent(inputEvent); }
      try { EventTarget.prototype.dispatchEvent.call(inputEl, changeEvent); } catch (_) { inputEl.dispatchEvent(changeEvent); }

      // Track fill result
      const filled = { success: true, error: null };

      log('[CaptchaSolve] Answer set and events dispatched to #txtCaptchatext');
      if (filled.success) {
        log('[CaptchaSolve] Answer filled into #txtCaptchatext');

        // 4. Verify value persisted after ASP.NET postback/scripts (50ms tick)
        await new Promise(r => setTimeout(r, 50));
        const verifyEl = document.getElementById('txtCaptchatext') ||
                         document.querySelector('input[name$="txtCaptchatext"]');
        const persistedValue = verifyEl ? verifyEl.value : 'ELEMENT_NOT_FOUND';
        log('[CaptchaSolve] Post-fill verification (50ms):', {
          selector: verifyEl ? '#txtCaptchatext / input[name$="txtCaptchatext"]' : 'none',
          value: persistedValue,
          expected: answer,
          match: persistedValue === answer
        });

        if (persistedValue !== answer) {
          log('[CaptchaSolve] WARNING: Value was cleared/overwritten by page scripts! Re-filling...');
          // Retry once with robustSetInputValue directly on the verified element
          if (verifyEl) {
            const retryFilled = await robustSetInputValue(verifyEl, answer, 'Captcha Answer (retry)');
            await new Promise(r => setTimeout(r, 50));
            const retryValue = verifyEl.value;
            log('[CaptchaSolve] Retry verification:', { value: retryValue, match: retryValue === answer });
            return { success: retryValue === answer, answer, filled: retryValue === answer, error: retryValue === answer ? undefined : 'Value cleared by page after retry' };
          }
          return { success: false, answer, filled: false, error: 'Value cleared by page scripts after fill' };
        }

        return { success: true, answer, filled: true };
      }

      return { success: false, answer, error: filled.error || 'Failed to fill answer' };
    } catch (err) {
      log('[CaptchaSolve] Exception:', err);
      return { success: false, error: err.message || String(err) };
    }
  }

  function handleMessage(message, sender, sendResponse) {
    if (message.type === CONFIG.messageType) {
      log('Received RUN_AUTOFILL message');
      handleAutoFill().then((result) => {
        sendResponse({
          success: result.success,
          filled: result.filled,
          details: result.details
        });
      }).catch(error => {
        log('Auto-fill failed:', error);
        sendResponse({ success: false, filled: 0, error: error.message });
      });
      return true;
    }

    if (message.type === 'GET_CAPTCHA_INFO') {
      log('Received GET_CAPTCHA_INFO message');
      getSubscriptionGate().then((gate) => {
        if (!gate.active) {
          sendResponse({
            success: false,
            authRequired: true,
            error: gate.message || 'Subscription expired or inactive.'
          });
          return;
        }
        sendResponse(getCaptchaInfo());
      }).catch((error) => {
        sendResponse({ success: false, error: error.message });
      });
      return true;
    }

    if (message.type === 'FILL_CAPTCHA_ANSWER') {
      log('Received FILL_CAPTCHA_ANSWER message');
      getSubscriptionGate().then((gate) => {
        if (!gate.active) {
          sendResponse({
            success: false,
            authRequired: true,
            error: gate.message || 'Subscription expired or inactive.'
          });
          return null;
        }
        return fillCaptchaAnswer(message.answer).then((result) => {
          sendResponse(result);
        });
      }).catch((error) => {
        sendResponse({ success: false, error: error.message });
      });
      return true;
    }
  }

  // ============================================
  // INITIALIZATION
  // ============================================

  function scheduleExpiryLock(gate) {
    if (expiryLockTimer) {
      clearTimeout(expiryLockTimer);
      expiryLockTimer = null;
    }
    if (!gate || !gate.active || !gate.expiresAt || !window.YS_Subscription?.parseTimestampMs) {
      return;
    }
    const expiresMs = window.YS_Subscription.parseTimestampMs(gate.expiresAt);
    if (!expiresMs) return;
    const delay = expiresMs - Date.now() + 250;
    if (delay <= 0) {
      deactivateAutomation();
      getSubscriptionGate();
      return;
    }
    // Cap at ~24 days to stay within 32-bit signed setTimeout limit
    if (delay <= 2073600000) {
      expiryLockTimer = setTimeout(async () => {
        expiryLockTimer = null;
        const freshGate = await getSubscriptionGate();
        if (!freshGate.active) {
          deactivateAutomation();
          showNotification('Your subscription plan has expired. TATKAL SAFARI deactivated.', 'warning');
        }
      }, delay);
    }
  }

  /**
   * Activates page watchers, inline badges, OTP watcher, and automatic autofill
   * when the master ON/OFF switch is ON (skipped on Search pages).
   */
  async function activateAutomation() {
    const gate = await getSubscriptionGate();
    if (!gate.active) {
      log('Subscription inactive/expired — automation will not activate.');
      syncExtensionDomFlag(false);
      return;
    }
    if (isSearchPage()) {
      log('Search page detected — leaving Permit Type, Date, and page controls strictly manual.');
      return;
    }
    if (isAutomationActive) return;
    isAutomationActive = true;
    syncExtensionDomFlag(true);
    scheduleExpiryLock(gate);

    // Auto-close Attention/modal popups immediately on page load so they
    // don't block auto-fill or user interaction.
    closeAttentionModal();

    // Watch for modals appearing dynamically or toggling display/class (e.g., #AddOnInitialAlert)
    if (!modalObserver) {
      modalObserver = new MutationObserver(() => {
        closeAttentionModalDebounced();
      });
      modalObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class']
      });
    }

    // If the previous run was interrupted by an ASP.NET postback, resume it.
    const shouldResume = await consumeResumePending();

    // Load active profile metadata and all profiles for badge
    await loadActiveProfileMeta();
    await loadAllProfiles();

    // Load profile data for filling
    await loadActiveProfile();

    // Corner badge disabled (hidden) - profile selection via popup/dashboard only
    injectBadge();
    injectInlineBadgeStyles();
    setupInlineBadgeObserver();
    setupInlineBadgeReposition();
    updateInlineBadgesVisibility();

    // Keyboard listener
    document.addEventListener('keydown', handleKeydown, true);

    // Save-login popup removed: drop any stale pending credentials from storage
    try {
      if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
        chrome.storage.local.remove('ysfillxPendingSaveLogin');
      }
    } catch (_) {}

    // Gmail OTP auto-fetch watcher (for ProcessToPayment.aspx)
    startGmailOtpWatcher();

    const portalError = getVisiblePortalError();
    if (portalError && detectPageMode() === 'booking') {
      log('[BookingPage] Visible portal error detected on load — pausing auto-fill/submit:', portalError);
      showNotification(`Paused on portal error: ${portalError} (press Alt+F to retry)`, 'warning');
    } else if (shouldResume) {
      log(`Resuming autofill in ${CONFIG.resumeDelayMs}ms after postback...`);
      setTimeout(() => {
        if (isAutomationActive) {
          handleAutoFill({ resume: true }).catch((error) => {
            log('Resumed autofill failed:', error);
          });
        }
      }, CONFIG.resumeDelayMs);
    } else {
      const initGate = await getSubscriptionGate();
      const isAuthed = initGate.active === true;
      const hasProfileData = activeProfile && Object.keys(activeProfile).length > 0;
      const tryStartPageAutofill = (attempt = 0) => {
        if (!isAutomationActive || !isAuthed) return;
        const mode = detectPageMode();
        if (mode === 'payment_method' || mode === 'payment_login') {
          if (mode === 'payment_login' && activeProfile && activeProfile.autofillLogin === false) return;
          log(`${mode} page detected – starting automatic ${mode}...`);
          handleAutoFill().catch((error) => {
            log(`Automatic ${mode} failed:`, error);
          });
          return;
        }
        if (!hasProfileData) return;
        if (mode === 'kiosk_login' || mode === 'confirm_payment') {
          if (activeProfile.autofillLogin === false) return;
          log(`${mode} page detected – starting automatic ${mode}...`);
          handleAutoFill().catch((error) => {
            log(`Automatic ${mode} failed:`, error);
          });
          return;
        }
        if (getVisiblePortalError()) return;
        if (mode === 'booking') {
          log('Booking page detected – starting automatic autofill...');
          handleAutoFill().catch((error) => {
            log('Automatic booking autofill failed:', error);
          });
        } else if (mode === 'unknown' && attempt === 0) {
          // Single Seat DOM or modal dismissal may settle shortly after document_idle
          setTimeout(() => tryStartPageAutofill(1), 800);
        }
      };

      if (isAuthed) {
        const initialMode = detectPageMode();
        if (
          initialMode === 'payment_method' ||
          initialMode === 'payment_login' ||
          (hasProfileData && (
            initialMode === 'booking' ||
            initialMode === 'unknown' ||
            initialMode === 'kiosk_login' ||
            initialMode === 'confirm_payment'
          ))
        ) {
          setTimeout(() => tryStartPageAutofill(0), 350);
        }
      }
    }

    log('Ready for auto-fill. Press Alt+F or click badge.');
  }

  /**
   * Stops all active watchers, badges, and listeners when the master switch is turned OFF
   * or before page unload.
   */
  function deactivateAutomation() {
    isAutomationActive = false;
    syncExtensionDomFlag(false);
    if (expiryLockTimer) {
      clearTimeout(expiryLockTimer);
      expiryLockTimer = null;
    }
    document.removeEventListener('keydown', handleKeydown, true);
    if (modalObserver) {
      modalObserver.disconnect();
      modalObserver = null;
    }
    if (otpFetchController) {
      otpFetchController.abort();
      otpFetchController = null;
    }
    removeBadge();
    cleanupInlineBadgeObserver();
    cleanupInlineBadgeReposition();
    stopInlineBadgeScanner();
    stopOtpWatcher();
    inlineBadges.forEach((badge, el) => removeInlineBadge(el));
    inlineBadges.clear();
  }

  async function init() {
    log('═══ MPOnline TATKAL SAFARI (ASP.NET WebForms) initialized ═══');
    log('SELECTORS mapping:', SELECTORS);

    // Message listener & storage listener stay active on all matching pages
    // so the top ON/OFF switch in the popup works immediately without reload.
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener(handleMessage);
    }
    setupStorageListener();

    const enabled = await isExtensionEnabled();
    if (!enabled) {
      log('Extension master switch is OFF — automation disabled until turned ON.');
      return;
    }

    const subGate = await getSubscriptionGate();
    if (!subGate.active) {
      syncExtensionDomFlag(false);
      log('Subscription inactive — automation locked until login/renewal.');
      return;
    }

    await activateAutomation();
  }

  // Start when DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  /**
   * Listen for storage changes (from dashboard or popup)
   */
  function setupStorageListener() {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') return;

        // Handle master ON/OFF switch toggle in real time
        if (changes[CONFIG.extensionEnabledKey]) {
          const enabled = changes[CONFIG.extensionEnabledKey].newValue === true;
          if (enabled) {
            getSubscriptionGate()
              .then((gate) => {
                if (!gate.active) {
                  syncExtensionDomFlag(false);
                  deactivateAutomation();
                  showNotification(gate.message || 'Subscription expired. TATKAL SAFARI is deactivated.', 'warning');
                  return;
                }
                syncExtensionDomFlag(true);
                log('Master switch turned ON — activating automation');
                activateAutomation().catch((e) => log('Activate automation error:', e));
                showNotification('TATKAL SAFARI turned ON', 'success');
              })
              .catch(() => syncExtensionDomFlag(false));
          } else {
            syncExtensionDomFlag(false);
            log('Master switch turned OFF — pausing all automation');
            deactivateAutomation();
            showNotification('TATKAL SAFARI turned OFF', 'info');
          }
          return;
        }

        // Handle subscription session changes in real time (login / logout / revoke / expiry)
        const subscriptionKey = window.YS_Subscription && window.YS_Subscription.STORAGE_KEY;
        if (subscriptionKey && changes[subscriptionKey]) {
          const active =
            changes[subscriptionKey].newValue &&
            changes[subscriptionKey].newValue.active === true;
          if (active) {
            log('Subscription active — activating automation');
            isExtensionEnabled()
              .then((enabled) => {
                syncExtensionDomFlag(enabled);
                return enabled ? activateAutomation() : null;
              })
              .catch((e) => log('Activate after subscribe error:', e));
            showNotification('Subscription active. TATKAL SAFARI unlocked.', 'success');
          } else {
            log('Subscription inactive/expired — locking automation');
            deactivateAutomation();
            showNotification(
              (changes[subscriptionKey].newValue && changes[subscriptionKey].newValue.message) ||
                'Subscription expired or inactive. TATKAL SAFARI deactivated.',
              'warning'
            );
          }
          return;
        }

        if (!isAutomationActive) return;

        // Listen for changes to the autofillData or portal login keys
        if (changes[CONFIG.storageKey] || changes.ysfillxPortalLogin) {
          log('Storage changed, reloading profile data and badge');
          loadActiveProfileMeta();
          loadAllProfiles();
          loadActiveProfile();
          updateBadgeProfile();
          updateInlineBadgesVisibility();
        }
      });
    }
  }

  /**
   * Captures MPOnline Login form submit and queues a RoboForm-style Save prompt
   */
  function setupLoginCapturePrompt() {
    if (loginCaptureSetup) return;
    loginCaptureSetup = true;

    const captureCredentials = async () => {
      try {
        if (!isAutomationActive) return;
        if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
          return;
        }
        const gate = await getSubscriptionGate();
        if (!gate.active) return;
        const userEl = document.querySelector(
          `${SELECTORS.kioskLogin.userId}, ${SELECTORS.paymentLogin.userId}, ${SELECTORS.loginForm.userId}`
        );
        const passEl = document.querySelector(
          `${SELECTORS.kioskLogin.password}, ${SELECTORS.paymentLogin.password}, ${SELECTORS.loginForm.password}`
        );
        if (!userEl || !passEl) return;

        const loginEmail = (userEl.value || '').trim();
        const loginPassword = passEl.value || '';
        if (!loginEmail || !loginPassword) return;

        const stored = await chrome.storage.local.get('ysfillxPortalLogin');
        const existing = stored.ysfillxPortalLogin || {};
        if (existing.loginEmail === loginEmail && existing.loginPassword === loginPassword) {
          return;
        }

        await chrome.storage.local.set({
          ysfillxPendingSaveLogin: {
            loginEmail,
            loginPassword,
            ts: Date.now()
          }
        });

        // Also show prompt after a short delay in case submission stays on same page
        setTimeout(() => {
          checkPendingSaveLoginPrompt();
        }, 700);
      } catch (e) {
        log('Login capture error:', e);
      }
    };

    document.addEventListener('click', (e) => {
      const btn = e.target.closest(
        `${SELECTORS.kioskLogin.submitButton}, ${SELECTORS.paymentLogin.loginButton}, ${SELECTORS.loginForm.loginButton}`
      );
      if (btn) captureCredentials();
    }, true);

    document.addEventListener('submit', () => {
      captureCredentials();
    }, true);
  }

  /**
   * Shows RoboForm-style Save / Not Now banner if pending login credentials exist
   */
  async function checkPendingSaveLoginPrompt() {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
        return;
      }
      const gate = await getSubscriptionGate();
      if (!gate.active) return;
      if (document.getElementById('ysfillx-save-login-prompt')) return;

      const res = await chrome.storage.local.get(['ysfillxPendingSaveLogin', 'ysfillxPortalLogin']);
      const pending = res.ysfillxPendingSaveLogin;
      if (!pending || !pending.loginEmail || !pending.loginPassword) return;

      // Expire after 2 minutes
      if (Date.now() - (pending.ts || 0) > 120000) {
        await chrome.storage.local.remove('ysfillxPendingSaveLogin');
        return;
      }

      const existing = res.ysfillxPortalLogin || {};
      if (existing.loginEmail === pending.loginEmail && existing.loginPassword === pending.loginPassword) {
        await chrome.storage.local.remove('ysfillxPendingSaveLogin');
        return;
      }

      const banner = document.createElement('div');
      banner.id = 'ysfillx-save-login-prompt';
      banner.style.cssText = [
        'position: fixed',
        'top: 16px',
        'right: 16px',
        'z-index: 2147483647',
        'width: 310px',
        'background: #ffffff',
        'border: 1px solid rgba(220,38,38,0.28)',
        'border-radius: 14px',
        'box-shadow: 0 14px 36px rgba(0,0,0,0.18)',
        'padding: 14px 16px',
        'font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        'color: #111111'
      ].join(';');

      const header = document.createElement('div');
      header.style.cssText = 'display:flex;align-items:center;gap:10px;margin-bottom:8px;';
      const icon = document.createElement('img');
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
        icon.src = chrome.runtime.getURL('icons/favicon-32x32.png');
      }
      icon.alt = 'TATKAL SAFARI';
      icon.style.cssText = 'width:22px;height:22px;border-radius:6px;';
      const title = document.createElement('div');
      title.textContent = 'Save MPOnline Login?';
      title.style.cssText = 'font-size:14px;font-weight:700;color:#111111;';
      header.appendChild(icon);
      header.appendChild(title);

      const info = document.createElement('div');
      info.style.cssText = 'font-size:12px;color:#52525b;margin-bottom:12px;line-height:1.4;word-break:break-all;';
      info.textContent = `ID: ${pending.loginEmail} • Password: ••••••`;

      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';

      const notNowBtn = document.createElement('button');
      notNowBtn.type = 'button';
      notNowBtn.textContent = 'Not Now';
      notNowBtn.style.cssText = 'padding:7px 12px;border-radius:8px;border:1px solid #e4e4e7;background:#f4f4f5;color:#27272a;font-size:12px;font-weight:600;cursor:pointer;';

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.textContent = 'Save';
      saveBtn.style.cssText = 'padding:7px 14px;border-radius:8px;border:none;background:linear-gradient(135deg,#ef4444,#b91c1c);color:#ffffff;font-size:12px;font-weight:700;cursor:pointer;';

      notNowBtn.addEventListener('click', async () => {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
          await chrome.storage.local.remove('ysfillxPendingSaveLogin');
        }
        banner.remove();
      });

      saveBtn.addEventListener('click', async () => {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
          await chrome.storage.local.set({
            ysfillxPortalLogin: {
              loginEmail: pending.loginEmail,
              loginPassword: pending.loginPassword,
              autofillLogin: true
            }
          });
          await chrome.storage.local.remove('ysfillxPendingSaveLogin');
        }
        banner.remove();
        showNotification('MPOnline Login saved to TATKAL SAFARI!', 'success');
      });

      actions.appendChild(notNowBtn);
      actions.appendChild(saveBtn);
      banner.appendChild(header);
      banner.appendChild(info);
      banner.appendChild(actions);
      document.body.appendChild(banner);
    } catch (e) {
      log('Save login prompt error:', e);
    }
  }

  // Cleanup
  window.addEventListener('beforeunload', () => {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.removeListener(handleMessage);
    }
    deactivateAutomation();
    log('Cleaned up');
  });

  /**
   * Removes the badge from the page
   */
  function removeBadge() {
    const badge = document.getElementById(CONFIG.badgeId);
    if (badge) {
      badge.remove();
      log('Badge removed');
    }
    // Also remove injected styles
    const badgeStyles = document.getElementById('mponline-badge-styles');
    if (badgeStyles) badgeStyles.remove();
    const highlightStyles = document.getElementById('mponline-highlight-styles');
    if (highlightStyles) highlightStyles.remove();
    const notificationStyles = document.getElementById('mponline-styles');
    if (notificationStyles) notificationStyles.remove();
    const inlineBadgeStyles = document.getElementById('mponline-inline-badge-styles');
    if (inlineBadgeStyles) inlineBadgeStyles.remove();
  }

})();