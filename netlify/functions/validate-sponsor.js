/**
 * EP Local Pro — Validate Sponsor Username
 * POST { username }
 * Returns { valid, name, participationType }
 *
 * Checks EP HUB usernames collection (public read) to confirm
 * the sponsor is a real EP HUB member before storing at signup.
 */

const https = require('https');

const HUB_PROJECT = 'eddiehub-4168a';

const CORS = {
  'Access-Control-Allow-Origin':  '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json',
};

function hubGet(path) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'firestore.googleapis.com',
      path:     `/v1/projects/${HUB_PROJECT}/databases/(default)/documents/${path}`,
      method:   'GET',
      headers:  { 'Content-Type': 'application/json' },
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(Buffer.concat(chunks).toString()) }); }
        catch { resolve({ status: res.statusCode, data: null }); }
      });
    });
    req.on('error', reject);
    req.setTimeout(8000, () => { req.destroy(); reject(new Error('timeout')); });
    req.end();
  });
}

function str(f) { return (f || {}).stringValue || ''; }

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers: CORS, body: '' };
  if (event.httpMethod !== 'POST')    return { statusCode: 405, headers: CORS, body: JSON.stringify({ error: 'Method not allowed' }) };

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return { statusCode: 400, headers: CORS, body: JSON.stringify({ valid: false, error: 'Invalid JSON' }) }; }

  const username = (body.username || '').trim().toLowerCase().slice(0, 80);
  if (!username) return { statusCode: 400, headers: CORS, body: JSON.stringify({ valid: false, error: 'username required' }) };

  try {
    const r = await hubGet('usernames/' + encodeURIComponent(username));
    if (r.status !== 200 || !r.data || !r.data.fields) {
      return { statusCode: 200, headers: CORS, body: JSON.stringify({ valid: false }) };
    }
    const f = r.data.fields;
    return {
      statusCode: 200,
      headers: CORS,
      body: JSON.stringify({
        valid:             true,
        name:              str(f.name) || str(f.fullName) || username,
        participationType: str(f.participationType) || 'customer',
      }),
    };
  } catch (e) {
    console.error('validate-sponsor error:', e.message);
    return { statusCode: 200, headers: CORS, body: JSON.stringify({ valid: false, error: e.message }) };
  }
};
