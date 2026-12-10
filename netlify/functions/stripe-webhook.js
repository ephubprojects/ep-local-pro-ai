/**
 * EP Local Pro — Stripe Subscription Webhook
 * Event: checkout.session.completed (subscription mode)
 *
 * On success:
 *   1. Patches owners/{uid}.planStatus = 'active' + stores Stripe IDs
 *   2. Calls EP HUB record-commission with directSponsorUsername
 *
 * Env vars:
 *   STRIPE_LP_WEBHOOK_SECRET  — from Stripe dashboard for this endpoint
 *   EP_BRIDGE_SECRET          — shared secret with EP HUB
 */

const crypto = require('crypto');
const https  = require('https');

const LP_PROJECT  = 'ep-local-pro-ai';
const LP_API_KEY  = 'AIzaSyB4M24fLSHNKdWRHDDu9xj2sPGYCDZExiA';
const HUB_URL     = 'https://ephub.ai/.netlify/functions/record-commission';
const PLAN_PRICES = { standard: 49, pro: 279 };

// ── Stripe signature verification ─────────────────────────────────────────────
function verifySig(rawBody, sigHeader, secret) {
  const parts = sigHeader.split(',').reduce((a, item) => {
    const [k, v] = item.split('='); if (k && v) a[k] = v; return a;
  }, {});
  if (!parts.t || !parts.v1) return false;
  const expected = crypto.createHmac('sha256', secret)
    .update(`${parts.t}.${rawBody}`, 'utf8').digest('hex');
  try { return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(parts.v1, 'hex')); }
  catch { return false; }
}

// ── Firestore REST (EP Local Pro) ─────────────────────────────────────────────
function fsGet(path) {
  return new Promise((resolve, reject) => {
    https.get(
      `https://firestore.googleapis.com/v1/projects/${LP_PROJECT}/databases/(default)/documents/${path}?key=${LP_API_KEY}`,
      res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          try { resolve({ status: res.statusCode, data: JSON.parse(Buffer.concat(chunks).toString()) }); }
          catch { resolve({ status: res.statusCode, data: null }); }
        });
      }
    ).on('error', reject);
  });
}

function fsPatch(path, fields) {
  const updateMask = Object.keys(fields).map(k => `updateMask.fieldPaths=${encodeURIComponent(k)}`).join('&');
  const body = JSON.stringify({ fields });
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'firestore.googleapis.com',
      path: `/v1/projects/${LP_PROJECT}/databases/(default)/documents/${path}?${updateMask}&key=${LP_API_KEY}`,
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode }));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function str(f) { return (f || {}).stringValue || ''; }

// ── EP HUB commission bridge ───────────────────────────────────────────────────
function fireCommission({ sponsorUsername, plan, ownerName, sessionId }) {
  const price  = PLAN_PRICES[plan] || 49;
  const source = plan === 'pro' ? 'ep_local_pro_pro' : 'ep_local_pro_standard';
  const payload = JSON.stringify({
    secret:               process.env.EP_BRIDGE_SECRET,
    source,
    directSponsorUsername: sponsorUsername,
    price,
    eventId:   'eplocal_' + sessionId,
    eventTitle: `EP Local Pro ${plan === 'pro' ? 'Pro' : 'Standard'} — ${ownerName}`,
    fromName:  ownerName,
  });

  return new Promise(resolve => {
    const urlObj = new URL(HUB_URL);
    const req = https.request({
      hostname: urlObj.hostname,
      path:     urlObj.pathname,
      method:   'POST',
      headers:  { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString())); }
        catch { resolve({ ok: false }); }
      });
    });
    req.on('error', e => { console.error('EP HUB bridge error:', e.message); resolve({ ok: false }); });
    req.setTimeout(12000, () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
    req.write(payload);
    req.end();
  });
}

// ── Handler ───────────────────────────────────────────────────────────────────
exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return { statusCode: 405, body: 'Method not allowed' };

  const sig    = event.headers['stripe-signature'];
  const secret = process.env.STRIPE_LP_WEBHOOK_SECRET;
  if (!secret) { console.error('STRIPE_LP_WEBHOOK_SECRET not set'); return { statusCode: 500, body: 'Config error' }; }
  if (!sig || !verifySig(event.body, sig, secret)) {
    console.error('Invalid Stripe signature');
    return { statusCode: 400, body: 'Invalid signature' };
  }

  let evt;
  try { evt = JSON.parse(event.body); }
  catch { return { statusCode: 400, body: 'Invalid JSON' }; }

  if (evt.type === 'checkout.session.completed') {
    const session = evt.data.object;
    if (session.mode !== 'subscription') return { statusCode: 200, body: 'ok' };

    const uid  = session.client_reference_id;
    const plan = (session.metadata && session.metadata.plan) || 'standard';

    if (!uid) {
      console.warn('stripe-webhook: missing client_reference_id');
      return { statusCode: 200, body: 'ok (no uid)' };
    }

    // 1. Activate plan in EP Local Pro Firestore
    try {
      await fsPatch('owners/' + uid, {
        planStatus:           { stringValue: 'active' },
        stripeCustomerId:     { stringValue: session.customer     || '' },
        stripeSubscriptionId: { stringValue: session.subscription || '' },
        stripeSessionId:      { stringValue: session.id           || '' },
      });
      console.log('stripe-webhook: activated plan for uid', uid);
    } catch (e) {
      console.error('stripe-webhook: fsPatch error:', e.message);
    }

    // 2. Get owner doc to find sponsorUsername
    try {
      const ownerRes = await fsGet('owners/' + uid);
      if (ownerRes.status === 200 && ownerRes.data && ownerRes.data.fields) {
        const f              = ownerRes.data.fields;
        const sponsorUsername = str(f.sponsorUsername);
        const ownerName      = str(f.name) || str(f.companyName) || str(f.email) || uid;

        if (sponsorUsername && process.env.EP_BRIDGE_SECRET) {
          const result = await fireCommission({ sponsorUsername, plan, ownerName, sessionId: session.id });
          console.log('stripe-webhook: commission result:', JSON.stringify(result));
        } else {
          console.log('stripe-webhook: no sponsor or bridge secret — skipping commission');
        }
      }
    } catch (e) {
      console.error('stripe-webhook: commission error:', e.message);
      // Non-fatal — payment still processed
    }
  }

  if (evt.type === 'customer.subscription.deleted') {
    console.log('stripe-webhook: subscription cancelled for customer', evt.data.object.customer);
    // TODO: deactivate plan in Firestore (need to look up uid by stripeCustomerId)
  }

  return { statusCode: 200, body: 'ok' };
};
