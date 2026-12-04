/**
 * MPOnline TATKAL SAFARI - Background Service Worker
 *
 * Handles communication between popup and content script
 * Manages extension lifecycle events
 */

// ============================================
// Auth module
// ============================================
try {
  importScripts('secure-store.js');
  importScripts('subscription.js');
} catch (error) {
  console.warn('[TATKAL SAFARI Background] Could not load subscription module:', error);
}

// ============================================
// Constants
// ============================================
const MESSAGE_TYPES = {
  RUN_AUTOFILL: 'RUN_AUTOFILL',
  GET_CAPTCHA_INFO: 'GET_CAPTCHA_INFO',
  FILL_CAPTCHA_ANSWER: 'FILL_CAPTCHA_ANSWER',
  GET_STORED_DATA: 'GET_STORED_DATA',
  SAVE_DATA: 'SAVE_DATA',
  CLEAR_DATA: 'CLEAR_DATA'
};

const STORAGE_KEY = 'autofillData';
const EXTENSION_ENABLED_KEY = 'ysfillxExtensionEnabled';
const DEFAULT_API_BASE_URL = 'http://localhost:8765';
let cachedEnvApiBaseUrl = null;
let cachedEnvApiBaseUrlSource = 'default';

// Toolbar icons: the ON variant has a small green dot baked in (badge dots are too big)
const ACTION_ICONS_OFF = {
  '16': 'icons/favicon-16x16.png',
  '32': 'icons/favicon-32x32.png'
};
const ACTION_ICONS_ON = {
  '16': 'icons/action-on-16.png',
  '32': 'icons/action-on-32.png'
};

/**
 * Syncs the toolbar icon badge with auth + master switch state.
 *   - Not logged in        -> no badge at all
 *   - Logged in + OFF      -> no badge
 *   - Logged in + ON       -> simple green "online" dot (no ON/OFF text)
 */
async function updateActionBadge() {
  try {
    let subscribed = false;
    try {
      const state = await self.YS_Subscription.getSubscriptionState({ skipRecheck: true });
      subscribed = state && state.active === true;
    } catch {
      subscribed = false;
    }
    if (!subscribed) {
      await chrome.action.setBadgeText({ text: '' });
      await chrome.action.setIcon({ path: ACTION_ICONS_OFF });
      return;
    }
    const res = await chrome.storage.local.get(EXTENSION_ENABLED_KEY);
    const enabled = res[EXTENSION_ENABLED_KEY] === true;
    if (!enabled) {
      await chrome.action.setBadgeText({ text: '' });
      await chrome.action.setIcon({ path: ACTION_ICONS_OFF });
      return;
    }
    // No badge pill (it cannot be made small enough) - the ON icon already has a tiny green dot
    await chrome.action.setBadgeText({ text: '' });
    await chrome.action.setIcon({ path: ACTION_ICONS_ON });
  } catch (e) {
    // Ignore badge errors if action API unavailable
  }
}

// ============================================
// Utility Functions
// ============================================

/**
 * Logs messages with consistent prefix
 */
function log(...args) {
  console.log('[YS FillX Background]', ...args);
}

/**
 * Sends a message to the active content script, injecting it if needed
 * @param {Object} message - Message to send
 * @returns {Promise<Object>} Response from content script
 */
async function sendToContentScript(message, options = {}) {
  try {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    let tab = activeTab;

    const isPortalTab = (t) => t && t.id && t.url && (
      t.url.startsWith('https://forest.mponline.gov.in/') ||
      t.url.startsWith('https://mponline.gov.in/') ||
      t.url.startsWith('https://www.mponline.gov.in/')
    );

    if (!isPortalTab(tab) && options.allowAnyForestTab) {
      const forestTabs = await chrome.tabs.query({
        url: [
          'https://forest.mponline.gov.in/*',
          'https://mponline.gov.in/*',
          'https://www.mponline.gov.in/*'
        ]
      });
      if (forestTabs.length > 0) {
        tab = forestTabs.find((t) => t.url.includes('LoginUserProfilePage.aspx')) || forestTabs[0];
      }
    }

    if (!tab || !tab.id) {
      throw new Error('No active tab found');
    }

    // Check if the tab matches our host permission
    if (!isPortalTab(tab)) {
      throw new Error('No open mponline.gov.in tab found');
    }

    // Try sending message directly first
    try {
      const response = await chrome.tabs.sendMessage(tab.id, message);
      return response;
    } catch (sendError) {
      // If content script not loaded, try to inject it
      if (sendError.message.includes('Receiving end does not exist')) {
        log('Content script not loaded, attempting to inject...');
        await injectContentScript(tab.id);
        // Wait a bit for injection to complete
        await new Promise(resolve => setTimeout(resolve, 500));
        // Retry sending
        const response = await chrome.tabs.sendMessage(tab.id, message);
        return response;
      }
      throw sendError;
    }
  } catch (error) {
    log('Error sending to content script:', error);
    throw error;
  }
}

