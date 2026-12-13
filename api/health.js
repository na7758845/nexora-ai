'use strict';
module.exports = (req, res) => {
  const key = (process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY || '').trim();
  const model = (process.env.GEMINI_MODEL || process.env.OPENAI_MODEL || 'gemini-3.8-flash').trim();
  res.status(200).json({ ok: true, name: 'NEXORA AI', mode: key ? 'live' : 'demo', model });
};
