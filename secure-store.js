/**
 * TATKAL SAFARI - At-rest secret protection helper
 *
 * Encrypts sensitive values (subscription password, Gmail app password) with
 * AES-256-GCM before they are written to chrome.storage.local, so the stored
 * values are unreadable ciphertext instead of plaintext.
 *
 * NOTE: The AES key is kept in chrome.storage.local under `ysfillxVaultKey`.
 * This hides secrets from casual inspection / storage dumps, but it is NOT
 * protection against an attacker who can read the extension's storage (they
 * could also read the key). Treat it as obfuscation-grade at-rest protection.
 */
(function (root) {
  'use strict';

  const KEY_STORAGE = 'ysfillxVaultKey';
  const KEY_BYTES = 32;
  const IV_BYTES = 12;
  const BLOB_VERSION = 1;

  function hasCrypto() {
    try {
      return !!(root.crypto && root.crypto.subtle && root.crypto.getRandomValues);
    } catch (_) {
      return false;
    }
  }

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

  function bytesToBase64(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  function base64ToBytes(value) {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  async function getKey() {
    if (!hasCrypto() || !hasChromeStorage()) return null;

    let raw = null;
    try {
      const res = await chrome.storage.local.get(KEY_STORAGE);
      const stored = res && res[KEY_STORAGE];
      if (typeof stored === 'string' && stored) {
        raw = base64ToBytes(stored);
      }
    } catch (_) {
      raw = null;
    }

    if (!raw || raw.length !== KEY_BYTES) {
      raw = new Uint8Array(KEY_BYTES);
      root.crypto.getRandomValues(raw);
      try {
        await chrome.storage.local.set({ [KEY_STORAGE]: bytesToBase64(raw) });
      } catch (_) {
        return null;
      }
    }

    return root.crypto.subtle.importKey(
      'raw',
      raw,
      { name: 'AES-GCM' },
      false,
      ['encrypt', 'decrypt']
    );
  }

  /**
   * Encrypts a string. Returns a serializable blob or null on failure.
   * @param {string} plaintext
   * @returns {Promise<{v:number, iv:string, data:string}|null>}
   */
  async function encryptString(plaintext) {
    const text = String(plaintext == null ? '' : plaintext);
    if (!text) return null;

    try {
      const key = await getKey();
      if (!key) return null;
      const iv = new Uint8Array(IV_BYTES);
      root.crypto.getRandomValues(iv);
      const encoded = new TextEncoder().encode(text);
      const cipher = await root.crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        encoded
      );
      return {
        v: BLOB_VERSION,
        iv: bytesToBase64(iv),
        data: bytesToBase64(new Uint8Array(cipher))
      };
    } catch (_) {
      return null;
    }
  }

  /**
   * Decrypts a blob produced by encryptString. Returns null on failure.
   * @param {{v:number, iv:string, data:string}} blob
   * @returns {Promise<string|null>}
   */
  async function decryptString(blob) {
    if (!blob || typeof blob !== 'object' || !blob.iv || !blob.data) {
      return null;
    }

    try {
      const key = await getKey();
      if (!key) return null;
      const iv = base64ToBytes(blob.iv);
      const data = base64ToBytes(blob.data);
      const plain = await root.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv },
        key,
        data
      );
      return new TextDecoder().decode(plain);
    } catch (_) {
      return null;
    }
  }

  function isEncryptedBlob(value) {
    return (
      !!value &&
      typeof value === 'object' &&
      value.v === BLOB_VERSION &&
      typeof value.iv === 'string' &&
      typeof value.data === 'string'
    );
  }

  /**
   * Encrypts any JSON-serializable value into a blob.
   * @param {*} value
   * @returns {Promise<{v:number, iv:string, data:string}|null>}
   */
  async function encryptJson(value) {
    try {
      return await encryptString(JSON.stringify(value));
    } catch (_) {
      return null;
    }
  }

  /**
   * Decrypts a blob produced by encryptJson and parses the JSON.
   * @param {{v:number, iv:string, data:string}} blob
   * @returns {Promise<*|null>}
   */
  async function decryptJson(blob) {
    const text = await decryptString(blob);
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (_) {
      return null;
    }
  }

  root.YS_Secure = {
    KEY_STORAGE,
    isAvailable: hasCrypto,
    encryptString,
    decryptString,
    encryptJson,
    decryptJson,
    isEncryptedBlob
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
