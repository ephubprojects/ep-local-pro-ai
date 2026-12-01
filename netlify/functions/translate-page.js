const DEEPL_KEY = process.env.DEEPL_API_KEY || '18242446-5968-4a50-9c34-10ed9ee8bb6a:fx';
const DEEPL_URL = 'https://api-free.deepl.com/v2/translate';

const CORS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type'
};

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers: CORS, body: 'Method Not Allowed' };

  let body;
  try { body = JSON.parse(event.body || '{}'); }
  catch (e) { return { statusCode: 400, headers: CORS, body: 'Invalid JSON' }; }

  const { texts, target_lang, tag_handling } = body;
  if (!Array.isArray(texts) || texts.length === 0) {
    return { statusCode: 400, headers: CORS, body: JSON.stringify({ error: 'texts array required' }) };
  }

  const payload = {
    text: texts,
    target_lang: (target_lang || 'ES').toUpperCase(),
    source_lang: 'EN',
  };
  if (tag_handling) payload.tag_handling = tag_handling;

  try {
    const res = await fetch(DEEPL_URL, {
      method: 'POST',
      headers: {
        'Authorization': `DeepL-Auth-Key ${DEEPL_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errText = await res.text();
      return { statusCode: res.status, headers: CORS, body: errText };
    }

    const data = await res.json();
    return {
      statusCode: 200,
      headers: CORS,
      body: JSON.stringify({ translations: data.translations.map(t => t.text) }),
    };
  } catch (e) {
    return { statusCode: 500, headers: CORS, body: JSON.stringify({ error: e.message }) };
  }
};
