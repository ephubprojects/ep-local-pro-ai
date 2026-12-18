/**
 * EP Local Pro — Quick Access Login
 * Called from EP HUB when user enters correct 6-digit PIN.
 * Generates a Firebase custom auth token for the given UID.
 * POST { uid }
 * Returns { token } or { error }
 * Token expires in ~60 seconds (one-time use by design).
 */

const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getAuth }                       = require('firebase-admin/auth');

function getAdminAuth() {
  if (!getApps().length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT not set');
    const sa = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString());
    initializeApp({ credential: cert(sa) });
  }
  return getAuth();
}

const HEADERS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json',
};

function ok(data)         { return { statusCode: 200, headers: HEADERS, body: JSON.stringify(data) }; }
function err(msg, s = 400){ return { statusCode: s,   headers: HEADERS, body: JSON.stringify({ error: msg }) }; }

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: HEADERS, body: '' };
  if (event.httpMethod !== 'POST')    return err('Method not allowed', 405);

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return err('Invalid JSON'); }

  const { uid } = body;
  if (!uid) return err('UID required.');

  try {
    const auth  = getAdminAuth();
    const token = await auth.createCustomToken(uid, { source: 'eph_quick_access' });
    return ok({ token });
  } catch (e) {
    console.error('quick-access-login error:', e.message);
    return err('Token generation failed.', 500);
  }
};
