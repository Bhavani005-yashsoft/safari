/**
 * TATKAL SAFARI - Strict Username + Password Subscription Gate
 *
 * Single source of truth for subscription authentication used by the
 * Dashboard, Popup, Background worker, and Content scripts.
 *
 * Flow:
 *   - User enters Username + Password on the Dashboard login screen.
 *   - Credentials are verified against the Yashsoft Solution API.
 *   - Only `result.active === true` unlocks the app / extension.
 *   - Credentials are stored in chrome.storage.local ONLY so the session can
 *     be re-verified periodically (on Dashboard load, extension startup, and
 *     chrome.alarms) — deactivating the user on the server revokes access.
 */
(function (root) {
  'use strict';

  const VERIFY_ENDPOINT = 'https://api.yashsoftsolution.com/api/v1/subscription/verify';
  const STORAGE_KEY = 'ysfillxSubscriptionState';
  const RECHECK_INTERVAL_MS = 12 * 60 * 1000; // 12 minutes (within 10-15 min policy)
  const REQUEST_TIMEOUT_MS = 12000;
  const VERIFY_MESSAGE_TYPE = 'YS_SUBSCRIPTION_VERIFY_API';
  const ALARM_NAME = 'ysfillxSubscriptionReverify';

  const SUPPORT_CONTACT = {
    company: 'Yashsoft Solution Pvt Ltd',
    phones: ['+91-8818855762', '+91-9074363010'],
    email: 'yashsoftsolution@gmail.com'
  };

  const DEFAULT_LOCKED_MESSAGE =
    'Active subscription required. Please log in with your Username and Password.';
  const DEFAULT_EXPIRED_MESSAGE =
    'Your subscription plan has expired. All autofill and automation services are deactivated until renewed.';

  let inflightReverifyPromise = null;

  function hasChromeStorage() {
    try {
      return (
        typeof chrome !== 'undefined' &&
        !!chrome.storage &&
        !!chrome.storage.local
      );
    } catch (_) {
      return false;
    }
  }

  function isBackgroundWorkerContext() {
    try {
      return typeof window === 'undefined';
    } catch (_) {
      return false;
    }
  }

  /**
   * True for any extension context that can delegate the API call to the
   * background service worker (dashboard/popup pages and content scripts).
   * The worker itself is the only context that performs the direct fetch,
   * since it can use host_permissions to bypass CORS.
   */
  function canRelayToBackground() {
    try {
      return (
        !isBackgroundWorkerContext() &&
        typeof chrome !== 'undefined' &&
        !!chrome.runtime &&
        typeof chrome.runtime.sendMessage === 'function'
      );
    } catch (_) {
      return false;
    }
  }

  function parseTimestampMs(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number') {
      if (!Number.isFinite(value) || value <= 0) return null;
      return value < 1e12 ? value * 1000 : value;
    }
    const str = String(value).trim();
    if (!str) return null;
    if (/^\d+$/.test(str)) {
      const num = Number(str);
      if (!Number.isFinite(num) || num <= 0) return null;
      return num < 1e12 ? num * 1000 : num;
    }
    const parsed = Date.parse(str);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function computeDurationDays({ durationDays, startedAt, expiresAt, plan } = {}) {
    const explicit = Number(durationDays);
    if (Number.isFinite(explicit) && explicit > 0) {
      return Math.round(explicit);
    }
    const startMs = parseTimestampMs(startedAt);
    const expMs = parseTimestampMs(expiresAt);
    if (startMs !== null && expMs !== null && expMs > startMs) {
      return Math.max(1, Math.round((expMs - startMs) / 86400000));
    }
    const planText = String(plan || '');
    const match = planText.match(/(\d+)\s*(?:days?|d)\b/i);
    if (match) {
      const days = parseInt(match[1], 10);
      if (days > 0) return days;
    }
    return null;
  }

  function isExpiredByTimestamp(state) {
    if (!state || !state.expiresAt) return false;
    const ms = parseTimestampMs(state.expiresAt);
    if (ms === null) return false;
    return ms <= Date.now();
  }

  function buildState({
    username = '',
    password = '',
    authenticated,
    active = false,
    expired,
    message = DEFAULT_LOCKED_MESSAGE,
    plan = '',
    startedAt = '',
    expiresAt = '',
    durationDays = null,
    daysRemaining = null,
    lastVerifiedAt = 0,
    networkError = false
  } = {}) {
    const isActive = active === true;
    const expiredByTime = isExpiredByTimestamp({ expiresAt });
    const isExpired = typeof expired === 'boolean' ? expired : expiredByTime;
    const isAuthed =
      typeof authenticated === 'boolean'
        ? authenticated
        : isActive || (Boolean(String(username || '').trim()) && (isExpired || Boolean(plan || expiresAt || password)));
    const normalizedDuration = computeDurationDays({ durationDays, startedAt, expiresAt, plan });
    const parsedRemaining =
      daysRemaining !== null && daysRemaining !== undefined && Number.isFinite(Number(daysRemaining))
        ? Math.max(0, Math.floor(Number(daysRemaining)))
        : null;

    return {
      username: String(username || '').trim(),
      password: String(password || ''),
      authenticated: isAuthed === true,
      active: isActive,
      expired: isExpired === true,
      message: String(
        message ||
          (isActive
            ? 'Subscription active.'
            : isExpired
              ? DEFAULT_EXPIRED_MESSAGE
              : DEFAULT_LOCKED_MESSAGE)
      ),
      plan: plan || '',
      startedAt: startedAt || '',
      expiresAt: expiresAt || '',
      durationDays: normalizedDuration,
      daysRemaining: parsedRemaining,
      lastVerifiedAt: Number(lastVerifiedAt) || 0,
      networkError: networkError === true
    };
  }

  function getPlanMetrics(state) {
    const now = Date.now();
    const expiresMs = parseTimestampMs(state && state.expiresAt);
    const startedMs = parseTimestampMs(state && state.startedAt);
    const totalDays = computeDurationDays({
      durationDays: state && state.durationDays,
      startedAt: state && state.startedAt,
      expiresAt: state && state.expiresAt,
      plan: state && state.plan
    });

    let remainingMs = 0;
    let expired = !(state && state.active === true);

    if (expiresMs !== null) {
      remainingMs = Math.max(0, expiresMs - now);
      if (expiresMs <= now) {
        expired = true;
      }
    } else if (state && state.active === true && typeof state.daysRemaining === 'number') {
      remainingMs = Math.max(0, state.daysRemaining * 86400000);
      if (state.daysRemaining <= 0) expired = true;
    }

    if (state && state.active !== true) {
      expired = true;
      remainingMs = 0;
    }

    const totalSeconds = Math.floor(remainingMs / 1000);
    const days = Math.floor(totalSeconds / 86400);
    const hours = Math.floor((totalSeconds % 86400) / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const daysCeiling = remainingMs > 0 ? Math.ceil(remainingMs / 86400000) : 0;

    let percentLeft = 0;
    if (!expired && remainingMs > 0) {
      if (totalDays && totalDays > 0) {
        percentLeft = Math.min(100, Math.max(2, Math.round((remainingMs / (totalDays * 86400000)) * 100)));
      } else {
        percentLeft = 100;
      }
    }

    return {
      expired,
      expiresMs,
      startedMs,
      totalDays,
      remainingMs,
      days,
      hours,
      minutes,
      seconds,
      daysCeiling,
      percentLeft
    };
  }

  function secureModule() {
    try {
      return root.YS_Secure || null;
    } catch (_) {
      return null;
    }
  }

  async function readStoredState() {
    if (!hasChromeStorage()) return buildState();
    try {
      const res = await chrome.storage.local.get(STORAGE_KEY);
      const raw = res && res[STORAGE_KEY];
      if (!raw || typeof raw !== 'object') return buildState();
      const state = buildState(raw);

      // Password is stored encrypted as `passwordEnc` (never plaintext).
      if (!state.password && raw.passwordEnc) {
        const secure = secureModule();
        if (secure && secure.decryptString) {
          try {
            const decrypted = await secure.decryptString(raw.passwordEnc);
            if (decrypted) state.password = decrypted;
          } catch (_) {
            // leave password empty; fail-closed
          }
        }
      }

      // One-time migration of legacy plaintext sessions.
      if (raw.password && !raw.passwordEnc) {
        writeStoredState(state);
      }

      return state;
    } catch (_) {
      return buildState({ message: 'Unable to read subscription state. Please reload.' });
    }
  }

  async function writeStoredState(state) {
    const normalized = buildState(state);
    if (!hasChromeStorage()) return normalized;
    try {
      const toStore = { ...normalized };
      const secure = secureModule();
      if (normalized.password && secure && secure.isAvailable && secure.isAvailable()) {
        // Fail-closed: never persist the plaintext password when encryption is available.
        toStore.password = '';
        const encrypted = await secure.encryptString(normalized.password);
        if (encrypted) toStore.passwordEnc = encrypted;
      }
      await chrome.storage.local.set({ [STORAGE_KEY]: toStore });
    } catch (_) {
      // Ignore storage write errors on invalidated context
    }
    return normalized;
  }

  async function clearStoredState() {
    if (!hasChromeStorage()) return;
    try {
      await chrome.storage.local.remove(STORAGE_KEY);
    } catch (_) {
      // ignore
    }
  }

  /**
   * Verifies a username/password pair against the subscription API.
   * Fail-closed: returns active=false on empty input, rejection, or network error.
   *
   * @param {string} username
   * @param {string} password
   * @param {{ directFetch?: boolean }} [options]
   * @returns {Promise<Object>} subscription state
   */
  async function verifyCredentials(username, password, options = {}) {
    const trimmedUser = String(username || '').trim();
    const rawPassword = String(password || '');

    if (!trimmedUser || !rawPassword) {
      return buildState({
        username: trimmedUser,
        active: false,
        message: 'Please enter both Username and Password.',
        lastVerifiedAt: Date.now()
      });
    }

    // Route through the background worker from every non-worker context
    // (dashboard/popup pages and content scripts). The remote API does not
    // send CORS headers, so a direct fetch from these contexts is blocked;
    // the service worker uses host_permissions to bypass CORS.
    if (!options.directFetch && canRelayToBackground()) {
      try {
        const relayed = await chrome.runtime.sendMessage({
          type: VERIFY_MESSAGE_TYPE,
          username: trimmedUser,
          password: rawPassword
        });
        if (relayed && typeof relayed === 'object' && 'active' in relayed) {
          return buildState(relayed);
        }
      } catch (_) {
        // fall through to fail-closed network error
      }
      return buildState({
        username: trimmedUser,
        active: false,
        message: 'Subscription service unavailable. Please retry or reload the extension.',
        lastVerifiedAt: Date.now(),
        networkError: true
      });
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;

    try {
      const response = await fetch(VERIFY_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: trimmedUser, password: rawPassword }),
        signal: controller ? controller.signal : undefined
      });

      const result = await response.json().catch(() => ({}));
      const now = Date.now();
      const subObj = (result && typeof result.subscription === 'object' && result.subscription) || {};
      const userObj = (result && typeof result.user === 'object' && result.user) || {};

      const plan =
        (result && (result.plan || result.planName || result.tier || result.packageName || result.planTitle)) ||
        subObj.plan ||
        subObj.planName ||
        subObj.name ||
        userObj.plan ||
        '';
      const expiresAt =
        (result && (result.expiresAt || result.expiryDate || result.validUntil || result.endDate || result.planEndDate)) ||
        subObj.expiresAt ||
        subObj.expiryDate ||
        subObj.validUntil ||
        subObj.endDate ||
        userObj.expiresAt ||
        userObj.expiryDate ||
        '';
      const startedAt =
        (result && (result.startedAt || result.startDate || result.subscribedAt || result.validFrom || result.activatedAt || result.planStartDate || result.createdAt)) ||
        subObj.startedAt ||
        subObj.startDate ||
        subObj.validFrom ||
        subObj.createdAt ||
        userObj.startedAt ||
        userObj.startDate ||
        '';
      const durationDays =
        result?.durationDays ??
        result?.planDays ??
        result?.totalDays ??
        result?.validityDays ??
        result?.days ??
        subObj.durationDays ??
        subObj.planDays ??
        subObj.totalDays ??
        subObj.validityDays ??
        subObj.days ??
        null;
      const daysRemaining =
        result?.daysRemaining ??
        result?.remainingDays ??
        result?.daysLeft ??
        subObj.daysRemaining ??
        subObj.remainingDays ??
        subObj.daysLeft ??
        null;

      if (response.ok && result && result.active === true) {
        const verified = buildState({
          username: trimmedUser,
          password: rawPassword,
          authenticated: true,
          active: true,
          expired: false,
          message: result.message || 'Subscription active.',
          plan,
          startedAt,
          expiresAt,
          durationDays,
          daysRemaining,
          lastVerifiedAt: now
        });
        if (isExpiredByTimestamp(verified)) {
          return buildState({
            ...verified,
            authenticated: true,
            active: false,
            expired: true,
            daysRemaining: 0,
            message: DEFAULT_EXPIRED_MESSAGE
          });
        }
        return verified;
      }

      const msgLower = String((result && result.message) || '').toLowerCase();
      const codeLower = String(
        (result && (result.code || result.errorCode || result.reason || result.status)) || ''
      ).toLowerCase();
      const invalidCredsRe =
        /invalid\s*(username|user|password|credentials|login)|wrong\s*password|incorrect\s*(username|password|credentials)|user\s*not\s*found|account\s*not\s*found|bad\s*credentials/;
      const isInvalidCreds =
        result?.invalidCredentials === true ||
        result?.authenticated === false ||
        invalidCredsRe.test(msgLower) ||
        ['invalid_credentials', 'wrong_password', 'user_not_found', 'bad_credentials'].includes(codeLower);

      const expiredOrInactiveRe =
        /expir|renew|deactivat|suspend|subscription\s*(is\s*)?(inactive|ended|over|disabled)|plan\s*(is\s*)?(inactive|ended|over|expired)|no\s*active\s*(subscription|plan)|account\s*(is\s*)?(inactive|disabled|deactivated)/;
      const isExpiredOrInactiveUser =
        !isInvalidCreds &&
        (result?.authenticated === true ||
          result?.validCredentials === true ||
          result?.credentialsValid === true ||
          result?.expired === true ||
          result?.isExpired === true ||
          Boolean(plan || expiresAt) ||
          response.status === 403 ||
          expiredOrInactiveRe.test(msgLower) ||
          ['expired', 'plan_expired', 'subscription_expired', 'inactive', 'deactivated', 'suspended'].includes(codeLower));

      return buildState({
        username: trimmedUser,
        password: isExpiredOrInactiveUser ? rawPassword : '',
        authenticated: isExpiredOrInactiveUser,
        active: false,
        expired: isExpiredOrInactiveUser,
        message:
          (result && result.message) ||
          (isExpiredOrInactiveUser
            ? DEFAULT_EXPIRED_MESSAGE
            : `Invalid credentials or inactive subscription (HTTP ${response.status}).`),
        plan,
        startedAt,
        expiresAt,
        durationDays,
        daysRemaining: isExpiredOrInactiveUser ? 0 : daysRemaining,
        lastVerifiedAt: now
      });
    } catch (error) {
      const isTimeout = error && error.name === 'AbortError';
      return buildState({
        username: trimmedUser,
        authenticated: false,
        active: false,
        expired: false,
        message: isTimeout
          ? 'Subscription verification timed out. Check your internet connection.'
          : 'Could not reach subscription server. Check your internet connection.',
        lastVerifiedAt: Date.now(),
        networkError: true
      });
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
  }

  /**
   * Verifies credentials and persists the resulting session.
   * On success (or valid user with expired plan) stores username + encrypted
   * password so the session can be re-checked for renewal.
   * On rejected credentials stores a locked state and clears password.
   *
   * @param {string} username
   * @param {string} password
   * @returns {Promise<Object>}
   */
  async function loginWithCredentials(username, password) {
    const verified = await verifyCredentials(username, password);
    if (verified.active === true || verified.authenticated === true) {
      return writeStoredState(verified);
    }
    // Locked: do not keep the password for a rejected login.
    return writeStoredState({
      username: verified.username,
      password: '',
      authenticated: false,
      active: false,
      expired: false,
      message: verified.message,
      plan: verified.plan,
      startedAt: verified.startedAt,
      expiresAt: verified.expiresAt,
      durationDays: verified.durationDays,
      daysRemaining: verified.daysRemaining,
      lastVerifiedAt: verified.lastVerifiedAt,
      networkError: verified.networkError
    });
  }

  /**
   * Re-verifies the stored credentials against the API.
   * - If active === true: unlocks and updates plan metadata.
   * - If expired / deactivated: keeps dashboard accessible in read-only expired
   *   mode (`authenticated: true, active: false, expired: true`) and retains
   *   encrypted credentials so automatic renewal detection still works.
   * - If credentials are explicitly rejected (e.g. password changed / deleted):
   *   locks out completely (`authenticated: false`).
   * - On transient network error: preserves the existing session.
   *
   * @returns {Promise<Object>}
   */
  async function reverifySession() {
    const stored = await readStoredState();
    if (!stored.username || !stored.password) {
      if (stored.active) {
        return writeStoredState(
          buildState({
            username: stored.username,
            authenticated: stored.authenticated === true,
            active: false,
            expired: stored.authenticated === true,
            plan: stored.plan,
            startedAt: stored.startedAt,
            expiresAt: stored.expiresAt,
            durationDays: stored.durationDays,
            message: stored.authenticated ? DEFAULT_EXPIRED_MESSAGE : DEFAULT_LOCKED_MESSAGE
          })
        );
      }
      return stored;
    }

    const fresh = await verifyCredentials(stored.username, stored.password);
    if (fresh.active === true) {
      return writeStoredState(fresh);
    }
    if (fresh.networkError === true && (stored.active === true || stored.authenticated === true)) {
      // Keep the last known session; recheck again later.
      return stored;
    }

    // If server explicitly rejected credentials (not merely expired/inactive), lock out completely.
    const msgLower = String(fresh.message || '').toLowerCase();
    const explicitCredReject =
      fresh.authenticated === false &&
      /invalid\s*(username|user|password|credentials|login)|wrong\s*password|incorrect\s*(username|password|credentials)|user\s*not\s*found|account\s*not\s*found/.test(
        msgLower
      );

    if (explicitCredReject) {
      return writeStoredState({
        username: stored.username,
        password: '',
        authenticated: false,
        active: false,
        expired: false,
        message: fresh.message || DEFAULT_LOCKED_MESSAGE,
        plan: '',
        startedAt: '',
        expiresAt: '',
        durationDays: null,
        daysRemaining: null,
        lastVerifiedAt: fresh.lastVerifiedAt,
        networkError: fresh.networkError
      });
    }

    // Expired or deactivated on server while already signed in -> keep dashboard open in deactivated/expired mode
    return writeStoredState({
      username: stored.username,
      password: stored.password,
      authenticated: true,
      active: false,
      expired: true,
      message: fresh.message || DEFAULT_EXPIRED_MESSAGE,
      plan: fresh.plan || stored.plan,
      startedAt: fresh.startedAt || stored.startedAt,
      expiresAt: fresh.expiresAt || stored.expiresAt,
      durationDays: fresh.durationDays ?? stored.durationDays,
      daysRemaining: 0,
      lastVerifiedAt: fresh.lastVerifiedAt,
      networkError: fresh.networkError
    });
  }

  /**
   * Returns the current subscription state, performing a periodic re-verify
   * when due (or when forceRefresh is true).
   *
   * @param {{ forceRefresh?: boolean, skipRecheck?: boolean }} [options]
   * @returns {Promise<Object>}
   */
  async function getSubscriptionState(options = {}) {
    const stored = await readStoredState();

    if (!stored.username) {
      if (stored.active || stored.authenticated) {
        return writeStoredState(buildState({ authenticated: false, active: false, message: DEFAULT_LOCKED_MESSAGE }));
      }
      return stored;
    }

    if (stored.active && isExpiredByTimestamp(stored)) {
      return writeStoredState({
        ...stored,
        authenticated: true,
        active: false,
        expired: true,
        daysRemaining: 0,
        message: DEFAULT_EXPIRED_MESSAGE
      });
    }

    if (options.skipRecheck) return stored;

    const ageMs = Date.now() - (stored.lastVerifiedAt || 0);
    const dueForRecheck =
      options.forceRefresh === true ||
      !stored.lastVerifiedAt ||
      ageMs >= RECHECK_INTERVAL_MS;

    if (!dueForRecheck) return stored;

    if (inflightReverifyPromise) return inflightReverifyPromise;

    inflightReverifyPromise = (async () => {
      try {
        return await reverifySession();
      } finally {
        inflightReverifyPromise = null;
      }
    })();

    return inflightReverifyPromise;
  }

  /**
   * Clean logout: clears stored credentials and locks the app.
   * @returns {Promise<Object>}
   */
  async function logoutSession() {
    await clearStoredState();
    return buildState({
      authenticated: false,
      active: false,
      expired: false,
      message: 'Logged out. Please log in to unlock TATKAL SAFARI.'
    });
  }

  /**
   * Fast boolean guard for feature access.
   * @param {{ forceRefresh?: boolean, skipRecheck?: boolean }} [options]
   * @returns {Promise<boolean>}
   */
  async function isSubscriptionActive(options = {}) {
    const state = await getSubscriptionState(options);
    return state.active === true;
  }

  /**
   * Guard helper that resolves to the active state or throws with the message.
   * @param {{ forceRefresh?: boolean, skipRecheck?: boolean }} [options]
   * @returns {Promise<Object>}
   */
  async function assertSubscriptionActive(options = {}) {
    const state = await getSubscriptionState(options);
    if (state.active !== true) {
      const err = new Error(state.message || DEFAULT_LOCKED_MESSAGE);
      err.subscriptionState = state;
      throw err;
    }
    return state;
  }

  root.YS_Subscription = {
    VERIFY_ENDPOINT,
    STORAGE_KEY,
    RECHECK_INTERVAL_MS,
    VERIFY_MESSAGE_TYPE,
    ALARM_NAME,
    SUPPORT_CONTACT,
    DEFAULT_LOCKED_MESSAGE,
    DEFAULT_EXPIRED_MESSAGE,
    parseTimestampMs,
    getPlanMetrics,
    verifyCredentials,
    loginWithCredentials,
    reverifySession,
    getSubscriptionState,
    logoutSession,
    isSubscriptionActive,
    assertSubscriptionActive
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
