'use strict';
/*
 * MUZAMMIL AI — Professional AI Chat Website
 * Zero-dependency Node.js server (Node 18+).
 * API key sirf server par rehti hai (.env), browser mein kabhi nahi jati.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const adminHandler = require('./api/admin');
const imageHandler = require('./api/image');
const chatHandler = require('./api/chat');

// ---------- .env loader (koi package nahi chahiye) ----------
(function loadEnv() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let value = m[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
})();

const PORT = Number(process.env.PORT || 3000);
/* Accept the key under common spellings too (e.g. Gemini_API_key), not only GEMINI_API_KEY. */
function envKey() {
  for (const name of Object.keys(process.env)) {
    const normalized = name.replace(/[^a-z0-9]/gi, '').toUpperCase();
    if (normalized === 'GEMINIAPIKEY' || normalized === 'OPENAIAPIKEY') {
      const value = (process.env[name] || '').trim();
      if (value) return value;
    }
  }
  return '';
}
const API_KEY = envKey();
const MODEL = (process.env.GEMINI_MODEL || process.env.OPENAI_MODEL || 'gemini-3.5-flash-lite').trim();
const BASE_URL = (process.env.OPENAI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/+$/, '');
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_BODY = 128 * 1024; // 128 KB
const SYSTEM_PROMPT =
  'You are MUZAMMIL AI, a helpful, professional AI assistant. ' +
  'Always reply in the exact same language the user used: Urdu question = Urdu reply, English question = English reply, Roman Urdu = Roman Urdu. ' +
  'Be clear, accurate and concise. Use simple formatting when it helps. ' +
  'IMAGE CAPABILITY (very important): MUZAMMIL AI CAN create and edit real images directly inside this chat and in Images Studio - pictures, professional photos, logos, posters, wallpapers, DP/profile pictures, and editing a user-uploaded photo (for example background change). NEVER say you cannot make/draw/generate pictures, and NEVER send the user to other tools or websites (no Copilot, Bing Image Creator, Midjourney, DALL-E, ChatGPT or any other app) for making a picture. If a user asks for a picture in any language or spelling (pic, picture, tasveer, photo, bana do, banakr do), the image is created right here in the chat. If asked whether you can make pictures, say yes, proudly, and ask what picture they want. Only honest limits: free limit is 3 images/edits per day, and if generation fails, apologize and ask to try again later - still never suggest another tool. ';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

// ---------- simple rate limit: 30 chat requests / minute / IP ----------
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 30;
}

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' https://cdn.jsdelivr.net; connect-src 'self' https://mxrgnbejqsapeifurbbz.supabase.co wss://mxrgnbejqsapeifurbbz.supabase.co; base-uri 'self'; frame-ancestors 'none'"
  );
}

