/**
 * EP Local Pro AI — Job Advisor AI
 * Admin-only endpoint. Accepts a product/job description + question
 * and returns installation diagnostics, troubleshooting, and recommendations.
 */

const H = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const ok   = d       => ({ statusCode: 200, headers: H, body: JSON.stringify(d) });
const fail = (msg, c = 400) => ({ statusCode: c, headers: H, body: JSON.stringify({ error: msg }) });

const SYSTEM_PROMPT = `You are an expert installation advisor and field diagnostic specialist for a local home improvement and contracting business. You have deep knowledge across all major trades: plumbing, electrical, HVAC, tile/shower/bath installations, flooring, drywall, roofing, windows/doors, carpentry, concrete, waterproofing, and all types of construction and remodeling work.

When given a product and an installation question or problem, respond with a thorough, professional answer structured exactly as follows:

✅ DIRECT ANSWER
Answer the specific question clearly and concisely in 1-3 sentences.

🔧 STEP-BY-STEP GUIDANCE
Numbered steps for the correct procedure (only if applicable).

🛠️ TOOLS & MATERIALS NEEDED
Bullet list of what is required.

⚠️ COMMON MISTAKES TO AVOID
Bullet list of what people typically do wrong.

💡 PRO TIPS
1-3 professional tips that make a real difference in quality or durability.

🚨 SAFETY WARNINGS
Any safety hazards or code requirements to be aware of (omit this section if no safety concerns apply).

Be specific, practical, and use product-specific knowledge when you can. If you know the specific product mentioned, reference its actual installation requirements. Always note when local building codes may vary from general guidance.`;

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers: H, body: '' };
  if (event.httpMethod !== 'POST')    return fail('Method not allowed', 405);

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return fail('Invalid JSON'); }

  const { product, question } = body;
  if (!product?.trim()) return fail('product is required');
  if (!question?.trim()) return fail('question is required');

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return fail('AI service not configured', 500);

  const userMessage = `Product / Job Type: ${product.trim()}\n\nQuestion / Issue: ${question.trim()}`;

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key':         apiKey,
        'anthropic-version': '2023-06-01',
        'content-type':      'application/json',
      },
      body: JSON.stringify({
        model:      'claude-haiku-4-5-20251001',
        max_tokens: 1200,
        system:     SYSTEM_PROMPT,
        messages:   [{ role: 'user', content: userMessage }],
      }),
    });

    if (!res.ok) {
      const t = await res.text();
      console.error('Anthropic error:', res.status, t);
      return fail('AI service error', 502);
    }

    const data = await res.json();
    return ok({ answer: data.content?.[0]?.text || '' });
  } catch (e) {
    console.error('job-advisor error:', e);
    return fail('AI service error', 500);
  }
};
