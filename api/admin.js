'use strict';
/* MUZAMMIL AI — Owner Admin authentication.
 * Password sirf server env (ADMIN_PASSWORD) mein rehta hai, browser ko kabhi nahi bheja jata.
 * Login par 1 ghante ka HMAC-signed token milta hai (role: owner). */
const crypto = require('crypto');

function envValue(target) {
  for (const name of Object.keys(process.env)) {
    const normalized = name.replace(/[^a-z0-9]/gi, '').toUpperCase();
    if (normalized === target) {
      const value = (process.env[name] || '').trim();
      if (value) return value;
    }
  }
  return '';
}
function adminPassword() { return envValue('ADMINPASSWORD'); }
function aiKey() { return envValue('GEMINIAPIKEY') || envValue('OPENAIAPIKEY'); }
function model() {
  return (process.env.GEMINI_MODEL || process.env.OPENAI_MODEL || 'gemini-3.5-flash-lite').trim();
}
function respond(res, status, obj) {
  const body = JSON.stringify(obj);
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    return res.status(status).json(obj);
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  return res.end(body);
}
function timingSafeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  /* Lambai leak na ho: dono ko hash karke compare karo. */
  const ha = crypto.createHash('sha256').update(ba).digest();
  const hb = crypto.createHash('sha256').update(bb).digest();
  return crypto.timingSafeEqual(ha, hb);
}
function b64url(buf) { return Buffer.from(buf).toString('base64url'); }
function sign(payload, secret) {
  const body = b64url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return body + '.' + sig;
}
function verify(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const expected = crypto.createHmac('sha256', secret).update(parts[0]).digest('base64url');
  if (!timingSafeEqual(parts[1], expected)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); }
  catch { return null; }
  if (!payload || payload.role !== 'owner' || !payload.exp || payload.exp < Date.now()) return null;
  return payload;
}
function serverInfo(payload) {
  return {
    ok: true,
    role: 'owner',
    name: 'MUZAMMIL AI',
    mode: aiKey() ? 'live' : 'demo',
    model: model(),
    serverTime: new Date().toISOString(),
    tokenExpiresAt: payload ? new Date(payload.exp).toISOString() : null,
    accountsDatabase: false,
    note: 'Accounts/server database abhi nahi laga — dashboard is browser ka local data dikhata hai.',
  };
}

/* Login koshishon ki had (brute-force rok): 10 koshish / 10 minute / IP */
const attempts = new Map();
function tooMany(ip) {
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter((t) => now - t < 10 * 60_000);
  attempts.set(ip, list);
  if (attempts.size > 5000) attempts.clear();
  return list.length >= 10;
}
function recordAttempt(ip) {
  const list = attempts.get(ip) || [];
  list.push(Date.now());
  attempts.set(ip, list);
}

function readJson(req) {
  if (req.body && typeof req.body === 'object') return Promise.resolve(req.body);
  if (typeof req.body === 'string' && req.body) {
    try { return Promise.resolve(JSON.parse(req.body)); } catch { return Promise.resolve(null); }
  }
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 16 * 1024) { resolve(null); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { resolve(null); }
    });
    req.on('error', () => resolve(null));
  });
}

module.exports = async (req, res) => {
  res.setHeader && res.setHeader('Cache-Control', 'no-store');
  const secret = adminPassword();
  if (!secret) {
    return respond(res, 503, {
      ok: false,
      error: 'Admin password abhi set nahi hai. Website owner Vercel Settings → Environment Variables mein ADMIN_PASSWORD naam ki value khud set kare (value chat mein kabhi na bheje), phir redeploy kare.',
      configured: false,
    });
  }

  if (req.method === 'GET') {
    const auth = String((req.headers && req.headers.authorization) || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const payload = verify(token, secret);
    if (!payload) return respond(res, 401, { ok: false, error: 'Admin login zaroori hai ya token khatam ho gaya hai.' });
    return respond(res, 200, serverInfo(payload));
  }

  if (req.method !== 'POST') {
    return respond(res, 405, { ok: false, error: 'Method not allowed' });
  }

  const ip = (req.headers && (req.headers['x-forwarded-for'] || '')).split(',')[0].trim()
    || (req.socket && req.socket.remoteAddress) || 'unknown';
  if (tooMany(ip)) {
    return respond(res, 429, { ok: false, error: 'Bohat zyada ghalat koshishein. 10 minute ruk kar dobara koshish karo.' });
  }

  const body = await readJson(req);
  const password = body && typeof body.password === 'string' ? body.password : '';
  if (!password || !timingSafeEqual(password, secret)) {
    recordAttempt(ip);
    return respond(res, 401, { ok: false, error: 'Ghalat admin password.' });
  }

  const payload = { role: 'owner', iat: Date.now(), exp: Date.now() + 60 * 60_000 };
  return respond(res, 200, { ...serverInfo(payload), token: sign(payload, secret) });
};
