/**
 * TATKAL SAFARI - Popup Script
 *
 * Handles the extension popup UI for quick profile switching and auto-fill triggering.
 * Reads profile data from chrome.storage.local (shared with dashboard).
 * Storage structure: { autofillData: { profiles: { [id]: profileObj }, activeProfileId: string | null } }
 */

// DOM Elements
const elements = {
  status: document.getElementById('status'),
  activeProfileCard: document.getElementById('active-profile-card'),
  activeProfileTitle: document.getElementById('active-profile-title'),
  activeProfileMeta: document.getElementById('active-profile-meta'),
  profileSwitcher: document.getElementById('profile-switcher'),
  switchProfileTrigger: document.getElementById('switch-profile-trigger'),
  switchTriggerTitle: document.getElementById('switch-trigger-title'),
  switchTriggerSub: document.getElementById('switch-trigger-sub'),
  btnRunAutofill: document.getElementById('btn-run-autofill'),
  btnOpenDashboard: document.getElementById('btn-open-dashboard'),
  brandLink: document.getElementById('brand-link'),
  homeBtn: document.getElementById('home-btn'),
  logoutBtn: document.getElementById('logout-btn'),
  loginView: document.getElementById('login-view'),
  popupLoginMessage: document.getElementById('popup-login-message'),
  appView: document.getElementById('app-view'),
  btnPopupLoginRedirect: document.getElementById('btn-popup-login-redirect'),
  toggleActiveProfile: document.getElementById('toggle-active-profile'),
  profileToggle: document.getElementById('profile-toggle'),
  btnExtPower: document.getElementById('btn-ext-power'),
  extPowerLabel: document.getElementById('ext-power-label'),
  extPausedBanner: document.getElementById('ext-paused-banner'),
  appAutomationSections: document.getElementById('app-automation-sections'),
  btnFetchCaptcha: document.getElementById('btn-fetch-captcha'),
  popupCaptchaImg: document.getElementById('popup-captcha-img'),
  popupCaptchaPlaceholder: document.getElementById('popup-captcha-placeholder'),
  popupCaptchaUrl: document.getElementById('popup-captcha-url'),
  popupCaptchaAnswer: document.getElementById('popup-captcha-answer'),
  btnFillCaptcha: document.getElementById('btn-fill-captcha'),
  popupExpiredCard: document.getElementById('popup-expired-card'),
  popupExpiredMeta: document.getElementById('popup-expired-meta'),
  btnPopupRefreshPlan: document.getElementById('btn-popup-refresh-plan'),
  popupPlanBar: document.getElementById('popup-plan-bar'),
  popupPlanLabel: document.getElementById('popup-plan-label'),
  popupPlanDays: document.getElementById('popup-plan-days'),
  planDaysChip: document.getElementById('plan-days-chip')
};

// State
let profiles = [];        // Array of { id, profileTitle, entryGate, tourists[], updatedAt, ... }
let activeProfileId = null;
let extensionEnabled = false;
let subscriptionActive = false;

// Storage keys (must match dashboard.js, background.js, and content.js)
const STORAGE_KEY = 'autofillData';
const EXTENSION_ENABLED_KEY = 'ysfillxExtensionEnabled';

/**
 * Show status message
 */
function showStatus(message, type = 'info') {
  elements.status.textContent = message;
  elements.status.className = `status visible ${type}`;

  // Auto-hide success/info messages after 3 seconds
  if (type === 'success' || type === 'info') {
    setTimeout(() => {
      elements.status.classList.remove('visible');
    }, 3000);
  }
}

/**
 * Format tourist count for display
 */
function formatTouristCount(profile) {
  const count = profile.tourists?.filter(t => t.name?.trim()).length || 0;
  return `${count} tourist${count !== 1 ? 's' : ''}`;
}

/**
 * Format date for display
 */
function formatDate(dateStr) {
  if (!dateStr) return '';
  try {
    const date = new Date(dateStr);
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return '';
  }
}

/**
 * Render the active profile card with checkbox toggle
 */
