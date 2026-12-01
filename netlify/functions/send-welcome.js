const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type'
};
const ok  = d          => ({ statusCode: 200, headers: CORS, body: JSON.stringify(d) });
const err = (m, c=400) => ({ statusCode: c,   headers: CORS, body: JSON.stringify({ error: m }) });

function buildHtml({ name, email, bizName, acctType }) {
  const isBiz     = acctType === 'business';
  const greeting  = isBiz ? `Your AI-powered business page is being set up` : `Your account is ready`;
  const ctaUrl    = `https://eplocalpro.com/${isBiz ? 'dashboard' : 'user-dashboard'}`;
  const ctaLabel  = isBiz ? 'Go to My Dashboard' : 'Go to My Dashboard';

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:520px;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,0.08);">

        <!-- Header -->
        <tr>
          <td style="background:#4f46e5;padding:28px 32px;">
            <h1 style="margin:0;color:#fff;font-size:20px;font-weight:700;letter-spacing:-0.02em;">
              EP Local Pro AI
            </h1>
            <p style="margin:4px 0 0;color:#c7d2fe;font-size:13px;">eplocalpro.com</p>
          </td>
        </tr>

        <!-- Body -->
        <tr>
          <td style="padding:28px 32px;">
            <h2 style="margin:0 0 8px;font-size:18px;color:#0f172a;">Welcome, ${name}!</h2>
            <p style="margin:0 0 20px;font-size:15px;color:#475569;line-height:1.6;">${greeting}. We're excited to have you on board.</p>

            ${isBiz && bizName ? `<div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:14px 18px;margin-bottom:20px;">
              <p style="margin:0;font-size:13px;color:#64748b;">Business</p>
              <p style="margin:4px 0 0;font-size:16px;font-weight:600;color:#0f172a;">${bizName}</p>
            </div>` : ''}

            <table cellpadding="0" cellspacing="0">
              <tr>
                <td>
                  <a href="${ctaUrl}" style="display:inline-block;background:#4f46e5;color:#fff;text-decoration:none;padding:12px 24px;border-radius:8px;font-size:15px;font-weight:600;">
                    ${ctaLabel} &rarr;
                  </a>
                </td>
              </tr>
            </table>

            <p style="margin:24px 0 0;font-size:13px;color:#94a3b8;">
              Signed in as <strong>${email}</strong>. If you didn't create this account, please contact
              <a href="mailto:support@eplocalpro.com" style="color:#4f46e5;">support@eplocalpro.com</a>.
            </p>
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="padding:16px 32px;background:#f8fafc;border-top:1px solid #e2e8f0;">
            <p style="margin:0;font-size:11px;color:#94a3b8;text-align:center;">
              EP Local Pro AI &bull; <a href="https://eplocalpro.com" style="color:#94a3b8;">eplocalpro.com</a>
              &bull; <a href="mailto:support@eplocalpro.com" style="color:#94a3b8;">support@eplocalpro.com</a>
            </p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers: CORS, body: '' };
  if (event.httpMethod !== 'POST') return err('Method not allowed', 405);

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch { return err('Invalid JSON'); }

  const { name, email, bizName, acctType = 'personal' } = body;

  if (!name)  return err('name is required');
  if (!email) return err('email is required');

  const KEY = process.env.RESEND_API_KEY;
  if (!KEY) return err('Server configuration error: RESEND_API_KEY not set', 500);

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` },
      body: JSON.stringify({
        from: 'EP Local Pro AI <noreply@eplocalpro.com>',
        to: email,
        subject: `Welcome to EP Local Pro AI, ${name}!`,
        html: buildHtml({ name, email, bizName, acctType })
      })
    });

    if (!res.ok) {
      const text = await res.text();
      return err(`Resend error ${res.status}: ${text}`, 500);
    }

    const data = await res.json();
    return ok({ success: true, emailId: data.id });
  } catch (e) {
    return err(`Failed to send email: ${e.message}`, 500);
  }
};
