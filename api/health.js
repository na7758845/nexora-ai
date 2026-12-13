'use strict';
module.exports = (req, res) => {
  /* Accept common spellings too (e.g. Gemini_API_key), not only GEMINI_API_KEY. */
  let key = '';
  for (const name of Object.keys(process.env)) {
    const normalized = name.replace(/[^a-z0-9]/gi, '').toUpperCase();
    if (normalized === 'GEMINIAPIKEY' || normalized === 'OPENAIAPIKEY') {
      key = (process.env[name] || '').trim();
      if (key) break;
    }
  }
  const model = (process.env.GEMINI_MODEL || process.env.OPENAI_MODEL || 'gemini-3.5-flash-lite').trim();
  res.status(200).json({ ok: true, name: 'MUZAMMIL AHMED AI', mode: key ? 'live' : 'demo', model });
};