function renderActiveProfile() {
  const activeProfile = profiles.find(p => p.id === activeProfileId);

  if (!activeProfile) {
    elements.activeProfileCard.classList.add('empty');
    elements.activeProfileCard.classList.remove('has-profile');
    elements.activeProfileTitle.textContent = 'No active profile';
    elements.activeProfileMeta.innerHTML = '';
    elements.btnRunAutofill.disabled = true;
    // Uncheck the toggle, but keep it enabled if there is at least 1 profile to turn ON
    const hasProfiles = profiles.length > 0;
    elements.toggleActiveProfile.checked = false;
    elements.toggleActiveProfile.disabled = !hasProfiles;
    elements.profileToggle.style.opacity = hasProfiles ? '1' : '0.5';
    elements.profileToggle.style.pointerEvents = hasProfiles ? 'auto' : 'none';
    if (elements.switchTriggerTitle) {
      elements.switchTriggerTitle.textContent = hasProfiles ? 'Select a profile' : 'No profiles saved';
    }
    if (elements.switchTriggerSub) {
      elements.switchTriggerSub.textContent = hasProfiles ? 'Click to activate a profile' : 'Open Dashboard to create one';
    }
    return;
  }

  elements.activeProfileCard.classList.remove('empty');
  elements.activeProfileCard.classList.add('has-profile');
  elements.activeProfileTitle.textContent = activeProfile.profileTitle || 'Untitled Profile';
  elements.btnRunAutofill.disabled = !extensionEnabled;
  // Enable and check the toggle
  elements.toggleActiveProfile.checked = true;
  elements.toggleActiveProfile.disabled = false;
  elements.profileToggle.style.opacity = '1';
  elements.profileToggle.style.pointerEvents = 'auto';

  // Build meta info
  const metaParts = [];

  if (activeProfile.entryGate) {
    metaParts.push(`<span class="meta-item"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-4"/></svg>${activeProfile.entryGate}</span>`);
  }

  const touristCount = formatTouristCount(activeProfile);
  if (touristCount !== '0 tourists') {
    const formattedTourists = touristCount.replace('tourist', 'Tourist');
    metaParts.push(`<span class="meta-item"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>${formattedTourists}</span>`);
  }

  if (activeProfile.updatedAt) {
    metaParts.push(`<span class="meta-item"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>${formatDate(activeProfile.updatedAt)}</span>`);
  }

  elements.activeProfileMeta.innerHTML = metaParts.join('<span class="meta-sep">|</span>');

  // Switch card never repeats a profile name that is already listed in the menu
  const switchableCount = profiles.filter(p => p.id !== activeProfileId).length;
  if (elements.switchTriggerTitle) {
    elements.switchTriggerTitle.textContent = switchableCount > 0
      ? 'Choose a profile'
      : 'No other profiles';
  }
  if (elements.switchTriggerSub) {
    elements.switchTriggerSub.textContent = switchableCount > 0
      ? `${switchableCount} available profile${switchableCount === 1 ? '' : 's'}`
      : 'Create another profile in Dashboard';
  }
}

/**
 * Render the profile switcher list
 */
function renderProfileSwitcher() {
  elements.profileSwitcher.innerHTML = '';

  // Only show the profiles that can still be switched to (active one is hidden)
  const switchableProfiles = profiles.filter(profile => profile.id !== activeProfileId);

  if (switchableProfiles.length === 0) {
    const emptyMsg = document.createElement('div');
    emptyMsg.style.cssText = 'padding: 16px; text-align: center; color: var(--text-muted); font-size: 12px;';
    emptyMsg.textContent = profiles.length === 0
      ? 'No profiles yet. Open Dashboard to create one.'
      : 'No other profiles available. Open Dashboard to create one.';
    elements.profileSwitcher.appendChild(emptyMsg);
    return;
  }

  switchableProfiles.forEach(profile => {
    const isActive = profile.id === activeProfileId;
    const option = document.createElement('div');
    option.className = `profile-option${isActive ? ' active' : ''}`;
    option.dataset.profileId = profile.id;
    option.setAttribute('role', 'radio');
    option.setAttribute('aria-checked', isActive);
    option.tabIndex = 0;

    const touristCount = formatTouristCount(profile);
    const gate = profile.entryGate ? ` • ${profile.entryGate}` : '';

    option.innerHTML = `
      <input type="radio" class="profile-option-input" name="profile-select" ${isActive ? 'checked' : ''} aria-hidden="true">
      <div class="profile-option-info">
        <div class="profile-option-title">${profile.profileTitle || 'Untitled Profile'}</div>
        <div class="profile-option-meta">${touristCount}${gate}</div>
      </div>
    `;

    option.addEventListener('click', () => {
      switchProfile(profile.id);
      if (elements.profileSwitcher) elements.profileSwitcher.classList.remove('open');
      if (elements.switchProfileTrigger) {
        elements.switchProfileTrigger.classList.remove('open');
        elements.switchProfileTrigger.setAttribute('aria-expanded', 'false');
      }
    });
    option.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        switchProfile(profile.id);
      }
    });

    elements.profileSwitcher.appendChild(option);
  });
}