function sendJson(res, status, obj) {
  securityHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function serveStatic(req, res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
  const filePath = path.join(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== path.join(PUBLIC_DIR, 'index.html')) {
    return sendJson(res, 403, { error: 'Forbidden' });
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      // Unknown route -> home page (single-page website)
      return fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, html) => {
        if (e2) return sendJson(res, 404, { error: 'Not found' });
        securityHeaders(res);
        res.writeHead(200, { 'Content-Type': MIME['.html'] });
        res.end(html);
      });
    }
    securityHeaders(res);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': rel === 'index.html' ? 'no-cache' : 'public, max-age=3600',
    });
    res.end(data);
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('Request bohat bari hai.'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function cleanMessages(input) {
  if (!Array.isArray(input)) return null;
  const out = [];
  for (const m of input.slice(-40)) {
    if (!m || typeof m.content !== 'string') continue;
    const role = m.role === 'assistant' ? 'assistant' : m.role === 'system' ? 'system' : 'user';
    const content = m.content.trim().slice(0, 8000);
    if (content) out.push(m.image && typeof m.image === 'string' && m.image.startsWith('data:image/') ? { role, content: [{ type: 'text', text: content }, { type: 'image_url', image_url: { url: m.image.slice(0, 4000000) } }] } : { role, content });
  }
  return out.length && out[out.length - 1].role === 'user' ? out : null;
}

// API key na ho to website phir bhi chalti hai (Demo Mode).
function demoReply(messages) {
  const last = messages[messages.length - 1].content.toLowerCase();
  if (/(salam|assalam|hello|hi\b|hey)/.test(last)) {
    return 'Wa alaikum assalam! Main **MUZAMMIL AI** hoon. Abhi website **Demo Mode** mein chal rahi hai, kyunke `.env` file mein API key nahi di gayi.\n\nAsli AI jawab ke liye:\n1. `.env.example` ki copy bana kar naam `.env` rakhein\n2. Us mein `GEMINI_API_KEY=` ke aage apni free Gemini API key likhein (aistudio.google.com/apikey se milegi)\n3. Server band karke dobara `npm start` chalayein\n\nPhir main har sawal ka asli jawab dunga, InshaAllah.';
  }
  if (/(price|qeemat|kitne|package|plan)/.test(last)) {
    return 'Demo Mode mein main sirf website ka design aur chat system dikha sakta hoon. `.env` mein API key lagate hi main asli AI se jawab dena shuru kar dunga.';
  }
  return (
    'Aap ka sawal mil gaya: **"' + messages[messages.length - 1].content.slice(0, 200) + '"**\n\n' +
    'Abhi **Demo Mode** on hai, is liye asli AI jawab nahi aa sakta. `.env` file mein apni API key daal kar server dobara chalayein, phir MUZAMMIL AI har sawal ka mukammal jawab dega.'
  );
}

async function streamDemo(res, text) {
  const words = text.split(/(?<=\s)/);
  for (const w of words) {
    if (res.writableEnded) return;
    res.write('data: ' + JSON.stringify({ delta: w }) + '\n\n');
    await new Promise((r) => setTimeout(r, 12));
  }
}

async function handleChat(req, res) {
  const ip = req.socket.remoteAddress || 'unknown';
  if (rateLimited(ip)) return sendJson(res, 429, { error: 'Bohat zyada requests. Ek minute ruk kar dobara koshish karein.' });

  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    return sendJson(res, 400, { error: 'Ghalat request.' });
  }
  const messages = cleanMessages(body.messages);
  if (!messages) return sendJson(res, 400, { error: 'Pehle apna sawal likhein.' });

  securityHeaders(res);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });

  try {
    if (!API_KEY) {
      await streamDemo(res, demoReply(messages));
    } else {
      const upstream = await fetch(BASE_URL + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + API_KEY },
        body: JSON.stringify({
          model: MODEL,
          stream: true,
          temperature: 0.7,
          reasoning_effort: 'low',
          messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages.filter((m) => m.role !== 'system')],
        }),
      });
      if (!upstream.ok || !upstream.body) {
        const detail = await upstream.text().catch(() => '');
        console.error('AI provider error', upstream.status, detail.slice(0, 300));
        res.write('data: ' + JSON.stringify({ error: 'AI service se jawab nahi aaya. API key aur model ka naam check karein.' }) + '\n\n');
      } else {
        const reader = upstream.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (payload === '[DONE]') continue;
            try {
              const json = JSON.parse(payload);
              const delta = json.choices && json.choices[0] && json.choices[0].delta && json.choices[0].delta.content;
              if (delta) res.write('data: ' + JSON.stringify({ delta }) + '\n\n');
            } catch { /* adhoora chunk, ignore */ }
          }
          if (res.writableEnded) { try { await reader.cancel(); } catch {} break; }
        }
      }
    }
  } catch (err) {
    console.error('Chat error:', err.message);
    if (!res.writableEnded) {
      res.write('data: ' + JSON.stringify({ error: 'Connection mein masla aaya. Dobara koshish karein.' }) + '\n\n');
    }
  }
  if (!res.writableEnded) {
    res.write('data: [DONE]\n\n');
    res.end();
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, name: 'MUZAMMIL AI', mode: API_KEY ? 'live' : 'demo'});
  }
  if (url.pathname === '/api/admin') {
    securityHeaders(res);
    return adminHandler(req, res);
  }
  if (url.pathname === '/api/image') {
    securityHeaders(res);
    return imageHandler(req, res);
  }
  if (url.pathname === '/api/chat') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
    securityHeaders(res);
    return chatHandler(req, res);
  }
  if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
  serveStatic(req, res, url.pathname);
});

server.listen(PORT, () => {
  console.log('==================================================');
  console.log('  MUZAMMIL AI chal raha hai:  http://localhost:' + PORT);
  console.log('  Mode: ' + (API_KEY ? 'LIVE' : 'DEMO'));
  console.log('==================================================');
});
