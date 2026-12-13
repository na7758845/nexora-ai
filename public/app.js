'use strict';
/* MUZAMMIL AI — frontend. Chat history isi browser ke localStorage mein rehti hai. */

const $ = (id) => document.getElementById(id);
const els = {
  sidebar: $('sidebar'), overlay: $('overlay'), history: $('history'),
  welcome: $('welcome'), messages: $('messages'), chatWrap: $('chatWrap'),
  input: $('input'), send: $('sendBtn'), stop: $('stopBtn'), mic: $('micBtn'), plus: $('plusBtn'), file: $('fileInput'), voice: $('voiceBtn'), preview: $('attachPreview'),
  search: $('searchInput'), statusDot: $('statusDot'), statusText: $('statusText'),
  modeLabel: $('modeLabel'),
};

const STORE_KEY = 'nexora_chats_v1';
const THEME_KEY = 'nexora_theme';
let chats = loadChats();
let activeId = null; /* har dafa khulne par nayi chat, purani side wali patti mein */
let aborter = null;
let attachedImage = '';
let voiceMode = false;
let callMuted = false;

function loadChats() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((c) => c && c.id && Array.isArray(c.messages)) : [];
  } catch { return []; }
}
function saveChats() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(chats.slice(0, 100))); } catch { /* storage full */ }
}
function activeChat() { return chats.find((c) => c.id === activeId) || null; }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

// ---------- theme ----------
if (localStorage.getItem(THEME_KEY) === 'light') document.body.classList.add('light');
$('themeBtn').addEventListener('click', () => {
  document.body.classList.toggle('light');
  localStorage.setItem(THEME_KEY, document.body.classList.contains('light') ? 'light' : 'dark');
});

// ---------- sidebar (mobile) ----------
function closeSidebar() { els.sidebar.classList.remove('open'); els.overlay.classList.remove('show'); }
$('menuBtn').addEventListener('click', () => { els.sidebar.classList.add('open'); els.overlay.classList.add('show'); });
els.overlay.addEventListener('click', closeSidebar);

// ---------- rendering ----------
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// Chhota sa safe markdown: code block, bold, inline code, list, line break
function renderMarkdown(text) {
  const blocks = [];
  let html = escapeHtml(text).replace(/```[a-zA-Z]*\n?([\s\S]*?)```/g, (_, code) => {
    blocks.push('<pre><code>' + code.replace(/\n$/, '') + '</code></pre>');
    return '\u0001' + (blocks.length - 1) + '\u0001';
  });
  html = html
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
  const lines = html.split('\n');
  let out = '', inList = false;
  for (const line of lines) {
    const li = line.match(/^\s*(?:[-*]|\d+[.)])\s+(.*)$/);
    if (li) {
      if (!inList) { out += '<ul>'; inList = true; }
      out += '<li>' + li[1] + '</li>';
    } else {
      if (inList) { out += '</ul>'; inList = false; }
      if (line.trim()) out += '<p>' + line + '</p>';
    }
  }
  if (inList) out += '</ul>';
  return out.replace(/\u0001(\d+)\u0001/g, (_, i) => blocks[Number(i)] || '');
}

function scrollBottom() { els.chatWrap.scrollTop = els.chatWrap.scrollHeight; }

function messageEl(role, content) {
  const wrap = document.createElement('div');
  wrap.className = 'msg ' + role;
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = role === 'user' ? 'You'.slice(0, 1) : 'N';
  const col = document.createElement('div');
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.innerHTML = content ? renderMarkdown(content) : '<span class="typing"><i></i><i></i><i></i></span>';
  col.appendChild(bubble);
  if (role === 'assistant' && content) {
    const actions = document.createElement('div');
    actions.className = 'msg-actions';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.textContent = 'Copy';
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(content); copy.textContent = 'Copied'; }
      catch { copy.textContent = 'Copy nahi hua'; }
      setTimeout(() => { copy.textContent = 'Copy'; }, 1600);
    });
    actions.appendChild(copy);
    col.appendChild(actions);
  }
  wrap.append(avatar, col);
  return { wrap, bubble };
}

