'use strict';
/* MUZAMMIL AI image generation/editing via Gemini image model.
   Reference image => real image-to-image edit (same person/photo preserved by model).
   Never returns an unrelated image on failure: caller gets a clear error. */
function envKey() {
  for (const name of Object.keys(process.env)) {
    const normalized = name.replace(/[^a-z0-9]/gi, '').toUpperCase();
    if (normalized === 'GEMINIAPIKEY') {
      const value = (process.env[name] || '').trim();
      if (value) return value;
    }
  }
  return '';
}
const API_KEY = envKey();
const IMAGE_MODEL = (process.env.GEMINI_IMAGE_MODEL || 'gemini-2.5-flash-image').trim();

const _rl=new Map();function rateLimited(req,limit){const ip=String((req.headers&&req.headers['x-forwarded-for'])||(req.socket&&req.socket.remoteAddress)||'unknown').split(',')[0].trim();const now=Date.now();const arr=(_rl.get(ip)||[]).filter(t=>now-t<60000);arr.push(now);_rl.set(ip,arr);return arr.length>limit;}
module.exports = async (req, res) => {
  if (!res.status) { res.status = (code) => { res.statusCode = code; return res; }; res.json = (obj) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); return res; }; }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  if (!body || typeof body !== 'object') {
    body = await new Promise((resolve) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > 12 * 1024 * 1024) { resolve({}); req.destroy(); return; } chunks.push(c); });
      req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { resolve({}); } });
      req.on('error', () => resolve({}));
    });
  }
  const prompt = String(body.prompt || '').trim().slice(0, 4000);
  const reference = typeof body.reference === 'string' && body.reference.startsWith('data:image/') ? body.reference : '';
  if(rateLimited(req,10))return res.status(429).json({error:'Too many image requests. Please wait a minute.'});
  if(/\b(child sexual|csam|nude child)\b/i.test(prompt))return res.status(400).json({error:'I cannot create that image.'});
  if (!prompt) return res.status(400).json({ error: 'Please enter an image description (prompt).' });
  if (!API_KEY) return res.status(503).json({ error: 'The image service is not configured on the server. / Tasveer wali service abhi set nahi hai.', code: 'no_key' });

  const parts = [];
  let instruction = prompt;
  if (reference) {
    instruction =
      'Edit the attached photo exactly as requested: ' + prompt +
      '. Keep the same person, same face, same identity, same clothes and pose unless the request explicitly changes them. ' +
      'Only change what was asked. Photorealistic, high quality result.';
  }
  parts.push({ text: instruction });
  if (reference) {
    const m = reference.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!m) return res.status(400).json({ error: 'The reference photo is not in a valid format.' });
    if (m[2].length > 8000000) return res.status(413).json({ error: 'This photo is too large. Please send a smaller photo.' });
    parts.push({ inline_data: { mime_type: m[1], data: m[2] } });
  }

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 110000);
    const r = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/' + IMAGE_MODEL + ':generateContent',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': API_KEY },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
        }),
        signal: ctrl.signal,
      }
    ).finally(() => clearTimeout(timer));
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = (data.error && data.error.message) || ('HTTP ' + r.status);
      console.error('image', r.status, String(msg).slice(0, 300));
      const quota = r.status === 429 || /quota|rate/i.test(msg);
      return res.status(502).json({
        error: quota
          ? 'Aaj ki free limit khatam ho gayi hai, kal dobara koshish karna. / Today\'s free limit is finished, please try again tomorrow.'
          : 'The image could not be created: ' + String(msg).slice(0, 200),
        code: quota ? 'quota' : 'provider',
      });
    }
    const outParts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
    let image = '', text = '';
    for (const p of outParts) {
      const inline = p.inlineData || p.inline_data;
      if (inline && inline.data) image = 'data:' + (inline.mimeType || inline.mime_type || 'image/png') + ';base64,' + inline.data;
      if (p.text) text += p.text;
    }
    if (!image) {
      return res.status(502).json({ error: 'The image model did not return an image' + (text ? ': ' + text.slice(0, 200) : '. Please try again.'), code: 'no_image' });
    }
    return res.status(200).json({ image, text: text.trim(), model: 'MUZAMMIL AI', edited: !!reference });
  } catch (e) {
    const timeout = e && e.name === 'AbortError';
    return res.status(502).json({ error: timeout ? 'Image creation took too long (timeout). Please try again.' : 'Could not reach the image service. Check your connection and try again.', code: timeout ? 'timeout' : 'network' });
  }
};
