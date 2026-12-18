/**
 * EP Local Pro AI — send-promo.js
 * Sends a promotional email to a restaurant's customers via Resend.
 * POST { bizId, bizName, fromName, subject, htmlBody, testEmail? }
 *   - If testEmail is provided, sends only to that address (preview mode)
 *   - Otherwise queries all opted-in customers for bizId and batch-sends
 */

const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getFirestore }                  = require('firebase-admin/firestore');

const CORS = {
  'Content-Type':                'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':'Content-Type, Authorization',
  'Access-Control-Allow-Methods':'POST, OPTIONS',
};
const ok  = d          => ({ statusCode: 200, headers: CORS, body: JSON.stringify(d) });
const err = (m, c=400) => ({ statusCode: c,   headers: CORS, body: JSON.stringify({ error: m }) });

function getDb() {
  if (!getApps().length) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
    if (!raw) throw new Error('FIREBASE_SERVICE_ACCOUNT not set');
    const sa = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw, 'base64').toString());
    initializeApp({ credential: cert(sa) });
  }
  return getFirestore();
}

function wrapHtml(bizName, fromName, htmlBody) {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:560px;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,0.08);">
        <tr>
          <td style="background:#0f172a;padding:24px 32px;">
            <h1 style="margin:0;color:#fff;font-size:18px;font-weight:700;">${bizName}</h1>
            <p style="margin:4px 0 0;color:#94a3b8;font-size:12px;">Powered by EP Local Pro AI</p>
          </td>
        </tr>
        <tr>
          <td style="padding:28px 32px;font-size:15px;color:#334155;line-height:1.7;">
            ${htmlBody}
          </td>
        </tr>
        <tr>
          <td style="padding:16px 32px;background:#f8fafc;border-top:1px solid #e2e8f0;text-align:center;">
            <p style="margin:0;font-size:11px;color:#94a3b8;">
              You received this because you ordered from <strong>${bizName}</strong>.
              <br/>
              <a href="{{unsubscribe_url}}" style="color:#94a3b8;">Unsubscribe</a>
            </p>
          </td>
        </tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

async function sendBatch(emails, apiKey) {
  const res = await fetch('https://api.resend.com/emails/batch', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body:    JSON.stringify(emails),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Resend batch error ${res.status}: ${text}`);
  }
  return res.json();
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  if (event.httpMethod !== 'POST')    return err('Method not allowed', 405);

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return err('Invalid JSON'); }

  const { bizId, bizName, fromName, subject, htmlBody, testEmail } = body;
  if (!bizId)    return err('bizId required');
  if (!subject)  return err('subject required');
  if (!htmlBody) return err('htmlBody required');

  const KEY = process.env.RESEND_API_KEY;
  if (!KEY) return err('RESEND_API_KEY not configured', 500);

  const from     = `${fromName || bizName || 'Your Favorite Spot'} <promo@eplocalpro.com>`;
  const fullHtml = wrapHtml(bizName || '', fromName || '', htmlBody);

  // ── Test mode: send to one address only ─────────────────
  if (testEmail) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
        body:    JSON.stringify({ from, to: testEmail, subject: `[TEST] ${subject}`, html: fullHtml }),
      });
      if (!res.ok) { const t = await res.text(); return err(`Resend error: ${t}`, 500); }
      return ok({ sent: 1, test: true });
    } catch (e) { return err(e.message, 500); }
  }

  // ── Production: query all opted-in customers ─────────────
  try {
    const db   = getDb();
    const snap = await db.collection('customers')
      .where('bizId',        '==', bizId)
      .where('unsubscribed', '==', false)
      .get();

    const recipients = snap.docs
      .map(d => d.data())
      .filter(c => c.email && c.email.includes('@'));

    if (!recipients.length) return ok({ sent: 0, message: 'No opted-in customers with email addresses yet.' });

    // Batch in groups of 100 (Resend limit)
    const BATCH = 100;
    let sent = 0;
    for (let i = 0; i < recipients.length; i += BATCH) {
      const chunk   = recipients.slice(i, i + BATCH);
      const payload = chunk.map(c => ({
        from,
        to:      c.email,
        subject,
        html:    fullHtml.replace('{{unsubscribe_url}}', `https://eplocalpro.com/unsubscribe?bizId=${bizId}&email=${encodeURIComponent(c.email)}`),
        tags:    [{ name: 'bizId', value: bizId }],
      }));
      await sendBatch(payload, KEY);
      sent += chunk.length;
    }

    // Log campaign to Firestore
    await db.collection('promoCampaigns').add({
      bizId,
      bizName:   bizName || '',
      subject,
      sentCount: sent,
      sentAt:    new Date(),
    });

    return ok({ sent, total: recipients.length });
  } catch (e) {
    console.error('send-promo error:', e.message);
    return err(e.message, 500);
  }
};