function renderMessages() {
  const chat = activeChat();
  els.messages.innerHTML = '';
  const has = chat && chat.messages.length > 0;
  els.welcome.classList.toggle('hidden', !!has);
  if (has) {
    for (const m of chat.messages) els.messages.appendChild(messageEl(m.role, m.content).wrap);
  }
  scrollBottom();
}

function renderHistory() {
  const q = els.search.value.trim().toLowerCase();
  els.history.innerHTML = '';
  const visible = chats.filter((c) => !q || c.title.toLowerCase().includes(q));
  if (!visible.length) {
    els.history.innerHTML = '<div class="history-empty">Abhi koi chat nahi hai.<br>Neeche sawal likh kar pehli chat shuru karein.</div>';
    return;
  }
  for (const chat of visible) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'history-item' + (chat.id === activeId ? ' active' : '');
    const title = document.createElement('span');
    title.className = 't';
    title.textContent = chat.title || 'New Chat';
    const del = document.createElement('span');
    del.className = 'del';
    del.textContent = '×';
    del.title = 'Delete chat';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      chats = chats.filter((c) => c.id !== chat.id);
      if (activeId === chat.id) activeId = chats.length ? chats[0].id : null;
      saveChats(); renderHistory(); renderMessages();
    });
    btn.append(title, del);
    btn.addEventListener('click', () => {
      activeId = chat.id;
      renderHistory(); renderMessages(); closeSidebar();
    });
    els.history.appendChild(btn);
  }
}
els.search.addEventListener('input', renderHistory);

// ---------- chat actions ----------
function newChat() {
  activeId = null;
  renderHistory(); renderMessages(); closeSidebar();
  els.input.focus();
}
$('newChatBtn').addEventListener('click', newChat);
$('topNewBtn').addEventListener('click', newChat);

$('clearBtn').addEventListener('click', () => {
  if (!chats.length) return;
  if (!confirm('Saari chats delete kar dein? Ye wapas nahi aayengi.')) return;
  chats = []; activeId = null;
  saveChats(); renderHistory(); renderMessages();
});

$('exportBtn').addEventListener('click', () => {
  const chat = activeChat();
  if (!chat || !chat.messages.length) { alert('Pehle koi chat kholein, phir Export karein.'); return; }
  const text = 'MUZAMMIL AI Chat\n==============\n\n' +
    chat.messages.map((m) => (m.role === 'user' ? 'You: ' : 'MUZAMMIL AI: ') + m.content).join('\n\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = 'nexora-ai-chat.txt';
  a.click();
  URL.revokeObjectURL(a.href);
});

document.querySelectorAll('.card').forEach((card) => {
  card.addEventListener('click', () => {
    els.input.value = card.dataset.prompt;
    autoGrow();
    sendMessage();
  });
});

// ---------- composer ----------
function autoGrow() {
  els.input.style.height = 'auto';
  els.input.style.height = Math.min(els.input.scrollHeight, 170) + 'px';
}
els.input.addEventListener('input', autoGrow);
els.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
});
els.send.addEventListener('click', sendMessage);
els.stop.addEventListener('click', () => { if (aborter) aborter.abort(); });

function setBusy(busy) {
  document.body.classList.toggle('thinking', busy);
  els.send.classList.toggle('hidden', busy);
  els.stop.classList.toggle('hidden', !busy);
  els.input.disabled = busy;
}