/**
 * Load profiles from storage
 */
async function loadProfiles() {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    const stored = result[STORAGE_KEY] || {};

    // Handle the dashboard format: { profiles: { [id]: profileObj }, activeProfileId }
    let purged = false;
    if (stored.profiles && stored.activeProfileId !== undefined) {
      // Convert profiles object to array, dropping any leftover dummy/test profiles
      profiles = Object.entries(stored.profiles)
        .filter(([id, data]) => {
          const isTest = (data && data.isTestProfile === true) ||
            id === 'test_safari_profile' ||
            id === 'test_safari_profile_v2' ||
            id.startsWith('test_safari_profile');
          if (isTest) purged = true;
          return !isTest;
        })
        .map(([id, data]) => ({
          id,
          ...data
        }));
      activeProfileId = stored.activeProfileId;
    } else {
      profiles = [];
      activeProfileId = null;
    }

    if (purged) {
      if (activeProfileId && !profiles.some(p => p.id === activeProfileId)) {
        activeProfileId = null;
      }
      await saveProfiles();
    }

    renderActiveProfile();
    renderProfileSwitcher();
  } catch (error) {
    console.error('[YS FillX Popup] Failed to load profiles:', error);
    showStatus('Failed to load profiles', 'error');
  }
}

/**
 * Save profiles to storage
 */
async function saveProfiles() {
  try {
    // Convert profiles array back to object keyed by id
    const profilesObj = {};
    profiles.forEach(profile => {
      profilesObj[profile.id] = profile;
    });

    await chrome.storage.local.set({
      [STORAGE_KEY]: {
        profiles: profilesObj,
        activeProfileId: activeProfileId
      }
    });
  } catch (error) {
    console.error('[YS FillX Popup] Failed to save profiles:', error);
    showStatus('Failed to save changes', 'error');
    return false;
  }
  return true;
}

/**
 * Switch active profile
 */
async function switchProfile(profileId) {
  if (!subscriptionActive) {
    showStatus('Plan expired. Contact support to renew.', 'warning');
    return;
  }
  if (activeProfileId === profileId) return;

  activeProfileId = profileId;
  const success = await saveProfiles();

  if (success) {
    renderActiveProfile();
    renderProfileSwitcher();

    const profile = profiles.find(p => p.id === profileId);
    showStatus(`Switched to "${profile?.profileTitle || 'profile'}"`, 'success');
  }
}

/**
 * Toggle active profile on/off via checkbox
 */
async function toggleActiveProfile(e) {
  if (!subscriptionActive) {
    e.target.checked = !e.target.checked;
    showStatus('Plan expired. Contact support to renew.', 'warning');
    return;
  }
  const isChecked = e.target.checked;

  if (isChecked && !activeProfileId && profiles.length > 0) {
    activeProfileId = profiles[0].id;
    const success = await saveProfiles();
    if (success) {
      renderActiveProfile();
      renderProfileSwitcher();
      showStatus(`Activated "${profiles[0].profileTitle || 'profile'}"`, 'success');
    } else {
      e.target.checked = false;
    }
    return;
  }

  if (isChecked && activeProfileId) {
    return;
  }

  if (!isChecked && activeProfileId) {
    // User unchecked - deactivate current profile
    activeProfileId = null;
    const success = await saveProfiles();

    if (success) {
      renderActiveProfile();
      renderProfileSwitcher();
      showStatus('Active profile cleared', 'info');
    } else {
      // Revert checkbox on failure
      e.target.checked = true;
    }
  }
}

