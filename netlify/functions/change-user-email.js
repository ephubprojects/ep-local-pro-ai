const admin = require('firebase-admin');

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type'
};
const ok  = d          => ({ statusCode: 200, headers: CORS, body: JSON.stringify(d) });
const err = (m, c=400) => ({ statusCode: c,   headers: CORS, body: JSON.stringify({ error: m }) });

const ADMIN_SECRET = process.env.ADMIN_FUNCTION_SECRET || '';

function initAdmin() {
  if (admin.apps.length) return;
  const projectId   = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey  = (process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
  if (!projectId || !clientEmail || !privateKey) throw new Error('Missing Firebase service account env vars');
  admin.initializeApp({ credential: admin.credential.cert({ projectId, clientEmail, privateKey }) });
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers: CORS, body: '' };
  if (event.httpMethod !== 'POST') return err('Method not allowed', 405);

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return err('Invalid JSON'); }

  // Secret check — only admin panel can call this
  if (!ADMIN_SECRET || body.secret !== ADMIN_SECRET) return err('Unauthorized', 403);

  const { uid, newEmail } = body;
  if (!uid)      return err('uid is required');
  if (!newEmail) return err('newEmail is required');

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(newEmail)) return err('Invalid email address');

  try { initAdmin(); }
  catch (e) { return err(`Firebase Admin init failed: ${e.message}`, 500); }

  // 1. Update Firebase Auth email
  try {
    await admin.auth().updateUser(uid, { email: newEmail });
  } catch (e) {
    if (e.code === 'auth/email-already-exists') return err('That email is already in use by another account');
    if (e.code === 'auth/user-not-found')       return err('User not found in Firebase Auth');
    return err(`Auth update failed: ${e.message}`, 500);
  }

  // 2. Update owners Firestore doc
  try {
    const firestore = admin.firestore();
    await firestore.collection('owners').doc(uid).update({ email: newEmail, updatedAt: Date.now() });
  } catch (e) {
    // Auth already updated — log but don't fail the whole request
    console.warn('Firestore owners update failed (Auth was updated):', e.message);
  }

  return ok({ success: true, uid, newEmail });
};
