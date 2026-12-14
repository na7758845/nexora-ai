'use strict';
/* Vercel serverless version of the MUZAMMIL AI chat API (same behaviour as server.js). */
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
const SYSTEM_PROMPT =
  'You are MUZAMMIL AI, a helpful, professional AI assistant. ' +
  'Always reply in the exact same language the user used: Urdu question = Urdu reply, English question = English reply, Roman Urdu = Roman Urdu. ' +
  'Be clear, accurate and concise. Use simple formatting when it helps.';

function cleanMessages(input) {
  if (!Array.isArray(input)) return null;
  const out = [];
  for (const m of input.slice(-40)) {
    if (!m || typeof m.content !== 'string') continue;
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const content = m.content.trim().slice(0, 8000);
    if (content) out.push(m.image && typeof m.image === 'string' && m.image.startsWith('data:image/') ? { role, content: [{ type: 'text', text: content }, { type: 'image_url', image_url: { url: m.image.slice(0, 4000000) } }] } : { role, content });
  }
  return out.length && out[out.length - 1].role === 'user' ? out : null;
}

function demoReply(messages) {
  return (
    'We received your message: **"' + messages[messages.length - 1].content.slice(0, 200) + '"**\n\n' +
    '**Demo Mode** is currently on because GEMINI_API_KEY is not configured. In your Vercel project, ' +
    'add your free Gemini key under Settings > Environment Variables and redeploy, ' +
    'then MUZAMMIL AI will give real answers.'
  );
}


async function transcribe(req,res,body){
  const audio=body&&body.audio,mime=(body&&body.mime)||'audio/webm';
  if(!audio)return res.status(400).json({error:'No audio was received.'});
  if(!API_KEY)return res.status(500).json({error:'The API key is not configured.'});
  try{
    const r=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+MODEL+':generateContent',{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':API_KEY},body:JSON.stringify({contents:[{parts:[{text:'Transcribe this audio exactly in the language spoken. Urdu speech = Urdu script. English speech = English. Roman Urdu speech = Roman Urdu. Reply with only the transcription.'},{inline_data:{mime_type:mime,data:audio}}]}],generationConfig:{temperature:0}})});
    const data=await r.json().catch(()=>({}));
    if(!r.ok){console.error('transcribe',r.status,JSON.stringify(data).slice(0,300));return res.status(502).json({error:'Could not understand the audio. Please try again.'});}
    const parts=(((data.candidates||[])[0]||{}).content||{}).parts||[]; const text=parts.map(p=>p.text||'').join('').trim();
    return res.status(200).json({text});
  }catch(e){return res.status(502).json({error:'Could not understand the audio. Please try again.'});}
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  if (body && body.audio) return transcribe(req, res, body);
  const messages = cleanMessages(body && body.messages);
  if (!messages) return res.status(400).json({ error: 'Pehle apna sawal likhein.' });

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  try {
    if (!API_KEY) {
      for (const w of demoReply(messages).split(/(?<=\s)/)) {
        res.write('data: ' + JSON.stringify({ delta: w }) + '\n\n');
      }
    } else {
      const upstream = await fetch(BASE_URL + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + API_KEY },
        body: JSON.stringify({
          model: MODEL,
          stream: true,
          temperature: 0.7,
          reasoning_effort: 'low',
          messages: [{ role: 'system', content: SYSTEM_PROMPT + (body && body.voice ? ' This is a voice call: keep replies very brief, only 1-2 sentences, and respond quickly. Reply in the language the user speaks.' : '') }, ...messages],
        }),
      });
      if (!upstream.ok || !upstream.body) {
        const detail = await upstream.text().catch(() => '');
        console.error('AI provider error', upstream.status, detail.slice(0, 300));
        res.write('data: ' + JSON.stringify({ error: 'No response from the AI service. Please check the API key.' }) + '\n\n');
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
            } catch { /* ignore partial chunk */ }
          }
        }
      }
    }
  } catch (err) {
    console.error('Chat error:', err.message);
    res.write('data: ' + JSON.stringify({ error: 'A connection problem occurred. Please try again.' }) + '\n\n');
  }
  res.write('data: [DONE]\n\n');
  res.end();
};
