/**
 * TATKAL SAFARI - Private Single-User Auth Worker (Cloudflare Workers Free Tier)
 *
 * Environment Variables (set as Cloudflare Worker Secrets):
 *   AUTH_EMAIL    = "<your-login-email>"
 *   AUTH_PASSWORD = "<your-login-password>"
 *   TOKEN_SECRET  = "<random-32+-char-secret>"
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...CORS_HEADERS
    }
  });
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

async function signToken(payloadObj, secret) {
  const enc = new TextEncoder();
  const payloadB64 = btoa(JSON.stringify(payloadObj));
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payloadB64));
  const sigHex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${payloadB64}.${sigHex}`;
}

async function verifyToken(token, secret) {
  if (typeof token !== 'string' || !token.includes('.')) return null;
  const [payloadB64, sigHex] = token.split('.');
  if (!payloadB64 || !sigHex) return null;

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const expectedSig = await crypto.subtle.sign('HMAC', key, enc.encode(payloadB64));
  const expectedHex = Array.from(new Uint8Array(expectedSig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  if (!constantTimeEqual(sigHex, expectedHex)) return null;
  try {
    return JSON.parse(atob(payloadB64));
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    if (request.method !== 'POST') {
      return jsonResponse({ success: false, error: 'Method not allowed' }, 405);
    }

    const expectedEmail = (env.AUTH_EMAIL || '').trim().toLowerCase();
    const expectedPassword = env.AUTH_PASSWORD || '';
    const tokenSecret = env.TOKEN_SECRET || '';

    if (!expectedEmail || !expectedPassword || !tokenSecret) {
      return jsonResponse({ success: false, error: 'Worker secrets not configured' }, 500);
    }

    if (url.pathname === '/login') {
      const body = await request.json().catch(() => ({}));
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');

      if (!constantTimeEqual(email, expectedEmail) || !constantTimeEqual(password, expectedPassword)) {
        return jsonResponse({ success: false, error: 'Invalid Email ID or Password' }, 401);
      }

      const token = await signToken(
        { email: expectedEmail, iat: Date.now() },
        tokenSecret
      );
      return jsonResponse({ success: true, email: expectedEmail, token });
    }

    if (url.pathname === '/verify') {
      const body = await request.json().catch(() => ({}));
      const payload = await verifyToken(body.token, tokenSecret);
      if (!payload) {
        return jsonResponse({ success: false, error: 'Invalid token' }, 401);
      }
      return jsonResponse({ success: true, email: payload.email });
    }

    return jsonResponse({ success: false, error: 'Not found' }, 404);
  }
};
