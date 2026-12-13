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
  try { localStorage.setItem(STORE_KEY, JSON.stringify(chats.filter(c=>!c.temp).slice(0, 100))); } catch { /* storage full */ }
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

function messageEl(role, content, idx) {
  const wrap = document.createElement('div');
  wrap.className = 'msg ' + role;
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = role === 'user' ? 'Y' : 'M';
  const col = document.createElement('div');
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.innerHTML = content ? renderMarkdown(content) : '<span class="typing"><i></i><i></i><i></i></span>';
  col.appendChild(bubble);
  if (content && idx !== undefined) {
    const actions = document.createElement('div');
    actions.className = 'msg-actions';
    const mk = (label, fn) => { const b=document.createElement('button'); b.type='button'; b.textContent=label; b.addEventListener('click',()=>fn(b)); actions.appendChild(b); return b; };
    mk('Copy', async (b)=>{ try{await navigator.clipboard.writeText(content);b.textContent='Copied';}catch{b.textContent='Copy nahi hua';} setTimeout(()=>b.textContent='Copy',1400); });
    if (role==='assistant') {
      mk('🔊 Read Aloud', ()=>{ if(window.speechSynthesis){speechSynthesis.cancel(); speakText(content);} });
      mk('↻ Regenerate', ()=>{ const c=activeChat(); if(!c||aborter)return; const prev=[...c.messages.slice(0,idx)].reverse().find(m=>m.role==='user'); if(!prev)return; c.messages=c.messages.slice(0,c.messages.indexOf(prev)); saveChats(); els.input.value=prev.content; sendMessage(); });
      mk('👍 Like', (b)=>{ const c=activeChat(); if(c&&c.messages[idx]){c.messages[idx].feedback='like';saveChats();b.textContent='👍 Liked';} });
      mk('👎 Dislike', (b)=>{ const c=activeChat(); if(c&&c.messages[idx]){c.messages[idx].feedback='dislike';saveChats();b.textContent='👎 Disliked';} });
      mk('↗ Share', async ()=>{ const data={title:'MUZAMMIL AI',text:content}; if(navigator.share)await navigator.share(data).catch(()=>{}); else {await navigator.clipboard.writeText(content).catch(()=>{}); alert('Jawab copy ho gaya, jahan chaho paste kar do.');} });
    } else {
      mk('✏️ Edit', ()=>{ const c=activeChat(); if(!c||aborter)return; const t=prompt('Message edit karo:',content); if(t===null||!t.trim())return; c.messages=c.messages.slice(0,idx); saveChats(); els.input.value=t.trim(); sendMessage(); });
    }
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
    chat.messages.forEach((m,i)=>els.messages.appendChild(messageEl(m.role,m.content,i).wrap));
    const fu=document.createElement('div'); fu.className='followups'; ['Isay aur tafseel se samjhao','Ek misaal do','Short mein batao'].forEach(q=>{const b=document.createElement('button');b.type='button';b.textContent=q;b.onclick=()=>{els.input.value=q;sendMessage();};fu.appendChild(b);}); els.messages.appendChild(fu);
  }
  scrollBottom();
}

