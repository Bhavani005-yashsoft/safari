/**
 * TATKAL SAFARI - Dashboard
 * Manages booking profiles in chrome.storage.local
 */

(function() {
  'use strict';

  // ============================================
  // CONSTANTS & CONFIG
  // ============================================
  const STORAGE_KEY = 'autofillData';
  const MAX_TOURISTS = 6;
  const MIN_TOURISTS = 1;

  // Gender dropdown options matching MPOnline #drpGenderfuLL
  // Placeholder "Select..." (value "") is rendered separately
  const GENDERS = [
    { value: 'M', label: 'Male' },
    { value: 'F', label: 'Female' }
  ];

  // Validation regex patterns
  const VALIDATION = {
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
    mobile: /^[6-9]\d{9}$/,  // 10-digit Indian mobile starting with 6-9
    idProof: {
      'PAN Card': /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/i,
      'Passport': /^[A-Z]{1}[0-9]{7}$/i,
      'Driving Licence': /^[A-Z]{2}[0-9]{12}$/i,  // State code + number
      'VoterID Card': /^[A-Z]{3}[0-9]{7}$/i,
      'Ration Card': /^[A-Z0-9]{10,}$/i,
      'Others': /^[A-Z0-9]{5,}$/i
    }
  };

  // Exact MPOnline ID Proof dropdown options (#textIdProoffULL)
  const ID_PROOF_OPTIONS = [
    { value: 'Driving Licence', label: 'Driving Licence' },
    { value: 'PAN Card', label: 'PAN Card' },
    { value: 'VoterID Card', label: 'VoterID Card' },
    { value: 'Ration Card', label: 'Ration Card' },
    { value: 'Passport', label: 'Passport' },
    { value: 'Others', label: 'Others' }
  ];

  // Full standard country list with 2-letter lowercase ISO codes matching MPOnline (#DrpNationalityFULL)
  const NATIONALITY_OPTIONS = [
    { value: 'in', label: 'India' },
    { value: 'us', label: 'United States' },
    { value: 'gb', label: 'United Kingdom' },
    { value: 'au', label: 'Australia' },
    { value: 'ca', label: 'Canada' },
    { value: 'ae', label: 'United Arab Emirates' },
    { value: 'de', label: 'Germany' },
    { value: 'fr', label: 'France' },
    { value: 'sg', label: 'Singapore' },
    { value: 'my', label: 'Malaysia' },
    { value: 'jp', label: 'Japan' },
    { value: 'cn', label: 'China' },
    { value: 'hk', label: 'Hong Kong' },
    { value: 'nz', label: 'New Zealand' },
    { value: 'za', label: 'South Africa' },
    { value: 'br', label: 'Brazil' },
    { value: 'mx', label: 'Mexico' },
    { value: 'sa', label: 'Saudi Arabia' },
    { value: 'qa', label: 'Qatar' },
    { value: 'kw', label: 'Kuwait' },
    { value: 'bh', label: 'Bahrain' },
    { value: 'om', label: 'Oman' },
    { value: 'th', label: 'Thailand' },
    { value: 'id', label: 'Indonesia' },
    { value: 'ph', label: 'Philippines' },
    { value: 'vn', label: 'Vietnam' },
    { value: 'kr', label: 'South Korea' },
    { value: 'tw', label: 'Taiwan' },
    { value: 'il', label: 'Israel' },
    { value: 'ch', label: 'Switzerland' },
    { value: 'nl', label: 'Netherlands' },
    { value: 'be', label: 'Belgium' },
    { value: 'at', label: 'Austria' },
    { value: 'se', label: 'Sweden' },
    { value: 'no', label: 'Norway' },
    { value: 'dk', label: 'Denmark' },
    { value: 'fi', label: 'Finland' },
    { value: 'ie', label: 'Ireland' },
    { value: 'pt', label: 'Portugal' },
    { value: 'es', label: 'Spain' },
    { value: 'it', label: 'Italy' },
    { value: 'gr', label: 'Greece' },
    { value: 'pl', label: 'Poland' },
    { value: 'cz', label: 'Czech Republic' },
    { value: 'hu', label: 'Hungary' },
    { value: 'ro', label: 'Romania' },
    { value: 'bg', label: 'Bulgaria' },
    { value: 'hr', label: 'Croatia' },
    { value: 'sk', label: 'Slovakia' },
    { value: 'si', label: 'Slovenia' },
    { value: 'ee', label: 'Estonia' },
    { value: 'lv', label: 'Latvia' },
    { value: 'lt', label: 'Lithuania' },
    { value: 'lu', label: 'Luxembourg' },
    { value: 'mt', label: 'Malta' },
    { value: 'cy', label: 'Cyprus' },
    { value: 'ru', label: 'Russia' },
    { value: 'ua', label: 'Ukraine' },
    { value: 'tr', label: 'Turkey' },
    { value: 'eg', label: 'Egypt' },
    { value: 'ng', label: 'Nigeria' },
    { value: 'ke', label: 'Kenya' },
    { value: 'gh', label: 'Ghana' },
    { value: 'tz', label: 'Tanzania' },
    { value: 'ug', label: 'Uganda' },
    { value: 'zw', label: 'Zimbabwe' },
    { value: 'mu', label: 'Mauritius' },
    { value: 'sc', label: 'Seychelles' },
    { value: 'mv', label: 'Maldives' },
    { value: 'lk', label: 'Sri Lanka' },
    { value: 'bd', label: 'Bangladesh' },
    { value: 'np', label: 'Nepal' },
    { value: 'bt', label: 'Bhutan' },
    { value: 'mm', label: 'Myanmar' },
    { value: 'la', label: 'Laos' },
    { value: 'kh', label: 'Cambodia' },
    { value: 'mn', label: 'Mongolia' },
    { value: 'kz', label: 'Kazakhstan' },
    { value: 'uz', label: 'Uzbekistan' },
    { value: 'kg', label: 'Kyrgyzstan' },
    { value: 'tj', label: 'Tajikistan' },
    { value: 'tm', label: 'Turkmenistan' },
    { value: 'af', label: 'Afghanistan' },
    { value: 'pk', label: 'Pakistan' },
    { value: 'io', label: 'British Indian Ocean Territory' }
  ];

  // ID Number format hints per ID Proof type
  const ID_NUMBER_HINTS = {
    'Driving Licence': 'Format: e.g., DL123456789012 (alphanumeric, state code + number)',
    'PAN Card': 'Format: ABCDE1234F (5 letters, 4 digits, 1 letter)',
    'VoterID Card': 'Format: e.g., ABC1234567 (alphanumeric, EPIC number)',
    'Ration Card': 'Format: e.g., RC1234567890 (alphanumeric)',
    'Passport': 'Format: e.g., Z1234567 (1 letter + 7 digits, or alphanumeric)',
    'Others': 'Format: Valid alphanumeric ID number'
  };

  // Default nationality (India)
  const DEFAULT_NATIONALITY = 'in';

  // ============================================
  // STATE
  // ============================================
  let profiles = {};        // { profileId: { ...profileData } }
  let activeProfileId = null;
  let searchQuery = '';
  let filterMode = 'all';   // 'all' | 'active' | 'inactive'
  let editingProfileId = null;
  let currentPage = 1;
  const PROFILES_PER_PAGE = 6;
  let currentSubscriptionState = { authenticated: false, active: false, expired: false };
  let planCountdownTimer = null;

  function isSubscriptionActiveNow() {
    return Boolean(currentSubscriptionState && currentSubscriptionState.active === true);
  }

  function requireActiveSubscription() {
    if (isSubscriptionActiveNow()) return true;
    showToast(
      (currentSubscriptionState && currentSubscriptionState.message) ||
        'Your subscription plan has expired. Please contact support to renew.',
      'warning'
    );
    return false;
  }

  // ============================================
  // DOM ELEMENTS
  // ============================================
  const els = {
    // Main
    profilesContainer: document.getElementById('profiles-container'),
    profileCount: document.getElementById('profile-count'),
    searchInput: document.getElementById('search-input'),
    filterSelect: document.getElementById('filter-select'),
    btnCreateProfile: document.getElementById('btn-create-profile'),

    // Modal
    modal: document.getElementById('profile-modal'),
    modalTitle: document.getElementById('modal-title'),
    modalClose: document.getElementById('modal-close'),
    profileForm: document.getElementById('profile-form'),
    profileIdInput: document.getElementById('profile-id'),
    btnCancel: document.getElementById('btn-cancel'),
    btnSaveProfile: document.getElementById('btn-save-profile'),
    touristContainer: document.getElementById('tourist-container'),
    btnAddTourist: document.getElementById('btn-add-tourist'),

    // Toast
    toastContainer: document.getElementById('toast-container')
  };

  // ============================================
  // UTILITIES
  // ============================================

  function log(...args) {
    console.log('[TATKAL SAFARI Dashboard]', ...args);
  }

  function generateId() {
    return 'profile_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
  }

  function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;

    const icons = {
      success: '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
      error: '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
      warning: '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
      info: '<svg class="toast-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>'
    };

    toast.innerHTML = `
      ${icons[type] || icons.info}
      <span class="toast-message">${escapeHtml(message)}</span>
      <button class="toast-close" aria-label="Dismiss">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
      </button>
    `;

    toast.querySelector('.toast-close').addEventListener('click', () => removeToast(toast));
    els.toastContainer.appendChild(toast);

    // Auto-remove after 4 seconds
    setTimeout(() => removeToast(toast), 4000);
  }

  function removeToast(toast) {
    toast.classList.add('removing');
    toast.addEventListener('animationend', () => toast.remove());
  }

  // ============================================
  // VALIDATION
  // ============================================

  function validateField(input, fieldName, value) {
    const group = input.closest('.form-group');
    if (!group) return true;

    let isValid = true;
    let message = '';

    switch (fieldName) {
      case 'profileTitle':
        if (!value.trim()) {
          isValid = false;
          message = 'Profile title is required';
        }
        break;
      case 'loginEmail':
        if (value.trim() && !VALIDATION.email.test(value.trim())) {
          isValid = false;
          message = 'Enter a valid email address';
        }
        break;

      case 'tourist_name':
        if (!value.trim()) {
          isValid = false;
          message = 'Tourist name is required';
        }
        break;
      case 'tourist_age':
        if (value.trim() && (parseInt(value) < 1 || parseInt(value) > 120)) {
          isValid = false;
          message = 'Age must be between 1 and 120';
        }
        break;
      case 'tourist_idNumber':
        // We'll validate based on selected ID type in the row
        break;
    }

    if (!isValid) {
      group.classList.add('has-error');
      input.classList.add('error');
      let msgEl = group.querySelector('.validation-message');
      if (!msgEl) {
        msgEl = document.createElement('div');
        msgEl.className = 'validation-message';
        group.appendChild(msgEl);
      }
      msgEl.textContent = message;
      msgEl.classList.add('visible');
    } else {
      group.classList.remove('has-error');
      input.classList.remove('error');
      const msgEl = group.querySelector('.validation-message');
      if (msgEl) msgEl.classList.remove('visible');
    }

    return isValid;
  }

  function validateTouristRow(row, index) {
    const fields = [
      { name: 'name', fieldName: 'tourist_name' },
      { name: 'age', fieldName: 'tourist_age' },
      { name: 'idNumber', fieldName: 'tourist_idNumber' }
    ];

    let allValid = true;

    fields.forEach(field => {
      const input = row.querySelector(`[name="tourist_${index}_${field.name}"]`);
      if (input) {
        const valid = validateField(input, field.fieldName, input.value);
        allValid = allValid && valid;
      }
    });

    // Validate ID Number based on selected ID Type
    const idTypeSelect = row.querySelector(`[name="tourist_${index}_idType"]`);
    const idNumberInput = row.querySelector(`[name="tourist_${index}_idNumber"]`);
    if (idTypeSelect && idNumberInput && idTypeSelect.value && idNumberInput.value.trim()) {
      const pattern = VALIDATION.idProof[idTypeSelect.value];
      if (pattern && !pattern.test(idNumberInput.value.trim())) {
        const group = idNumberInput.closest('.form-group');
        if (group) {
          group.classList.add('has-error');
          idNumberInput.classList.add('error');
          let msgEl = group.querySelector('.validation-message');
          if (!msgEl) {
            msgEl = document.createElement('div');
            msgEl.className = 'validation-message';
            group.appendChild(msgEl);
          }
          msgEl.textContent = `Invalid format for ${idTypeSelect.value}`;
          msgEl.classList.add('visible');
          allValid = false;
        }
      }
    }

    return allValid;
  }

  function validateAllTouristRows() {
    const rows = els.touristContainer.querySelectorAll('.tourist-row');
    let allValid = true;
    rows.forEach((row, index) => {
      const nameInput = row.querySelector(`[name="tourist_${index}_name"]`);
      if (nameInput && nameInput.value.trim()) {
        // Only validate rows that have a name filled
        const valid = validateTouristRow(row, index);
        allValid = allValid && valid;
      }
    });
    return allValid;
  }

  function clearValidationErrors(form) {
    form.querySelectorAll('.has-error').forEach(el => el.classList.remove('has-error'));
    form.querySelectorAll('.error').forEach(el => el.classList.remove('error'));
    form.querySelectorAll('.validation-message.visible').forEach(el => el.classList.remove('visible'));
  }

  // ============================================
  // STORAGE OPERATIONS
  // ============================================

  async function loadProfiles() {
    return new Promise((resolve) => {
      chrome.storage.local.get(STORAGE_KEY, (result) => {
        const stored = result[STORAGE_KEY] || {};

        // Handle both structures: flat profiles object or { profiles, activeProfileId }
        if (stored.profiles && stored.activeProfileId !== undefined) {
          profiles = stored.profiles;
          activeProfileId = stored.activeProfileId;
        } else if (stored.profiles) {
          profiles = stored.profiles;
          activeProfileId = stored.activeProfileId || null;
        } else {
          // Migrate old flat structure
          profiles = {};
          activeProfileId = null;
        }

        // Permanently drop any leftover seeded dummy/test profiles so they can
        // never reappear after the user deletes them.
        let purged = false;
        Object.keys(profiles).forEach((id) => {
          const profile = profiles[id];
          const isTest = (profile && profile.isTestProfile === true) ||
            id === 'test_safari_profile' ||
            id === 'test_safari_profile_v2' ||
            id.startsWith('test_safari_profile');
          if (isTest) {
            delete profiles[id];
            purged = true;
          }
        });
        if (purged) {
          if (activeProfileId && !profiles[activeProfileId]) {
            activeProfileId = null;
          }
          saveProfiles();
          log('Purged dummy test profile(s) from storage');
        }

        log('Loaded profiles:', Object.keys(profiles).length, 'active:', activeProfileId);
        resolve();
      });
    });
  }

  async function saveProfiles() {
    return new Promise((resolve) => {
      chrome.storage.local.set({
        [STORAGE_KEY]: {
          profiles: profiles,
          activeProfileId: activeProfileId
        }
      }, () => {
        log('Profiles saved');
        resolve();
      });
    });
  }

  // ============================================
  // PROFILE CRUD
  // ============================================

  function createEmptyProfile() {
    return {
      id: generateId(),
      profileTitle: '',
      entryGate: '',
      tourists: [createEmptyTourist()],
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
  }

  function normalizeGender(value) {
    const v = String(value || '').trim().toLowerCase();
    if (v === 'm' || v === 'male') return 'M';
    if (v === 'f' || v === 'female') return 'F';
    return '';
  }

  function createEmptyTourist() {
    return {
      name: '',
      gender: '',
      age: '',
      fatherOrHusbandName: '',
      nationality: DEFAULT_NATIONALITY,
      idType: '',
      idNumber: ''
    };
  }

  function getProfileDataFromForm() {
    const formData = new FormData(els.profileForm);
    const data = {};

    // Simple fields (profile details)
    const simpleFields = ['profileTitle', 'entryGate'];
    simpleFields.forEach(field => {
      const val = formData.get(field);
      if (val) data[field] = val.trim();
    });

    // Tourists
    const tourists = [];
    const touristRows = els.touristContainer.querySelectorAll('.tourist-row');
    touristRows.forEach((row, idx) => {
      const tourist = {};
      const fields = ['name', 'gender', 'age', 'fatherOrHusbandName', 'nationality', 'idType', 'idNumber'];
      fields.forEach(field => {
        const input = row.querySelector(`[name="tourist_${idx}_${field}"]`);
        if (input && input.value.trim()) {
          tourist[field] = field === 'gender' ? normalizeGender(input.value.trim()) : input.value.trim();
        }
      });
      // Only add if at least name is filled
      if (tourist.name) {
        tourists.push(tourist);
      }
    });

    data.tourists = tourists.slice(0, MAX_TOURISTS);
    data.updatedAt = Date.now();

    return data;
  }

  function validateForm() {
    let allValid = true;

    // Clear previous errors
    clearValidationErrors(els.profileForm);

    // Validate profile title
    const profileTitleInput = document.getElementById('profile-title');
    if (profileTitleInput) {
      allValid = validateField(profileTitleInput, 'profileTitle', profileTitleInput.value) && allValid;
    }

    // Validate login email
    const loginEmailInput = document.getElementById('login-email');
    if (loginEmailInput && loginEmailInput.value.trim()) {
      allValid = validateField(loginEmailInput, 'loginEmail', loginEmailInput.value) && allValid;
    }

    // Validate tourist rows (only rows with name filled)
    allValid = validateAllTouristRows() && allValid;

    // Check at least one tourist
    const touristRows = els.touristContainer.querySelectorAll('.tourist-row');
    const hasTourist = Array.from(touristRows).some((row, idx) => {
      const nameInput = row.querySelector(`[name="tourist_${idx}_name"]`);
      return nameInput && nameInput.value.trim();
    });

    if (!hasTourist) {
      showToast('At least one tourist is required', 'error');
      allValid = false;
    }

    return allValid;
  }

  function populateForm(profile) {
    // Simple fields (profile details)
    const simpleFields = ['profileTitle', 'entryGate'];
    simpleFields.forEach(field => {
      const input = document.getElementById(field.replace(/([A-Z])/g, '-$1').toLowerCase());
      if (input) input.value = profile[field] || '';
    });

    // Tourists - only show non-empty rows (at least 1 row)
    const filledTourists = (Array.isArray(profile.tourists) ? profile.tourists : [])
      .filter(t => t && ((t.name && String(t.name).trim()) || t.idNumber || t.fatherOrHusbandName || t.age))
      .map(t => ({
        ...t,
        gender: normalizeGender(t.gender)
      }));

    const rowsToRender = filledTourists.length > 0 ? filledTourists : [createEmptyTourist()];

    els.touristContainer.innerHTML = '';
    rowsToRender.forEach((tourist, idx) => {
      if (idx < MAX_TOURISTS) {
        addTouristRow(tourist, idx);
      }
    });
  }

  function clearForm() {
    els.profileForm.reset();
    els.profileIdInput.value = '';
    els.touristContainer.innerHTML = '';
    // Add one empty tourist row (minimum 1)
    addTouristRow(createEmptyTourist(), 0);
  }

  // ============================================
  // TOURIST ROW MANAGEMENT
  // ============================================

  function createTouristRowHtml(tourist, index) {
    const fields = [
      { key: 'name', label: 'Name *', type: 'text', required: true },
      { key: 'gender', label: 'Gender', type: 'select', options: GENDERS },
      { key: 'age', label: 'Age', type: 'number', min: 1, max: 120 },
      { key: 'fatherOrHusbandName', label: 'Father/Husband Name', type: 'text' },
      { key: 'nationality', label: 'Nationality', type: 'select', options: NATIONALITY_OPTIONS.map(o => ({value: o.value, label: o.label})) },
      { key: 'idType', label: 'ID Type', type: 'select', options: ID_PROOF_OPTIONS.map(o => ({value: o.value, label: o.label})) },
      { key: 'idNumber', label: 'ID Number', type: 'text', hint: ID_NUMBER_HINTS }
    ];

    const fieldHtml = fields.map(field => {
      const name = `tourist_${index}_${field.key}`;
      const value = tourist[field.key] || '';

      if (field.type === 'select') {
        // field.options is now array of {value, label}
        const options = field.options.map(opt =>
          `<option value="${escapeHtml(opt.value)}" ${value === opt.value ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`
        ).join('');
        return `
          <div class="form-group">
            <label class="form-label" for="${name}">${escapeHtml(field.label)}</label>
            <select class="form-select" id="${name}" name="${name}">
              <option value="">Select...</option>
              ${options}
            </select>
          </div>
        `;
      } else {
        const attrs = [];
        if (field.required) attrs.push('required');
        if (field.min) attrs.push(`min="${field.min}"`);
        if (field.max) attrs.push(`max="${field.max}"`);
        if (field.type === 'number') attrs.push('type="number"');
        else attrs.push(`type="${field.type || 'text'}"`);

        // Add hint for ID Number based on selected ID Type
        let hintHtml = '';
        if (field.key === 'idNumber' && field.hint) {
          // We'll add the hint dynamically via JavaScript after render
          hintHtml = `<div class="form-hint" id="${name}-hint"></div>`;
        }

        return `
          <div class="form-group">
            <label class="form-label" for="${name}">${escapeHtml(field.label)}</label>
            <input class="form-input" id="${name}" name="${name}" value="${escapeHtml(value)}" ${attrs.join(' ')}>
            ${hintHtml}
          </div>
        `;
      }
    }).join('');

    return `
      <div class="tourist-row" data-index="${index}">
        <div class="tourist-row-header">
          <span class="tourist-row-title">Tourist ${index + 1}</span>
          <div class="tourist-row-actions">
            <button type="button" class="btn btn-ghost btn-sm btn-duplicate-tourist" data-index="${index}" title="Duplicate" aria-label="Duplicate tourist">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            </button>
            <button type="button" class="btn btn-ghost btn-sm btn-remove-tourist" data-index="${index}" title="Remove" aria-label="Remove tourist">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
            </button>
          </div>
        </div>
        <div class="tourist-fields">
          ${fieldHtml}
        </div>
      </div>
    `;
  }

  function addTouristRow(tourist = createEmptyTourist(), index = null) {
    const rows = els.touristContainer.querySelectorAll('.tourist-row');
    const newIndex = index !== null ? index : rows.length;

    if (rows.length >= MAX_TOURISTS) {
      showToast(`Maximum ${MAX_TOURISTS} tourists allowed`, 'warning');
      return;
    }

    const html = createTouristRowHtml(tourist, newIndex);
    const wrapper = document.createElement('div');
    wrapper.innerHTML = html;
    const rowEl = wrapper.firstElementChild;

    // Append in natural 1 -> N order and re-index all rows
    els.touristContainer.appendChild(rowEl);
    reindexTouristRows();

    // Update button states
    updateTouristButtons();
  }

  function removeTouristRow(index) {
    const rows = els.touristContainer.querySelectorAll('.tourist-row');
    if (rows.length <= 1) {
      showToast('At least one tourist is required', 'warning');
      return;
    }
    rows[index]?.remove();
    reindexTouristRows();
    updateTouristButtons();
  }

  function duplicateTouristRow(index) {
    const rows = els.touristContainer.querySelectorAll('.tourist-row');
    const row = rows[index];
    if (!row) return;

    const tourist = {};
    const fields = ['name', 'gender', 'age', 'fatherOrHusbandName', 'nationality', 'idType', 'idNumber'];
    fields.forEach(field => {
      const input = row.querySelector(`[name="tourist_${index}_${field}"]`);
      if (input) tourist[field] = input.value;
    });

    addTouristRow(tourist);
  }

  function updateIdNumberHint(row, index) {
    const idTypeSelect = row.querySelector(`[name="tourist_${index}_idType"]`);
    const idNumberInput = row.querySelector(`[name="tourist_${index}_idNumber"]`);
    const hintEl = row.querySelector(`#tourist_${index}_idNumber-hint`);
    if (!idTypeSelect || !idNumberInput || !hintEl) return;

    const updateHint = () => {
      const idType = idTypeSelect.value;
      hintEl.textContent = ID_NUMBER_HINTS[idType] || '';
    };

    // Set initial hint
    updateHint();

    // Update hint when ID Type changes
    idTypeSelect.removeEventListener('change', updateHint);
    idTypeSelect.addEventListener('change', updateHint);
  }

  function reindexTouristRows() {
    const rows = els.touristContainer.querySelectorAll('.tourist-row');
    rows.forEach((row, newIndex) => {
      row.dataset.index = newIndex;
      row.querySelector('.tourist-row-title').textContent = `Tourist ${newIndex + 1}`;

      // Update all input names and ids
      const inputs = row.querySelectorAll('input, select');
      inputs.forEach(input => {
        const oldName = input.name;
        const match = oldName.match(/tourist_\d+_(.+)/);
        if (match) {
          const fieldName = match[1];
          const newName = `tourist_${newIndex}_${fieldName}`;
          input.name = newName;
          input.id = newName;
          // Update associated label
          const label = row.querySelector(`label[for="${oldName}"]`);
          if (label) label.setAttribute('for', newName);
        }
      });

      // Update button data-index
      const dupBtn = row.querySelector('.btn-duplicate-tourist');
      const remBtn = row.querySelector('.btn-remove-tourist');
      if (dupBtn) dupBtn.dataset.index = newIndex;
      if (remBtn) remBtn.dataset.index = newIndex;

      // Update ID Number hint for this row
      updateIdNumberHint(row, newIndex);
    });
  }

  function updateTouristButtons() {
    const rows = els.touristContainer.querySelectorAll('.tourist-row');
    const atMax = rows.length >= MAX_TOURISTS;
    els.btnAddTourist.disabled = atMax;
    els.btnAddTourist.style.opacity = atMax ? '0.5' : '1';
  }

  // ============================================
  // RENDERING
  // ============================================

  function renderProfiles() {
    // Filter profiles
    let filtered = Object.values(profiles);

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      filtered = filtered.filter(p =>
        (p.profileTitle || '').toLowerCase().includes(q) ||
        (p.entryGate || '').toLowerCase().includes(q) ||
        p.tourists.some(t => (t.name || '').toLowerCase().includes(q))
      );
    }

    if (filterMode === 'active') {
      filtered = filtered.filter(p => p.id === activeProfileId);
    } else if (filterMode === 'inactive') {
      filtered = filtered.filter(p => p.id !== activeProfileId);
    }

    // Sort: active first, then by updatedAt desc
    filtered.sort((a, b) => {
      if (a.id === activeProfileId) return -1;
      if (b.id === activeProfileId) return 1;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    });

    // Update count badge & KPI / stats cards
    const totalProfilesCount = Object.keys(profiles).length;
    const activeProfilesCount = activeProfileId && profiles[activeProfileId] ? 1 : 0;
    const inactiveProfilesCount = Math.max(0, totalProfilesCount - activeProfilesCount);
    els.profileCount.textContent = totalProfilesCount;
    const kpiTotalEl = document.getElementById('kpi-total-profiles') || document.getElementById('stat-total');
    const kpiActiveEl = document.getElementById('kpi-active-profiles') || document.getElementById('stat-active');
    const statInactiveEl = document.getElementById('stat-inactive');
    if (kpiTotalEl) kpiTotalEl.textContent = totalProfilesCount;
    if (kpiActiveEl) kpiActiveEl.textContent = activeProfilesCount;
    if (statInactiveEl) statInactiveEl.textContent = inactiveProfilesCount;

    // Render
    if (filtered.length === 0) {
      els.profilesContainer.innerHTML = `
        <div class="empty-state">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
            <circle cx="9" cy="7" r="4"/>
            <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
            <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
          </svg>
          <h3>No profiles found</h3>
          <p>${searchQuery || filterMode !== 'all' ? 'Try adjusting your search or filter' : 'Create your first booking profile to get started'}</p>
          <button class="btn btn-primary" id="btn-empty-create">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
            ${searchQuery || filterMode !== 'all' ? 'Clear Filters' : 'Create Profile'}
          </button>
        </div>
      `;
      updatePagination(0);
      return;
    }

    // Pagination: show up to 6 per page
    const totalPages = Math.ceil(filtered.length / PROFILES_PER_PAGE);
    if (currentPage > totalPages) currentPage = totalPages;
    const startIdx = (currentPage - 1) * PROFILES_PER_PAGE;
    const pageItems = filtered.slice(startIdx, startIdx + PROFILES_PER_PAGE);

    els.profilesContainer.innerHTML = pageItems.map(profile => renderProfileCard(profile)).join('');

    // Attach event listeners to new cards
    attachCardListeners();

    // Update pagination controls
    updatePagination(filtered.length);
  }

  function updatePagination(totalCount) {
    const pagination = document.getElementById('pagination');
    const prevBtn = document.getElementById('btn-prev-page');
    const nextBtn = document.getElementById('btn-next-page');
    const infoEl = document.getElementById('pagination-info');
    if (!pagination || !prevBtn || !nextBtn || !infoEl) return;

    const totalPages = Math.ceil(totalCount / PROFILES_PER_PAGE);
    if (totalCount <= PROFILES_PER_PAGE) {
      pagination.style.display = 'none';
      return;
    }

    pagination.style.display = 'flex';
    prevBtn.disabled = currentPage <= 1;
    nextBtn.disabled = currentPage >= totalPages;
    infoEl.textContent = `Page ${currentPage} of ${totalPages}`;
  }

  function renderProfileCard(profile) {
    const isActive = profile.id === activeProfileId;
    const touristCount = profile.tourists.filter(t => t.name).length;

    // Format date
    const updated = profile.updatedAt ? new Date(profile.updatedAt).toLocaleDateString(undefined, {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
    }) : 'Never';

    return `
      <article class="profile-card ${isActive ? 'active' : ''}" data-id="${profile.id}">
        <div class="profile-header">
          <div class="profile-identity">
            <div class="profile-avatar-badge" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z"/></svg>
            </div>
            <div>
              <h3 class="profile-title">${escapeHtml(profile.profileTitle || 'Untitled Profile')}</h3>
              
            </div>
          </div>
          <div class="profile-header-right">
            ${isActive ? '<span class="active-badge">Active</span>' : ''}
            <button class="btn btn-ghost btn-sm btn-duplicate" data-id="${profile.id}" title="Duplicate" aria-label="Duplicate profile">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
            </button>
            <button class="btn btn-ghost btn-sm btn-danger btn-delete" data-id="${profile.id}" title="Delete" aria-label="Delete profile">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
            </button>
          </div>
        </div>

        <div class="profile-fields">
          <div class="field-item">
            <span class="field-icon" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-4"/></svg></span>
            <div class="field-text">
              <div class="field-label">Entry Gate</div>
              <div class="field-value ${profile.entryGate ? '' : 'empty'}">${escapeHtml(profile.entryGate || 'Not set')}</div>
            </div>
          </div>
          <div class="field-item">
            <span class="field-icon" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg></span>
            <div class="field-text">
              <div class="field-label">Updated</div>
              <div class="field-value">${escapeHtml(updated)}</div>
            </div>
          </div>
        </div>

        <div class="profile-footer">
          <div class="tourist-count">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
            ${touristCount} / ${MAX_TOURISTS} Tourists
          </div>
          <div class="profile-footer-actions">
            <button class="btn btn-secondary btn-sm btn-edit" data-id="${profile.id}">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
              Edit
            </button>
            <label class="card-toggle" title="${isActive ? 'Turn OFF (Deactivate)' : 'Turn ON (Set Active)'}" aria-label="Toggle active profile">
              <input type="checkbox" class="toggle-card-active" data-id="${profile.id}" ${isActive ? 'checked' : ''}>
              <span class="card-toggle-slider"></span>
            </label>
          </div>
        </div>
      </article>
    `;
  }

  function attachCardListeners() {
    // Edit buttons
    document.querySelectorAll('.btn-edit').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!requireActiveSubscription()) return;
        openEditModal(btn.dataset.id);
      });
    });

    // Round ON/OFF active toggle switches (only 1 card active at a time)
    document.querySelectorAll('.toggle-card-active').forEach(toggle => {
      toggle.addEventListener('change', async (e) => {
        e.stopPropagation();
        if (!requireActiveSubscription()) {
          toggle.checked = !toggle.checked;
          return;
        }
        const id = toggle.dataset.id;
        if (toggle.checked) {
          activeProfileId = id;
          await saveProfiles();
          renderProfiles();
          showToast('Profile activated', 'success');
        } else {
          activeProfileId = null;
          await saveProfiles();
          renderProfiles();
          showToast('Profile deactivated', 'info');
        }
      });
    });

    // Duplicate buttons
    document.querySelectorAll('.btn-duplicate').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!requireActiveSubscription()) return;
        duplicateProfile(btn.dataset.id);
      });
    });

    // Activate buttons
    document.querySelectorAll('.btn-activate').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!requireActiveSubscription()) return;
        setActiveProfile(btn.dataset.id);
      });
    });

    // Delete buttons
    document.querySelectorAll('.btn-delete').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!requireActiveSubscription()) return;
        deleteProfile(btn.dataset.id);
      });
    });

    // Re-apply subscription lock state after card DOM rebuild
    // Guarded so a stale/older cached copy of this script can never crash the
    // dashboard with "applySubscriptionLockUI is not defined".
    if (typeof applySubscriptionLockUI === 'function') {
      applySubscriptionLockUI(isSubscriptionActiveNow());
    }
  }

  // ============================================
  // MODAL MANAGEMENT
  // ============================================

  function openCreateModal() {
    if (!requireActiveSubscription()) return;
    editingProfileId = null;
    els.modalTitle.textContent = 'New Profile';
    clearForm();
    openModal();
  }

  function openEditModal(profileId) {
    if (!requireActiveSubscription()) return;
    const profile = profiles[profileId];
    if (!profile) {
      showToast('Profile not found', 'error');
      return;
    }
    editingProfileId = profileId;
    els.modalTitle.textContent = 'Edit Profile';
    populateForm(profile);
    openModal();
  }

  function openModal() {
    els.modal.classList.add('open');
    document.body.style.overflow = 'hidden';
    // Focus first input
    setTimeout(() => {
      document.getElementById('profile-title')?.focus();
    }, 100);
  }

  function closeModal() {
    els.modal.classList.remove('open');
    document.body.style.overflow = '';
    editingProfileId = null;
  }

  // ============================================
  // PROFILE ACTIONS
  // ============================================

  async function saveProfile() {
    if (!requireActiveSubscription()) return;
    // Validate before saving
    if (!validateForm()) {
      return;
    }

    const data = getProfileDataFromForm();

    if (editingProfileId) {
      // Update existing
      profiles[editingProfileId] = {
        ...profiles[editingProfileId],
        ...data,
        id: editingProfileId,
        updatedAt: Date.now()
      };
      showToast('Profile updated', 'success');
    } else {
      // Create new
      const newProfile = {
        ...data,
        id: generateId(),
        createdAt: Date.now()
      };
      profiles[newProfile.id] = newProfile;
      showToast('Profile created', 'success');
    }

    await saveProfiles();
    closeModal();
    currentPage = 1;
    renderProfiles();
  }

  async function duplicateProfile(profileId) {
    if (!requireActiveSubscription()) return;
    const profile = profiles[profileId];
    if (!profile) return;

    const newProfile = {
      ...profile,
      id: generateId(),
      profileTitle: (profile.profileTitle || 'Profile') + ' (Copy)',
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    profiles[newProfile.id] = newProfile;
    await saveProfiles();
    showToast('Profile duplicated', 'success');
    currentPage = 1;
    renderProfiles();
  }

  async function setActiveProfile(profileId) {
    if (!requireActiveSubscription()) return;
    const profile = profiles[profileId];
    if (!profile) return;

    activeProfileId = profileId;
    await saveProfiles();
    showToast(`"${profile.profileTitle}" set as active profile`, 'success');
    currentPage = 1;
    renderProfiles();
  }

  async function deleteProfile(profileId) {
    if (!requireActiveSubscription()) return;
    const profile = profiles[profileId];
    if (!profile) return;

    if (!confirm(`Delete "${profile.profileTitle}"? This cannot be undone.`)) {
      return;
    }

    delete profiles[profileId];
    if (activeProfileId === profileId) {
      activeProfileId = null;
    }
    await saveProfiles();
    showToast('Profile deleted', 'success');
    currentPage = 1;
    renderProfiles();
  }

  // ============================================
  // EVENT LISTENERS
  // ============================================

  function initEventListeners() {
    // Create profile (button removed from header; empty-state button handles creation)
    if (els.btnCreateProfile) {
      els.btnCreateProfile.addEventListener('click', openCreateModal);
    }

    // Empty-state button (rendered dynamically by renderProfiles)
    els.profilesContainer.addEventListener('click', (e) => {
      const btn = e.target.closest('#btn-empty-create');
      if (!btn) return;
      e.preventDefault();
      if (!requireActiveSubscription()) return;
      if (searchQuery || filterMode !== 'all') {
        // Clear filters
        currentPage = 1;
        searchQuery = '';
        els.searchInput.value = '';
        filterMode = 'all';
        els.filterSelect.value = 'all';
        renderProfiles();
      } else {
        openCreateModal();
      }
    });

    // Search
    els.searchInput.addEventListener('input', (e) => {
      currentPage = 1;
      searchQuery = e.target.value.trim();
      renderProfiles();
    });

    // Filter
    els.filterSelect.addEventListener('change', (e) => {
      currentPage = 1;
      filterMode = e.target.value;
      renderProfiles();
    });

    // Pagination: Previous
    const btnPrev = document.getElementById('btn-prev-page');
    if (btnPrev) {
      btnPrev.addEventListener('click', () => {
        if (currentPage > 1) {
          currentPage--;
          renderProfiles();
        }
      });
    }

    // Pagination: Next
    const btnNext = document.getElementById('btn-next-page');
    if (btnNext) {
      btnNext.addEventListener('click', () => {
        currentPage++;
        renderProfiles();
      });
    }

    // Modal
    els.modalClose.addEventListener('click', closeModal);
    els.btnCancel.addEventListener('click', closeModal);
    els.modal.addEventListener('click', (e) => {
      if (e.target === els.modal) closeModal();
    });

    // Form submit
    els.profileForm.addEventListener('submit', (e) => {
      e.preventDefault();
      saveProfile();
    });

    // Tourist management
    els.btnAddTourist.addEventListener('click', () => addTouristRow());

    // Delegate tourist row buttons
    els.touristContainer.addEventListener('click', (e) => {
      const dupBtn = e.target.closest('.btn-duplicate-tourist');
      const remBtn = e.target.closest('.btn-remove-tourist');
      if (dupBtn) {
        duplicateTouristRow(parseInt(dupBtn.dataset.index));
      } else if (remBtn) {
        removeTouristRow(parseInt(remBtn.dataset.index));
      }
    });

    // Keyboard: Escape to close modal
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && els.modal.classList.contains('open')) {
        closeModal();
      }
    });
  }

  // ============================================
  // INITIALIZATION
  // ============================================

  let dashboardInitialized = false;

  const PORTAL_LOGIN_KEY = 'ysfillxPortalLogin';

  async function loadPortalLogin() {
    try {
      const res = await chrome.storage.local.get([PORTAL_LOGIN_KEY, 'ysfillxLastCaptcha']);
      const saved = res[PORTAL_LOGIN_KEY] || {};
      const emailEl = document.getElementById('portal-login-email');
      const passEl = document.getElementById('portal-login-password');
      const autoEl = document.getElementById('portal-autofill-login');
      const statusEl = document.getElementById('portal-login-status');
      if (emailEl) emailEl.value = saved.loginEmail || '';
      if (passEl) passEl.value = saved.loginPassword || '';
      if (autoEl) autoEl.checked = saved.autofillLogin !== false;
      if (statusEl) {
        statusEl.style.display = (saved.loginEmail || saved.loginPassword) ? 'inline-flex' : 'none';
      }

      const lastCaptcha = res.ysfillxLastCaptcha;
      if (lastCaptcha && lastCaptcha.dataUrl) {
        const captchaImgEl = document.getElementById('portal-captcha-img');
        const captchaPlaceholderEl = document.getElementById('portal-captcha-placeholder');
        const captchaUrlEl = document.getElementById('portal-captcha-url');
        if (captchaImgEl) {
          captchaImgEl.src = lastCaptcha.dataUrl;
          captchaImgEl.style.display = 'block';
        }
        if (captchaPlaceholderEl) captchaPlaceholderEl.style.display = 'none';
        if (captchaUrlEl && lastCaptcha.src) {
          captchaUrlEl.textContent = `Src: ${lastCaptcha.src} (Saved canvas copy — no reload)`;
          captchaUrlEl.style.display = 'block';
        }
      }
    } catch (err) {
      log('Failed to load portal login:', err);
    }
  }

  function setupPortalLoginCard() {
    const form = document.getElementById('portal-login-form');
    const toggleEmailBtn = document.getElementById('toggle-portal-login-email');
    const togglePassBtn = document.getElementById('toggle-portal-login-password');
    const deleteBtn = document.getElementById('btn-delete-portal-login');
    const emailEl = document.getElementById('portal-login-email');
    const passEl = document.getElementById('portal-login-password');

    if (toggleEmailBtn && emailEl) {
      toggleEmailBtn.addEventListener('click', () => {
        emailEl.type = emailEl.type === 'password' ? 'text' : 'password';
      });
    }

    if (togglePassBtn && passEl) {
      togglePassBtn.addEventListener('click', () => {
        passEl.type = passEl.type === 'password' ? 'text' : 'password';
      });
    }

    if (deleteBtn) {
      deleteBtn.addEventListener('click', async () => {
        if (!requireActiveSubscription()) return;
        await chrome.storage.local.remove(PORTAL_LOGIN_KEY);
        if (emailEl) emailEl.value = '';
        if (passEl) passEl.value = '';
        const autoEl = document.getElementById('portal-autofill-login');
        if (autoEl) autoEl.checked = false;
        const statusEl = document.getElementById('portal-login-status');
        if (statusEl) statusEl.style.display = 'none';
        showToast('MPOnline Portal Login deleted', 'info');
      });
    }

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!requireActiveSubscription()) return;
        const autoEl = document.getElementById('portal-autofill-login');
        const data = {
          loginEmail: emailEl ? emailEl.value.trim() : '',
          loginPassword: passEl ? passEl.value : '',
          autofillLogin: autoEl ? autoEl.checked : false
        };
        await chrome.storage.local.set({ [PORTAL_LOGIN_KEY]: data });
        await loadPortalLogin();
        showToast('MPOnline Kiosk Login saved for all profiles!', 'success');
      });
    }

    // Manual Captcha Helper wiring
    const fetchCaptchaBtn = document.getElementById('btn-fetch-portal-captcha');
    const fillCaptchaBtn = document.getElementById('btn-fill-portal-captcha');
    const captchaImgEl = document.getElementById('portal-captcha-img');
    const captchaPlaceholderEl = document.getElementById('portal-captcha-placeholder');
    const captchaUrlEl = document.getElementById('portal-captcha-url');
    const captchaAnswerEl = document.getElementById('portal-captcha-answer');

    const loadPortalCaptcha = async () => {
      if (!requireActiveSubscription()) return;
      try {
        const res = await chrome.runtime.sendMessage({ type: 'GET_CAPTCHA_INFO' });
        if (!res || !res.success) {
          if (captchaImgEl) captchaImgEl.style.display = 'none';
          if (captchaPlaceholderEl) {
            captchaPlaceholderEl.textContent = res?.error || 'Open portal login tab first';
            captchaPlaceholderEl.style.display = 'inline';
          }
          if (captchaUrlEl) captchaUrlEl.style.display = 'none';
          showToast(res?.error || 'Could not load captcha from portal tab', 'warning');
          return;
        }

        if (res.dataUrl && captchaImgEl) {
          captchaImgEl.src = res.dataUrl;
          captchaImgEl.style.display = 'block';
          if (captchaPlaceholderEl) captchaPlaceholderEl.style.display = 'none';
        }
        if (res.src && captchaUrlEl) {
          captchaUrlEl.textContent = `Src: ${res.src} (Live frozen copy — no reload)`;
          captchaUrlEl.style.display = 'block';
        }
        if (res.currentAnswer && captchaAnswerEl && !captchaAnswerEl.value) {
          captchaAnswerEl.value = res.currentAnswer;
        }
        showToast('Captcha loaded from portal tab', 'success');
      } catch (err) {
        showToast(`Captcha error: ${err.message}`, 'error');
      }
    };

    const submitPortalCaptcha = async () => {
      if (!requireActiveSubscription()) return;
      const answer = captchaAnswerEl ? captchaAnswerEl.value.trim() : '';
      if (!answer) {
        showToast('Please enter the captcha answer first', 'warning');
        captchaAnswerEl?.focus();
        return;
      }
      if (fillCaptchaBtn) fillCaptchaBtn.disabled = true;
      try {
        const res = await chrome.runtime.sendMessage({
          type: 'FILL_CAPTCHA_ANSWER',
          answer
        });
        if (res?.success) {
          showToast('Captcha answer filled on portal page!', 'success');
        } else {
          showToast(res?.error || 'Failed to fill captcha on page', 'error');
        }
      } catch (err) {
        showToast(`Error: ${err.message}`, 'error');
      } finally {
        if (fillCaptchaBtn) fillCaptchaBtn.disabled = false;
      }
    };

    if (fetchCaptchaBtn) fetchCaptchaBtn.addEventListener('click', loadPortalCaptcha);
    if (fillCaptchaBtn) fillCaptchaBtn.addEventListener('click', submitPortalCaptcha);
    if (captchaAnswerEl) {
      captchaAnswerEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitPortalCaptcha();
        }
      });
    }
  }

  const GMAIL_SETUP_KEY = 'ysfillxGmailSetup';

  async function readGmailSetup() {
    try {
      const res = await chrome.storage.local.get(GMAIL_SETUP_KEY);
      const raw = res[GMAIL_SETUP_KEY];
      if (!raw) return { provider: 'gmail', email: '', password: '' };

      const secure = window.YS_Secure;
      if (secure && secure.isEncryptedBlob && secure.isEncryptedBlob(raw)) {
        const data = await secure.decryptJson(raw);
        if (data && typeof data === 'object') {
          return {
            provider: String(data.provider || 'gmail'),
            email: String(data.email || ''),
            password: String(data.password || '')
          };
        }
        return { provider: 'gmail', email: '', password: '' };
      }

      // Legacy plaintext shape — migrate to encrypted storage.
      if (raw && typeof raw === 'object' && (raw.gmailUser || raw.gmailAppPassword)) {
        const legacy = {
          provider: 'gmail',
          email: String(raw.gmailUser || ''),
          password: String(raw.gmailAppPassword || '')
        };
        if (secure && secure.encryptJson) {
          const encrypted = await secure.encryptJson(legacy);
          if (encrypted) {
            await chrome.storage.local.set({ [GMAIL_SETUP_KEY]: encrypted });
          }
        }
        return legacy;
      }
    } catch (err) {
      log('Failed to load Gmail setup:', err);
    }
    return { provider: 'gmail', email: '', password: '' };
  }

  async function loadGmailSetup() {
    const saved = await readGmailSetup();
    const providerEl = document.getElementById('mail-provider');
    const emailEl = document.getElementById('gmail-setup-email');
    const passEl = document.getElementById('gmail-setup-password');
    const statusEl = document.getElementById('gmail-setup-status');
    if (providerEl) providerEl.value = saved.provider || 'gmail';
    if (emailEl) emailEl.value = saved.email || '';
    if (passEl) passEl.value = saved.password || '';
    if (statusEl) {
      statusEl.style.display = saved.email && saved.password ? 'inline-flex' : 'none';
    }
  }

  function openGmailSetupModal() {
    if (!requireActiveSubscription()) return;
    const modal = document.getElementById('gmail-setup-modal');
    if (!modal) return;
    modal.classList.add('open');
    document.body.style.overflow = 'hidden';
    setTimeout(() => document.getElementById('gmail-setup-email')?.focus(), 100);
  }

  function closeGmailSetupModal() {
    const modal = document.getElementById('gmail-setup-modal');
    if (!modal) return;
    modal.classList.remove('open');
    document.body.style.overflow = '';
  }

  function setupGmailSetup() {
    const navBtn = document.getElementById('nav-gmail-setup');
    const modal = document.getElementById('gmail-setup-modal');
    const closeBtn = document.getElementById('gmail-setup-close');
    const cancelBtn = document.getElementById('btn-cancel-gmail-setup');
    const form = document.getElementById('gmail-setup-form');
    const providerEl = document.getElementById('mail-provider');
    const emailEl = document.getElementById('gmail-setup-email');
    const passEl = document.getElementById('gmail-setup-password');
    const togglePassBtn = document.getElementById('toggle-gmail-setup-password');
    const deleteBtn = document.getElementById('btn-delete-gmail-setup');
    const testBtn = document.getElementById('btn-test-gmail-setup');
    const statusEl = document.getElementById('gmail-setup-status');

    if (navBtn) navBtn.addEventListener('click', openGmailSetupModal);
    if (closeBtn) closeBtn.addEventListener('click', closeGmailSetupModal);
    if (cancelBtn) cancelBtn.addEventListener('click', closeGmailSetupModal);
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeGmailSetupModal();
      });
    }

    if (togglePassBtn && passEl) {
      togglePassBtn.addEventListener('click', () => {
        passEl.type = passEl.type === 'password' ? 'text' : 'password';
      });
    }

    if (deleteBtn) {
      deleteBtn.addEventListener('click', async () => {
        if (!requireActiveSubscription()) return;
        await chrome.storage.local.remove(GMAIL_SETUP_KEY);
        if (providerEl) providerEl.value = 'gmail';
        if (emailEl) emailEl.value = '';
        if (passEl) passEl.value = '';
        if (passEl) passEl.type = 'password';
        if (statusEl) statusEl.style.display = 'none';
        showToast('Mail setup removed', 'info');
      });
    }

    if (testBtn) {
      testBtn.addEventListener('click', async () => {
        if (!requireActiveSubscription()) return;
        const provider = providerEl ? providerEl.value : 'gmail';
        const email = emailEl ? emailEl.value.trim() : '';
        const password = passEl ? passEl.value.replace(/\s+/g, '') : '';
        if (!email || !password) {
          showToast('Enter email and app password first', 'warning');
          return;
        }
        try {
          const baseUrl = await getApiBaseUrl();
          const resp = await fetch(baseUrl + '/test-mail', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mail_provider: provider, gmail_user: email, gmail_app_password: password })
          });
          const data = await resp.json();
          if (data && data.ok) {
            showToast('Connection OK: ' + provider, 'success');
          } else {
            showToast('Connection failed: ' + (data && data.error ? data.error : 'unknown'), 'error');
          }
        } catch (e) {
          showToast('Test failed: ' + (e && e.message ? e.message : e), 'error');
        }
      });
    }

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!requireActiveSubscription()) return;
        const provider = providerEl ? providerEl.value : 'gmail';
        const gmailUser = emailEl ? emailEl.value.trim() : '';
        const gmailAppPassword = passEl ? passEl.value.replace(/\s+/g, '') : '';
        if (!gmailUser) {
          showToast('Please enter email address', 'warning');
          emailEl?.focus();
          return;
        }
        if (!gmailAppPassword) {
          showToast('Please enter app password', 'warning');
          passEl?.focus();
          return;
        }
        const secure = window.YS_Secure;
        if (!secure || !secure.encryptJson) {
          showToast('Secure storage unavailable. Reload the extension and retry.', 'error');
          return;
        }
        const encrypted = await secure.encryptJson({
          provider: provider,
          email: gmailUser,
          password: gmailAppPassword,
          updatedAt: new Date().toISOString()
        });
        if (!encrypted) {
          showToast('Could not secure the credentials. Please retry.', 'error');
          return;
        }
        await chrome.storage.local.set({ [GMAIL_SETUP_KEY]: encrypted });
        await loadGmailSetup();
        closeGmailSetupModal();
        showToast('Mail setup saved securely. OTP auto-fetch will use this inbox.', 'success');
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modal && modal.classList.contains('open')) {
        closeGmailSetupModal();
      }
    });
  }

  const SERVER_CONFIG_KEY = 'ysfillxServerConfig';
  const DEFAULT_API_BASE_URL = 'http://localhost:8765';

  function normalizeServerBaseUrl(value) {
    return String(value || '').trim().replace(/\/+$/, '');
  }

  function isValidHttpUrl(value) {
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch (_) {
      return false;
    }
  }

  async function readEnvApiBaseUrl() {
    try {
      const resp = await chrome.runtime.sendMessage({ type: 'GET_API_BASE_URL' });
      if (resp && resp.apiBaseUrl) return normalizeServerBaseUrl(resp.apiBaseUrl);
    } catch (_) {
      // ignore
    }
    return '';
  }

  async function loadServerSetup() {
    let apiBaseUrl = DEFAULT_API_BASE_URL;
    let source = 'default';
    try {
      const res = await chrome.storage.local.get(SERVER_CONFIG_KEY);
      const saved = res[SERVER_CONFIG_KEY];
      const stored = saved && normalizeServerBaseUrl(saved.apiBaseUrl);
      if (stored) {
        apiBaseUrl = stored;
        source = 'saved';
      }
    } catch (err) {
      log('Failed to load server setup:', err);
    }
    if (source === 'default') {
      const fromEnv = await readEnvApiBaseUrl();
      if (fromEnv) {
        apiBaseUrl = fromEnv;
        source = 'env';
      }
    }
    const urlEl = document.getElementById('server-setup-url');
    const statusEl = document.getElementById('server-setup-status');
    if (urlEl) urlEl.value = apiBaseUrl;
    if (statusEl) {
      statusEl.textContent = source === 'env' ? 'From .env' : 'Saved';
      statusEl.style.display = source === 'default' ? 'none' : 'inline-flex';
    }
  }

  function openServerSetupModal() {
    const modal = document.getElementById('server-setup-modal');
    if (!modal) return;
    modal.classList.add('open');
    document.body.style.overflow = 'hidden';
    setTimeout(() => document.getElementById('server-setup-url')?.focus(), 100);
  }

  function closeServerSetupModal() {
    const modal = document.getElementById('server-setup-modal');
    if (!modal) return;
    modal.classList.remove('open');
    document.body.style.overflow = '';
  }

  function setupServerSetup() {
    const navBtn = document.getElementById('nav-server-setup');
    const modal = document.getElementById('server-setup-modal');
    const closeBtn = document.getElementById('server-setup-close');
    const cancelBtn = document.getElementById('btn-cancel-server-setup');
    const form = document.getElementById('server-setup-form');
    const urlEl = document.getElementById('server-setup-url');
    const deleteBtn = document.getElementById('btn-delete-server-setup');
    const statusEl = document.getElementById('server-setup-status');

    if (navBtn) navBtn.addEventListener('click', openServerSetupModal);
    if (closeBtn) closeBtn.addEventListener('click', closeServerSetupModal);
    if (cancelBtn) cancelBtn.addEventListener('click', closeServerSetupModal);
    if (modal) {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeServerSetupModal();
      });
    }

    if (deleteBtn) {
      deleteBtn.addEventListener('click', async () => {
        if (!requireActiveSubscription()) return;
        await chrome.storage.local.remove(SERVER_CONFIG_KEY);
        if (urlEl) urlEl.value = DEFAULT_API_BASE_URL;
        if (statusEl) statusEl.style.display = 'inline-flex';
        showToast('Server URL reset to default', 'info');
      });
    }

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!requireActiveSubscription()) return;
        const apiBaseUrl = normalizeServerBaseUrl(urlEl ? urlEl.value : '');
        if (!isValidHttpUrl(apiBaseUrl)) {
          showToast('Enter a valid http:// or https:// server URL', 'warning');
          urlEl?.focus();
          return;
        }
        await chrome.storage.local.set({
          [SERVER_CONFIG_KEY]: { apiBaseUrl, updatedAt: new Date().toISOString() }
        });
        await loadServerSetup();
        closeServerSetupModal();
        showToast('Server URL saved. Captcha & OTP calls will use it.', 'success');
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && modal && modal.classList.contains('open')) {
        closeServerSetupModal();
      }
    });
  }

  function pad2(num) {
    return String(Math.max(0, Math.floor(num))).padStart(2, '0');
  }

  function formatPlanDate(ms) {
    if (!ms) return '--';
    try {
      return new Date(ms).toLocaleString(undefined, {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (_) {
      return '--';
    }
  }

  function renderSubscriptionPlanCard(state) {
    const cardEl = document.getElementById('sidebar-plan-card');
    if (!cardEl) return;

    const statusBadge = document.getElementById('plan-status-badge');
    const planNameEl = document.getElementById('plan-name');
    const daysValEl = document.getElementById('plan-days-value');
    const daysUnitEl = document.getElementById('plan-days-unit');
    const durationChipEl = document.getElementById('plan-duration-chip');
    const liveTimerEl = document.getElementById('plan-live-timer');
    const progressBarEl = document.getElementById('plan-progress-bar');
    const expiryLineEl = document.getElementById('plan-expiry-line');

    const active = Boolean(state && state.active === true);
    const metrics = window.YS_Subscription?.getPlanMetrics
      ? window.YS_Subscription.getPlanMetrics(state)
      : {
          expired: !active,
          expiresMs: null,
          totalDays: null,
          remainingMs: 0,
          days: 0,
          hours: 0,
          minutes: 0,
          seconds: 0,
          daysCeiling: 0,
          percentLeft: active ? 100 : 0
        };

    const isWarning = active && !metrics.expired && metrics.expiresMs !== null && metrics.daysCeiling <= 3;
    cardEl.classList.toggle('is-expired', !active || metrics.expired);
    cardEl.classList.toggle('is-warning', isWarning);

    if (statusBadge) {
      statusBadge.textContent = !active || metrics.expired ? 'Expired' : isWarning ? 'Expiring Soon' : 'Active';
    }

    if (planNameEl) {
      const rawPlan = state && state.plan ? String(state.plan).trim() : '';
      planNameEl.textContent = rawPlan || (active ? 'Active Plan' : 'Subscription Plan');
    }

    if (durationChipEl) {
      if (metrics.totalDays && metrics.totalDays > 0) {
        durationChipEl.textContent = `${metrics.totalDays} Days Plan`;
        durationChipEl.style.display = 'inline-block';
      } else {
        durationChipEl.style.display = 'none';
      }
    }

    if (!active || metrics.expired) {
      if (daysValEl) daysValEl.textContent = '0';
      if (daysUnitEl) daysUnitEl.textContent = 'Days Left';
      if (liveTimerEl) liveTimerEl.textContent = 'Plan Expired — Extension Deactivated';
      if (progressBarEl) progressBarEl.style.width = '0%';
      if (expiryLineEl) {
        expiryLineEl.textContent = metrics.expiresMs
          ? `Expired on: ${formatPlanDate(metrics.expiresMs)}`
          : 'Plan expired. Contact support to renew.';
      }
      return;
    }

    if (metrics.expiresMs !== null) {
      if (daysValEl) {
        daysValEl.textContent = metrics.days === 0 && metrics.remainingMs > 0 ? '< 1' : String(metrics.days);
      }
      if (daysUnitEl) {
        daysUnitEl.textContent = metrics.days <= 1 ? 'Day Left' : 'Days Left';
      }
      if (liveTimerEl) {
        liveTimerEl.textContent = `${metrics.days}d ${pad2(metrics.hours)}h ${pad2(metrics.minutes)}m ${pad2(metrics.seconds)}s remaining`;
      }
      if (progressBarEl) {
        progressBarEl.style.width = `${metrics.percentLeft}%`;
      }
      if (expiryLineEl) {
        expiryLineEl.textContent = `Valid Till: ${formatPlanDate(metrics.expiresMs)}`;
      }
    } else if (typeof state.daysRemaining === 'number') {
      if (daysValEl) daysValEl.textContent = String(state.daysRemaining);
      if (daysUnitEl) daysUnitEl.textContent = state.daysRemaining === 1 ? 'Day Left' : 'Days Left';
      if (liveTimerEl) {
        liveTimerEl.textContent = metrics.totalDays
          ? `${state.daysRemaining} of ${metrics.totalDays} days remaining`
          : 'Subscription active';
      }
      if (progressBarEl) progressBarEl.style.width = `${metrics.percentLeft}%`;
      if (expiryLineEl) expiryLineEl.textContent = 'Status: Active';
    } else {
      if (daysValEl) daysValEl.textContent = 'Active';
      if (daysUnitEl) daysUnitEl.textContent = '';
      if (liveTimerEl) liveTimerEl.textContent = 'Subscription is active';
      if (progressBarEl) progressBarEl.style.width = '100%';
      if (expiryLineEl) expiryLineEl.textContent = 'Status: Active';
    }
  }

  function startPlanCountdownTimer() {
    if (planCountdownTimer) {
      clearInterval(planCountdownTimer);
      planCountdownTimer = null;
    }
    planCountdownTimer = setInterval(() => {
      if (!currentSubscriptionState || !currentSubscriptionState.authenticated) return;
      renderSubscriptionPlanCard(currentSubscriptionState);
      if (
        currentSubscriptionState.active === true &&
        currentSubscriptionState.expiresAt &&
        window.YS_Subscription?.getPlanMetrics
      ) {
        const metrics = window.YS_Subscription.getPlanMetrics(currentSubscriptionState);
        if (metrics.expired) {
          applyDashboardAuthState();
        }
      }
    }, 1000);
  }

  function stopPlanCountdownTimer() {
    if (planCountdownTimer) {
      clearInterval(planCountdownTimer);
      planCountdownTimer = null;
    }
  }

  function applySubscriptionLockUI(active) {
    const expiredBanner = document.getElementById('dashboard-expired-banner');
    const expiredDesc = document.getElementById('dashboard-expired-desc');
    const navGmailBtn = document.getElementById('nav-gmail-setup');
    const portalCard = document.getElementById('portal-login-card');
    const toolbar = document.querySelector('.toolbar');
    const profilesEl = document.getElementById('profiles-container');

    if (expiredBanner) {
      expiredBanner.classList.toggle('visible', !active);
    }
    if (!active && expiredDesc) {
      const planLabel = currentSubscriptionState?.plan ? ` (${currentSubscriptionState.plan})` : '';
      expiredDesc.textContent =
        `Your subscription plan${planLabel} has expired. Profiles, Kiosk Login, Gmail Setup, and all autofill & automation services are deactivated until the admin renews or extends your subscription.`;
    }

    if (!active) {
      closeModal();
      closeGmailSetupModal();
    }

    if (els.btnCreateProfile) {
      els.btnCreateProfile.disabled = !active;
      els.btnCreateProfile.classList.toggle('is-disabled', !active);
    }
    if (navGmailBtn) {
      navGmailBtn.disabled = !active;
      navGmailBtn.classList.toggle('is-disabled', !active);
    }

    [portalCard, toolbar, profilesEl].forEach((container) => {
      if (!container) return;
      container.classList.toggle('subscription-locked', !active);
      container.querySelectorAll('input, select, textarea, button').forEach((ctrl) => {
        ctrl.disabled = !active;
      });
    });
  }

  function updateDashboardUserLabel(state) {
    const userEl = document.getElementById('dashboard-username');
    const avatarEl = document.getElementById('user-avatar-initial');
    const menuWrap = document.querySelector('.user-menu-wrap');
    if (!userEl && !avatarEl) return;
    const isSignedIn = state && (state.active === true || state.authenticated === true);
    const username = isSignedIn ? String(state.username || '') : '';
    if (userEl) {
      userEl.textContent = username;
      userEl.style.display = username ? 'block' : 'none';
    }
    if (avatarEl) {
      // Single letter avatar built from the logged-in username
      avatarEl.textContent = username ? username.trim().charAt(0).toUpperCase() : '';
    }
    if (menuWrap) {
      menuWrap.style.display = username ? 'flex' : 'none';
    }
  }

  async function applyDashboardAuthState(options = {}) {
    const authGate = document.getElementById('auth-gate');
    const appEl = document.getElementById('dashboard-app');
    let state = { authenticated: false, active: false };
    try {
      if (window.YS_Subscription) {
        state = await window.YS_Subscription.getSubscriptionState({
          forceRefresh: options.recheck === true
        });
      } else {
        state = { authenticated: false, active: false, message: 'Subscription module failed to load.' };
      }
    } catch (_) {
      state = { authenticated: false, active: false, message: 'Subscription service unavailable. Please reload.' };
    }
    currentSubscriptionState = state || { authenticated: false, active: false };
    const active = state && state.active === true;
    const canOpenDashboard = Boolean(state && (active || state.authenticated === true));
    updateDashboardUserLabel(state);

    if (canOpenDashboard) {
      if (authGate) authGate.hidden = true;
      if (appEl) appEl.style.display = 'flex';
      if (!dashboardInitialized) {
        dashboardInitialized = true;
        await loadProfiles();
        await loadPortalLogin();
        await loadGmailSetup();
        await loadServerSetup();
        initEventListeners();
        renderProfiles();
        log('Dashboard ready');
      } else {
        await loadProfiles();
        await loadPortalLogin();
        await loadGmailSetup();
        await loadServerSetup();
        renderProfiles();
      }
      renderSubscriptionPlanCard(state);
      if (typeof applySubscriptionLockUI === 'function') {
        applySubscriptionLockUI(active);
      }
      startPlanCountdownTimer();
    } else {
      stopPlanCountdownTimer();
      if (appEl) appEl.style.display = 'none';
      if (authGate) authGate.hidden = false;
      const usernameInput = document.getElementById('dashboard-login-username');
      if (usernameInput && !usernameInput.value) usernameInput.focus();
      const loginError = document.getElementById('dashboard-login-error');
      if (loginError && !loginError.textContent && state && state.username && state.message) {
        loginError.textContent = state.message;
        loginError.classList.add('visible');
      }
    }
    return state;
  }

  function setupDashboardAuth() {
    const loginForm = document.getElementById('dashboard-login-form');
    const loginError = document.getElementById('dashboard-login-error');
    const loginUsername = document.getElementById('dashboard-login-username');
    const loginPassword = document.getElementById('dashboard-login-password');
    const loginBtn = document.getElementById('btn-dashboard-login');
    const logoutBtn = document.getElementById('btn-dashboard-logout');
    const headerLogoutBtn = document.getElementById('btn-header-logout');

    if (loginForm) {
      loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!window.YS_Subscription) return;
        if (loginError) {
          loginError.classList.remove('visible');
          loginError.textContent = '';
        }
        if (loginBtn) {
          loginBtn.disabled = true;
          loginBtn.textContent = 'Logging in...';
        }
        try {
          const state = await window.YS_Subscription.loginWithCredentials(
            loginUsername ? loginUsername.value : '',
            loginPassword ? loginPassword.value : ''
          );
          if (state && (state.active === true || state.authenticated === true)) {
            if (loginPassword) loginPassword.value = '';
            await applyDashboardAuthState();
            if (!state.active) {
              showToast('Plan expired. Extension services are deactivated until renewed.', 'warning');
            }
          } else if (loginError) {
            loginError.textContent =
              (state && state.message) || 'Invalid credentials or inactive subscription.';
            loginError.classList.add('visible');
          }
        } catch (err) {
          if (loginError) {
            loginError.textContent = err.message || 'Login failed. Please try again.';
            loginError.classList.add('visible');
          }
        } finally {
          if (loginBtn) {
            loginBtn.disabled = false;
            loginBtn.textContent = 'Login';
          }
        }
      });
    }

    const doLogout = async () => {
      if (!window.YS_Subscription) return;
      await window.YS_Subscription.logoutSession();
      await applyDashboardAuthState();
    };

    if (logoutBtn) logoutBtn.addEventListener('click', doLogout);
    if (headerLogoutBtn) headerLogoutBtn.addEventListener('click', doLogout);

    // Refresh Subscription Plan Status buttons (Sidebar Plan Card + Expired Banner)
    const refreshPlanBtns = [
      document.getElementById('btn-banner-refresh-plan')
    ].filter(Boolean);

    refreshPlanBtns.forEach((btn) => {
      btn.addEventListener('click', async () => {
        const origHtml = btn.innerHTML;
        refreshPlanBtns.forEach((b) => { b.disabled = true; });
        btn.textContent = 'Checking...';
        try {
          const freshState = await applyDashboardAuthState({ recheck: true });
          if (freshState && freshState.active === true) {
            showToast('Subscription is active! All extension services are unlocked.', 'success');
          } else if (freshState && freshState.networkError) {
            showToast('Could not reach subscription server. Check internet connection.', 'error');
          } else {
            showToast('Plan is still expired or inactive. Contact support to renew.', 'warning');
          }
        } finally {
          btn.innerHTML = origHtml;
          refreshPlanBtns.forEach((b) => { b.disabled = false; });
        }
      });
    });

    // Top-right user menu dropdown & utility buttons
    const userMenuBtn = document.getElementById('btn-user-menu');
    const userDropdown = document.getElementById('user-dropdown');
    if (userMenuBtn && userDropdown) {
      userMenuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = userDropdown.classList.toggle('open');
        userMenuBtn.setAttribute('aria-expanded', String(isOpen));
      });
      document.addEventListener('click', () => {
        userDropdown.classList.remove('open');
        userMenuBtn.setAttribute('aria-expanded', 'false');
      });
    }

    const notifBtn = document.getElementById('btn-notifications');
    if (notifBtn) {
      notifBtn.addEventListener('click', () => {
        showToast('All systems ready for MPOnline Safari Auto-Fill.', 'info');
      });
    }

    const goProBtn = document.getElementById('btn-go-pro');
    if (goProBtn) {
      goProBtn.addEventListener('click', () => {
        showToast('TATKAL SAFARI Private Edition is active on this workspace.', 'info');
      });
    }

    const learnMoreBtn = document.getElementById('btn-learn-more');
    if (learnMoreBtn) {
      learnMoreBtn.addEventListener('click', () => {
        showToast('Press Alt+F or click any field favicon on forest.mponline.gov.in to auto-fill!', 'info');
      });
    }

    // Help & Support dropdown toggle
    const helpToggle = document.getElementById('nav-help');
    const supportPanel = document.getElementById('support-panel');
    if (helpToggle && supportPanel) {
      helpToggle.addEventListener('click', (e) => {
        e.preventDefault();
        const isOpen = helpToggle.getAttribute('aria-expanded') === 'true';
        helpToggle.setAttribute('aria-expanded', String(!isOpen));
        supportPanel.classList.toggle('open', !isOpen);
      });
    }

    // "Buy Plan" button in the plan card -> opens Help & Support contact details
    const buyPlanBtn = document.getElementById('btn-buy-plan');
    if (buyPlanBtn && supportPanel) {
      buyPlanBtn.addEventListener('click', () => {
        supportPanel.classList.add('open');
        if (helpToggle) helpToggle.setAttribute('aria-expanded', 'true');
        supportPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
    }

    ['nav-settings'].forEach((id) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.addEventListener('click', () => {
        showToast('Shortcut: Alt+F | Auth: Private Single-User Lock enabled.', 'info');
      });
    });

    if (chrome?.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') return;
        const subscriptionKey = window.YS_Subscription && window.YS_Subscription.STORAGE_KEY;
        if (subscriptionKey && changes[subscriptionKey]) {
          applyDashboardAuthState();
        }
        if (changes[STORAGE_KEY]) {
          loadProfiles().then(() => renderProfiles());
        }
        if (changes[PORTAL_LOGIN_KEY]) {
          loadPortalLogin();
        }
        if (changes[GMAIL_SETUP_KEY]) {
          loadGmailSetup();
        }
        if (changes[SERVER_CONFIG_KEY]) {
          loadServerSetup();
        }
      });
    }
  }

  async function init() {
    log('Dashboard initializing...');
    currentPage = 1;
    setupDashboardAuth();
    setupPortalLoginCard();
    setupGmailSetup();
    setupServerSetup();
    await applyDashboardAuthState({ recheck: true });
  }

  // Start
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();