/**
 * Load master extension ON/OFF state from storage
 */
async function loadExtensionEnabledState() {
  try {
    const result = await chrome.storage.local.get(EXTENSION_ENABLED_KEY);
    extensionEnabled = result[EXTENSION_ENABLED_KEY] === true;
    renderExtensionPowerState();
  } catch (error) {
    console.error('[YS FillX Popup] Failed to load extension state:', error);
    extensionEnabled = false;
    renderExtensionPowerState();
  }
}

/**
 * Update the top-bar ON/OFF switch, paused banner, and automation button state
 */
function renderExtensionPowerState() {
  if (elements.btnExtPower) {
    elements.btnExtPower.classList.toggle('is-on', extensionEnabled);
    elements.btnExtPower.setAttribute('aria-checked', String(extensionEnabled));
    elements.btnExtPower.title = extensionEnabled
      ? 'Extension Automation ON — Click to turn OFF'
      : 'Extension Automation OFF — Click to turn ON';
  }
  if (elements.extPowerLabel) {
    elements.extPowerLabel.textContent = extensionEnabled ? 'ON' : 'OFF';
  }
  if (elements.extPausedBanner) {
    elements.extPausedBanner.classList.toggle('visible', !extensionEnabled);
  }
  if (elements.appAutomationSections) {
    elements.appAutomationSections.classList.toggle('app-controls-dimmed', !extensionEnabled);
  }
  if (elements.btnRunAutofill) {
    elements.btnRunAutofill.disabled = !extensionEnabled || !activeProfileId;
  }
}

/**
 * Toggle master extension ON/OFF state
 */
async function toggleExtensionPower() {
  if (!subscriptionActive) {
    extensionEnabled = false;
    renderExtensionPowerState();
    showStatus('Plan expired. Extension is deactivated until renewed.', 'warning');
    return;
  }
  const nextState = !extensionEnabled;
  extensionEnabled = nextState;
  renderExtensionPowerState();

  try {
    await chrome.storage.local.set({ [EXTENSION_ENABLED_KEY]: nextState });
    showStatus(
      nextState ? 'Extension automation turned ON' : 'Extension automation turned OFF',
      nextState ? 'success' : 'info'
    );
  } catch (error) {
    console.error('[YS FillX Popup] Failed to save extension state:', error);
    extensionEnabled = !nextState;
    renderExtensionPowerState();
    showStatus('Failed to update extension state', 'error');
  }
}

/**
 * Run auto-fill on the active tab
 */
async function runAutoFill() {
  if (!extensionEnabled) {
    showStatus('Extension is OFF. Turn ON the top switch first.', 'warning');
    return;
  }

  let subscription = { active: false };
  try {
    subscription = window.YS_Subscription
      ? await window.YS_Subscription.getSubscriptionState({ skipRecheck: true })
      : { active: false };
  } catch (_) {
    subscription = { active: false };
  }
  if (!subscription || subscription.active !== true) {
    showStatus(
      subscription?.message || 'Active subscription required. Please log in from the Dashboard.',
      'warning'
    );
    return;
  }

  if (!activeProfileId) {
    showStatus('No active profile selected', 'warning');
    return;
  }

  elements.btnRunAutofill.disabled = true;
  elements.btnRunAutofill.innerHTML = `
    <svg class="spinner" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="animation: spin 1s linear infinite;">
      <circle cx="12" cy="12" r="10" stroke-opacity="0.25"/>
      <path d="M12 2a10 10 0 0 1 10 10" stroke-opacity="1" stroke-linecap="round"/>
    </svg>
    Running...
  `;

  try {
    // Send RUN_AUTOFILL message via background script (more reliable than direct tabs.sendMessage)
    // Background script will ensure content script is injected if needed
    const response = await chrome.runtime.sendMessage({ type: 'RUN_AUTOFILL' });

    if (response?.success) {
      const filled = response.filled ?? response.details?.total;
      showStatus(
        filled !== undefined
          ? `Auto-filled: ${filled} field(s) filled`
          : 'Auto-fill completed successfully!',
        'success'
      );
    } else if (response?.error) {
      showStatus(`Auto-fill failed: ${response.error}`, 'error');
    } else {
      showStatus('Auto-fill triggered', 'info');
    }
  } catch (error) {
    console.error('[YS FillX Popup] Auto-fill error:', error);

    if (error.message.includes('Receiving end does not exist')) {
      showStatus('Content script not loaded. Please refresh the page.', 'error');
    } else {
      showStatus(`Error: ${error.message}`, 'error');
    }
  } finally {
    elements.btnRunAutofill.disabled = !extensionEnabled || !activeProfileId;
    elements.btnRunAutofill.innerHTML = `
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>
      Run Auto-Fill Now
      <span class="speed-lines" aria-hidden="true"><span></span><span></span><span></span></span>
    `;
  }
}