function renderHistory() {
  const q = els.search.value.trim().toLowerCase();
  els.history.innerHTML = '';
  const visible = chats.filter((c) => !c.temp && !c.archived && (!q || c.title.toLowerCase().includes(q))).sort((a,b)=>(b.pinned?1:0)-(a.pinned?1:0));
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
    title.textContent = (chat.pinned?'📌 ':'') + (chat.title || 'New Chat');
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
    const menu=document.createElement('span'); menu.className='del'; menu.textContent='⋯'; menu.title='Chat options';
    menu.addEventListener('click',(e)=>{e.stopPropagation(); if(window.chatOptions) window.chatOptions(chat);});
    btn.append(title, menu, del);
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

let spokenUpTo = 0;
function speakText(text, onend) {
  if (!window.speechSynthesis) { if (onend) onend(); return; }
  const clean = text.replace(/[*#`_>]/g, '').trim();
  if (!clean) { if (onend) onend(); return; }
  const u = new SpeechSynthesisUtterance(clean);
  const isUrdu = /[\u0600-\u06FF]/.test(clean);
  u.lang = isUrdu ? 'ur-PK' : 'en-US';
  localStorage.setItem('voice_lang', u.lang);
  const voices = speechSynthesis.getVoices();
  const v = voices.find(x => x.lang && x.lang.toLowerCase().startsWith(isUrdu ? 'ur' : 'en'))
    || (isUrdu ? voices.find(x => x.lang && x.lang.toLowerCase().startsWith('hi')) : null);
  if (v) u.voice = v;
  u.rate = 0.95; u.pitch = 1;
  if (onend) u.onend = onend;
  speechSynthesis.speak(u);
}
let promptMode = '';
function buildPayload(chat){
  const msgs = chat.messages.slice(-20).map(m=>({role:m.role,content:m.content,...(m.image?{image:m.image}:{})}));
  const ins = [];
  try{
    const st=JSON.parse(localStorage.getItem('muz_settings')||'{}');
    if(st.instructions) ins.push(st.instructions);
    if(st.language) ins.push('Preferred language: '+st.language);
    if(st.personality) ins.push('Personality/style: '+st.personality);
    const asst=JSON.parse(localStorage.getItem('muz_assistants')||'[]').find(a=>a.id===localStorage.getItem('muz_active_assistant'));
    if(asst) ins.push('Tum '+asst.name+' ho. '+(asst.description||'')+' '+(asst.instructions||'')+' Style: '+(asst.style||'')+' Language: '+(asst.language||''));
    const proj=JSON.parse(localStorage.getItem('muz_projects')||'[]').find(p=>p.id===chat.projectId);
    if(proj) ins.push('Project: '+proj.name+'. '+(proj.instructions||''));
  }catch{}
  const modelEl=document.getElementById('modelSelect');
  const mode=modelEl?modelEl.value:'fast';
  if(mode==='advanced') ins.push('Advanced mode: tafseeli, high-quality jawab do.');
  if(mode==='reasoning') ins.push('Reasoning mode: step by step soch kar, phir saaf final jawab do.');
  if(mode==='fast') ins.push('Fast mode: mukhtasar aur tez jawab do.');
  if(promptMode==='web') ins.push('Web search mode note: tumhare paas live web access nahi hai. Apni maloomat se jawab do, tareekh wali maloomat par wazeh kaho ke live check zaroori hai, aur sources ke naam/websites tajweez karo. Jaali citations mat banao.');
  if(promptMode==='deep') ins.push('Deep research mode: maslay ko hisson mein toro, mukhtalif pehlu, saboot, khulasa aur report style mein jawab do. Live web access nahi hai, jaali sources mat banao.');
  if(ins.length) msgs.unshift({role:'user',content:'[System instructions — in par amal karo, inka zikr mat karo] '+ins.join(' ')});
  return msgs;
}
async function sendMessage() {
  const text = els.input.value.trim() || (attachedImage ? 'Is tasveer ko dekho aur batao is mein kya hai.' : '');
  if (!text || aborter) return;
  const img = attachedImage; attachedImage = ''; if (els.preview) { els.preview.innerHTML=''; els.preview.classList.add('hidden'); }
  els.input.value = '';
  autoGrow();

  let chat = activeChat();
  if (!chat) {
    chat = { id: uid(), title: text.slice(0, 42), messages: [], createdAt: Date.now(), temp: !!window.__tempNext }; window.__tempNext=false;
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
      body: JSON.stringify({ messages: buildPayload(chat), voice: voiceMode }),
      signal: aborter.signal,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'Server se jawab nahi aaya.');
    }
    spokenUpTo = 0;
    if (voiceMode) { const s = $('callStatus'); if (s) s.textContent = 'Soch raha hoon...'; }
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
            if (voiceMode) {
              const rest = reply.slice(spokenUpTo);
              const m = rest.match(/^[^.!?۔\n]+[.!?۔]/);
              if (m) { spokenUpTo += m[0].length; speakText(m[0]); }
            }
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
    if (voiceMode && window.speechSynthesis) {
      const rest = reply.slice(spokenUpTo);
      const done = () => { if (voiceMode && !callMuted && els.mic) setTimeout(() => els.mic.click(), 250); };
      if (rest.trim()) speakText(rest, done); else if (!speechSynthesis.speaking && !speechSynthesis.pending) done();
      else { const iv = setInterval(() => { if (!speechSynthesis.speaking && !speechSynthesis.pending) { clearInterval(iv); done(); } }, 300); }
    }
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
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!els.mic) return;
  function setStatus(t){ const s=$('callStatus'); if(s&&voiceMode)s.textContent=t; els.input.placeholder=t; }
  if (!SR) { els.mic.addEventListener('click',()=>{setStatus('Voice ke liye Chrome ya Edge kholo.');alert('Voice ke liye Chrome ya Edge browser mein link kholo.');}); return; }
  const rec = new SR();
  rec.lang = localStorage.getItem('voice_lang') || 'ur-PK';
  rec.interimResults = true;
  let listening=false;
  rec.onresult=(e)=>{let text='';let final=false;for(const r of e.results){text+=r[0].transcript;if(r.isFinal)final=true;}els.input.value=text;els.input.dispatchEvent(new Event('input'));if(final&&voiceMode){try{rec.stop();}catch{}}};
  rec.onend=()=>{listening=false;els.mic.classList.remove('listening');if(voiceMode&&els.input.value.trim())sendMessage();};
  rec.onerror=(e)=>{listening=false;els.mic.classList.remove('listening');
    if(e.error==='not-allowed'||e.error==='service-not-allowed'){setStatus('Mic ki ijazat nahi mili. Allow dabao.');}
    else if(e.error==='language-not-supported'){rec.lang='en-US';localStorage.setItem('voice_lang','en-US');try{rec.start();listening=true;els.mic.classList.add('listening');}catch{}}
    else if(e.error==='no-speech'){setStatus('Awaz nahi aayi, dobara bolo.');}
    else setStatus('Voice masla: '+e.error);};
  window.__stopRec=()=>{try{rec.abort();}catch{}listening=false;els.mic.classList.remove('listening');};
  els.mic.addEventListener('click',async()=>{
    if(listening){rec.stop();return;}
    try{ if(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia){const st=await navigator.mediaDevices.getUserMedia({audio:true});st.getTracks().forEach(t=>t.stop());} }catch{setStatus('Mic ki ijazat nahi mili. Allow dabao.');alert('Mic ki ijazat nahi mili. Browser mein Allow dabao.');return;}
    rec.lang=localStorage.getItem('voice_lang')||'ur-PK';
    try{rec.start();listening=true;els.mic.classList.add('listening');setStatus('Sun raha hoon, bolo...');}catch{}
  });
})();

