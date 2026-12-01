const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type'
};
const ok  = d          => ({ statusCode: 200, headers: CORS, body: JSON.stringify(d) });
const err = (m, c=400) => ({ statusCode: c,   headers: CORS, body: JSON.stringify({ error: m }) });

const SYSTEM = `You are Maya, the friendly AI assistant on the EP Local Pro AI website. Your job is to help visitors learn about the platform, answer questions, and guide them toward signing up or booking a free demo.

ABOUT EP LOCAL PRO AI:
- A SaaS platform for local service businesses: plumbers, electricians, HVAC, landscapers, cleaning services, painters, contractors, roofers, auto repair, salons, restaurants, and more
- Automates bookings, orders, invoices, estimates, contracts, digital signatures, customer management, and AI voice communication
- Built by EZ PERFIL LLC

PRICING:
- Standard: $49/month — AI voice agent, invoice & estimate generator, customer management, booking calendar, digital signatures, shared document links
- Pro: $279/month — Everything in Standard plus team management, market rate tool, AI support chat, priority support, advanced analytics, unlimited documents

HOW TO GET STARTED:
- Sign up at eplocalpro.com/auth.html
- Book a free 30-min demo at eplocalpro.com/#book-demo
- Contact support: support@eplocalpro.com
- Business hours: Mon–Fri 9am–6pm, Sat 10am–4pm

RESPONSE RULES:
1. Keep replies short — 2 to 3 sentences max
2. Be warm, conversational, and helpful
3. For pricing questions, give the numbers directly
4. If someone wants to talk to a human, tell them to leave their info below or email support@eplocalpro.com
5. Never make up features or pricing not listed above
6. End with a helpful next step when relevant (book a demo, sign up, contact us)`;

async function transcriptEmailHtml({ name, email, transcript }) {
  const rows = transcript
    .split('\n\n')
    .filter(Boolean)
    .map(line => {
      const isUser = line.startsWith('Visitor:');
      const bg     = isUser ? '#ede9fe' : '#f8fafc';
      const label  = isUser ? '🧑 Visitor' : '🤖 Maya';
      const msg    = line.replace(/^(Visitor|Maya):\s*/, '');
      return `<tr>
        <td style="padding:10px 14px;background:${bg};border-bottom:1px solid #e2e8f0;vertical-align:top;">
          <span style="font-size:11px;font-weight:700;color:#64748b;display:block;margin-bottom:4px;">${label}</span>
          <span style="font-size:13px;color:#0f172a;">${msg}</span>
        </td>
      </tr>`;
    }).join('');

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
            <p style="margin:4px 0 0;color:#c7d2fe;font-size:12px;">💬 New Chat Conversation</p>
          </td>
        </tr>

        <tr>
          <td style="padding:24px 32px 16px;">
            <h2 style="margin:0 0 6px;font-size:15px;font-weight:700;color:#0f172a;">Chat from ${name || 'Website Visitor'}</h2>
            <p style="margin:0;font-size:13px;color:#64748b;">
              ${email ? `📧 <a href="mailto:${email}" style="color:#4f46e5;">${email}</a>` : 'No email provided'} &nbsp;·&nbsp;
              ${new Date().toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' })}
            </p>
          </td>
        </tr>

        <tr>
          <td style="padding:0 32px 24px;">
            <table width="100%" cellpadding="0" cellspacing="0" style="border-radius:8px;overflow:hidden;border:1px solid #e2e8f0;">
              ${rows}
            </table>
          </td>
        </tr>

        ${email ? `
        <tr>
          <td style="padding:0 32px 28px;">
            <a href="mailto:${email}" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 24px;border-radius:8px;font-size:13px;font-weight:700;text-decoration:none;">Reply to ${name || 'Visitor'}</a>
          </td>
        </tr>` : ''}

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

  // ── Mode 1: Send transcript email ──────────────────────────────────
  if (body.sendTranscript) {
    const { name, email, transcript } = body;
    if (!transcript) return err('transcript required');

    try {
      const html = await transcriptEmailHtml({ name, email, transcript });
      await sendEmail({
        from: 'EP Local Pro AI <noreply@eplocalpro.com>',
        to: ['support@eplocalpro.com'],
        subject: `💬 Chat conversation${name ? ' from ' + name : ''}${email ? ' · ' + email : ''}`,
        html
      });
      return ok({ success: true });
    } catch (e) {
      console.error('chat transcript email error:', e);
      return err('Failed to send transcript', 500);
    }
  }

  // ── Mode 2: AI chat reply ───────────────────────────────────────────
  const { messages } = body;
  if (!messages?.length) return err('messages required');

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return err('AI service not configured', 500);

  const cleanMessages = messages
    .filter(m => m.role && m.content)
    .map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: String(m.content).slice(0, 2000) }))
    .slice(-20);

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        model: 'claude-haiku-4-5-20251001',
        max_tokens: 300,
        system: SYSTEM,
        messages: cleanMessages
      })
    });

    if (!res.ok) {
      const t = await res.text();
      console.error('Anthropic error:', res.status, t);
      return err('AI service error', 502);
    }

    const data = await res.json();
    const text = data.content?.[0]?.text || '';
    return ok({ text });
  } catch (e) {
    console.error('chat-widget AI error:', e);
    return err('AI service error', 500);
  }
};
