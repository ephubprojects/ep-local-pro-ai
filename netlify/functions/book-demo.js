const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type'
};
const ok  = d          => ({ statusCode: 200, headers: CORS, body: JSON.stringify(d) });
const err = (m, c=400) => ({ statusCode: c,   headers: CORS, body: JSON.stringify({ error: m }) });

function notificationHtml({ firstName, lastName, email, phone, bizName, bizType, preferredDate, preferredTime, message }) {
  const name = `${firstName} ${lastName}`;
  const rows = [
    ['Name',           name],
    ['Email',          email],
    ['Phone',          phone || '—'],
    ['Business',       bizName],
    ['Industry',       bizType],
    ['Preferred Date', preferredDate],
    ['Preferred Time', preferredTime],
    ['Notes',          message || '—'],
  ];

  const tableRows = rows.map(([label, value]) => `
    <tr>
      <td style="padding:10px 16px;font-size:13px;font-weight:600;color:#64748b;background:#f8fafc;width:140px;border-bottom:1px solid #e2e8f0;">${label}</td>
      <td style="padding:10px 16px;font-size:13px;color:#0f172a;border-bottom:1px solid #e2e8f0;">${value}</td>
    </tr>`).join('');

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:560px;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,0.08);">

        <tr>
          <td style="background:#4f46e5;padding:24px 32px;">
            <h1 style="margin:0;color:#fff;font-size:18px;font-weight:700;">EP Local Pro AI</h1>
            <p style="margin:4px 0 0;color:#c7d2fe;font-size:12px;">New Demo Request</p>
          </td>
        </tr>

        <tr>
          <td style="padding:28px 32px 20px;">
            <h2 style="margin:0 0 6px;font-size:16px;font-weight:700;color:#0f172a;">📅 Demo Request from ${name}</h2>
            <p style="margin:0;font-size:13px;color:#64748b;">Submitted on ${new Date().toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' })}</p>
          </td>
        </tr>

        <tr>
          <td style="padding:0 32px 28px;">
            <table width="100%" cellpadding="0" cellspacing="0" style="border-radius:8px;overflow:hidden;border:1px solid #e2e8f0;">
              ${tableRows}
            </table>
          </td>
        </tr>

        <tr>
          <td style="padding:0 32px 28px;">
            <a href="mailto:${email}" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 24px;border-radius:8px;font-size:13px;font-weight:700;text-decoration:none;">Reply to ${firstName}</a>
          </td>
        </tr>

        <tr>
          <td style="padding:16px 32px;background:#f8fafc;border-top:1px solid #e2e8f0;">
            <p style="margin:0;font-size:11px;color:#94a3b8;text-align:center;">EP Local Pro AI · support@eplocalpro.com · eplocalpro.com</p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

function confirmationHtml({ firstName, bizName, preferredDate, preferredTime }) {
  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:520px;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 2px 12px rgba(0,0,0,0.08);">

        <tr>
          <td style="background:#4f46e5;padding:28px 32px;">
            <h1 style="margin:0;color:#fff;font-size:20px;font-weight:700;letter-spacing:-0.02em;">EP Local Pro AI</h1>
            <p style="margin:4px 0 0;color:#c7d2fe;font-size:13px;">eplocalpro.com</p>
          </td>
        </tr>

        <tr>
          <td style="padding:32px 32px 8px;">
            <h2 style="margin:0 0 12px;font-size:18px;font-weight:700;color:#0f172a;">You're booked, ${firstName}! 🎉</h2>
            <p style="margin:0 0 20px;font-size:14px;color:#475569;line-height:1.6;">
              Thanks for your interest in EP Local Pro AI. We've received your demo request for
              <strong>${bizName}</strong> and will reach out to confirm your slot on
              <strong>${preferredDate}</strong> at <strong>${preferredTime}</strong>.
            </p>
            <p style="margin:0 0 24px;font-size:14px;color:#475569;line-height:1.6;">
              In the meantime, feel free to explore what EP Local Pro AI can do for your business.
            </p>
            <a href="https://eplocalpro.com" style="display:inline-block;background:#4f46e5;color:#fff;padding:12px 28px;border-radius:9px;font-size:14px;font-weight:700;text-decoration:none;">Explore the Platform</a>
          </td>
        </tr>

        <tr>
          <td style="padding:28px 32px 32px;">
            <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border-radius:10px;padding:20px;">
              <tr>
                <td>
                  <p style="margin:0 0 6px;font-size:12px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.06em;">Your Demo Details</p>
                  <p style="margin:0;font-size:13px;color:#0f172a;">📅 ${preferredDate} &nbsp;·&nbsp; 🕐 ${preferredTime}</p>
                  <p style="margin:6px 0 0;font-size:13px;color:#0f172a;">🏢 ${bizName}</p>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <tr>
          <td style="padding:16px 32px;background:#f8fafc;border-top:1px solid #e2e8f0;">
            <p style="margin:0;font-size:11px;color:#94a3b8;text-align:center;">
              Questions? Email us at <a href="mailto:support@eplocalpro.com" style="color:#4f46e5;">support@eplocalpro.com</a><br>
              EP Local Pro AI · A product of EZ PERFIL LLC
            </p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

async function sendEmail({ from, to, subject, html }) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error('RESEND_API_KEY not set');

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ from, to, subject, html })
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Resend ${res.status}: ${body}`);
  }
  return res.json();
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  if (event.httpMethod !== 'POST')   return err('Method not allowed', 405);

  let body;
  try { body = JSON.parse(event.body); } catch { return err('Invalid JSON'); }

  const { firstName, lastName, email, phone, bizName, bizType, preferredDate, preferredTime, message } = body;

  if (!firstName || !lastName || !email || !bizName || !bizType || !preferredDate || !preferredTime) {
    return err('Missing required fields');
  }

  const data = { firstName, lastName, email, phone, bizName, bizType, preferredDate, preferredTime, message };
  const name = `${firstName} ${lastName}`;

  try {
    await Promise.all([
      sendEmail({
        from: 'EP Local Pro AI <noreply@eplocalpro.com>',
        to: ['support@eplocalpro.com'],
        subject: `📅 Demo Request — ${name} · ${bizName}`,
        html: notificationHtml(data)
      }),
      sendEmail({
        from: 'EP Local Pro AI <noreply@eplocalpro.com>',
        to: [email],
        subject: `You're booked! Your EP Local Pro AI demo request is confirmed`,
        html: confirmationHtml(data)
      })
    ]);

    return ok({ success: true });
  } catch (e) {
    console.error('book-demo error:', e);
    return err('Failed to send email. Please try again.', 500);
  }
};