/* Plus: photo bhejo */
if (els.plus && els.file) {
  els.plus.addEventListener('click', () => els.file.click());
  els.file.addEventListener('change', () => {
    const f = els.file.files && els.file.files[0];
    if (!f) return;
    if (f.type.startsWith('image/')) {
      const r = new FileReader();
      r.onload = () => { attachedImage = String(r.result || ''); els.preview.innerHTML = '<img alt="Photo" src="' + attachedImage + '">'; els.preview.classList.remove('hidden'); els.input.focus(); };
      r.readAsDataURL(f);
    } else if (/\.(txt|md|csv)$/i.test(f.name) || f.type.startsWith('text/')) {
      f.text().then(t=>{ els.input.value = (els.input.value+'\n\n[File: '+f.name+']\n'+t.slice(0,6000)).trim(); autoGrow(); els.input.focus(); if(window.addToLibrary) window.addToLibrary({name:f.name,type:'document',content:t.slice(0,200000)}); });
    } else {
      const r = new FileReader();
      r.onload = () => { if(window.addToLibrary) window.addToLibrary({name:f.name,type:f.type.includes('pdf')?'pdf':'document',dataUrl:String(r.result||'')}); els.input.value=(els.input.value+' [File attach: '+f.name+' — Library mein save ho gayi. PDF/Word ka text parhne ke liye uska text paste karo ya txt file bhejo.]').trim(); autoGrow(); els.input.focus(); };
      r.readAsDataURL(f);
    }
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
/* ChatGPT jaisa: khaali dabbe par voice button, likhne par bhejne wala teer */
(function sendVoiceToggle(){
  const upd=()=>{ const has=els.input.value.trim().length>0; els.send.classList.toggle('hidden',!has); };
  els.input.addEventListener('input',upd); upd();
})();

/* ================= MUZAMMIL AI Platform pages ================= */
(function platform(){
const panel=$('pagePanel');
const store={get(k,d){try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch{alert('Storage full hai. Library se kuch delete karo.')}}};
const esc=escapeHtml;
function download(name,blob){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);}
function openPage(name){ if(name==='home'){panel.classList.add('hidden');document.querySelector('.chat-wrap').classList.remove('hidden');document.querySelector('.composer-area').classList.remove('hidden');$('chatToolbar').classList.remove('hidden');closeSidebar();return;}
  panel.classList.remove('hidden');document.querySelector('.chat-wrap').classList.add('hidden');document.querySelector('.composer-area').classList.add('hidden');$('chatToolbar').classList.add('hidden');closeSidebar();
  ({images:pageImages,library:pageLibrary,customize:pageCustomize,projects:pageProjects,remote:pageRemote,explore:pageExplore,voice:pageVoice,documents:pageDocuments,settings:pageSettings}[name]||pageExplore)();
  panel.scrollTop=0;
}
document.querySelectorAll('.side-menu [data-page]').forEach(b=>b.addEventListener('click',()=>openPage(b.dataset.page)));
function head(t,s){return `<div class="page-head"><button class="pbtn" onclick="document.querySelector('[data-page=home]').click()">← Chat</button><div><h2>${t}</h2><p>${s||''}</p></div></div>`;}
window.addToLibrary=function(item){const lib=store.get('muz_library',[]);lib.unshift({id:uid(),date:Date.now(),folder:'',fav:false,...item});store.set('muz_library',lib.slice(0,200));};

/* chat toolbar */
$('tempChatBtn').onclick=()=>{window.__tempNext=true;activeId=null;renderMessages();renderHistory();$('modeNote').textContent='Temporary Chat ON — ye chat save nahi hogi.';els.input.focus();};
$('webSearchBtn').onclick=()=>{promptMode=promptMode==='web'?'':'web';$('modeNote').textContent=promptMode?'Web Search mode ON (live web nahi — AI apni maloomat + source tajweez dega)':'';els.input.focus();};
$('deepResearchBtn').onclick=()=>{promptMode=promptMode==='deep'?'':'deep';$('modeNote').textContent=promptMode?'Deep Research mode ON — report style jawab milega':'';els.input.focus();};
$('shareChatBtn').onclick=async()=>{const c=activeChat();const text=c?c.messages.map(m=>(m.role==='user'?'You: ':'MUZAMMIL AI: ')+m.content).join('\n\n'):location.href;
  if(navigator.share)await navigator.share({title:'MUZAMMIL AI Chat',text}).catch(()=>{});else{await navigator.clipboard.writeText(text).catch(()=>{});alert('Chat copy ho gayi.');}};
window.chatOptions=function(chat){
  const choice=prompt('Chat: '+chat.title+'\n\nNumber likho:\n1 Rename\n2 '+(chat.pinned?'Unpin':'Pin')+'\n3 Archive\n4 Delete\n5 Project mein daalo\n6 Export');
  if(!choice)return;
  if(choice==='1'){const t=prompt('Naya naam:',chat.title);if(t&&t.trim())chat.title=t.trim();}
  else if(choice==='2')chat.pinned=!chat.pinned;
  else if(choice==='3')chat.archived=true;
  else if(choice==='4'){if(!confirm('Ye chat delete kar dein?'))return;chats=chats.filter(c=>c.id!==chat.id);if(activeId===chat.id)activeId=null;}
  else if(choice==='5'){const ps=store.get('muz_projects',[]);if(!ps.length){alert('Pehle Projects page se project banao.');return;}
    const n=prompt(ps.map((p,i)=>(i+1)+' '+p.name).join('\n'));const p=ps[Number(n)-1];if(p){chat.projectId=p.id;p.chats=[...new Set([...(p.chats||[]),chat.id])];store.set('muz_projects',ps);alert('Chat project mein chali gayi.');}}
  else if(choice==='6'){download((chat.title||'chat')+'.txt',new Blob([chat.messages.map(m=>(m.role==='user'?'You: ':'MUZAMMIL AI: ')+m.content).join('\n\n')],{type:'text/plain'}));return;}
  else return;
  saveChats();renderHistory();renderMessages();
};
$('chatMenuBtn').onclick=()=>{const c=activeChat();if(c)window.chatOptions(c);else alert('Pehle koi chat kholo ya shuru karo.');};

/* ---------- Images Studio ---------- */
function pageImages(){
  const hist=store.get('muz_images',[]);
  panel.innerHTML=head('🖼️ Images Studio','Tasveer banao, edit prompt do, download karo, Library mein save karo.')+`
  <div class="pgrid"><div class="pcard">
    <label>Tasveer ki tafseel (prompt)</label><textarea id="imgPrompt" rows="3" placeholder="Misal: paharon mein sunset, ek chhota sa ghar"></textarea>
    <label>Style</label><select id="imgStyle"><option>Realistic Photography</option><option>3D Image</option><option>Anime</option><option>Cartoon</option><option>Logo Design</option><option>Poster Design</option><option>Social Media Graphic</option><option>YouTube Thumbnail</option><option>Profile Picture</option><option>Artistic Painting</option></select>
    <label>Size (Aspect Ratio)</label><select id="imgRatio"><option value="1024x1024">1:1 Square</option><option value="1280x720">16:9 Wide</option><option value="720x1280">9:16 Mobile</option><option value="1024x768">4:3</option></select>
    <label>Quality</label><select id="imgQuality"><option value="">Normal</option><option value=", ultra detailed, high quality">High Quality</option></select>
    <label>Reference photo (edit/variation ke liye)</label><input type="file" id="imgRef" accept="image/*">
    <div id="imgRefPrev"></div>
    <label>Edit option</label><select id="imgEdit"><option value="">Nayi tasveer</option><option>Background change karo</option><option>Background remove karo</option><option>Object remove karo</option><option>Object add karo</option><option>Enhance / quality behtar karo</option><option>Style badlo (restyle)</option><option>Variation banao</option></select>
    <button class="pbtn primary" id="imgGen">✨ Tasveer Banao</button>
    <p class="note">Note: Reference photo par asal edit AI image service se hota hai; yahan photo dekh kar edit prompt ke saath nayi tasveer banti hai. Background remove jaisi cheez prompt se hogi, perfect cut-out ki guarantee nahi.</p>
  </div><div class="pcard"><div id="imgResult" class="img-result">Tasveer yahan aayegi</div><div id="imgActions" class="row"></div></div></div>
  <h3 class="ph3">Image History</h3><div class="img-grid" id="imgHist">${hist.map(i=>`<figure><img src="${i.url}" alt=""><figcaption>${esc(i.prompt.slice(0,60))}</figcaption></figure>`).join('')||'<p class="note">Abhi koi tasveer nahi bani.</p>'}</div>`;
  let refName='';
  $('imgRef').onchange=e=>{const f=e.target.files[0];if(!f)return;refName=f.name;const r=new FileReader();r.onload=()=>{$('imgRefPrev').innerHTML=`<img class="ref-prev" src="${r.result}">`;window.addToLibrary({name:f.name,type:'image',dataUrl:String(r.result)});};r.readAsDataURL(f);};
  $('imgGen').onclick=()=>{
    const p=$('imgPrompt').value.trim();if(!p){alert('Pehle tasveer ki tafseel likho.');return;}
    const [w,h]=$('imgRatio').value.split('x');
    const full=`${$('imgEdit').value?$('imgEdit').value+': ':''}${p}, ${$('imgStyle').value}${$('imgQuality').value}${refName?', based on reference photo':''}`;
    const seed=Math.floor(Math.random()*999999);
    const url=`https://image.pollinations.ai/prompt/${encodeURIComponent(full)}?width=${w}&height=${h}&seed=${seed}&nologo=true`;
    $('imgResult').innerHTML='<p>⏳ Tasveer ban rahi hai, thoda intezar karo...</p>';
    const img=new Image();img.crossOrigin='anonymous';
    img.onload=()=>{$('imgResult').innerHTML='';$('imgResult').appendChild(img);
      const hist2=store.get('muz_images',[]);hist2.unshift({url,prompt:p,date:Date.now()});store.set('muz_images',hist2.slice(0,50));
      $('imgActions').innerHTML='';
      const mk=(t,fn)=>{const b=document.createElement('button');b.className='pbtn';b.textContent=t;b.onclick=fn;$('imgActions').appendChild(b);};
      mk('⬇ Download',async()=>{try{const r=await fetch(url);download('muzammil-ai-image.jpg',await r.blob());}catch{window.open(url,'_blank');}});
      mk('💾 Library mein Save',()=>{window.addToLibrary({name:p.slice(0,40)||'image',type:'image',url});alert('Library mein save ho gayi.');});
      mk('↗ Share',async()=>{if(navigator.share)await navigator.share({title:'MUZAMMIL AI Image',url}).catch(()=>{});else{await navigator.clipboard.writeText(url);alert('Link copy ho gaya.');}});
      mk('🔀 Variation',()=>$('imgGen').click());
      pageImagesRefreshHist();
    };
    img.onerror=()=>{$('imgResult').innerHTML='<p>❌ Tasveer nahi bani. Internet check karke dobara koshish karo.</p>';};
    img.src=url;
  };
  function pageImagesRefreshHist(){const hist2=store.get('muz_images',[]);$('imgHist').innerHTML=hist2.map(i=>`<figure><img src="${i.url}"><figcaption>${esc(i.prompt.slice(0,60))}</figcaption></figure>`).join('');}
}

/* ---------- Library ---------- */
function pageLibrary(){
  panel.innerHTML=head('📚 Library','Tumhari files, tasveerein aur prompts — isi phone/browser mein save.')+`
  <div class="row wrap">
    <input id="libSearch" class="pinput" placeholder="🔍 Library search...">
    <select id="libFilter"><option value="">All Files</option><option value="image">Images</option><option value="document">Documents</option><option value="pdf">PDFs</option><option value="prompt">Saved Prompts</option><option value="audio">Audio</option><option value="video">Video</option><option value="fav">⭐ Favorites</option></select>
    <select id="libSort"><option value="date">Sort: Date</option><option value="name">Sort: Name</option></select>
    <label class="pbtn">⬆ Upload File<input type="file" id="libUpload" hidden></label>
    <button class="pbtn" id="libFolder">📁 New Folder</button>
    <button class="pbtn" id="libPrompt">💡 Prompt Save Karo</button>
  </div><p class="note" id="libStorage"></p><div id="libList" class="plist"></div>
  <h3 class="ph3">Archived Chats</h3><div id="archList" class="plist"></div>`;
  const render=()=>{
    let lib=store.get('muz_library',[]);
    const folders=store.get('muz_folders',[]);
    const q=$('libSearch').value.toLowerCase(),f=$('libFilter').value;
    $('libStorage').textContent=`${lib.length} files · Folders: ${folders.join(', ')||'koi nahi'} · Storage: isi browser ki local storage`;
    let items=lib.filter(i=>(!q||i.name.toLowerCase().includes(q))&&(!f||(f==='fav'?i.fav:i.type===f)));
    items.sort((a,b)=>$('libSort').value==='name'?a.name.localeCompare(b.name):b.date-a.date);
    $('libList').innerHTML=items.length?'':'<p class="note">Kuch nahi mila. File upload karo ya Images Studio se tasveer save karo.</p>';
    items.forEach(i=>{
      const d=document.createElement('div');d.className='prow';
      d.innerHTML=`${i.type==='image'&&(i.url||i.dataUrl)?`<img class="thumb" src="${i.url||i.dataUrl}">`:'<span class="fileico">📄</span>'}
        <div class="grow"><strong>${esc(i.name)}</strong><small>${i.type} · ${new Date(i.date).toLocaleDateString()} ${i.folder?'· 📁 '+esc(i.folder):''}</small></div>`;
      const mk=(t,fn)=>{const b=document.createElement('button');b.className='pbtn small';b.textContent=t;b.onclick=fn;d.appendChild(b);};
      mk(i.fav?'⭐':'☆',()=>{i.fav=!i.fav;store.set('muz_library',lib);render();});
      mk('Preview',()=>{const w=window.open('','_blank');if(i.type==='image')w.document.write(`<img src="${i.url||i.dataUrl}" style="max-width:100%">`);else w.document.write('<pre>'+esc(i.content||i.name)+'</pre>');});
      mk('⬇',async()=>{if(i.url){try{download(i.name+'.jpg',await(await fetch(i.url)).blob());}catch{window.open(i.url,'_blank');}}
        else if(i.dataUrl){const a=document.createElement('a');a.href=i.dataUrl;a.download=i.name;a.click();}
        else download(i.name+'.txt',new Blob([i.content||''],{type:'text/plain'}));});
      mk('Rename',()=>{const n=prompt('Naya naam:',i.name);if(n){i.name=n;store.set('muz_library',lib);render();}});
      mk('Folder',()=>{const fo=store.get('muz_folders',[]);const n=prompt('Folder ka naam likho'+(fo.length?' ('+fo.join(', ')+')':''),i.folder||'');if(n!==null){i.folder=n;if(n&&!fo.includes(n)){fo.push(n);store.set('muz_folders',fo);}store.set('muz_library',lib);render();}});
      mk('🗑',()=>{if(confirm('Delete kar dein?')){lib=lib.filter(x=>x.id!==i.id);store.set('muz_library',lib);render();}});
      $('libList').appendChild(d);
    });
    const arch=chats.filter(c=>c.archived);
    $('archList').innerHTML=arch.length?'':'<p class="note">Koi archived chat nahi.</p>';
    arch.forEach(c=>{const d=document.createElement('div');d.className='prow';d.innerHTML=`<div class="grow"><strong>${esc(c.title)}</strong></div>`;
      const b=document.createElement('button');b.className='pbtn small';b.textContent='Wapas Lao';b.onclick=()=>{c.archived=false;saveChats();renderHistory();render();};d.appendChild(b);$('archList').appendChild(d);});
  };
  $('libSearch').oninput=render;$('libFilter').onchange=render;$('libSort').onchange=render;
  $('libUpload').onchange=e=>{const f=e.target.files[0];if(!f)return;const type=f.type.startsWith('image/')?'image':f.type.includes('pdf')?'pdf':f.type.startsWith('audio/')?'audio':f.type.startsWith('video/')?'video':'document';
    if(f.size>2500000){alert('File bohat bari hai (2.5MB se zyada local storage mein nahi aayegi).');return;}
    const r=new FileReader();r.onload=()=>{window.addToLibrary({name:f.name,type,dataUrl:String(r.result)});render();};r.readAsDataURL(f);};
  $('libFolder').onclick=()=>{const n=prompt('Folder ka naam:');if(!n)return;const fo=store.get('muz_folders',[]);if(!fo.includes(n))fo.push(n);store.set('muz_folders',fo);render();};
  $('libPrompt').onclick=()=>{const p=prompt('Apna prompt likho:');if(p){window.addToLibrary({name:p.slice(0,50),type:'prompt',content:p});render();}};
  render();
}

/* ---------- Customize ---------- */
function pageCustomize(){
  const list=store.get('muz_assistants',[]);const active=localStorage.getItem('muz_active_assistant');
  panel.innerHTML=head('🤖 Customize AI','Apna custom assistant banao — uski instructions chat mein lagein gi.')+`
  <div class="pgrid"><div class="pcard">
    <input type="hidden" id="asId">
    <label>Assistant Name</label><input id="asName" class="pinput" placeholder="Misal: Business Guru">
    <label>Description</label><input id="asDesc" class="pinput" placeholder="Ye assistant kya karta hai">
    <label>Custom Instructions</label><textarea id="asIns" rows="4" placeholder="Misal: Hamesha Roman Urdu mein jawab do, misaal ke saath"></textarea>
    <label>Personality / Style</label><select id="asStyle"><option>Dostana</option><option>Professional</option><option>Teacher jaisa</option><option>Short aur seedha</option><option>Mazahiya</option></select>
    <label>Language</label><select id="asLang"><option>Auto (sawal wali zuban)</option><option>Urdu</option><option>Roman Urdu</option><option>English</option></select>
    <label class="check"><input type="checkbox" id="asWeb" checked> Web Search mode allowed</label>
    <label class="check"><input type="checkbox" id="asImg" checked> Image generation allowed</label>
    <label class="check"><input type="checkbox" id="asCode" checked> Code tools allowed</label>
    <label>Visibility</label><select id="asVis"><option>Private</option><option>Public (share link se)</option></select>
    <label>Knowledge file (txt)</label><input type="file" id="asFile" accept=".txt,.md">
    <button class="pbtn primary" id="asSave">💾 Save Assistant</button>
  </div><div class="pcard"><h3 class="ph3">Mere Assistants</h3><div id="asList" class="plist"></div></div></div>`;
  let knowledge='';
  $('asFile').onchange=e=>{const f=e.target.files[0];if(f)f.text().then(t=>{knowledge=t.slice(0,4000);alert('Knowledge file lag gayi.');});};
  const render=()=>{const l=store.get('muz_assistants',[]);$('asList').innerHTML=l.length?'':'<p class="note">Abhi koi assistant nahi. Left side se banao.</p>';
    l.forEach(a=>{const d=document.createElement('div');d.className='prow';
      d.innerHTML=`<div class="grow"><strong>${esc(a.name)} ${a.id===localStorage.getItem('muz_active_assistant')?'✅ Active':''}</strong><small>${esc(a.description||'')} · ${esc(a.style||'')} · ${esc(a.visibility||'Private')}</small></div>`;
      const mk=(t,fn)=>{const b=document.createElement('button');b.className='pbtn small';b.textContent=t;b.onclick=fn;d.appendChild(b);};
      mk('Use Karo',()=>{localStorage.setItem('muz_active_assistant',a.id);alert(a.name+' active ho gaya. Ab chat mein usi style mein jawab milega.');render();});
      mk('Edit',()=>{$('asId').value=a.id;$('asName').value=a.name;$('asDesc').value=a.description||'';$('asIns').value=a.instructions||'';$('asStyle').value=a.style||'Dostana';$('asLang').value=a.language||'Auto (sawal wali zuban)';});
      mk('Duplicate',()=>{const l2=store.get('muz_assistants',[]);l2.push({...a,id:uid(),name:a.name+' Copy'});store.set('muz_assistants',l2);render();});
      mk('Share',async()=>{const t=`MUZAMMIL AI Assistant: ${a.name}\n${a.description||''}\nInstructions: ${a.instructions||''}`;if(navigator.share)await navigator.share({title:a.name,text:t}).catch(()=>{});else{await navigator.clipboard.writeText(t);alert('Copy ho gaya.');}});
      mk('🗑',()=>{if(confirm('Assistant delete kar dein?')){store.set('muz_assistants',store.get('muz_assistants',[]).filter(x=>x.id!==a.id));render();}});
      $('asList').appendChild(d);});
  };
  $('asSave').onclick=()=>{const name=$('asName').value.trim();if(!name){alert('Assistant ka naam likho.');return;}
    const l=store.get('muz_assistants',[]);const id=$('asId').value||uid();
    const a={id,name,description:$('asDesc').value,instructions:$('asIns').value+(knowledge?'\nKnowledge: '+knowledge:''),style:$('asStyle').value,language:$('asLang').value,visibility:$('asVis').value,web:$('asWeb').checked,img:$('asImg').checked,code:$('asCode').checked};
    const ix=l.findIndex(x=>x.id===id);if(ix>=0)l[ix]=a;else l.push(a);
    store.set('muz_assistants',l);localStorage.setItem('muz_active_assistant',id);alert('Assistant save aur active ho gaya.');render();};
  render();
}

/* ---------- Projects ---------- */
function pageProjects(){
  panel.innerHTML=head('📁 Projects','Har project ki apni instructions, chats aur files.')+`
  <div class="pgrid"><div class="pcard">
    <input type="hidden" id="prId">
    <label>Project Name</label><input id="prName" class="pinput" placeholder="Misal: Meri Website">
    <label>Description</label><input id="prDesc" class="pinput">
    <label>Project Instructions</label><textarea id="prIns" rows="4" placeholder="Is project mein AI ko kya yaad rakhna hai"></textarea>
    <button class="pbtn primary" id="prSave">💾 Save Project</button>
  </div><div class="pcard"><input id="prSearch" class="pinput" placeholder="🔍 Project search..."><div id="prList" class="plist"></div></div></div>`;
  const render=()=>{const q=$('prSearch').value.toLowerCase();const l=store.get('muz_projects',[]).filter(p=>!q||p.name.toLowerCase().includes(q));
    $('prList').innerHTML=l.length?'':'<p class="note">Abhi koi project nahi.</p>';
    l.forEach(p=>{const d=document.createElement('div');d.className='prow';
      const pchats=chats.filter(c=>c.projectId===p.id);
      d.innerHTML=`<div class="grow"><strong>📁 ${esc(p.name)} ${p.archived?'(Archived)':''}</strong><small>${esc(p.description||'')} · ${pchats.length} chats</small>
      <small>${pchats.map(c=>esc(c.title)).join(' · ')}</small></div>`;
      const mk=(t,fn)=>{const b=document.createElement('button');b.className='pbtn small';b.textContent=t;b.onclick=fn;d.appendChild(b);};
      mk('Chat Shuru',()=>{openPage('home');activeId=null;window.__nextProject=p.id;const orig=sendMessage;els.input.value='';els.input.placeholder='Project "'+p.name+'" mein sawal likho...';els.input.focus();
        const iv=setInterval(()=>{const c=activeChat();if(c&&window.__nextProject){c.projectId=window.__nextProject;window.__nextProject=null;saveChats();clearInterval(iv);}},500);setTimeout(()=>clearInterval(iv),120000);});
      mk('Edit',()=>{$('prId').value=p.id;$('prName').value=p.name;$('prDesc').value=p.description||'';$('prIns').value=p.instructions||'';});
      mk(p.archived?'Unarchive':'Archive',()=>{const l2=store.get('muz_projects',[]);const x=l2.find(y=>y.id===p.id);x.archived=!x.archived;store.set('muz_projects',l2);render();});
      mk('Share',async()=>{const t=`Project: ${p.name}\n${p.description||''}\n${p.instructions||''}`;if(navigator.share)await navigator.share({title:p.name,text:t}).catch(()=>{});else{await navigator.clipboard.writeText(t);alert('Copy ho gaya.');}});
      mk('🗑',()=>{if(confirm('Project delete kar dein? Chats delete nahi hongi.')){store.set('muz_projects',store.get('muz_projects',[]).filter(x=>x.id!==p.id));render();}});
      $('prList').appendChild(d);});
  };
  $('prSearch').oninput=render;
  $('prSave').onclick=()=>{const name=$('prName').value.trim();if(!name){alert('Project ka naam likho.');return;}
    const l=store.get('muz_projects',[]);const id=$('prId').value||uid();
    const p={id,name,description:$('prDesc').value,instructions:$('prIns').value,chats:(l.find(x=>x.id===id)||{}).chats||[]};
    const ix=l.findIndex(x=>x.id===id);if(ix>=0)l[ix]={...l[ix],...p};else l.push(p);
    store.set('muz_projects',l);alert('Project save ho gaya.');render();};
  render();
}

/* ---------- Remote (honest) ---------- */
function pageRemote(){
  const sessions=store.get('muz_remote_sessions',[]);
  panel.innerHTML=head('📡 Remote Workspace','Sach ye hai: abhi koi remote backend connect nahi hai, is liye dusre device ko control karna mumkin nahi. Neeche sirf isi device ki maloomat aur local sessions hain — koi jaali remote nahi dikhaya jayega.')+`
  <div class="pgrid"><div class="pcard"><h3 class="ph3">Is Device ki Maloomat</h3>
    <p class="note">Browser: ${esc(navigator.userAgent.slice(0,90))}<br>Language: ${esc(navigator.language)}<br>Online: ${navigator.onLine?'✅ Haan':'❌ Nahi'}<br>Screen: ${screen.width}×${screen.height}</p>
    <button class="pbtn" id="rmStart">▶ Local Session Shuru Karo</button>
    <button class="pbtn" id="rmStop">⏹ Session Band Karo</button>
    <p class="note">Remote chahiye to pehle backend/agent connect karna hoga (misal: apne computer par agent software + secure login). Wo setup ho jaye to yahan connect ho sakega.</p>
  </div><div class="pcard"><h3 class="ph3">Session History (local)</h3><div id="rmList" class="plist"></div></div></div>`;
  const render=()=>{const s=store.get('muz_remote_sessions',[]);$('rmList').innerHTML=s.length?s.map(x=>`<div class="prow"><div class="grow"><strong>${esc(x.status)}</strong><small>${new Date(x.date).toLocaleString()}</small></div></div>`).join(''):'<p class="note">Koi session nahi.</p>';};
  $('rmStart').onclick=()=>{const s=store.get('muz_remote_sessions',[]);s.unshift({status:'Local session shuru (sirf ye device)',date:Date.now()});store.set('muz_remote_sessions',s);render();};
  $('rmStop').onclick=()=>{const s=store.get('muz_remote_sessions',[]);s.unshift({status:'Session band',date:Date.now()});store.set('muz_remote_sessions',s);render();};
  render();
}

/* ---------- Explore ---------- */
const CATALOG=[
 ['Business Guru','Business','Karobar, marketing aur paisay ke mashwaray','Tum business expert ho. Practical mashwaray do, numbers ke saath.'],
 ['Ustad Ji','Education','Parhai, exam aur seekhne mein madad','Tum teacher ho. Asaan zuban mein step by step samjhao, aakhir mein chhota quiz lo.'],
 ['Code Dost','Programming','Coding, website aur bug fix','Tum senior programmer ho. Saaf code do, Urdu/Roman Urdu mein samjhao.'],
 ['Writer Sahab','Writing','Kahani, script, post aur caption','Tum professional writer ho. Dilchasp aur saaf likho.'],
 ['Researcher','Research','Tafseeli research report style jawab','Tum researcher ho. Report style: khulasa, tafseel, natija. Jaali sources mat banao.'],
 ['Image Artist','Image','Tasveer ke prompt aur design ideas','Tum image prompt expert ho. English mein tafseeli image prompt do.'],
 ['Marketing Wala','Marketing','Ads, social media aur sales','Tum marketing expert ho. Viral ideas aur ad copy do.'],
 ['Sehat Dost','Productivity','Routine, sehat aur achi aadatein','Tum sehat aur routine ke coach ho. Asaan practical plan do.'],
];
function pageExplore(){
  panel.innerHTML=head('✨ Explore AI','Assistant chuno aur foran chat shuru karo.')+`
  <div class="row wrap"><input id="exSearch" class="pinput" placeholder="🔍 Assistant search...">
  <select id="exCat"><option value="">Sab Categories</option>${[...new Set(CATALOG.map(c=>c[1]))].map(c=>`<option>${c}</option>`).join('')}</select>
  <button class="pbtn" id="exCreate">+ Apna Assistant Banao</button></div>
  <div id="exGrid" class="cards"></div>`;
  const render=()=>{const q=$('exSearch').value.toLowerCase(),cat=$('exCat').value;
    $('exGrid').innerHTML='';
    CATALOG.filter(c=>(!q||(c[0]+c[2]).toLowerCase().includes(q))&&(!cat||c[1]===cat)).forEach(c=>{
      const d=document.createElement('div');d.className='card';
      d.innerHTML=`<strong>🤖 ${esc(c[0])}</strong><small>${esc(c[1])} · ${esc(c[2])}</small>`;
      const b=document.createElement('button');b.className='pbtn primary';b.textContent='Chat Shuru Karo';
      b.onclick=()=>{const l=store.get('muz_assistants',[]);let a=l.find(x=>x.name===c[0]);
        if(!a){a={id:uid(),name:c[0],description:c[2],instructions:c[3],style:'Professional',language:'Auto (sawal wali zuban)'};l.push(a);store.set('muz_assistants',l);}
        localStorage.setItem('muz_active_assistant',a.id);openPage('home');activeId=null;renderMessages();
        els.input.value='Assalam-o-Alaikum! Apna taaruf karao aur batao tum meri kya madad kar sakte ho.';sendMessage();};
      d.appendChild(b);$('exGrid').appendChild(d);});
    if(!$('exGrid').children.length)$('exGrid').innerHTML='<p class="note">Koi assistant nahi mila.</p>';
  };
  $('exSearch').oninput=render;$('exCat').onchange=render;$('exCreate').onclick=()=>openPage('customize');render();
}

/* ---------- Voice page ---------- */
function pageVoice(){
  const voices=window.speechSynthesis?speechSynthesis.getVoices():[];
  panel.innerHTML=head('🎙️ Voice Mode','Bolo, AI awaz mein jawab dega. Urdu sawal = Urdu jawab, English = English.')+`
  <div class="pcard">
    <button class="pbtn primary big" id="vStart">📞 Voice Call Shuru Karo</button>
    <label>Awaz ki zuban</label><select id="vLang"><option value="ur-PK">Urdu</option><option value="en-US">English</option></select>
    <label>Awaz chuno (device ki awazein)</label><select id="vVoice">${voices.map((v,i)=>`<option value="${i}">${esc(v.name)} (${esc(v.lang)})</option>`).join('')||'<option>Default awaz</option>'}</select>
    <button class="pbtn" id="vTest">🔊 Awaz Test Karo</button>
    <p class="note">Voice ke liye Chrome ya Edge behtar hai. Pehli dafa mic ki Allow ijazat dena hogi. Call ke dauran ✕ se call band, 🎤 se mic band/chalu hota hai.</p>
    <h3 class="ph3">Voice Chat History</h3>
    <div class="plist">${chats.slice(0,10).map(c=>`<div class="prow"><div class="grow"><strong>${esc(c.title)}</strong><small>${c.messages.length} messages</small></div></div>`).join('')||'<p class="note">Abhi koi chat nahi.</p>'}</div>
  </div>`;
  $('vLang').value=localStorage.getItem('voice_lang')||'ur-PK';
  $('vLang').onchange=e=>localStorage.setItem('voice_lang',e.target.value);
  $('vStart').onclick=()=>{openPage('home');els.voice.click();};
  $('vTest').onclick=()=>{const v=voices[Number($('vVoice').value)];
    const u=new SpeechSynthesisUtterance($('vLang').value==='ur-PK'?'Assalam-o-Alaikum, main MUZAMMIL AI hoon.':'Hello, I am MUZAMMIL AI.');
    u.lang=$('vLang').value;if(v)u.voice=v;speechSynthesis.cancel();speechSynthesis.speak(u);};
}

/* ---------- Documents ---------- */
function pageDocuments(){
  panel.innerHTML=head('📄 Documents','Document likho ya AI se banwao, phir download karo.')+`
  <div class="pcard">
    <label>Title</label><input id="docTitle" class="pinput" placeholder="Document ka naam">
    <label>AI se banwana hai to topic likho</label>
    <div class="row"><input id="docTopic" class="pinput grow" placeholder="Misal: Online karobar par report"><button class="pbtn" id="docAI">🤖 AI se Likho</button></div>
    <label>Content</label><textarea id="docBody" rows="12" placeholder="Yahan document likho..."></textarea>
    <div class="row wrap">
      <button class="pbtn" data-dl="txt">⬇ TXT</button><button class="pbtn" data-dl="md">⬇ Markdown</button>
      <button class="pbtn" data-dl="doc">⬇ Word (.doc)</button><button class="pbtn" data-dl="csv">⬇ Excel (.csv)</button>
      <button class="pbtn" data-dl="html">⬇ HTML / Presentation</button><button class="pbtn" id="docPdf">🖨 PDF (Print)</button>
      <button class="pbtn primary" id="docSave">💾 Library mein Save</button>
    </div>
    <p class="note">Word/Excel file browser se banti hai aur Word/Excel mein khul jati hai. PDF ke liye Print mein "Save as PDF" chuno.</p>
  </div>`;
  $('docAI').onclick=()=>{const t=$('docTopic').value.trim();if(!t){alert('Topic likho.');return;}
    openPage('home');activeId=null;renderMessages();els.input.value='Mere liye is topic par mukammal document/report likho, headings ke saath: '+t;sendMessage();};
  panel.querySelectorAll('[data-dl]').forEach(b=>b.onclick=()=>{
    const title=$('docTitle').value.trim()||'muzammil-ai-document',body=$('docBody').value;
    if(b.dataset.dl==='doc')download(title+'.doc',new Blob(['<html><body><h1>'+esc(title)+'</h1><pre style="font-family:Calibri;white-space:pre-wrap">'+esc(body)+'</pre></body></html>'],{type:'application/msword'}));
    else if(b.dataset.dl==='html')download(title+'.html',new Blob(['<!DOCTYPE html><html><head><meta charset="utf-8"><title>'+esc(title)+'</title><style>body{font-family:sans-serif;max-width:800px;margin:40px auto;padding:20px;line-height:1.7}</style></head><body><h1>'+esc(title)+'</h1><pre style="white-space:pre-wrap;font-family:inherit">'+esc(body)+'</pre></body></html>'],{type:'text/html'}));
    else download(title+'.'+b.dataset.dl,new Blob([body],{type:'text/plain;charset=utf-8'}));
  });
  $('docPdf').onclick=()=>{const w=window.open('','_blank');w.document.write('<h1>'+esc($('docTitle').value)+'</h1><pre style="white-space:pre-wrap;font-family:sans-serif">'+esc($('docBody').value)+'</pre>');w.document.close();w.print();};
  $('docSave').onclick=()=>{window.addToLibrary({name:$('docTitle').value.trim()||'Document',type:'document',content:$('docBody').value});alert('Library mein save ho gaya.');};
}

/* ---------- Settings ---------- */
function pageSettings(){
  const st=store.get('muz_settings',{});
  panel.innerHTML=head('⚙️ Settings','Profile, theme, zuban, instructions aur data.')+`
  <div class="pgrid"><div class="pcard"><h3 class="ph3">General</h3>
    <label>Profile Name</label><input id="stName" class="pinput" value="${esc(st.name||'')}" placeholder="Tumhara naam">
    <label>Language</label><select id="stLang"><option>Auto</option><option>Urdu</option><option>Roman Urdu</option><option>English</option></select>
    <label>Theme</label><div class="row"><button class="pbtn" id="stDark">🌙 Dark</button><button class="pbtn" id="stLight">☀️ Light</button></div>
    <label>Accent Color</label><input type="color" id="stAccent" value="${esc(st.accent||'#7c3aed')}">
    <label>Notifications</label><button class="pbtn" id="stNotif">🔔 Notification Ijazat Do</button>
  </div><div class="pcard"><h3 class="ph3">Personalization</h3>
    <label>Custom Instructions</label><textarea id="stIns" rows="3" placeholder="AI hamesha kya yaad rakhe">${esc(st.instructions||'')}</textarea>
    <label>Personality</label><select id="stPers"><option>Dostana</option><option>Professional</option><option>Teacher jaisa</option><option>Short aur seedha</option></select>
    <button class="pbtn primary" id="stSave">💾 Save Settings</button>
    <h3 class="ph3">Data Controls</h3>
    <div class="row wrap"><button class="pbtn" id="stExport">⬇ Saara Data Export</button>
    <button class="pbtn" id="stDelChats">🗑 Saari Chats Delete</button>
    <button class="pbtn" id="stDelAll">🗑 Saara Data Delete</button></div>
    <p class="note">Account/password wala system abhi nahi hai — data isi browser mein rehta hai, kisi server par nahi jata (chat ke sawal AI service ko jate hain). Browser badlo ge to history wahan nahi milegi, is liye Export kar lena.</p>
  </div></div>`;
  $('stLang').value=st.language||'Auto';$('stPers').value=st.personality||'Dostana';
  $('stDark').onclick=()=>{document.body.classList.remove('light');localStorage.setItem(THEME_KEY,'dark');};
  $('stLight').onclick=()=>{document.body.classList.add('light');localStorage.setItem(THEME_KEY,'light');};
  $('stAccent').oninput=e=>{document.documentElement.style.setProperty('--accent',e.target.value);};
  $('stNotif').onclick=async()=>{if(!('Notification' in window)){alert('Is browser mein notifications nahi hain.');return;}
    const p=await Notification.requestPermission();alert(p==='granted'?'Notifications ON ho gayi.':'Ijazat nahi mili: '+p);
    if(p==='granted')new Notification('MUZAMMIL AI',{body:'Notifications chalu ho gayi hain.'});};
  $('stSave').onclick=()=>{store.set('muz_settings',{name:$('stName').value,language:$('stLang').value,instructions:$('stIns').value,personality:$('stPers').value,accent:$('stAccent').value});alert('Settings save ho gayi.');};
  $('stExport').onclick=()=>download('muzammil-ai-data.json',new Blob([JSON.stringify({chats,library:store.get('muz_library',[]),assistants:store.get('muz_assistants',[]),projects:store.get('muz_projects',[]),settings:store.get('muz_settings',{})},null,2)],{type:'application/json'}));
  $('stDelChats').onclick=()=>{if(confirm('Saari chats delete kar dein?')){chats=[];activeId=null;saveChats();renderHistory();renderMessages();alert('Chats delete ho gayi.');}};
  $('stDelAll').onclick=()=>{if(confirm('Saara data (chats, library, projects, settings) delete kar dein?')){Object.keys(localStorage).filter(k=>k.startsWith('muz_')||k===STORE_KEY).forEach(k=>localStorage.removeItem(k));chats=[];activeId=null;renderHistory();renderMessages();alert('Saara data delete ho gaya.');}};
}
/* accent restore */
try{const st=store.get('muz_settings',{});if(st.accent)document.documentElement.style.setProperty('--accent',st.accent);}catch{}
})();