/**
 * Open dashboard in a new tab
 */
async function openDashboard() {
  try {
    // Get the extension's dashboard.html URL
    const dashboardUrl = chrome.runtime.getURL('dashboard.html');

    // Open in a new tab
    await chrome.tabs.create({ url: dashboardUrl });

    // Close popup
    window.close();
  } catch (error) {
    console.error('[YS FillX Popup] Failed to open dashboard:', error);
    showStatus('Failed to open dashboard', 'error');
  }
}

/**
 * Listen for storage changes (from dashboard)
 */
function setupStorageListener() {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local') return;

    // Listen for subscription state changes
    const subscriptionKey = window.YS_Subscription && window.YS_Subscription.STORAGE_KEY;
    if (subscriptionKey && changes[subscriptionKey]) {
      refreshAuthState();
      return;
    }

    // Listen for changes to the autofillData key (matches dashboard.js)
    if (changes[STORAGE_KEY]) {
      loadProfiles();
    }

    // Listen for changes to the master extension ON/OFF switch
    if (changes[EXTENSION_ENABLED_KEY]) {
      extensionEnabled = changes[EXTENSION_ENABLED_KEY].newValue === true;
      renderExtensionPowerState();
    }
  });
}

/**
 * Fetch the currently rendered CAPTCHA image (dataURL + src) from the portal tab
 */
async function fetchCaptchaFromPage({ silent = false } = {}) {
  if (!subscriptionActive) return;
  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_CAPTCHA_INFO' });
    if (!response || !response.success) {
      if (!silent) {
        showStatus(response?.error || 'Could not load captcha from page', 'warning');
      }
      if (elements.popupCaptchaPlaceholder) {
        elements.popupCaptchaPlaceholder.textContent = response?.error || 'Captcha not found on active tab';
        elements.popupCaptchaPlaceholder.style.display = 'inline';
      }
      if (elements.popupCaptchaImg) {
        elements.popupCaptchaImg.style.display = 'none';
      }
      if (elements.popupCaptchaUrl) {
        elements.popupCaptchaUrl.style.display = 'none';
      }
      return;
    }

    if (response.dataUrl && elements.popupCaptchaImg) {
      elements.popupCaptchaImg.src = response.dataUrl;
      elements.popupCaptchaImg.style.display = 'block';
      if (elements.popupCaptchaPlaceholder) {
        elements.popupCaptchaPlaceholder.style.display = 'none';
      }
    } else if (elements.popupCaptchaPlaceholder) {
      elements.popupCaptchaPlaceholder.textContent = 'Image loaded (see URL below)';
      elements.popupCaptchaPlaceholder.style.display = 'inline';
    }

    if (response.src && elements.popupCaptchaUrl) {
      elements.popupCaptchaUrl.textContent = `Src: ${response.src} (Live frozen copy — no reload)`;
      elements.popupCaptchaUrl.style.display = 'block';
    }

    if (response.currentAnswer && elements.popupCaptchaAnswer && !elements.popupCaptchaAnswer.value) {
      elements.popupCaptchaAnswer.value = response.currentAnswer;
    }
  } catch (error) {
    if (!silent) {
      showStatus(`Captcha fetch error: ${error.message}`, 'error');
    }
  }
}

/**
 * Send the user's manually typed CAPTCHA answer to the portal page input
 */
