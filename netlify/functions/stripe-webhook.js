/**
 * EP Local Pro — Stripe Subscription Webhook
 *
 * Events handled:
 *   checkout.session.completed   — first payment: activate plan, write customer map, fire L1-L3 commission
 *   invoice.payment_succeeded    — monthly renewal: fire L1-L3 commission (subscription_cycle only)
 *   customer.subscription.deleted — cancellation: deactivate plan
 *
 * Commission rules (mirrors EP HUB):
 *   Customer sponsor  → L1 only  (20%)
 *   Affiliate sponsor → L1 (20%) + L2 (10%) + L3 (10%)
 *   Chain stops at first customer-type earner
 *   All logic handled by EP HUB record-commission directSponsorUsername mode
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

// Write a new document (auto-ID via POST)
function fsCreate(collectionPath, fields) {
  const body = JSON.stringify({ fields });
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'firestore.googleapis.com',
      path: `/v1/projects/${LP_PROJECT}/databases/(default)/documents/${collectionPath}?key=${LP_API_KEY}`,
      method: 'POST',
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
// Commission rules (same as EP HUB):
//   Customer sponsor  → record-commission walks L1 only, chain stops
//   Affiliate sponsor → record-commission walks L1+L2+L3, stops at customer earner
// All logic is inside EP HUB _walkChainFromSponsor — no extra logic needed here.
function fireCommission({ sponsorUsername, plan, ownerName, eventId }) {
  const price  = PLAN_PRICES[plan] || 49;
  const source = plan === 'pro' ? 'ep_local_pro_pro' : 'ep_local_pro_standard';
  const payload = JSON.stringify({
    secret:                process.env.EP_BRIDGE_SECRET,
    source,
    directSponsorUsername: sponsorUsername,
    price,
    eventId:    'eplocal_' + eventId,
    eventTitle: `EP Local Pro ${plan === 'pro' ? 'Pro' : 'Standard'} — ${ownerName}`,
    fromName:   ownerName,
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

  // ── checkout.session.completed — first payment ──────────────────────────────
  if (evt.type === 'checkout.session.completed') {
    const session = evt.data.object;
    if (session.mode !== 'subscription') return { statusCode: 200, body: 'ok' };

    const uid  = session.client_reference_id;
    const plan = (session.metadata && session.metadata.plan) || 'standard';

    if (!uid) {
      console.warn('stripe-webhook: missing client_reference_id');
      return { statusCode: 200, body: 'ok (no uid)' };
    }

    // 1. Activate plan + store Stripe IDs
    try {
      await fsPatch('owners/' + uid, {
        planStatus:           { stringValue: 'active' },
        stripeCustomerId:     { stringValue: session.customer     || '' },
        stripeSubscriptionId: { stringValue: session.subscription || '' },
        stripeSessionId:      { stringValue: session.id           || '' },
        plan:                 { stringValue: plan },
      });
      console.log('stripe-webhook: activated plan for uid', uid);
    } catch (e) {
      console.error('stripe-webhook: fsPatch error:', e.message);
    }

    // 2. Write stripeCustomers/{customerId} → uid + sponsor map (used by renewal handler)
    if (session.customer) {
      try {
        await fsPatch('stripeCustomers/' + session.customer, {
          uid:             { stringValue: uid },
          plan:            { stringValue: plan },
          stripeCustomerId: { stringValue: session.customer },
        });
      } catch (e) {
        console.error('stripe-webhook: stripeCustomers map error:', e.message);
      }
    }

    // 3. Get owner doc → fire commission to EP HUB
    try {
      const ownerRes = await fsGet('owners/' + uid);
      if (ownerRes.status === 200 && ownerRes.data && ownerRes.data.fields) {
        const f               = ownerRes.data.fields;
        const sponsorUsername = str(f.sponsorUsername);
        const ownerName       = str(f.name) || str(f.companyName) || str(f.email) || uid;

        if (sponsorUsername && process.env.EP_BRIDGE_SECRET) {
          const result = await fireCommission({ sponsorUsername, plan, ownerName, eventId: session.id });
          console.log('stripe-webhook: first-payment commission result:', JSON.stringify(result));
        } else {
          console.log('stripe-webhook: no sponsor or bridge secret — skipping commission');
        }
      }
    } catch (e) {
      console.error('stripe-webhook: commission error:', e.message);
    }
  }

  // ── invoice.payment_succeeded — monthly renewal commission ──────────────────
  if (evt.type === 'invoice.payment_succeeded') {
    const invoice = evt.data.object;

    // Only fire on recurring renewals — not the initial charge (handled above)
    if (invoice.billing_reason !== 'subscription_cycle') {
      return { statusCode: 200, body: 'ok (not a renewal)' };
    }

    const customerId = invoice.customer;
    if (!customerId) return { statusCode: 200, body: 'ok (no customer)' };

    try {
      // Look up uid + plan from stripeCustomers map
      const mapRes = await fsGet('stripeCustomers/' + customerId);
      if (!mapRes.data || !mapRes.data.fields) {
        console.warn('stripe-webhook: renewal — no stripeCustomers doc for', customerId);
        return { statusCode: 200, body: 'ok (no map)' };
      }

      const mf  = mapRes.data.fields;
      const uid  = str(mf.uid);
      const plan = str(mf.plan) || 'standard';
      if (!uid) return { statusCode: 200, body: 'ok (no uid in map)' };

      // Get owner doc for sponsor + name
      const ownerRes = await fsGet('owners/' + uid);
      if (!ownerRes.data || !ownerRes.data.fields) return { statusCode: 200, body: 'ok (no owner)' };

      const f               = ownerRes.data.fields;
      const sponsorUsername = str(f.sponsorUsername);
      const ownerName       = str(f.name) || str(f.companyName) || str(f.email) || uid;

      if (sponsorUsername && process.env.EP_BRIDGE_SECRET) {
        // Use invoice.id as eventId so each renewal gets a unique commission record
        const result = await fireCommission({ sponsorUsername, plan, ownerName, eventId: invoice.id });
        console.log('stripe-webhook: renewal commission result:', JSON.stringify(result));
      } else {
        console.log('stripe-webhook: renewal — no sponsor or bridge secret');
      }
    } catch (e) {
      console.error('stripe-webhook: renewal error:', e.message);
    }
  }

  // ── customer.subscription.deleted — deactivate plan ────────────────────────
  if (evt.type === 'customer.subscription.deleted') {
    const customerId = evt.data.object.customer;
    console.log('stripe-webhook: subscription cancelled for customer', customerId);

    try {
      const mapRes = await fsGet('stripeCustomers/' + customerId);
      if (mapRes.data && mapRes.data.fields) {
        const uid = str(mapRes.data.fields.uid);
        if (uid) {
          await fsPatch('owners/' + uid, {
            planStatus: { stringValue: 'cancelled' },
          });
          console.log('stripe-webhook: plan deactivated for uid', uid);
        }
      }
    } catch (e) {
      console.error('stripe-webhook: cancellation error:', e.message);
    }
  }

  return { statusCode: 200, body: 'ok' };
};