/**
 * Injects content script into a tab
 * @param {number} tabId - Tab ID
 */
async function injectContentScript(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['secure-store.js', 'subscription.js', 'content.js']
    });
    log('Content script injected successfully');
  } catch (error) {
    log('Failed to inject content script:', error);
    throw error;
  }
}

// ============================================
// Message Handlers
// ============================================

/**
 * Reads API_BASE_URL from the extension's bundled .env file.
 * The service worker can fetch its own extension resources directly, so the
 * .env file does not need to be web-accessible to page origins.
 * @returns {Promise<string>} normalized base URL
 */
async function readEnvApiBaseUrl() {
  if (cachedEnvApiBaseUrl) return cachedEnvApiBaseUrl;
  try {
    const envUrl = chrome.runtime.getURL('.env');
    const res = await fetch(envUrl, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const match = text.match(/^\s*API_BASE_URL\s*=\s*(.+?)\s*$/m);
    if (match) {
      const value = match[1].replace(/^["']|["']$/g, '').trim().replace(/\/+$/, '');
      if (value) {
        cachedEnvApiBaseUrl = value;
        cachedEnvApiBaseUrlSource = '.env';
        log('[API] API_BASE_URL loaded from bundled .env:', value);
        return value;
      }
    }
    log('[API] .env found but API_BASE_URL key missing; using default.');
  } catch (err) {
    log('[API] Could not read bundled .env:', err && (err.message || String(err)));
  }
  log('[API] API_BASE_URL fallback default:', DEFAULT_API_BASE_URL);
  return DEFAULT_API_BASE_URL;
}

/**
 * Handles messages from popup or content script
 * @param {Object} message - Message object
 * @param {Object} sender - Sender info
 * @param {Function} sendResponse - Response callback
 */
async function handleMessage(message, sender, sendResponse) {
  log('Received message:', message.type);

  try {
    // Resolve the Python server base URL from the bundled .env file.
    // Runs before the subscription gate so it is always available.
    if (message && message.type === 'GET_API_BASE_URL') {
      const apiBaseUrl = await readEnvApiBaseUrl();
      sendResponse({ success: true, apiBaseUrl, source: cachedEnvApiBaseUrlSource });
      return true;
    }

    // Subscription API relay for content scripts (avoids page-origin CORS).
    // This must run before the subscription gate (no session needed to verify).
    if (message && message.type === self.YS_Subscription?.VERIFY_MESSAGE_TYPE) {
      const result = await self.YS_Subscription.verifyCredentials(
        message.username,
        message.password
      );
      sendResponse(result);
      return true;
    }

    // Enforce an active subscription before allowing any extension action
    if (self.YS_Subscription) {
      const state = await self.YS_Subscription.getSubscriptionState({ skipRecheck: true });
      if (!state || state.active !== true) {
        log('Blocked inactive-subscription message:', message.type);
        sendResponse({
          success: false,
          authRequired: true,
          error: state?.message || 'Active subscription required. Please log in to YS FillX.'
        });
        return true;
      }
    }

    switch (message.type) {
      case MESSAGE_TYPES.RUN_AUTOFILL: {
        const enabledRes = await chrome.storage.local.get(EXTENSION_ENABLED_KEY);
        if (enabledRes[EXTENSION_ENABLED_KEY] !== true) {
          log('Blocked RUN_AUTOFILL: extension master switch is OFF');
          sendResponse({
            success: false,
            disabled: true,
            error: 'Extension is OFF. Turn ON the top switch in the popup.'
          });
          break;
        }
        // Forward RUN_AUTOFILL to content script
        const response = await sendToContentScript({ type: MESSAGE_TYPES.RUN_AUTOFILL });
        sendResponse(response || { success: true });
        break;
      }

      case MESSAGE_TYPES.GET_CAPTCHA_INFO:
        sendResponse(
          await sendToContentScript(
            { type: MESSAGE_TYPES.GET_CAPTCHA_INFO },
            { allowAnyForestTab: true }
          )
        );
        break;

      case MESSAGE_TYPES.FILL_CAPTCHA_ANSWER:
        sendResponse(
          await sendToContentScript(
            { type: MESSAGE_TYPES.FILL_CAPTCHA_ANSWER, answer: message.answer },
            { allowAnyForestTab: true }
          )
        );
        break;

      case MESSAGE_TYPES.GET_STORED_DATA:
        // Retrieve stored data from chrome.storage.local
        const data = await chrome.storage.local.get(STORAGE_KEY);
        sendResponse({ success: true, data: data[STORAGE_KEY] || {} });
        break;

      case MESSAGE_TYPES.SAVE_DATA:
        // Save data to chrome.storage.local
        await chrome.storage.local.set({ [STORAGE_KEY]: message.data });
        log('Data saved:', message.data);
        sendResponse({ success: true });
        break;

      case MESSAGE_TYPES.CLEAR_DATA:
        // Clear stored data
        await chrome.storage.local.remove(STORAGE_KEY);
        log('Data cleared');
        sendResponse({ success: true });
        break;

      default:
        log('Unknown message type:', message.type);
        sendResponse({ success: false, error: 'Unknown message type' });
    }
  } catch (error) {
    log('Message handler error:', error);
    sendResponse({ success: false, error: error.message });
  }

  // Return true to indicate async response
  return true;
}

// Any profile created by the old "Test Safari Profile" seeder must never come
// back once the user deletes it. These ids/markers identify seeded dummy data.
const TEST_PROFILE_IDS = ['test_safari_profile', 'test_safari_profile_v2'];

/**
 * Returns true when a stored profile is leftover dummy/test data.
 * @param {string} id - Profile id
 * @param {Object} profile - Profile object
 */
function isTestProfile(id, profile) {
  if (profile && profile.isTestProfile === true) return true;
  if (typeof id !== 'string') return false;
  if (TEST_PROFILE_IDS.includes(id)) return true;
  return id.startsWith('test_safari_profile');
}

/**
 * Permanently removes any seeded dummy/test profiles from storage.
 * Safe to call repeatedly and persists the cleaned result.
 * @returns {Promise<boolean>} True when something was removed
 */
async function purgeTestProfiles() {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  const stored = res[STORAGE_KEY];
  if (!stored || !stored.profiles) return false;

  let removed = false;
  Object.keys(stored.profiles).forEach((id) => {
    if (isTestProfile(id, stored.profiles[id])) {
      delete stored.profiles[id];
      removed = true;
    }
  });

  if (!removed) return false;

  if (stored.activeProfileId && !stored.profiles[stored.activeProfileId]) {
    stored.activeProfileId = null;
  }
  await chrome.storage.local.set({ [STORAGE_KEY]: stored });
  log('Permanently removed dummy test profile(s)');
  return true;
}

/**
 * Creates (or refreshes) the periodic subscription re-verification alarm.
 */
function getAlarmByName(name) {
  return new Promise((resolve) => {
    try {
      chrome.alarms.get(name, (alarm) => resolve(alarm || null));
    } catch (_) {
      resolve(null);
    }
  });
}

async function ensureReverifyAlarm() {
  try {
    if (!chrome.alarms) return;
    const name = self.YS_Subscription?.ALARM_NAME || 'ysfillxSubscriptionReverify';
    // Never reset an existing alarm on every worker wake, otherwise the
    // 12-minute period would keep restarting and never fire.
    const existing = await getAlarmByName(name);
    if (existing) return;
    chrome.alarms.create(name, { delayInMinutes: 1, periodInMinutes: 12 });
    log('Subscription re-verification alarm scheduled (every 12 min)');
  } catch (error) {
    log('Could not schedule subscription alarm:', error);
  }
}

const EXPIRY_ALARM_NAME = 'ysfillxSubscriptionExpiryCheck';

async function ensureExpiryAlarm(state) {
  try {
    if (!chrome.alarms || !self.YS_Subscription || !self.YS_Subscription.parseTimestampMs) return;
    if (!state || state.active !== true || !state.expiresAt) {
      chrome.alarms.clear(EXPIRY_ALARM_NAME);
      return;
    }
    const expiresMs = self.YS_Subscription.parseTimestampMs(state.expiresAt);
    if (!expiresMs || expiresMs <= Date.now()) {
      chrome.alarms.clear(EXPIRY_ALARM_NAME);
      return;
    }
    chrome.alarms.create(EXPIRY_ALARM_NAME, { when: Math.max(Date.now() + 60000, expiresMs + 1000) });
  } catch (error) {
    log('Could not schedule expiry alarm:', error);
  }
}

async function disableExtensionPowerIfInactive(state) {
  if (state && state.active === true) return;
  try {
    const res = await chrome.storage.local.get(EXTENSION_ENABLED_KEY);
    if (res[EXTENSION_ENABLED_KEY] === true) {
      await chrome.storage.local.set({ [EXTENSION_ENABLED_KEY]: false });
    }
  } catch (_) {
    // ignore
  }
}

/**
 * Re-verifies the stored subscription session and syncs the toolbar badge.
 */
async function runSubscriptionReverify() {
  try {
    if (!self.YS_Subscription) return;
    // Trigger immediate local timestamp expiry check before network reverify
    const localState = await self.YS_Subscription.getSubscriptionState({ skipRecheck: true });
    if (localState && localState.active !== true) {
      await disableExtensionPowerIfInactive(localState);
    }
    const state = await self.YS_Subscription.reverifySession();
    log('Subscription re-verified. active =', state && state.active);
    await ensureExpiryAlarm(state);
    await disableExtensionPowerIfInactive(state);
  } catch (error) {
    log('Subscription re-verification failed:', error);
  } finally {
    updateActionBadge();
  }
}

/**
 * Handles extension installation/update
 * @param {Object} details - Install details
 */
async function handleInstalled(details) {
  log('Extension installed/updated:', details.reason);

  const res = await chrome.storage.local.get(STORAGE_KEY);
  const stored = res[STORAGE_KEY];
  if (!stored || !stored.profiles) {
    await chrome.storage.local.set({ [STORAGE_KEY]: { profiles: {}, activeProfileId: null } });
    log('Default storage initialized');
  } else {
    await purgeTestProfiles();
  }

  await ensureReverifyAlarm();
  await runSubscriptionReverify();
}

/**
 * Handles tab updates - re-inject content script if needed
 * @param {number} tabId - Tab ID
 * @param {Object} changeInfo - Change info
 * @param {Object} tab - Tab object
 */
async function handleTabUpdated(tabId, changeInfo, tab) {
  if (
    changeInfo.status === 'complete' &&
    (tab.url?.startsWith('https://forest.mponline.gov.in/') ||
     tab.url?.startsWith('https://mponline.gov.in/') ||
     tab.url?.startsWith('https://www.mponline.gov.in/'))
  ) {
    log('Tab updated on target domain:', tab.url);
    // Content script runs at document_idle, so it should auto-inject
    // This is just for logging/debugging
  }
}

// ============================================
// Event Listeners
// ============================================

// Listen for messages from popup/content script.
// The listener must return true synchronously so Chrome keeps the message
// channel open for the async sendResponse() calls inside handleMessage().
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender, sendResponse);
  return true;
});