async function fillCaptchaToPage() {
  if (!subscriptionActive) {
    showStatus('Plan expired. Contact support to renew.', 'warning');
    return;
  }
  const answer = elements.popupCaptchaAnswer ? elements.popupCaptchaAnswer.value.trim() : '';
  if (!answer) {
    showStatus('Please type the captcha answer first', 'warning');
    elements.popupCaptchaAnswer?.focus();
    return;
  }

  if (elements.btnFillCaptcha) elements.btnFillCaptcha.disabled = true;
  try {
    const response = await chrome.runtime.sendMessage({
      type: 'FILL_CAPTCHA_ANSWER',
      answer
    });
    if (response?.success) {
      showStatus('Captcha answer filled on page!', 'success');
    } else {
      showStatus(response?.error || 'Failed to fill captcha on page', 'error');
    }
  } catch (error) {
    showStatus(`Error: ${error.message}`, 'error');
  } finally {
    if (elements.btnFillCaptcha) elements.btnFillCaptcha.disabled = false;
  }
}

function renderPopupPlanState(state) {
  const active = Boolean(state && state.active === true);
  const metrics = window.YS_Subscription?.getPlanMetrics
    ? window.YS_Subscription.getPlanMetrics(state)
    : { expired: !active, expiresMs: null, days: 0, daysCeiling: 0, remainingMs: 0 };

  if (active) {
    if (elements.popupExpiredCard) elements.popupExpiredCard.classList.remove('visible');
    if (elements.popupPlanBar) {
      const isWarn = metrics.expiresMs !== null && metrics.daysCeiling <= 3;
      elements.popupPlanBar.classList.add('visible');
      elements.popupPlanBar.classList.toggle('is-warning', isWarn);
    }
    if (elements.popupPlanLabel) {
      elements.popupPlanLabel.textContent = state.plan || 'Active Plan';
    }
    if (elements.popupPlanDays) {
      if (metrics.expiresMs !== null) {
        elements.popupPlanDays.textContent =
          metrics.days === 0 && metrics.remainingMs > 0
            ? '< 1 Day Left'
            : `${metrics.days} ${metrics.days === 1 ? 'Day' : 'Days'} Left`;
      } else if (typeof state.daysRemaining === 'number') {
        elements.popupPlanDays.textContent = `${state.daysRemaining} ${state.daysRemaining === 1 ? 'Day' : 'Days'} Left`;
      } else {
        elements.popupPlanDays.textContent = 'Active';
      }
    }
    if (elements.planDaysChip) {
      const isWarn = metrics.expiresMs !== null && metrics.daysCeiling <= 3;
      let shortText = '';
      if (metrics.expiresMs !== null) {
        shortText = metrics.days === 0 && metrics.remainingMs > 0 ? '<1d' : `${metrics.days}d`;
      } else if (typeof state.daysRemaining === 'number') {
        shortText = `${state.daysRemaining}d`;
      }
      if (shortText) {
        elements.planDaysChip.textContent = shortText;
        elements.planDaysChip.title = `${shortText} left in ${state.plan || 'plan'}`;
        elements.planDaysChip.classList.toggle('is-warning', isWarn);
        elements.planDaysChip.hidden = false;
      } else {
        elements.planDaysChip.hidden = true;
      }
    }
  } else {
    if (elements.popupPlanBar) elements.popupPlanBar.classList.remove('visible');
    if (elements.planDaysChip) elements.planDaysChip.hidden = true;
    if (elements.popupExpiredCard) elements.popupExpiredCard.classList.add('visible');
    if (elements.popupExpiredMeta) {
      const planText = state?.plan ? `Plan: ${state.plan}` : 'Subscription Plan';
      const expStr = metrics.expiresMs
        ? ` • Expired ${new Date(metrics.expiresMs).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}`
        : ' • Expired';
      elements.popupExpiredMeta.textContent = `${planText}${expStr}`;
    }
  }
}

