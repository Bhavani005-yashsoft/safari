/**
 * TATKAL SAFARI - Shared Authentication Module
 *
 * Supports:
 *  1. Remote Cloudflare Worker auth (set AUTH_CONFIG.workerUrl after deploying auth-worker/worker.js)
 *  2. Local PBKDF2-SHA256 salted hash fallback when workerUrl is empty (no plain-text password stored)
 *
 * Session persists in chrome.storage.local until explicit Logout.
 */
(function (root) {
  'use strict';

  const AUTH_CONFIG = {
    // Paste your deployed Cloudflare Worker URL here (e.g. 'https://ysfillx-auth.yourname.workers.dev')
    // Leave empty '' to use local PBKDF2-SHA256 verification.
    workerUrl: '',
    sessionKey: 'ysfillxAuthSession',
    lockoutKey: 'ysfillxAuthLockout',
    // SHA-256 hash of allowed email (no plain-text email stored)
    allowedEmailHash: '7932b2e116b076a54f452848eaabd5857f61bd957fe8a218faf216f24c9885bb',
    salt: 'ysfillx-safari-auth-v1',
    iterations: 100000,
    // PBKDF2-SHA256 salted password hash (no plain-text password stored)
    passwordHash: '09ae5c121be512964545c2f23ff3ecbb3faa7093bee860d328916117dce38416',
    maxFailedAttempts: 5,
    lockoutDurationMs: 30000
  };

  async function sha256Hex(text) {
    const enc = new TextEncoder();
    const digest = await crypto.subtle.digest('SHA-256', enc.encode(text));
    return toHex(digest);
  }

  function toHex(buffer) {
    return Array.from(new Uint8Array(buffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  function constantTimeEqual(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
      return false;
    }
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
  }

  async function derivePasswordHash(password) {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(password),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: enc.encode(AUTH_CONFIG.salt),
        iterations: AUTH_CONFIG.iterations,
        hash: 'SHA-256'
      },
      keyMaterial,
      256
    );
    return toHex(derivedBits);
  }

  function generateLocalToken() {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    return toHex(bytes.buffer);
  }

  async function getLockoutState() {
    const res = await chrome.storage.local.get(AUTH_CONFIG.lockoutKey);
    return res[AUTH_CONFIG.lockoutKey] || { attempts: 0, lockedUntil: 0 };
  }

  async function recordFailedAttempt() {
    const state = await getLockoutState();
    const attempts = (state.attempts || 0) + 1;
    const lockedUntil =
      attempts >= AUTH_CONFIG.maxFailedAttempts
        ? Date.now() + AUTH_CONFIG.lockoutDurationMs
        : 0;
    await chrome.storage.local.set({
      [AUTH_CONFIG.lockoutKey]: { attempts, lockedUntil }
    });
    return { attempts, lockedUntil };
  }

  async function clearLockout() {
    await chrome.storage.local.remove(AUTH_CONFIG.lockoutKey);
  }

  async function getSession() {
    try {
      const res = await chrome.storage.local.get(AUTH_CONFIG.sessionKey);
      const session = res[AUTH_CONFIG.sessionKey];
      if (!session || session.authenticated !== true || !session.token || !session.email) {
        return null;
      }
      return session;
    } catch {
      return null;
    }
  }

  async function isAuthenticated() {
    const session = await getSession();
    if (
      !session ||
      session.authenticated !== true ||
      typeof session.token !== 'string' ||
      session.token.length < 16
    ) {
      return false;
    }
    if (session.mode === 'worker') return true;
    const emailHash = await sha256Hex(String(session.email || '').trim().toLowerCase());
    return constantTimeEqual(emailHash, AUTH_CONFIG.allowedEmailHash);
  }

  async function login(email, password) {
    const normalizedEmail = String(email || '').trim().toLowerCase();
    const rawPassword = String(password || '');

    if (!normalizedEmail || !rawPassword) {
      return { success: false, error: 'Please enter both Email ID and Password.' };
    }

    const lockout = await getLockoutState();
    if (lockout.lockedUntil && Date.now() < lockout.lockedUntil) {
      const secs = Math.ceil((lockout.lockedUntil - Date.now()) / 1000);
      return {
        success: false,
        error: `Too many failed attempts. Try again in ${secs}s.`
      };
    }

    // Mode 1: Remote Cloudflare Worker Auth (if configured)
    const workerUrl = (AUTH_CONFIG.workerUrl || '').trim().replace(/\/+$/, '');
    if (workerUrl) {
      try {
        const resp = await fetch(`${workerUrl}/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: normalizedEmail, password: rawPassword })
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok || !data.success || !data.token) {
          await recordFailedAttempt();
          return {
            success: false,
            error: data.error || 'Invalid Email ID or Password.'
          };
        }

        await clearLockout();
        const session = {
          authenticated: true,
          email: data.email || normalizedEmail,
          token: data.token,
          loginAt: new Date().toISOString(),
          mode: 'worker'
        };
        await chrome.storage.local.set({ [AUTH_CONFIG.sessionKey]: session });
        return { success: true, session };
      } catch (err) {
        return {
          success: false,
          error: 'Auth server unreachable. Check internet connection.'
        };
      }
    }

    // Mode 2: Local PBKDF2-SHA256 verification
    const emailHash = await sha256Hex(normalizedEmail);
    const emailMatches = constantTimeEqual(emailHash, AUTH_CONFIG.allowedEmailHash);
    const derived = await derivePasswordHash(rawPassword);
    const passMatches = constantTimeEqual(derived, AUTH_CONFIG.passwordHash);

    if (!emailMatches || !passMatches) {
      const state = await recordFailedAttempt();
      const remaining = Math.max(0, AUTH_CONFIG.maxFailedAttempts - state.attempts);
      return {
        success: false,
        error:
          remaining > 0
            ? `Invalid Email ID or Password (${remaining} attempt${remaining === 1 ? '' : 's'} left).`
            : `Too many failed attempts. Locked for ${AUTH_CONFIG.lockoutDurationMs / 1000}s.`
      };
    }

    await clearLockout();
    const session = {
      authenticated: true,
      email: normalizedEmail,
      token: generateLocalToken(),
      loginAt: new Date().toISOString(),
      mode: 'local'
    };
    await chrome.storage.local.set({ [AUTH_CONFIG.sessionKey]: session });
    return { success: true, session };
  }

  async function logout() {
    await chrome.storage.local.remove(AUTH_CONFIG.sessionKey);
    return { success: true };
  }

  root.YSFillXAuth = {
    AUTH_CONFIG,
    getSession,
    isAuthenticated,
    login,
    logout
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
