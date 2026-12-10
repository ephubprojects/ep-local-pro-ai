/**
 * EP Local Pro — Stripe Checkout
 * POST { uid, plan, ownerEmail, ownerName }
 * Returns { url } — Stripe hosted checkout URL to redirect to
 *
 * Env vars: STRIPE_SECRET_KEY
 */

const https = require('https');

const PLANS = {
  standard: { amount: 4900,  name: 'EP Local Pro Standard' },
  pro:      { amount: 27900, name: 'EP Local Pro Pro'      },
};

const H = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const ok   = d       => ({ statusCode: 200, headers: H, body: JSON.stringify(d) });
const fail = (msg, c = 400) => ({ statusCode: c, headers: H, body: JSON.stringify({ error: msg }) });

function stripePost(path, params) {
  const body = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
  const auth = 'Basic ' + Buffer.from(process.env.STRIPE_SECRET_KEY + ':').toString('base64');
  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'api.stripe.com', path, method: 'POST',
      headers: {
        Authorization: auth,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
      }
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString())); }
        catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers: H, body: '' };
  if (event.httpMethod !== 'POST')    return fail('Method not allowed', 405);

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return fail('Invalid JSON'); }

  const { uid, plan, ownerEmail, ownerName } = body;
  if (!uid)  return fail('uid is required');
  if (!plan) return fail('plan is required');

  const planInfo = PLANS[plan];
  if (!planInfo) return fail('Invalid plan: ' + plan);
  if (!process.env.STRIPE_SECRET_KEY) return fail('Payment not configured', 500);

  const origin = (event.headers.origin || 'https://eplocalproai.com').replace(/\/$/, '');

  try {
    const session = await stripePost('/v1/checkout/sessions', {
      'payment_method_types[]':                          'card',
      'mode':                                            'subscription',
      'client_reference_id':                             uid,
      'customer_email':                                  ownerEmail || '',
      'line_items[0][price_data][currency]':             'usd',
      'line_items[0][price_data][unit_amount]':          planInfo.amount,
      'line_items[0][price_data][recurring][interval]':  'month',
      'line_items[0][price_data][product_data][name]':   planInfo.name,
      'line_items[0][quantity]':                         '1',
      'success_url':                                     origin + '/dashboard?payment=success',
      'cancel_url':                                      origin + '/dashboard?payment=cancelled',
      'metadata[plan]':                                  plan,
      'metadata[uid]':                                   uid,
    });

    if (session.error) {
      console.error('Stripe error:', session.error);
      return fail(session.error.message || 'Stripe error', 502);
    }
    return ok({ url: session.url });
  } catch (e) {
    console.error('stripe-checkout error:', e);
    return fail('Payment setup failed', 500);
  }
};
