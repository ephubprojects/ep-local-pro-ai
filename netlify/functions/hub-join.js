/* hub-join.js
 * Netlify function — joins an EP HUB Channel via invite link (WhatsApp-style).
 * POST body: { channelId, inviteCode, name, role }
 * Returns:   { code, channelUrl, channelName }
 */

const PROJECT_ID = 'ep-local-pro-ai';
const API_KEY    = 'AIzaSyB4M24fLSHNKdWRHDDu9xj2sPGYCDZExiA';
const BASE       = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

const CORS = {
  'Content-Type':                 'application/json',
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'Content-Type'
};

function genCode(len = 8) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  if (event.httpMethod !== 'POST')    return { statusCode: 405, headers: CORS, body: 'Method not allowed' };

  let body = {};
  try { body = JSON.parse(event.body || '{}'); } catch {}

  const { channelId, inviteCode, name, role } = body;
  if (!channelId || !inviteCode || !String(name || '').trim()) {
    return { statusCode: 400, headers: CORS, body: JSON.stringify({ error: 'Missing required fields' }) };
  }

  // 1. Fetch channel and validate invite code
  const channelRes = await fetch(`${BASE}/hub_channels/${channelId}?key=${API_KEY}`);
  if (!channelRes.ok) {
    return { statusCode: 404, headers: CORS, body: JSON.stringify({ error: 'Channel not found' }) };
  }
  const channelDoc = await channelRes.json();
  if (channelDoc.error) {
    return { statusCode: 404, headers: CORS, body: JSON.stringify({ error: 'Channel not found' }) };
  }

  const storedCode = channelDoc.fields?.inviteCode?.stringValue;
  if (!storedCode || storedCode !== inviteCode) {
    return { statusCode: 403, headers: CORS, body: JSON.stringify({ error: 'Invalid invite link' }) };
  }

  const channelName = channelDoc.fields?.name?.stringValue    || 'EP HUB Channel';
  const ownerId     = channelDoc.fields?.ownerId?.stringValue || '';

  // 2. Create hub_members document
  const code = genCode(8) + genCode(4); // 12-char unique code
  const now  = new Date().toISOString();

  const memberRes = await fetch(`${BASE}/hub_members?key=${API_KEY}`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: {
        channelId:       { stringValue: channelId },
        ownerId:         { stringValue: ownerId },
        name:            { stringValue: String(name).trim() },
        role:            { stringValue: String(role || 'Member').trim() },
        code:            { stringValue: code },
        active:          { booleanValue: true },
        joinedViaInvite: { booleanValue: true },
        createdAt:       { timestampValue: now }
      }
    })
  });

  if (!memberRes.ok) {
    const err = await memberRes.text();
    console.error('hub-join: member create failed', err);
    return { statusCode: 500, headers: CORS, body: JSON.stringify({ error: 'Failed to join. Try again.' }) };
  }

  const channelUrl = `https://ep-local-pro-ai.netlify.app/channel?c=${channelId}&m=${code}`;
  return {
    statusCode: 200,
    headers:    CORS,
    body:       JSON.stringify({ code, channelUrl, channelName })
  };
};