async function refreshAuthState(options = {}) {
  let state = { authenticated: false, active: false };
  try {
    state = window.YS_Subscription
      ? await window.YS_Subscription.getSubscriptionState({
          forceRefresh: options.forceRefresh === true
        })
      : { authenticated: false, active: false, message: 'Subscription module failed to load.' };
  } catch (_) {
    state = { authenticated: false, active: false, message: 'Subscription service unavailable. Please reload.' };
  }
  const active = Boolean(state && state.active === true);
  const canOpenApp = Boolean(state && (active || state.authenticated === true));
  subscriptionActive = active;

  if (!canOpenApp && elements.popupLoginMessage && state && state.message) {
    elements.popupLoginMessage.textContent = state.message;
  }
  if (canOpenApp) {
    elements.loginView.style.display = 'none';
    elements.appView.style.display = 'block';
    elements.homeBtn.style.display = 'flex';
    elements.logoutBtn.classList.add('visible');
    renderPopupPlanState(state);

    if (active) {
      if (elements.btnExtPower) elements.btnExtPower.classList.add('visible');
      if (elements.appAutomationSections) elements.appAutomationSections.style.display = 'block';
      await loadExtensionEnabledState();
      await loadProfiles();
      renderExtensionPowerState();
    } else {
      extensionEnabled = false;
      if (elements.btnExtPower) elements.btnExtPower.classList.remove('visible');
      if (elements.extPausedBanner) elements.extPausedBanner.classList.remove('visible');
      if (elements.appAutomationSections) elements.appAutomationSections.style.display = 'none';
      if (elements.btnRunAutofill) elements.btnRunAutofill.disabled = true;
    }
  } else {
    elements.appView.style.display = 'none';
    elements.loginView.style.display = 'block';
    elements.homeBtn.style.display = 'none';
    elements.logoutBtn.classList.remove('visible');
    if (elements.btnExtPower) elements.btnExtPower.classList.remove('visible');
    if (elements.planDaysChip) elements.planDaysChip.hidden = true;
  }
  return state;
}

async function handleLogout() {
  if (!window.YS_Subscription) return;
  await window.YS_Subscription.logoutSession();
  await refreshAuthState();
}

/**
 * Initialize popup
 */
async function init() {
  // Set up event listeners
  elements.btnRunAutofill.addEventListener('click', runAutoFill);
  elements.btnOpenDashboard.addEventListener('click', openDashboard);
  elements.brandLink.addEventListener('click', async (e) => {
    e.preventDefault();
    openDashboard();
  });
  elements.homeBtn.addEventListener('click', openDashboard);
  elements.logoutBtn.addEventListener('click', handleLogout);
  if (elements.btnExtPower) {
    elements.btnExtPower.addEventListener('click', toggleExtensionPower);
  }
  if (elements.btnPopupLoginRedirect) {
    elements.btnPopupLoginRedirect.addEventListener('click', openDashboard);
  }
  if (elements.btnPopupRefreshPlan) {
    elements.btnPopupRefreshPlan.addEventListener('click', async () => {
      const btn = elements.btnPopupRefreshPlan;
      btn.disabled = true;
      btn.textContent = 'Checking...';
      try {
        const fresh = await refreshAuthState({ forceRefresh: true });
        if (fresh && fresh.active === true) {
          showStatus('Subscription renewed! YS FillX is active.', 'success');
        } else {
          showStatus('Plan is still expired. Contact support to renew.', 'warning');
        }
      } finally {
        btn.disabled = false;
        btn.textContent = 'Refresh Plan Status';
      }
    });
  }
  elements.toggleActiveProfile.addEventListener('change', toggleActiveProfile);
  if (elements.btnFetchCaptcha) {
    elements.btnFetchCaptcha.addEventListener('click', () => fetchCaptchaFromPage({ silent: false }));
  }
  if (elements.btnFillCaptcha) {
    elements.btnFillCaptcha.addEventListener('click', fillCaptchaToPage);
  }
  if (elements.popupCaptchaAnswer) {
    elements.popupCaptchaAnswer.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        fillCaptchaToPage();
      }
    });
  }
  if (elements.switchProfileTrigger) {
    elements.switchProfileTrigger.addEventListener('click', () => {
      const isOpen = elements.profileSwitcher.classList.toggle('open');
      elements.switchProfileTrigger.classList.toggle('open', isOpen);
      elements.switchProfileTrigger.setAttribute('aria-expanded', String(isOpen));
    });
  }

  // Set up storage listener for real-time updates
  setupStorageListener();

  // Check authentication and render appropriate view
  await refreshAuthState();
}

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', init);