// Handle extension install/update
chrome.runtime.onInstalled.addListener(handleInstalled);

// Monitor tab updates on target domain
chrome.tabs.onUpdated.addListener(handleTabUpdated);

// Handle extension startup
chrome.runtime.onStartup.addListener(() => {
  log('Extension started');
  ensureReverifyAlarm();
  runSubscriptionReverify();
  purgeTestProfiles().catch((error) => log('Test profile purge failed on startup:', error));
});

// Periodic subscription re-verification (revokes access when deactivated on server)
if (chrome.alarms && chrome.alarms.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    const name = self.YS_Subscription?.ALARM_NAME || 'ysfillxSubscriptionReverify';
    if (alarm && (alarm.name === name || alarm.name === EXPIRY_ALARM_NAME)) {
      runSubscriptionReverify();
    }
  });
}

// Sync toolbar badge when master switch or subscription state changes
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  const subscriptionKey = self.YS_Subscription?.STORAGE_KEY;
  if (subscriptionKey && changes[subscriptionKey]) {
    const newState = changes[subscriptionKey].newValue;
    ensureExpiryAlarm(newState);
    disableExtensionPowerIfInactive(newState);
  }
  if (changes[EXTENSION_ENABLED_KEY] || (subscriptionKey && changes[subscriptionKey])) {
    updateActionBadge();
  }
});

// Handle service worker shutdown
chrome.runtime.onSuspend.addListener(() => {
  log('Service worker suspending');
});

// Purge any stale seeded dummy profiles & sync toolbar badge whenever the worker wakes up
updateActionBadge();
ensureReverifyAlarm();
purgeTestProfiles().catch((error) => log('Test profile purge failed on init:', error));

log('Background service worker initialized');