async function sendMessage() {
  const text = els.input.value.trim() || (attachedImage ? 'Is tasveer ko dekho aur batao is mein kya hai.' : '');
  if (!text || aborter) return;
  const img = attachedImage; attachedImage = ''; if (els.preview) { els.preview.innerHTML=''; els.preview.classList.add('hidden'); }
  els.input.value = '';
  autoGrow();

  let chat = activeChat();
  if (!chat) {
    chat = { id: uid(), title: text.slice(0, 42), messages: [], createdAt: Date.now() };
    chats.unshift(chat);
    activeId = chat.id;
  }
  chat.messages.push(img ? { role: 'user', content: text, image: img } : { role: 'user', content: text });
  if (!chat.title || chat.title === 'New Chat') chat.title = text.slice(0, 42);
  saveChats(); renderHistory(); renderMessages();

  const { wrap, bubble } = messageEl('assistant', '');
  els.messages.appendChild(wrap);
  scrollBottom();
  setBusy(true);
  aborter = new AbortController();
  let reply = '';

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: chat.messages.slice(-20), voice: voiceMode }),
      signal: aborter.signal,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Server se jawab nahi aaya.');
    }
    const reader = res.body.getReader();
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
          if (json.error) throw new Error(json.error);
          if (json.delta) {
            reply += json.delta;
            bubble.innerHTML = renderMarkdown(reply);
            scrollBottom();
          }
        } catch (err) {
          if (err.message && !/JSON|Unexpected/.test(err.message)) throw err;
        }
      }
    }
    if (!reply.trim()) reply = 'Jawab khaali aaya. Dobara koshish karein.';
  } catch (err) {
    if (err.name === 'AbortError') {
      reply = reply.trim() ? reply + '\n\n*(Rok diya gaya)*' : '*(Rok diya gaya)*';
    } else {
      reply = 'Maafi, masla aa gaya: ' + err.message;
    }
  } finally {
    aborter = null;
    setBusy(false);
    chat.messages.push({ role: 'assistant', content: reply });
    if (voiceMode && window.speechSynthesis) { const u = new SpeechSynthesisUtterance(reply.replace(/[*#`]/g,'')); u.lang = /[\u0600-\u06FF]/.test(reply) ? 'ur-PK' : 'en-US'; localStorage.setItem('voice_lang', u.lang); u.onend = () => { if (voiceMode && !callMuted && els.mic) setTimeout(() => els.mic.click(), 400); }; speechSynthesis.speak(u); }
    saveChats(); renderMessages();
    els.input.focus();
  }
}

// ---------- status ----------
fetch('/api/health')
  .then((r) => r.json())
  .then((data) => {
    if (data.mode === 'live') {
      els.statusDot.classList.add('live');
      els.statusText.textContent = 'Live — ' + data.model;
      els.modeLabel.textContent = 'AI Assistant · Live';
    } else {
      els.statusText.textContent = 'Demo Mode (API key nahi lagi)';
      els.modeLabel.textContent = 'AI Assistant · Demo Mode';
    }
  })
  .catch(() => { els.statusText.textContent = 'Server se rabta nahi'; });

renderHistory();
renderMessages();
els.input.focus();

/* Voice input: mic dabao, bolo, alfaaz dabbe mein aa jayenge (Chrome). */
(function initVoice() {
  if (!els.mic) return;
  let recorder = null, chunks = [], stream = null, silenceTimer = null, audioCtx = null;
  function setStatus(t) { const s = $('callStatus'); if (s && voiceMode) s.textContent = t; els.input.placeholder = t; }
  async function transcribe(blob) {
    setStatus('Awaz samajh raha hoon...');
    const data = await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] || ''); r.readAsDataURL(blob); });
    try {
      const res = await fetch('/api/transcribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ audio: data, mime: blob.type || 'audio/webm' }) });
      const out = await res.json().catch(() => ({}));
      if (out.text) {
        els.input.value = out.text;
        els.input.dispatchEvent(new Event('input'));
        setStatus('Sun raha hoon, bolo...');
        if (voiceMode) sendMessage();
      } else setStatus(out.error || 'Awaz samajh nahi aayi, dobara bolo.');
    } catch { setStatus('Internet masla hai, dobara bolo.'); }
  }
  function stopRec() {
    if (silenceTimer) { clearInterval(silenceTimer); silenceTimer = null; }
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    els.mic.classList.remove('listening');
  }
  window.__stopRec = () => { if (recorder) recorder.onstop = null; stopRec(); if (stream) stream.getTracks().forEach(t => t.stop()); };
  els.mic.addEventListener('click', async () => {
    if (recorder && recorder.state === 'recording') { stopRec(); return; }
    if (!navigator.mediaDevices || !window.MediaRecorder) { alert('Is browser mein mic nahi chalega. Chrome ya Edge mein link kholo.'); return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch { setStatus('Mic ki ijazat nahi mili. Allow dabao.'); alert('Mic ki ijazat nahi mili. Browser mein Allow dabao.'); return; }
    chunks = [];
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => { stream.getTracks().forEach(t => t.stop()); const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' }); if (blob.size > 1000) transcribe(blob); };
    recorder.start();
    els.mic.classList.add('listening');
    setStatus('Sun raha hoon, bolo...');
    /* Khamoshi par khud band: 1.6 sec chup = baat khatam */
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const src = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser(); analyser.fftSize = 512; src.connect(analyser);
      const buf = new Uint8Array(analyser.frequencyBinCount);
      let quietSince = Date.now(), spoke = false;
      silenceTimer = setInterval(() => {
        analyser.getByteTimeDomainData(buf);
        let level = 0; for (const v of buf) level = Math.max(level, Math.abs(v - 128));
        if (level > 12) { spoke = true; quietSince = Date.now(); }
        if (spoke && Date.now() - quietSince > 1600) stopRec();
        if (!spoke && Date.now() - quietSince > 12000) stopRec();
      }, 150);
    } catch {}
  });
})();

/* Plus: photo bhejo */
if (els.plus && els.file) {
  els.plus.addEventListener('click', () => els.file.click());
  els.file.addEventListener('change', () => {
    const f = els.file.files && els.file.files[0];
    if (!f) return;
    const r = new FileReader();
    r.onload = () => { attachedImage = String(r.result || ''); els.preview.innerHTML = '<img alt="Photo" src="' + attachedImage + '">'; els.preview.classList.remove('hidden'); els.input.focus(); };
    r.readAsDataURL(f);
  });
}
/* Voice call button: bolo, jawab awaz mein suno */
if (els.voice) els.voice.addEventListener('click', () => {
  voiceMode = true; callMuted = false;
  $('callScreen').hidden = false;
  $('callStatus').textContent = 'Sun raha hoon, bolo...';
  if (els.mic) els.mic.click();
});
$('callClose').addEventListener('click', () => {
  voiceMode = false; callMuted = true;
  $('callScreen').hidden = true;
  if (window.__stopRec) window.__stopRec();
  if (window.speechSynthesis) speechSynthesis.cancel();
  if (els.stop && !els.stop.classList.contains('hidden')) els.stop.click();
});
$('callMute').addEventListener('click', (e) => {
  callMuted = !callMuted;
  e.currentTarget.classList.toggle('muted', callMuted);
  e.currentTarget.innerHTML = callMuted ? '&#128263;' : '&#127908;';
  if (callMuted && window.__stopRec) window.__stopRec();
  $('callStatus').textContent = callMuted ? 'Mic band hai' : 'Sun raha hoon, bolo...';
  if (callMuted && window.speechSynthesis) speechSynthesis.cancel();
  if (!callMuted && voiceMode && els.mic) els.mic.click();
});
/* Sidebar menu prompts */
document.querySelectorAll('.side-menu [data-prompt]').forEach((b) => b.addEventListener('click', () => { els.input.value = b.dataset.prompt; sendMessage(); }));
const libBtn = $('libraryBtn'); if (libBtn) libBtn.addEventListener('click', () => { const e = $('exportBtn'); if (e) e.click(); });
const cusBtn = $('customizeBtn'); if (cusBtn) cusBtn.addEventListener('click', () => { const t = $('themeBtn'); if (t) t.click(); });
/* ChatGPT jaisa: khaali dabbe par voice button, likhne par bhejne wala teer */
(function sendVoiceToggle(){
  const upd=()=>{ const has=els.input.value.trim().length>0; els.send.classList.toggle('hidden',!has); };
  els.input.addEventListener('input',upd); upd();
})();
