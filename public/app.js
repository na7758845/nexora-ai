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
/* Usage counters (sirf is browser mein, chat ka text kabhi save nahi hota).
   Privacy consent band ho to kuch count nahi hota. */
window.__muzTrack=function(type,chars){
  try{
    if(localStorage.getItem('muz_privacy_consent')==='0')return;
    const u=JSON.parse(localStorage.getItem('muz_usage')||'{}');
    u.total=u.total||{apiCalls:0,messages:0,tokens:0,images:0,voice:0};
    u.days=u.days||{};
    const day=new Date().toISOString().slice(0,10);
    const d=u.days[day]=u.days[day]||{apiCalls:0,messages:0,tokens:0,images:0,voice:0};
    const tok=Math.max(1,Math.round((chars||0)/4));
    if(type==='chat'){u.total.apiCalls++;u.total.messages++;u.total.tokens+=tok;d.apiCalls++;d.messages++;d.tokens+=tok;}
    else if(type==='image'){u.total.images++;d.images++;}
    else if(type==='voice'){u.total.voice++;d.voice++;}
    const keys=Object.keys(u.days).sort();
    while(keys.length>62)delete u.days[keys.shift()];
    localStorage.setItem('muz_usage',JSON.stringify(u));
  }catch{}
};
/* Error reports: sirf error ki line, chat ka content kabhi nahi. */
window.addEventListener('error',function(e){
  try{
    const list=JSON.parse(localStorage.getItem('muz_feedback')||'[]');
    list.unshift({id:uid(),type:'error',text:String(e.message||'Unknown error').slice(0,300),date:Date.now(),auto:true});
    localStorage.setItem('muz_feedback',JSON.stringify(list.slice(0,100)));
  }catch{}
});

// ---------- theme ----------
if (localStorage.getItem(THEME_KEY) === 'light') document.body.classList.add('light');
function syncThemeBtn(){const b=$('themeTopBtn');if(b)b.textContent=document.body.classList.contains('light')?'☀️ Light':'🌙 Dark';}
syncThemeBtn();
const _tt=$('themeTopBtn'); if(_tt)_tt.addEventListener('click',()=>{document.body.classList.toggle('light');localStorage.setItem(THEME_KEY,document.body.classList.contains('light')?'light':'dark');syncThemeBtn();});
$('themeBtn').addEventListener('click', () => {
  document.body.classList.toggle('light');
  localStorage.setItem(THEME_KEY, document.body.classList.contains('light') ? 'light' : 'dark'); syncThemeBtn();
});

// ---------- sidebar (mobile) ----------
function closeSidebar() { els.sidebar.classList.remove('open'); els.overlay.classList.remove('show'); }
$('menuBtn').addEventListener('click', () => { els.sidebar.classList.add('open'); els.overlay.classList.add('show'); });
els.overlay.addEventListener('click', closeSidebar);

// ---------- rendering ----------
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function highlightCode(code){
  return code
    .replace(/(\/\/[^\n]*)/g,'$1')
    .replace(/(&quot;[^&]*?&quot;|&#39;[^&]*?&#39;)/g,'<span class="tok-str">$1</span>')
    .replace(/\b(const|let|var|function|return|if|else|for|while|class|import|from|export|new|await|async|def|print|public|static|void|int|string|bool|true|false|null|None|True|False)\b/g,'<span class="tok-kw">$1</span>')
    .replace(/\b(\d+(?:\.\d+)?)\b/g,'<span class="tok-num">$1</span>')
    .replace(/([^]*)/g,'<span class="tok-com">$1</span>');
}
function renderMarkdown(text) {
  const blocks = [];
  let html = escapeHtml(text);
  html = html.replace(/\$\$([\s\S]*?)\$\$/g, (_, m) => {
    blocks.push('<div class="math-block">' + m.trim() + '</div>');
    return '' + (blocks.length - 1) + '';
  });
  html = html.replace(/```([a-zA-Z0-9+#-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const clean = code.replace(/\n$/, '');
    blocks.push('<div class="code-wrap"><div class="code-head"><span>' + (lang || 'code') + '</span>' +
      '<button type="button" class="code-copy">Copy</button></div><pre><code>' + highlightCode(clean) + '</code></pre></div>');
    return '' + (blocks.length - 1) + '';
  });
  html = html
    .replace(/\$([^$\n]+)\$/g, '<span class="math-inline">$1</span>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
  const lines = html.split('\n');
  let out = '', inList = false;
  const isTableRow = (l) => /^\s*\|.*\|\s*$/.test(l);
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isTableRow(line) && i + 1 < lines.length && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1])) {
      if (inList) { out += '</ul>'; inList = false; }
      out += '<table><thead><tr>' + cells(line).map(c => '<th>' + c + '</th>').join('') + '</tr></thead><tbody>';
      i += 2;
      while (i < lines.length && isTableRow(lines[i])) {
        out += '<tr>' + cells(lines[i]).map(c => '<td>' + c + '</td>').join('') + '</tr>';
        i++;
      }
      i--;
      out += '</tbody></table>';
      continue;
    }
    const li = line.match(/^\s*(?:[-*]|\d+[.)])\s+(.*)$/);
    if (li) {
      if (!inList) { out += '<ul>'; inList = true; }
      out += '<li>' + li[1] + '</li>';
    } else {
      if (inList) { out += '</ul>'; inList = false; }
      if (/^\u0001\d+\u0001$/.test(line.trim())) out += line.trim();
      else if (line.trim()) out += '<p>' + line + '</p>';
    }
  }
  if (inList) out += '</ul>';
  return out.replace(/(\d+)/g, (_, i) => blocks[Number(i)] || '');
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest && e.target.closest('.code-copy');
  if (!b) return;
  const code = b.closest('.code-wrap').querySelector('code').innerText;
  try { await navigator.clipboard.writeText(code); b.textContent = 'Copied ✓'; }
  catch { b.textContent = 'Copy nahi hua'; }
  setTimeout(() => b.textContent = 'Copy', 1400);
});

function scrollBottom() { els.chatWrap.scrollTop = els.chatWrap.scrollHeight; }

function messageEl(role, content, idx, msg) {
  const wrap = document.createElement('div');
  wrap.className = 'msg ' + role;
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = role === 'user' ? 'Y' : 'M';
  const col = document.createElement('div');
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.innerHTML = content ? renderMarkdown(content) : '<span class="typing"><i></i><i></i><i></i></span><span class="thinking-label">Soch raha hai...</span>';
  if (msg && msg.image) {
    const im = document.createElement('img'); im.src = msg.image; im.alt = 'Tasveer'; im.className = 'chat-img';
    im.onclick = () => { const z=$('zoomImg'); if(z){z.src=msg.image; $('zoomModal').classList.remove('hidden');} };
    bubble.appendChild(im);
    if (role === 'assistant') {
      const row = document.createElement('div'); row.className = 'img-actions';
      const mkB = (label, fn) => { const b=document.createElement('button'); b.type='button'; b.textContent=label; b.onclick=()=>fn(b); row.appendChild(b); };
      mkB('⬇ Download', () => { const a=document.createElement('a'); a.href=msg.image; a.download='muzammil-ai-image.jpg'; a.click(); });
      mkB('💾 Library', (b) => { if(window.addToLibrary) window.addToLibrary({name:'Chat tasveer '+(msg.prompt||'').slice(0,40),type:'image',dataUrl:msg.image,url:msg.image}); b.textContent='💾 Save ho gayi ✓'; });
      mkB('✏️ Edit', () => { attachedImage = msg.image; els.preview.innerHTML='<img alt="Photo" src="'+msg.image+'">'; els.preview.classList.remove('hidden'); els.input.placeholder='Batao kya change karun? Misal: background beach kar do'; els.input.focus(); });
      mkB('🔀 Dusri Version', () => { attachedImage = msg.image; els.input.value='Is tasveer ki dusri version banao, thoda alag andaz mein'; sendMessage(); });
      mkB('↻ Regenerate', () => { els.input.value='Tasveer banao: '+(msg.prompt||''); sendMessage(); });
      mkB('⛶ Full Screen', () => { const z=$('zoomImg'); if(z){z.src=msg.image; $('zoomModal').classList.remove('hidden');} });
      bubble.appendChild(row);
    }
  }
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
    chat.messages.forEach((m,i)=>els.messages.appendChild(messageEl(m.role,m.content,i,m).wrap));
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
  u.rate = Number(localStorage.getItem('muz_voice_rate')) || 0.95; u.pitch = Number(localStorage.getItem('muz_voice_pitch')) || 1;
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

/* ---------- Chat ke andar tasveer (create + asal photo edit) ---------- */
function downscaleImage(dataUrl, max) {
  return new Promise((resolve) => {
    const im = new Image();
    im.onload = () => {
      const scale = Math.min(1, (max || 1024) / Math.max(im.width, im.height));
      if (scale >= 1 && dataUrl.length < 900000) return resolve(dataUrl);
      const c = document.createElement('canvas');
      c.width = Math.round(im.width * scale); c.height = Math.round(im.height * scale);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    im.onerror = () => resolve(dataUrl);
    im.src = dataUrl;
  });
}
function isImageCreate(t) {
  const s = t.toLowerCase();
  return /(tasveer|tasveir|image|photo|picture|drawing|poster|logo|تصویر|عکس)/.test(s) &&
    /(banao|bana do|bana|create|generate|draw|make|design|بناؤ|بنا|بنادو)/.test(s);
}
function isImageEdit(t) {
  const s = t.toLowerCase();
  return /(background|پس منظر|lighting|roshni|kapde|kapray|clothes|garden|bagh|realistic|9:16|16:9|1:1|remove|hata|dusri version|doosri version|another version|variation|edit|change kar|badal|behtar kar|enhance|style badal|rang badal|sky|aasman)/.test(s);
}
function lastChatImage(chat) {
  for (let i = chat.messages.length - 1; i >= 0; i--) if (chat.messages[i].image) return chat.messages[i].image;
  return '';
}
function saveImageHistory(url, prompt, model) {
  try {
    const h = JSON.parse(localStorage.getItem('muz_images') || '[]');
    h.unshift({ url, prompt, model: model || 'gemini-2.5-flash-image', date: Date.now(), settings: { source: 'chat' } });
    localStorage.setItem('muz_images', JSON.stringify(h.slice(0, 60)));
  } catch {}
  if (window.__muzTrack) window.__muzTrack('image', 0);
}
async function generateChatImage(prompt, reference, bubble) {
  bubble.innerHTML = '<span class="typing"><i></i><i></i><i></i></span><span class="thinking-label">' +
    (reference ? 'Tumhari photo edit ho rahi hai, chehra wahi rahega...' : 'Tasveer ban rahi hai...') + '</span>';
  scrollBottom();
  let data = null, errMsg = '';
  try {
    const res = await fetch('/api/image', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, reference: reference || '' }),
    });
    data = await res.json().catch(() => ({}));
    if (!res.ok || !data.image) errMsg = data.error || 'Tasveer nahi bani.';
  } catch { errMsg = 'Image service se rabta nahi hua.'; }
  if (data && data.image) {
    const small = await downscaleImage(data.image, 1024);
    saveImageHistory(small, prompt, data.model);
    return { content: (reference ? 'Ho gaya bhai, tumhari photo edit kar di hai. Aur change chahiye to bol do.' : 'Ye lo bhai, tasveer tayyar hai. Change chahiye to bol do, misal: "background change kar do".'), image: small, prompt };
  }
  if (reference) {
    /* Asal photo edit fail ho to dusri ajnabi tasveer kabhi nahi deni */
    return { content: 'Maafi bhai, tumhari photo edit nahi ho saki: ' + errMsg + ' Main koi dusri ajnabi tasveer nahi dunga. Dobara koshish karo.', prompt };
  }
  /* Text-to-image fallback: Pollinations */
  try {
    bubble.innerHTML = '<span class="typing"><i></i><i></i><i></i></span><span class="thinking-label">Tasveer ban rahi hai (dusri service se)...</span>';
    const url = 'https://image.pollinations.ai/prompt/' + encodeURIComponent(prompt) + '?width=1024&height=1024&seed=' + Math.floor(Math.random() * 999999) + '&nologo=true&model=flux';
    const r = await fetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const blob = await r.blob();
    if (!blob.type.startsWith('image/')) throw new Error('image nahi aayi');
    const dataUrl = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsDataURL(blob); });
    const small = await downscaleImage(dataUrl, 1024);
    saveImageHistory(small, prompt, 'flux (Pollinations)');
    return { content: 'Ye lo bhai, tasveer tayyar hai. Change chahiye to bol do.', image: small, prompt };
  } catch {
    return { content: 'Maafi bhai, tasveer nahi bani: ' + errMsg + ' Dobara koshish karo.', prompt };
  }
}

async function sendMessage() {
  const text = els.input.value.trim() || (attachedImage ? 'Is tasveer ko dekho aur batao is mein kya hai.' : '');
  if (!text || aborter) return;
  if (localStorage.getItem('muz_suspended')==='1') { alert('Ye account is browser mein owner ne suspend kiya hai. Chat band hai.'); return; }
  if (window.__muzTrack) window.__muzTrack('chat', text.length);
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
  const refImg = img || (isImageEdit(text) ? lastChatImage(chat) : '');
  if (isImageCreate(text) || (refImg && isImageEdit(text))) {
    setBusy(true);
    try {
      const refSmall = refImg ? await downscaleImage(refImg, 1024) : '';
      const out = await generateChatImage(text, refSmall, bubble);
      chat.messages.push({ role: 'assistant', content: out.content, image: out.image || '', prompt: out.prompt || text });
    } catch (e) {
      chat.messages.push({ role: 'assistant', content: 'Maafi bhai, tasveer mein masla aa gaya. Dobara koshish karo.' });
    }
    setBusy(false); saveChats(); renderMessages(); els.input.focus();
    return;
  }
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
    try{rec.start();listening=true;els.mic.classList.add('listening');setStatus('Sun raha hoon, bolo...');if(window.__muzTrack)window.__muzTrack('voice',0);}catch{}
  });
})();

/* Plus: photo bhejo */
if (els.plus && els.file) {
  els.plus.addEventListener('click', () => { $('plusMenu').classList.toggle('hidden'); });
  document.querySelectorAll('#plusMenu [data-plus]').forEach(b => b.addEventListener('click', () => {
    $('plusMenu').classList.add('hidden');
    const k = b.dataset.plus;
    if (k === 'photo') $('photoInput').click();
    else if (k === 'files') els.file.click();
    else if (k === 'camera') $('cameraInput').click();
    else if (k === 'documents') $('docInput').click();
    else if (k === 'create-image') document.querySelector('[data-page=images]').click();
    else if (k === 'library') openLibraryPicker();
    else if (k === 'reference') { $('photoInput').click(); els.input.placeholder='Photo lag gayi — batao kya edit karun? Misal: background change kar do'; }
    else if (k === 'drawing') openDrawing();
  }));
  ['photoInput','cameraInput','docInput'].forEach(id => { const el = $(id); if (el) el.addEventListener('change', () => { if (el.files && el.files[0]) handleAttachFile(el.files[0]); }); });
  function openLibraryPicker() {
    let lib = []; try { lib = JSON.parse(localStorage.getItem('muz_library') || '[]'); } catch {}
    const items = lib.filter(i => (i.type === 'image' && (i.url || i.dataUrl)) || i.content);
    $('libraryPicker').classList.remove('hidden');
    const list = $('libPickerList');
    list.innerHTML = items.length ? '' : '<p class="note">Library khaali hai. Pehle Library ya Images Studio se kuch save karo.</p>';
    items.forEach(i => {
      const d = document.createElement('div'); d.className = 'prow';
      d.innerHTML = (i.type === 'image' ? '<img class="thumb" src="' + (i.url || i.dataUrl) + '">' : '<span class="fileico">📄</span>') +
        '<div class="grow"><strong></strong><small>' + i.type + '</small></div>';
      d.querySelector('strong').textContent = i.name;
      const b = document.createElement('button'); b.className = 'pbtn small'; b.textContent = 'Attach Karo';
      b.onclick = async () => {
        $('libraryPicker').classList.add('hidden');
        if (i.type === 'image') {
          if (i.dataUrl) { attachedImage = i.dataUrl; }
          else { try { const r = await fetch(i.url); const blob = await r.blob(); attachedImage = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsDataURL(blob); }); } catch { els.input.value = (els.input.value + ' ' + i.url).trim(); autoGrow(); return; } }
          els.preview.innerHTML = '<img alt="Photo" src="' + attachedImage + '">'; els.preview.classList.remove('hidden');
        } else {
          els.input.value = (els.input.value + '\n\n[Library: ' + i.name + ']\n' + String(i.content).slice(0, 6000)).trim(); autoGrow();
        }
        els.input.focus();
      };
      d.appendChild(b); list.appendChild(d);
    });
  }

  function openDrawing() {
    let m = $('drawModal');
    if (!m) {
      m = document.createElement('div'); m.id = 'drawModal'; m.className = 'modal hidden';
      m.innerHTML = '<div class="modal-box"><div class="row"><h3 class="grow">✏️ Drawing banao</h3><button class="pbtn small" id="drawClose" type="button">✕</button></div>' +
        '<canvas id="drawCanvas" width="640" height="480" style="width:100%;background:#fff;border-radius:12px;touch-action:none"></canvas>' +
        '<div class="row wrap"><button class="pbtn" id="drawClear" type="button">🧹 Saaf Karo</button>' +
        '<button class="pbtn primary" id="drawAttach" type="button">📎 Chat Mein Lagao</button>' +
        '<button class="pbtn" id="drawSave" type="button">💾 Library Save</button></div></div>';
      document.body.appendChild(m);
      const cv = m.querySelector('#drawCanvas'), ctx = cv.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
      ctx.strokeStyle = '#111'; ctx.lineWidth = 4; ctx.lineCap = 'round';
      let drawing = false, last = null;
      const pos = (e) => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height }; };
      cv.addEventListener('pointerdown', (e) => { drawing = true; last = pos(e); cv.setPointerCapture(e.pointerId); });
      cv.addEventListener('pointermove', (e) => { if (!drawing) return; const p = pos(e); ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke(); last = p; });
      cv.addEventListener('pointerup', () => drawing = false);
      m.querySelector('#drawClose').onclick = () => m.classList.add('hidden');
      m.querySelector('#drawClear').onclick = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); };
      m.querySelector('#drawAttach').onclick = () => { attachedImage = cv.toDataURL('image/png'); els.preview.innerHTML = '<img alt="Drawing" src="' + attachedImage + '">'; els.preview.classList.remove('hidden'); m.classList.add('hidden'); els.input.focus(); };
      m.querySelector('#drawSave').onclick = () => { if (window.addToLibrary) window.addToLibrary({ name: 'Drawing ' + new Date().toLocaleString(), type: 'image', dataUrl: cv.toDataURL('image/png') }); alert('Drawing Library mein save ho gayi.'); };
    }
    m.classList.remove('hidden');
  }
  $('libPickerClose').addEventListener('click', () => $('libraryPicker').classList.add('hidden'));
  document.addEventListener('click', (e) => { if (!e.target.closest('#plusMenu') && !e.target.closest('#plusBtn')) $('plusMenu').classList.add('hidden'); });
  els.file.addEventListener('change', () => handleAttachFile(els.file.files && els.file.files[0]));
  function handleAttachFile(f) {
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
  }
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


/* Sidebar collapse (desktop) */
if (localStorage.getItem('muz_sidebar_collapsed') === '1') document.body.classList.add('sidebar-collapsed');
$('collapseBtn').addEventListener('click', () => {
  if (window.innerWidth <= 820) { els.sidebar.classList.add('open'); els.overlay.classList.add('show'); return; }
  document.body.classList.toggle('sidebar-collapsed');
  localStorage.setItem('muz_sidebar_collapsed', document.body.classList.contains('sidebar-collapsed') ? '1' : '0');
});
/* Image zoom modal */
window.openZoom = function(src){ $('zoomImg').src = src; $('zoomImg').classList.remove('zoomed'); $('zoomModal').classList.remove('hidden'); };
$('zoomClose').addEventListener('click', () => $('zoomModal').classList.add('hidden'));
$('zoomImg').addEventListener('click', (e) => e.currentTarget.classList.toggle('zoomed'));
$('zoomModal').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.classList.add('hidden'); });
/* Model menu */
const MODEL_INFO = [
  ['⚡ Fast Model','Tez, mukhtasar jawab. Rozana sawalon ke liye.','fast'],
  ['🚀 Advanced Model','Tafseeli, high-quality jawab.','advanced'],
  ['🧠 Reasoning Model','Step by step soch kar jawab — maths, planning, mushkil sawal.','reasoning'],
  ['🖼️ Image Model','Tasveer banana — Images Studio khulega (Pollinations service).','image'],
  ['🎙️ Voice Model','Awaz mein baat — Voice Mode khulega (browser ki awaz).','voice'],
  ['🔎 Research Model','Report style tafseeli jawab — Deep Research mode.','research'],
];
$('modelInfoBtn').addEventListener('click', () => {
  $('modelList').innerHTML = MODEL_INFO.map(m =>
    '<div class="prow"><div class="grow"><strong>' + m[0] + '</strong><small>' + m[1] + '</small></div>' +
    '<button class="pbtn small" data-model="' + m[2] + '">Chuno</button></div>').join('');
  $('modelList').querySelectorAll('[data-model]').forEach(b => b.onclick = () => {
    $('modelModal').classList.add('hidden');
    $('modelSelect').value = b.dataset.model;
    $('modelSelect').dispatchEvent(new Event('change'));
  });
  $('modelModal').classList.remove('hidden');
});
$('modelClose').addEventListener('click', () => $('modelModal').classList.add('hidden'));
$('modelSelect').addEventListener('change', (e) => {
  const v = e.target.value;
  if (v === 'image') { document.querySelector('[data-page=images]').click(); e.target.value = 'fast'; }
  else if (v === 'voice') { document.querySelector('[data-page=voice]').click(); e.target.value = 'fast'; }
  else if (v === 'research') { if (promptMode !== 'deep') $('deepResearchBtn').click(); }
});

/* ================= MUZAMMIL AI Platform pages ================= */
(function platform(){
const panel=$('pagePanel');
const store={get(k,d){try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch{alert('Storage full hai. Library se kuch delete karo.')}}};
const esc=escapeHtml;
function download(name,blob){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);}
function openPage(name){ if(name==='home'){panel.classList.add('hidden');document.querySelector('.chat-wrap').classList.remove('hidden');document.querySelector('.composer-area').style.display='';document.querySelector('.chat-wrap').style.display='';closeSidebar();return;}
  panel.classList.remove('hidden');document.querySelector('.chat-wrap').style.display='none';document.querySelector('.composer-area').style.display='none';closeSidebar();
  ({images:pageImages,library:pageLibrary,customize:pageCustomize,projects:pageProjects,remote:pageRemote,explore:pageExplore,voice:pageVoice,documents:pageDocuments,settings:pageSettings,admin:pageAdmin}[name]||pageExplore)();
  panel.scrollTop=0;
}
document.querySelectorAll('.side-menu [data-page]').forEach(b=>b.addEventListener('click',()=>openPage(b.dataset.page)));
function head(t,s){return `<div class="page-head"><button class="pbtn" onclick="document.querySelector('[data-page=home]').click()">← Chat</button><div><h2>${t}</h2><p>${s||''}</p></div></div>`;}
window.addToLibrary=function(item){const lib=store.get('muz_library',[]);lib.unshift({id:uid(),date:Date.now(),folder:'',fav:false,...item});store.set('muz_library',lib.slice(0,200));};

/* chat toolbar */
if($('tempChatBtn'))$('tempChatBtn').onclick=()=>{window.__tempNext=true;activeId=null;renderMessages();renderHistory();$('modeNote').textContent='Temporary Chat ON — ye chat save nahi hogi.';els.input.focus();};
if($('webSearchBtn'))$('webSearchBtn').onclick=()=>{promptMode=promptMode==='web'?'':'web';$('modeNote').textContent=promptMode?'Web Search mode ON (live web nahi — AI apni maloomat + source tajweez dega)':'';els.input.focus();};
if($('deepResearchBtn'))$('deepResearchBtn').onclick=()=>{promptMode=promptMode==='deep'?'':'deep';$('modeNote').textContent=promptMode?'Deep Research mode ON — report style jawab milega':'';els.input.focus();};
if($('shareChatBtn'))$('shareChatBtn').onclick=async()=>{const c=activeChat();const text=c?c.messages.map(m=>(m.role==='user'?'You: ':'MUZAMMIL AI: ')+m.content).join('\n\n'):location.href;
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
  <div class="tabs" id="imgTabs">
    <button data-tab="create" class="active">✨ Create</button><button data-tab="edit">✏️ Edit</button>
    <button data-tab="variations">🔀 Variations</button><button data-tab="history">🕘 History</button>
    <button data-tab="mine">🖼️ My Images</button><button data-tab="reference">📌 Reference</button><button data-tab="explore">🌟 Explore</button>
  </div>`+`
  <div class="pgrid"><div class="pcard">
    <label>Tasveer ki tafseel (prompt)</label><textarea id="imgPrompt" rows="3" placeholder="Misal: paharon mein sunset, ek chhota sa ghar"></textarea>
    <label>Style</label><select id="imgStyle"><option>Realistic Photography</option><option>3D Image</option><option>Anime</option><option>Cartoon</option><option>Logo Design</option><option>Poster Design</option><option>Social Media Graphic</option><option>YouTube Thumbnail</option><option>Profile Picture</option><option>Artistic Painting</option></select>
    <label>Size (Aspect Ratio)</label><select id="imgRatio"><option value="1024x1024">1:1 Square</option><option value="1280x720">16:9 Wide</option><option value="720x1280">9:16 Mobile</option><option value="1024x768">4:3</option></select>
    <label>Quality</label><select id="imgQuality"><option value="">Normal</option><option value=", ultra detailed, high quality">High Quality</option></select>
    <label>Kitni tasveerein (Number)</label><select id="imgCount"><option>1</option><option>2</option><option>3</option><option>4</option></select>
    <label>Resolution</label><select id="imgRes"><option value="1">Normal</option><option value="1.5">High (bara size)</option><option value="0.75">Small (tez)</option></select>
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
    const count=Number($('imgCount').value)||1, scale=Number($('imgRes').value)||1;
    const W=Math.round(w*scale),H=Math.round(h*scale);
    const seed=Math.floor(Math.random()*999999);
    const url=`https://image.pollinations.ai/prompt/${encodeURIComponent(full)}?width=${W}&height=${H}&seed=${seed}&nologo=true`;
    if(count>1){$('imgResult').innerHTML='<p>⏳ '+count+' tasveerein ban rahi hain...</p>';
      const grid=document.createElement('div');grid.className='img-grid';
      for(let n=0;n<count;n++){const u2=`https://image.pollinations.ai/prompt/${encodeURIComponent(full)}?width=${W}&height=${H}&seed=${seed+n}&nologo=true`;
        const im=new Image();im.crossOrigin='anonymous';im.src=u2;im.onclick=()=>window.openZoom(u2);
        const fig=document.createElement('figure');fig.appendChild(im);grid.appendChild(fig);
        im.onload=()=>{const hh=store.get('muz_images',[]);hh.unshift({url:u2,prompt:p,date:Date.now()});store.set('muz_images',hh.slice(0,50));pageImagesRefreshHist();};}
      $('imgResult').innerHTML='';$('imgResult').appendChild(grid);
      $('imgActions').innerHTML='<p class="note">Tasveer par click karo zoom ke liye. History se download/save bhi ho sakta hai.</p>';
      return;}
    $('imgResult').innerHTML='<p>⏳ Tasveer ban rahi hai, thoda intezar karo...</p>';
    const img=new Image();img.crossOrigin='anonymous';
    img.onclick=()=>window.openZoom(url);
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
  function pageImagesRefreshHist(){const hist2=store.get('muz_images',[]);$('imgHist').innerHTML=hist2.map(i=>`<figure><img src="${i.url}"><figcaption>${esc(i.prompt.slice(0,60))}</figcaption></figure>`).join('');
    $('imgHist').querySelectorAll('img').forEach(im=>im.onclick=()=>window.openZoom(im.src));}
  pageImagesRefreshHist();
  $('imgTabs').querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{
    $('imgTabs').querySelectorAll('button').forEach(x=>x.classList.toggle('active',x===b));
    const t=b.dataset.tab;
    if(t==='create'){$('imgEdit').value='';$('imgPrompt').focus();window.scrollTo(0,0);panel.scrollTop=0;}
    else if(t==='edit'){$('imgEdit').value='Background change karo';$('imgRef').focus();alert('Reference photo chuno, edit option select karo, phir Tasveer Banao dabao.');}
    else if(t==='variations'){$('imgEdit').value='Variation banao';$('imgCount').value='4';alert('Variation mode: 4 tasveerein banein gi. Prompt likh kar Tasveer Banao dabao.');}
    else if(t==='history'||t==='mine'){$('imgHist').scrollIntoView({behavior:'smooth'});}
    else if(t==='reference'){$('imgRef').click();}
  });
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

/* ---------- Remote / AI Agent ---------- */
function pageRemote(){
  const perms=store.get('muz_agent_perms',{confirm:true,files:true,web:false});
  panel.innerHTML=head('🤖 Remote / AI Agent','Agent task do — AI plan bana kar step by step kaam karega aur result dega. Sach: ye agent tumhare device ya dusre computer ko control nahi karta, koi remote backend connect nahi hai. Kaam sirf AI jawab/research/document ki surat mein hota hai.')+`
  <div class="pgrid"><div class="pcard"><h3 class="ph3">Naya Agent Task</h3>
    <label>Task likho</label><textarea id="agTask" rows="4" placeholder="Misal: Mere online karobar ke liye 7 din ka marketing plan banao"></textarea>
    <label class="check"><input type="checkbox" id="agConfirm" ${perms.confirm?'checked':''}> Sensitive kaam se pehle mujh se poochho</label>
    <label class="check"><input type="checkbox" id="agFiles" ${perms.files?'checked':''}> Library files istemal kar sakta hai</label>
    <label class="check"><input type="checkbox" id="agWeb" ${perms.web?'checked':''}> Web research mode (live web nahi, AI maloomat)</label>
    <button class="pbtn primary" id="agRun">▶ Task Chalao</button>
    <p class="note">Device: ${esc(navigator.platform||'')} · Online: ${navigator.onLine?'✅':'❌'} · Screen: ${screen.width}×${screen.height}</p>
  </div><div class="pcard"><h3 class="ph3">Tasks (Running / Completed / Failed)</h3><div id="agList" class="plist"></div></div></div>`;
  let aborter2=null;
  const savePerms=()=>store.set('muz_agent_perms',{confirm:$('agConfirm').checked,files:$('agFiles').checked,web:$('agWeb').checked});
  ['agConfirm','agFiles','agWeb'].forEach(id=>$(id).onchange=savePerms);
  const render=()=>{
    const tasks=store.get('muz_agent_tasks',[]);
    $('agList').innerHTML=tasks.length?'':'<p class="note">Abhi koi task nahi. Left side se pehla task chalao.</p>';
    tasks.forEach(t=>{
      const d=document.createElement('div');d.className='prow';
      const pct=t.status==='completed'?100:t.status==='running'?60:t.status==='failed'?100:20;
      d.innerHTML=`<div class="grow"><strong>${t.status==='running'?'⏳':t.status==='completed'?'✅':t.status==='failed'?'❌':'⏸'} ${esc(t.title)}</strong>
        <small>${t.status} · ${new Date(t.date).toLocaleString()}</small>
        <div class="task-progress"><i style="width:${pct}%"></i></div>
        ${t.result?`<small>${esc(t.result.slice(0,300))}${t.result.length>300?'…':''}</small>`:''}</div>`;
      const mk=(label,fn)=>{const b=document.createElement('button');b.className='pbtn small';b.textContent=label;b.onclick=fn;d.appendChild(b);};
      if(t.status==='running')mk('⏹ Stop',()=>{if(aborter2)aborter2.abort();});
      if(t.status==='failed'||t.status==='stopped')mk('↻ Resume',()=>runTask(t));
      if(t.result){mk('Chat mein Kholo',()=>{openPage('home');activeId=null;renderMessages();els.input.value='Is agent task ke result par aage kaam karo:\n\n'+t.result.slice(0,3000);autoGrow();els.input.focus();});
        mk('⬇ Result',()=>download('agent-task.txt',new Blob([t.title+'\n\n'+t.result],{type:'text/plain'})));}
      mk('🗑',()=>{store.set('muz_agent_tasks',store.get('muz_agent_tasks',[]).filter(x=>x.id!==t.id));render();});
      $('agList').appendChild(d);
    });
  };
  async function runTask(task){
    const tasks=store.get('muz_agent_tasks',[]);
    let t=tasks.find(x=>x.id===task.id);
    if(!t){t=task;tasks.unshift(t);}
    t.status='running';t.date=Date.now();store.set('muz_agent_tasks',tasks);render();
    aborter2=new AbortController();
    let context='';
    if($('agFiles').checked){const lib=store.get('muz_library',[]).filter(i=>i.content).slice(0,3);
      if(lib.length)context='\n\nLibrary files ka content:\n'+lib.map(i=>'['+i.name+'] '+String(i.content).slice(0,1500)).join('\n');}
    const prompt='Tum MUZAMMIL AI Agent ho. Ye task multi-step tareeqay se mukammal karo:\n\nTASK: '+t.title+context+
      '\n\nPehle chhota sa plan (steps) likho, phir har step ka kaam karke final result do. '+
      ($('agWeb').checked?'Research style mein tafseel do, jaali sources mat banao. ':'')+
      'Aakhir mein "✅ Task Mukammal" likho.';
    try{
      const res=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({messages:[{role:'user',content:prompt}]}),signal:aborter2.signal});
      if(!res.ok)throw new Error('Server se jawab nahi aaya ('+res.status+')');
      const reader=res.body.getReader(),dec=new TextDecoder();let buf='',out='';
      for(;;){const{done,value}=await reader.read();if(done)break;buf+=dec.decode(value,{stream:true});
        const lines=buf.split('\n');buf=lines.pop()||'';
        for(const line of lines){const s=line.trim();if(!s.startsWith('data:'))continue;const p=s.slice(5).trim();if(p==='[DONE]')continue;
          try{const j=JSON.parse(p);if(j.error)throw new Error(j.error);if(j.delta){out+=j.delta;t.result=out;render();}}catch(e){if(e.message&&!/JSON|Unexpected/.test(e.message))throw e;}}}
      if(!out.trim())throw new Error('Khaali jawab aaya');
      t.status='completed';t.result=out;
    }catch(e){
      t.status=(e.name==='AbortError')?'stopped':'failed';
      t.result=(t.result||'')+'\n['+(e.name==='AbortError'?'Task rok diya gaya':'Masla: '+e.message)+']';
    }
    aborter2=null;store.set('muz_agent_tasks',tasks);render();
  }
  $('agRun').onclick=()=>{
    const title=$('agTask').value.trim();if(!title){alert('Pehle task likho.');return;}
    if($('agConfirm').checked&&!confirm('Agent ye task chalaye?\n\n'+title))return;
    savePerms();runTask({id:uid(),title,status:'pending',date:Date.now(),result:''});
  };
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
 ['Design Wala','Design','Logo, poster aur design ideas','Tum graphic designer ho. Design ideas aur image prompts do.'],
 ['Data Analyst','Data Analysis','Numbers, table aur report samjhao','Tum data analyst ho. Data ko table aur asaan khulasay mein samjhao.'],
 ['Tarjuman','Translation','Urdu, English aur dusri zubanon mein tarjuma','Tum translator ho. Sirf tarjuma do, matlab wahi rakho.'],
 ['Social Media Star','Social Media','Facebook, Instagram, TikTok posts','Tum social media expert ho. Viral post ideas, captions aur hashtags do.'],
 ['Personal Dost','Personal Assistants','Rozana kaam, yaad dehani aur plan','Tum personal assistant ho. Din ka plan aur kaam ki list banao.'],
 ['⭐ Featured: Business Guru','Featured','Sab se zyada istemal hone wala assistant','Tum business expert ho. Practical mashwaray do.'],
 ['🔥 Popular: Writer Sahab','Popular','Logon ka pasandeeda writing assistant','Tum professional writer ho. Dilchasp likho.'],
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
      const row=document.createElement('div');row.className='row';
      const sv=document.createElement('button');sv.className='pbtn small';sv.textContent='💾 Save';
      sv.onclick=()=>{const l=store.get('muz_assistants',[]);if(!l.find(x=>x.name===c[0])){l.push({id:uid(),name:c[0],description:c[2],instructions:c[3],style:'Professional',language:'Auto (sawal wali zuban)'});store.set('muz_assistants',l);}alert(c[0]+' Customize mein save ho gaya.');};
      const sh=document.createElement('button');sh.className='pbtn small';sh.textContent='↗ Share';
      sh.onclick=async()=>{const t='MUZAMMIL AI Assistant: '+c[0]+' — '+c[2]+'\n'+location.href;if(navigator.share)await navigator.share({title:c[0],text:t}).catch(()=>{});else{await navigator.clipboard.writeText(t);alert('Copy ho gaya.');}};
      row.append(sv,sh);d.append(b,row);$('exGrid').appendChild(d);});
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
  panel.innerHTML=head('⚙️ Settings','Profile, theme, zuban, instructions aur data — sab isi browser mein save.')+`
  <div class="tabs" id="stTabs">
    <button data-tab="profile" class="active">👤 Profile</button><button data-tab="personal">🎨 Personalization</button>
    <button data-tab="appearance">🌙 Appearance</button><button data-tab="data">🗄️ Data</button>
    <button data-tab="security">🔒 Security</button><button data-tab="notif">🔔 Notifications</button>
  </div>
  <div class="pcard" id="stBody"></div>`;
  const body=$('stBody');
  const save=(patch)=>{const cur=store.get('muz_settings',{});store.set('muz_settings',{...cur,...patch});};
  const tabs={
    profile(){
      const s=store.get('muz_settings',{});
      body.innerHTML=`<h3 class="ph3">Profile</h3>
        ${s.pic?`<img class="thumb" style="width:84px;height:84px;border-radius:50%" src="${s.pic}">`:''}
        <label>Profile Picture</label><input type="file" id="stPic" accept="image/*">
        <label>Profile Name</label><input id="stName" class="pinput" value="${esc(s.name||'')}" placeholder="Tumhara naam">
        <label>Email (sirf isi browser mein save, koi account nahi banta)</label><input id="stEmail" class="pinput" type="email" value="${esc(s.email||'')}" placeholder="name@example.com">
        <button class="pbtn primary" id="stSaveProfile">💾 Save Profile</button>`;
      $('stPic').onchange=e=>{const f=e.target.files[0];if(!f)return;const r=new FileReader();r.onload=()=>{save({pic:String(r.result)});tabs.profile();};r.readAsDataURL(f);};
      $('stSaveProfile').onclick=()=>{save({name:$('stName').value,email:$('stEmail').value});alert('Profile save ho gaya.');};
    },
    personal(){
      const s=store.get('muz_settings',{});
      body.innerHTML=`<h3 class="ph3">Personalization</h3>
        <label>Custom Instructions</label><textarea id="stIns" rows="3" placeholder="AI hamesha kya yaad rakhe">${esc(s.instructions||'')}</textarea>
        <label>Personality</label><select id="stPers"><option>Dostana</option><option>Professional</option><option>Teacher jaisa</option><option>Short aur seedha</option></select>
        <label>Preferred Language</label><select id="stLang"><option>Auto</option><option>Urdu</option><option>Roman Urdu</option><option>English</option></select>
        <label>Memory</label><p class="note">Chat history isi browser mein yaad rehti hai (${chats.length} chats). Memory band karna ho to Temporary Chat istemal karo, ya Data tab se chats delete karo.</p>
        <button class="pbtn primary" id="stSavePers">💾 Save</button>`;
      $('stPers').value=s.personality||'Dostana';$('stLang').value=s.language||'Auto';
      $('stSavePers').onclick=()=>{save({instructions:$('stIns').value,personality:$('stPers').value,language:$('stLang').value});alert('Save ho gaya.');};
    },
    appearance(){
      const s=store.get('muz_settings',{});
      body.innerHTML=`<h3 class="ph3">Appearance</h3>
        <label>Theme</label><div class="row wrap">
          <button class="pbtn" id="stDark">🌙 Dark</button><button class="pbtn" id="stLight">☀️ Light</button>
          <button class="pbtn" id="stSystem">📱 System Theme</button></div>
        <label>Accent Color</label><input type="color" id="stAccent" value="${esc(s.accent||'#7c3aed')}">
        <button class="pbtn primary" id="stSaveApp">💾 Save Appearance</button>`;
      const setTheme=(mode)=>{
        const dark=mode==='dark'||(mode==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);
        document.body.classList.toggle('light',!dark);localStorage.setItem(THEME_KEY,mode);save({theme:mode});
      };
      $('stDark').onclick=()=>setTheme('dark');
      $('stLight').onclick=()=>setTheme('light');
      $('stSystem').onclick=()=>setTheme('system');
      $('stAccent').oninput=e=>document.documentElement.style.setProperty('--accent',e.target.value);
      $('stSaveApp').onclick=()=>{save({accent:$('stAccent').value});alert('Appearance save ho gayi.');};
    },
    data(){
      body.innerHTML=`<h3 class="ph3">Data Controls</h3>
        <p class="note">${chats.length} chats · ${store.get('muz_library',[]).length} library files · ${store.get('muz_projects',[]).length} projects — sab isi browser mein.</p>
        <div class="row wrap"><button class="pbtn" id="stExport">⬇ Saara Data Export</button>
        <button class="pbtn" id="stDelChats">🗑 Saari Chats Delete</button>
        <button class="pbtn" id="stDelAll">🗑 Saara Data Delete</button></div>
        <p class="note">Browser badlo ge to history wahan nahi milegi, is liye Export kar lena. Temporary Chat save nahi hoti.</p>`;
      $('stExport').onclick=()=>download('muzammil-ai-data.json',new Blob([JSON.stringify({chats,library:store.get('muz_library',[]),assistants:store.get('muz_assistants',[]),projects:store.get('muz_projects',[]),settings:store.get('muz_settings',{})},null,2)],{type:'application/json'}));
      $('stDelChats').onclick=()=>{if(confirm('Saari chats delete kar dein?')){chats=[];activeId=null;saveChats();renderHistory();renderMessages();alert('Chats delete ho gayi.');tabs.data();}};
      $('stDelAll').onclick=()=>{if(confirm('Saara data (chats, library, projects, settings) delete kar dein?')){Object.keys(localStorage).filter(k=>k.startsWith('muz_')||k===STORE_KEY).forEach(k=>localStorage.removeItem(k));chats=[];activeId=null;renderHistory();renderMessages();alert('Saara data delete ho gaya.');tabs.data();}};
    },
    security(){
      body.innerHTML=`<h3 class="ph3">Security</h3>
        <p class="note">Sach: abhi account/password wala system nahi hai, is liye password change ya login sessions server par nahi hain. Data sirf isi browser mein hai — phone kisi aur ko do to wo chats dekh sakta hai.</p>
        <div class="plist"><div class="prow"><div class="grow"><strong>Is device ka session</strong>
        <small>${esc(navigator.platform||'')} · ${esc(navigator.language)} · Online: ${navigator.onLine?'✅':'❌'}</small></div>
        <button class="pbtn small" id="stLogout">Data Saaf Karo</button></div></div>
        <p class="note">API key server par mehfooz hai, website ke code mein nazar nahi aati.</p>`;
      $('stLogout').onclick=()=>{if(confirm('Is browser se saara MUZAMMIL AI data saaf kar dein?')){Object.keys(localStorage).filter(k=>k.startsWith('muz_')||k===STORE_KEY).forEach(k=>localStorage.removeItem(k));chats=[];activeId=null;renderHistory();renderMessages();alert('Data saaf ho gaya.');}};
    },
    notif(){
      const s=store.get('muz_settings',{});
      body.innerHTML=`<h3 class="ph3">Notifications</h3>
        <label class="check"><input type="checkbox" id="ntPush" ${s.notifPush?'checked':''}> Push notifications (is browser mein)</label>
        <label class="check"><input type="checkbox" id="ntTask" ${s.notifTask?'checked':''}> Task notifications</label>
        <label class="check"><input type="checkbox" id="ntEmail" ${s.notifEmail?'checked':''}> Email notifications (account banne par chalegi, abhi sirf setting save hoti hai)</label>
        <div class="row wrap"><button class="pbtn" id="stNotif">🔔 Ijazat Do + Test</button>
        <button class="pbtn primary" id="ntSave">💾 Save</button></div>
        <p class="note">Ijazat ki haalat: ${'Notification' in window?Notification.permission:'is browser mein nahi hai'}</p>`;
      $('stNotif').onclick=async()=>{if(!('Notification' in window)){alert('Is browser mein notifications nahi hain.');return;}
        const p=await Notification.requestPermission();alert(p==='granted'?'Notifications ON ho gayi.':'Ijazat nahi mili: '+p);
        if(p==='granted')new Notification('MUZAMMIL AI',{body:'Notifications chalu ho gayi hain.'});tabs.notif();};
      $('ntSave').onclick=()=>{save({notifPush:$('ntPush').checked,notifTask:$('ntTask').checked,notifEmail:$('ntEmail').checked});alert('Notification settings save ho gayi.');};
    },
  };
  $('stTabs').querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{
    $('stTabs').querySelectorAll('button').forEach(x=>x.classList.toggle('active',x===b));
    tabs[b.dataset.tab]();
  });
  tabs.profile();
}

/* ---------- Phase 3: audit deepen (Images+Library first, then all) ---------- */
function p3card(html){const d=document.createElement('div');d.className='pcard p3';d.innerHTML=html;panel.appendChild(d);return d;}
function p3btn(parent,t,fn){const b=document.createElement('button');b.className='pbtn small';b.textContent=t;b.onclick=fn;parent.appendChild(b);return b;}
async function aiText(prompt){
  const res=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messages:[{role:'user',content:prompt}]})});
  const txt=await res.text();let out='';
  txt.split('\n').forEach(l=>{l=l.trim();if(l.startsWith('data:')){try{const j=JSON.parse(l.slice(5));if(j.delta)out+=j.delta;}catch{}}});
  return out.trim();
}
function useImageInChat(url,prompt){
  openPage('home');
  fetch(url).then(r=>r.blob()).then(blob=>{const fr=new FileReader();fr.onload=()=>{attachedImage=String(fr.result);els.preview.innerHTML='<img alt="Photo" src="'+attachedImage+'">';els.preview.classList.remove('hidden');els.input.value='Is tasveer ke baare mein batao: '+(prompt||'');autoGrow();els.input.focus();};fr.readAsDataURL(blob);})
  .catch(()=>{els.input.value='Is tasveer ko dekho: '+url;autoGrow();});
}

/* Images deepen */
const _pageImages=pageImages;
pageImages=function(){_pageImages();
  const card=panel.querySelector('.pgrid .pcard');
  const extra=document.createElement('div');
  extra.innerHTML=`<label>Negative prompt (ye na aaye)</label><input id="imgNeg" class="pinput" placeholder="Misal: blurry, extra fingers, text">
  <label class="check"><input type="checkbox" id="imgSeedLock"> Seed lock (wahi style dobara)</label>
  <label>Seed number</label><input id="imgSeed" class="pinput" type="number" value="${Math.floor(Math.random()*999999)}">
  <div class="row wrap"><button class="pbtn" id="imgEnhance">✨ Prompt Behtar Karo (AI)</button>
  <button class="pbtn" id="imgCopyPrompt">📋 Prompt Copy</button></div><p class="note" id="imgStatus"></p>`;
  card.appendChild(extra);
  $('imgCopyPrompt').onclick=async()=>{await navigator.clipboard.writeText($('imgPrompt').value).catch(()=>{});alert('Prompt copy ho gaya.');};
  $('imgEnhance').onclick=async()=>{const p=$('imgPrompt').value.trim();if(!p){alert('Pehle prompt likho.');return;}
    $('imgEnhance').textContent='⏳ Behtar ho raha hai...';
    try{const out=await aiText('Improve this image generation prompt. Reply with only the improved English prompt, detailed, no explanation:\n'+p);
      if(out)$('imgPrompt').value=out;}catch{alert('Prompt behtar nahi hua, internet check karo.');}
    $('imgEnhance').textContent='✨ Prompt Behtar Karo (AI)';};
  const fixImg=(img)=>{
    if(img.dataset.p3)return;img.dataset.p3='1';
    img.addEventListener('load',()=>{const s=$('imgStatus');if(s)s.textContent='✅ Tasveer tayyar hai.';});
    img.addEventListener('error',()=>{const s=$('imgStatus');if(s){s.innerHTML='❌ Tasveer load nahi hui. ';p3btn(s,'↻ Retry',()=>$('imgGen').click());}});
    try{const u=new URL(img.src);
      if($('imgSeedLock')&&$('imgSeedLock').checked)u.searchParams.set('seed',$('imgSeed').value||'1');
      const neg=$('imgNeg')?$('imgNeg').value.trim():'';
      if(neg){const path=decodeURIComponent(u.pathname.replace('/prompt/',''));
        if(!path.includes('avoid:'))u.pathname='/prompt/'+encodeURIComponent(path+', avoid: '+neg);}
      if(u.href!==img.src)img.src=u.href;
    }catch{}
  };
  const decorateHist=()=>{panel.querySelectorAll('#imgHist figure').forEach((fig,idx)=>{
    if(fig.dataset.p3)return;fig.dataset.p3='1';
    const img=fig.querySelector('img');if(!img)return;fixImg(img);
    const row=document.createElement('div');row.className='row wrap';fig.appendChild(row);
    const hist=store.get('muz_images',[]);const item=hist.find(i=>i.url===img.src)||hist[idx]||{};
    p3btn(row,'⬇',async()=>{try{download('muzammil-ai-image.jpg',await(await fetch(img.src)).blob());}catch{window.open(img.src,'_blank');}});
    p3btn(row,'📋 Prompt',async()=>{await navigator.clipboard.writeText(item.prompt||'').catch(()=>{});alert('Prompt copy ho gaya.');});
    p3btn(row,'💬 Chat mein',()=>useImageInChat(img.src,item.prompt));
    p3btn(row,'🗑',()=>{if(confirm('History se delete kar dein?')){store.set('muz_images',store.get('muz_images',[]).filter(i=>i.url!==img.src));fig.remove();}});
  });};
  new MutationObserver(()=>{panel.querySelectorAll('#imgResult img').forEach(fixImg);decorateHist();})
    .observe(panel,{childList:true,subtree:true});
  decorateHist();
};

/* Library deepen */
const _pageLibrary=pageLibrary;
pageLibrary=function(){_pageLibrary();
  const bytes=Object.keys(localStorage).reduce((n,k)=>n+(localStorage.getItem(k)||'').length*2,0);
  const mb=(bytes/1048576).toFixed(2),pct=Math.min(100,Math.round(bytes/5242880*100));
  const bar=p3card(`<h3 class="ph3">Storage</h3><div class="storage-bar"><div style="width:${pct}%"></div></div>
    <p class="note">${mb} MB istemal (browser limit takreeban 5 MB) — ${pct}%</p>
    <div class="row wrap"><button class="pbtn" id="libBulkDel">🗑 Selected Delete</button>
    <button class="pbtn" id="libView">▦ Grid / List</button></div>`);
  panel.insertBefore(bar,panel.children[2]||null);
  const sort=$('libSort');const opt=document.createElement('option');opt.value='size';opt.textContent='Sort: Size';sort.appendChild(opt);
  sort.addEventListener('change',()=>{if(sort.value!=='size')return;
    const list=$('libList');[...list.children].sort((a,b)=>(Number(b.dataset.size)||0)-(Number(a.dataset.size)||0)).forEach(n=>list.appendChild(n));});
  $('libView').onclick=()=>$('libList').classList.toggle('lib-grid');
  $('libBulkDel').onclick=()=>{const ids=[...panel.querySelectorAll('.lib-check:checked')].map(c=>c.dataset.id);
    if(!ids.length){alert('Pehle files select karo (checkbox).');return;}
    if(confirm(ids.length+' files delete kar dein?')){store.set('muz_library',store.get('muz_library',[]).filter(i=>!ids.includes(i.id)));pageLibrary();}};
  const decorate=()=>{const lib=store.get('muz_library',[]);
    panel.querySelectorAll('#libList .prow').forEach((row,idx)=>{
      if(row.dataset.p3)return;row.dataset.p3='1';
      const name=(row.querySelector('strong')||{}).textContent;
      const item=lib.find(i=>i.name===name)||lib[idx];if(!item)return;
      row.dataset.size=String((item.dataUrl||item.content||item.url||'').length);
      const chk=document.createElement('input');chk.type='checkbox';chk.className='lib-check';chk.dataset.id=item.id;
      row.insertBefore(chk,row.firstChild);
      p3btn(row,'⧉ Copy',()=>{const l=store.get('muz_library',[]);l.unshift({...item,id:uid(),name:item.name+' Copy',date:Date.now()});store.set('muz_library',l);pageLibrary();});
      p3btn(row,'💬 Chat',()=>{openPage('home');
        if(item.type==='image'&&(item.dataUrl||item.url)){useImageInChat(item.url||item.dataUrl,item.name);}
        else{els.input.value='Is file par kaam karo:\n\n'+String(item.content||item.name).slice(0,3000);autoGrow();els.input.focus();}});
    });};
  new MutationObserver(decorate).observe($('libList'),{childList:true});
  decorate();
};

/* Customize deepen */
const _pageCustomize=pageCustomize;
pageCustomize=function(){_pageCustomize();
  const bar=p3card(`<h3 class="ph3">Import / Export</h3><div class="row wrap">
    <button class="pbtn" id="asExport">⬇ Assistants Export (JSON)</button>
    <label class="pbtn">⬆ Import<input type="file" id="asImport" accept=".json" hidden></label></div>`);
  $('asExport').onclick=()=>download('muzammil-assistants.json',new Blob([JSON.stringify(store.get('muz_assistants',[]),null,2)],{type:'application/json'}));
  $('asImport').onchange=e=>{const f=e.target.files[0];if(!f)return;f.text().then(t=>{try{const arr=JSON.parse(t);
    if(!Array.isArray(arr))throw 0;const l=store.get('muz_assistants',[]);
    arr.forEach(a=>{if(a&&a.name)l.push({...a,id:uid()});});store.set('muz_assistants',l);alert('Assistants import ho gaye.');pageCustomize();}
    catch{alert('Ye sahi assistants file nahi hai.');}});};
  const decorate=()=>{panel.querySelectorAll('#asList .prow').forEach(row=>{
    if(row.dataset.p3)return;row.dataset.p3='1';
    const name=(row.querySelector('strong')||{}).textContent||'?';
    const av=document.createElement('span');av.className='avatar-chip';
    av.textContent=name.trim().charAt(0).toUpperCase();
    av.style.background='hsl('+([...name].reduce((n,c)=>n+c.charCodeAt(0),0)%360)+',70%,45%)';
    row.insertBefore(av,row.firstChild);
    p3btn(row,'🧪 Test',()=>{const a=store.get('muz_assistants',[]).find(x=>name.startsWith(x.name));
      if(a)localStorage.setItem('muz_active_assistant',a.id);
      openPage('home');activeId=null;renderMessages();els.input.value='Assalam-o-Alaikum, apna taaruf karao aur batao tum kya kar sakte ho.';autoGrow();els.input.focus();});
  });};
  new MutationObserver(decorate).observe($('asList'),{childList:true});decorate();
};

/* Projects deepen */
const _pageProjects=pageProjects;
pageProjects=function(){_pageProjects();
  const decorate=()=>{const ps=store.get('muz_projects',[]);
    panel.querySelectorAll('#prList .prow').forEach((row,idx)=>{
      if(row.dataset.p3)return;row.dataset.p3='1';
      const name=(row.querySelector('strong')||{}).textContent;
      const p=ps.find(x=>name&&name.startsWith(x.name))||ps[idx];if(!p)return;
      const lib=store.get('muz_library',[]).filter(i=>i.projectId===p.id);
      const stats=document.createElement('small');stats.className='note';
      stats.textContent=' 📊 '+(p.chats||[]).length+' chats · '+lib.length+' files';
      row.querySelector('.grow')?.appendChild(stats);
      p3btn(row,'⧉ Duplicate',()=>{const l=store.get('muz_projects',[]);l.push({...p,id:uid(),name:p.name+' Copy',chats:[]});store.set('muz_projects',l);pageProjects();});
      const lab=document.createElement('label');lab.className='pbtn small';lab.textContent='⬆ File';
      const inp=document.createElement('input');inp.type='file';inp.hidden=true;lab.appendChild(inp);row.appendChild(lab);
      inp.onchange=()=>{const f=inp.files[0];if(!f)return;
        if(f.size>2500000){alert('File bohat bari hai (2.5MB limit).');return;}
        const r=new FileReader();r.onload=()=>{window.addToLibrary({name:f.name,type:f.type.startsWith('image/')?'image':'document',dataUrl:String(r.result),projectId:p.id});
          alert('File project "'+p.name+'" ke saath Library mein save ho gayi.');pageProjects();};r.readAsDataURL(f);};
    });};
  new MutationObserver(decorate).observe($('prList'),{childList:true});decorate();
};

/* Remote/Agent deepen */
const _pageRemote=pageRemote;
pageRemote=function(){_pageRemote();
  const card=panel.querySelector('.pgrid .pcard');
  const extra=document.createElement('div');
  extra.innerHTML=`<label>Task Templates</label><select id="agTemplate" class="pinput">
    <option value="">Template chuno...</option>
    <option>7 din ka marketing plan banao mere karobar ke liye, rozana ke kaam ke saath</option>
    <option>Ek professional business proposal likho, qeemat aur faide ke saath</option>
    <option>30 din ka study plan banao, rozana 1 ghanta</option>
    <option>Social media ke liye 10 post ideas do captions ke saath</option>
    <option>Meri website ke liye homepage ka text likho</option></select>
    <label>Schedule note (yaad dehani ke liye waqt likho)</label>
    <div class="row"><input id="agWhen" type="datetime-local" class="pinput grow"><button class="pbtn" id="agSched">⏰ Note Save</button></div>
    <p class="note" id="agSchedNote">${esc(localStorage.getItem('muz_agent_schedule')||'')}</p>
    <p class="note">Note: Schedule sirf yaad dehani hai — browser band ho to task khud nahi chalega, asal background service connect nahi hai.</p>`;
  card.appendChild(extra);
  $('agTemplate').onchange=()=>{if($('agTemplate').value)$('agTask').value=$('agTemplate').value;};
  $('agSched').onclick=()=>{const v=$('agWhen').value;if(!v){alert('Waqt chuno.');return;}
    const note='⏰ Agla task: '+$('agTask').value.slice(0,60)+' — '+new Date(v).toLocaleString();
    localStorage.setItem('muz_agent_schedule',note);$('agSchedNote').textContent=note;};
  const decorate=()=>{const tasks=store.get('muz_agent_tasks',[]);
    panel.querySelectorAll('#agList .prow').forEach((row,idx)=>{
      if(row.dataset.p3)return;row.dataset.p3='1';
      const t=tasks[idx];if(!t||!t.result)return;
      p3btn(row,'📚 Library',()=>{window.addToLibrary({name:'Agent: '+t.title.slice(0,40),type:'document',content:t.result});alert('Result Library mein save ho gaya.');});
      p3btn(row,'📄 Document',()=>{localStorage.setItem('muz_doc_draft',JSON.stringify({title:t.title,body:t.result}));openPage('documents');});
    });};
  new MutationObserver(decorate).observe($('agList'),{childList:true});decorate();
};

/* Explore deepen */
const _pageExplore=pageExplore;
pageExplore=function(){_pageExplore();
  const recent=store.get('muz_recent_assistants',[]);
  if(recent.length){const bar=p3card('<h3 class="ph3">🕐 Haal mein istemal hue</h3><p class="note">'+recent.map(esc).join(' · ')+'</p>');
    panel.insertBefore(bar,panel.children[2]||null);}
  const decorate=()=>{panel.querySelectorAll('#exGrid .card').forEach(cardEl=>{
    if(cardEl.dataset.p3)return;cardEl.dataset.p3='1';
    const name=(cardEl.querySelector('strong')||{}).textContent||'';
    const desc=(cardEl.querySelector('small')||{}).textContent||'';
    p3btn(cardEl,'ℹ️ Details',e=>{e.stopPropagation();
      const m=document.createElement('div');m.className='modal-back';
      m.innerHTML=`<div class="modal-box"><h3>${esc(name)}</h3><p>${esc(desc)}</p>
      <p class="note">Ye assistant chat mein khaas instructions ke saath jawab deta hai. Start karne ke liye card par "Chat Shuru" dabao.</p>
      <button class="pbtn primary">Band Karo</button></div>`;
      m.querySelector('button').onclick=()=>m.remove();m.onclick=ev=>{if(ev.target===m)m.remove();};
      document.body.appendChild(m);});
    cardEl.addEventListener('click',()=>{const r=store.get('muz_recent_assistants',[]).filter(x=>x!==name);
      r.unshift(name);store.set('muz_recent_assistants',r.slice(0,5));},true);
  });};
  new MutationObserver(decorate).observe($('exGrid'),{childList:true});decorate();
};

/* Voice deepen */
const _pageVoice=pageVoice;
pageVoice=function(){_pageVoice();
  const rate=localStorage.getItem('muz_voice_rate')||'0.95';
  const pitch=localStorage.getItem('muz_voice_pitch')||'1';
  const bar=p3card(`<h3 class="ph3">Awaz ki Setting</h3>
    <label>Bolne ki raftaar (Rate): <span id="vRateVal">${rate}</span></label>
    <input type="range" id="vRate" min="0.6" max="1.4" step="0.05" value="${rate}" class="pinput">
    <label>Awaz ki unchai (Pitch): <span id="vPitchVal">${pitch}</span></label>
    <input type="range" id="vPitch" min="0.6" max="1.4" step="0.05" value="${pitch}" class="pinput">
    <div class="row wrap"><button class="pbtn" id="vTranscript">⬇ Baat-cheet (Transcript) Download</button></div>`);
  $('vRate').oninput=()=>{localStorage.setItem('muz_voice_rate',$('vRate').value);$('vRateVal').textContent=$('vRate').value;};
  $('vPitch').oninput=()=>{localStorage.setItem('muz_voice_pitch',$('vPitch').value);$('vPitchVal').textContent=$('vPitch').value;};
  $('vTranscript').onclick=()=>{const text=chats.map(c=>'# '+c.title+'\n'+c.messages.map(m=>(m.role==='user'?'You: ':'MUZAMMIL AI: ')+m.content).join('\n')).join('\n\n');
    download('muzammil-ai-transcript.txt',new Blob([text||'Koi baat-cheet nahi hai.'],{type:'text/plain'}));};
};

/* Documents deepen */
const _pageDocuments=pageDocuments;
pageDocuments=function(){_pageDocuments();
  const draft=store.get('muz_doc_draft',null);
  if(draft&&draft.body&&!$('docBody').value){$('docTitle').value=draft.title||'';$('docBody').value=draft.body;}
  const bar=p3card(`<h3 class="ph3">Templates aur Tools</h3>
    <label>Template</label><select id="docTemplate" class="pinput">
      <option value="">Template chuno...</option><option value="letter">✉️ Khat (Letter)</option>
      <option value="report">📊 Report</option><option value="resume">👤 Resume / CV</option></select>
    <p class="note" id="docWords">0 alfaaz</p>
    <label>Table builder — har line: Naam, Qeemat, Tafseel</label>
    <textarea id="docTable" rows="3" placeholder="Product A, 500, Achi quality"></textarea>
    <div class="row wrap"><button class="pbtn" id="docTableAdd">➕ Table Document mein Daalo</button>
    <button class="pbtn" id="docSlides">⬇ Slides (Presentation HTML)</button></div>
    <p class="note">Draft khud save hota hai — page band karke wapas aao to wahi milega.</p>`);
  const TEMPLATES={
    letter:'Assalam-o-Alaikum,\n\nUmeed hai aap khairiyat se honge. Main ye khat is liye likh raha hoon ke...\n\n[Apni baat yahan likho]\n\nShukriya.\n\nAap ka khair khwah,\n[Naam]',
    report:'Report ka Unwan\n\n1. Taaruf\n[Masla / mawzu yahan likho]\n\n2. Tafseel\n[Ahem nukaat]\n\n3. Nateeja\n[Khulasa aur tajweez]',
    resume:'[Naam]\n[Phone] · [Email] · [Sheher]\n\nTAARUF\n[2 line apne baare mein]\n\nTAJURBA\n- [Kaam] — [Company] ([Saal])\n\nTALEEM\n- [Degree] — [Idara]\n\nSKILLS\n- [Skill 1], [Skill 2]'};
  $('docTemplate').onchange=()=>{const t=TEMPLATES[$('docTemplate').value];if(t){$('docBody').value=t;saveDraft();}};
  const count=()=>{const w=$('docBody').value.trim();$('docWords').textContent=(w?w.split(/\s+/).length:0)+' alfaaz · '+$('docBody').value.length+' haroof';};
  const saveDraft=()=>{store.set('muz_doc_draft',{title:$('docTitle').value,body:$('docBody').value});count();};
  $('docBody').addEventListener('input',saveDraft);$('docTitle').addEventListener('input',saveDraft);count();
  $('docTableAdd').onclick=()=>{const rows=$('docTable').value.trim().split('\n').filter(Boolean);
    if(!rows.length){alert('Table ki lines likho.');return;}
    const cells=rows.map(r=>r.split(',').map(c=>c.trim()));
    const head=cells[0];const md='| '+head.join(' | ')+' |\n| '+head.map(()=>'---').join(' | ')+' |\n'+
      cells.slice(1).map(r=>'| '+r.join(' | ')+' |').join('\n');
    $('docBody').value=($('docBody').value+'\n\n'+md).trim();saveDraft();alert('Table document mein lag gaya.');};
  $('docSlides').onclick=()=>{const title=$('docTitle').value.trim()||'Presentation';
    const parts=$('docBody').value.split(/\n\s*\n/).filter(Boolean);
    const slides=parts.map((p,i)=>`<section class="slide"><h2>${i===0?esc(title):'Slide '+(i+1)}</h2><p>${esc(p).replace(/\n/g,'<br>')}</p></section>`).join('');
    const html=`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{background:#111;color:#fff;font-family:sans-serif;margin:0}.slide{min-height:100vh;display:flex;flex-direction:column;justify-content:center;padding:8vw;box-sizing:border-box;border-bottom:4px solid #7c3aed}h2{font-size:44px}p{font-size:24px;line-height:1.6}</style></head><body>${slides||'<section class="slide"><h2>'+esc(title)+'</h2></section>'}</body></html>`;
    download(title+'.html',new Blob([html],{type:'text/html'}));};
};

/* Settings deepen */
const _pageSettings=pageSettings;
pageSettings=function(){_pageSettings();
  const msgs=chats.reduce((n,c)=>n+c.messages.length,0);
  const bar=p3card(`<h3 class="ph3">📊 Istemal (Usage)</h3>
    <p class="note">${chats.length} chats · ${msgs} messages · ${store.get('muz_images',[]).length} tasveerein · ${store.get('muz_library',[]).length} library files · ${store.get('muz_projects',[]).length} projects · ${store.get('muz_assistants',[]).length} assistants</p>
    <h3 class="ph3">⌨️ Keyboard Shortcuts</h3>
    <p class="note">Ctrl+K — Nayi Chat · Ctrl+/ — Chat Search · Enter — Bhejo · Shift+Enter — Nayi line</p>
    <h3 class="ph3">Reset</h3><div class="row wrap">
    <button class="pbtn" id="stResetSettings">Settings Reset</button>
    <button class="pbtn" id="stResetAssistants">Assistants Reset</button>
    <button class="pbtn" id="stResetProjects">Projects Reset</button></div>`);
  panel.insertBefore(bar,panel.children[2]||null);
  $('stResetSettings').onclick=()=>{if(confirm('Sirf settings reset kar dein?')){localStorage.removeItem('muz_settings');alert('Settings reset ho gayi.');pageSettings();}};
  $('stResetAssistants').onclick=()=>{if(confirm('Saare custom assistants delete kar dein?')){localStorage.removeItem('muz_assistants');localStorage.removeItem('muz_active_assistant');alert('Assistants reset ho gaye.');}};
  $('stResetProjects').onclick=()=>{if(confirm('Saare projects delete kar dein? Chats rahengi.')){localStorage.removeItem('muz_projects');alert('Projects reset ho gaye.');}};
};
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();openPage('home');activeId=null;renderMessages();renderHistory();els.input.focus();}
  if((e.ctrlKey||e.metaKey)&&e.key==='/'){e.preventDefault();openPage('home');const s=$('searchInput');if(s)s.focus();}
});


/* ---------- Phase 4: Complete Images Studio ---------- */
pageImages=function(){
  const STYLES=['Realistic Photography','Cinematic','3D','Anime','Cartoon','Digital Art','Illustration','Professional Portrait','Islamic Design','Product Photography','Logo Design','Poster Design','YouTube Thumbnail','Social Media Graphic','Profile Picture','Artistic Painting'];
  const EDITS=['Background Change','Background Removal','Object Removal','Object Addition','Face-preserving Edit','Clothing Change','Color Correction','Enhancement','Lighting Adjustment','Photo Restoration','Upscale (bari tasveer)','Expand Image','Replace Sky','Blur Background','Crop (center square)'];
  let refs=store.get('muz_refs',[]); // {id,name,dataUrl,type}
  let editOriginal='', editResult='', current=null, aborter=null, timer=null;
  panel.innerHTML=head('🖼️ Images Studio','Tasveer banao, edit karo, variations, history — sab ek jagah. Provider: Pollinations (free).')+`
  <div class="tabs img-tabs" id="imgTabs">
    <button data-tab="create" class="active">✨ Create</button><button data-tab="edit">✏️ Edit</button>
    <button data-tab="variations">🔀 Variations</button><button data-tab="history">🕘 History</button>
    <button data-tab="mine">🖼️ My Images</button><button data-tab="reference">📌 Reference</button>
  </div>
  <div class="row wrap" style="margin:10px 0"><button class="pbtn primary big" id="imQuickUpload">📷 Apni Picture Upload Karo (Background Change / Edit)</button></div>
  <div class="img-layout">
   <div class="pcard img-controls">
    <section data-sec="create variations">
      <label>Tasveer ki tafseel (prompt)</label>
      <textarea id="imPrompt" rows="3" placeholder="Misal: paharon mein sunset, ek chhota sa ghar, golden light"></textarea>
      <div class="row wrap"><button class="pbtn small" id="imEnhance">✨ Prompt Behtar Karo (AI)</button>
      <button class="pbtn small" id="imCopyPrompt">📋 Prompt Copy</button></div>
      <label>Negative prompt (ye na aaye)</label><input id="imNeg" class="pinput" placeholder="blurry, extra fingers, watermark">
      <label>Image Model</label><select id="imModel" class="pinput">
        <option value="flux">Flux — behtareen quality (Pollinations)</option>
        <option value="turbo">Turbo — tez (Pollinations)</option></select>
      <label>Style</label><select id="imStyle" class="pinput">${STYLES.map(s=>`<option>${s}</option>`).join('')}</select>
      <label>Aspect Ratio</label><select id="imRatio" class="pinput">
        <option value="1024x1024">1:1 Square</option><option value="1280x720">16:9 Wide</option>
        <option value="720x1280">9:16 Mobile</option><option value="1024x768">4:3</option><option value="768x1024">3:4 Portrait</option></select>
      <label>Quality / Resolution</label><select id="imQuality" class="pinput">
        <option value="0.75">Standard (tez)</option><option value="1" selected>High</option>
        <option value="1.5">Very High</option><option value="2">4K-ish (bara, slow ho sakta hai)</option></select>
      <label>Kitni tasveerein</label><select id="imCount" class="pinput"><option>1</option><option>2</option><option>3</option><option>4</option></select>
      <label>Seed number</label><input id="imSeed" class="pinput" type="number" value="${Math.floor(Math.random()*999999)}">
      <label class="check"><input type="checkbox" id="imSeedLock"> Seed lock (wahi andaz dobara)</label>
      <label>Reference strength: <span id="imRefStrVal">50</span>%</label>
      <input type="range" id="imRefStr" min="0" max="100" value="50" class="pinput">
      <label>Style strength: <span id="imStyleStrVal">70</span>%</label>
      <input type="range" id="imStyleStr" min="0" max="100" value="70" class="pinput">
      <div data-sec="variations" class="hidden">
        <label class="check"><input type="checkbox" id="imKeepSubject" checked> Main subject wahi rakho</label>
        <label class="check"><input type="checkbox" id="imKeepFace" checked> Chehra wahi rakho</label>
        <label class="check"><input type="checkbox" id="imKeepComp" checked> Composition wahi rakho</label>
      </div>
      <p class="note" id="imRefNote"></p>
      <div class="row wrap">
        <button class="pbtn primary big" id="imGen">✨ Tasveer Banao</button>
        <button class="pbtn big hidden" id="imCancel">⏹ Cancel</button>
      </div>
      <div class="gen-progress hidden" id="imProgress"><div class="gen-bar"></div></div>
      <p class="note" id="imStatus"></p>
    </section>
    <section data-sec="edit" class="hidden">
      <label>Apni picture upload karo — background change/edit ke liye</label>
      <label class="pbtn primary big" style="display:block;text-align:center;cursor:pointer">📷 PICTURE UPLOAD KARO<input type="file" id="imEditFile" accept="image/*" hidden></label>
      <label>Edit option</label><select id="imEditOpt" class="pinput">${EDITS.map(s=>`<option>${s}</option>`).join('')}</select>
      <label>Edit ki tafseel (prompt)</label>
      <textarea id="imEditPrompt" rows="2" placeholder="Misal: background mein beach laga do, chehra wahi rakho"></textarea>
      <div class="row wrap">
        <button class="pbtn primary big" id="imEditAI">🤖 AI Edit (nayi tasveer)</button>
        <button class="pbtn big" id="imEditLocal">🛠 Local Edit (crop/blur/color/enhance)</button>
      </div>
      <p class="note">Sach: AI Edit prompt se nayi tasveer banata hai (chehra 100% wahi rehne ki guarantee nahi). Crop, blur background, color, lighting, enhance, expand, upscale Local Edit se asal photo par hi hote hain.</p>
      <p class="note" id="imEditStatus"></p>
    </section>
    <section data-sec="history" class="hidden">
      <input id="imHistSearch" class="pinput" placeholder="🔍 History search (prompt)...">
      <div class="row wrap">
        <select id="imHistDate" class="pinput grow"><option value="">Sab tareekhein</option><option value="today">Aaj</option><option value="week">Is haftay</option></select>
        <select id="imHistModel" class="pinput grow"><option value="">Sab models</option><option value="flux">Flux</option><option value="turbo">Turbo</option></select>
      </div>
    </section>
    <section data-sec="mine" class="hidden">
      <input id="imMineSearch" class="pinput" placeholder="🔍 Meri tasveerein search...">
      <div class="row wrap">
        <select id="imMineFilter" class="pinput grow"><option value="">All Images</option><option value="fav">⭐ Favorites</option>
        <option value="downloaded">⬇ Downloaded</option><option value="saved">💾 Saved (Library)</option>
        <option value="edited">✏️ Edited</option><option value="generated">✨ Generated</option></select>
        <select id="imMineSort" class="pinput grow"><option value="date">Sort: Date</option><option value="name">Sort: Name</option></select>
      </div>
    </section>
    <section data-sec="reference" class="hidden">
      <label>Reference photos (kai laga sakte ho)</label>
      <div class="row wrap">
        <label class="pbtn">⬆ Upload<input type="file" id="imRefFile" accept="image/*" multiple hidden></label>
        <label class="pbtn">📷 Camera<input type="file" id="imRefCam" accept="image/*" capture="environment" hidden></label>
        <button class="pbtn" id="imRefLib">📚 Library se</button>
      </div>
      <div id="imRefList" class="plist"></div>
      <p class="note">Har reference ka type chuno: Face / Style / Composition. Generate karte waqt ye hidayat prompt mein shamil ho jayegi. Sach: Pollinations asal photo ko pixel-by-pixel nahi parhta, is liye asar prompt ke zariye hota hai.</p>
    </section>

    <section data-sec="explore" class="hidden">
      <label>🌟 Explore — misal par dabao, waisa hi style tumhari tasveer mein lagega</label>
      <div class="row wrap" id="imExploreCats"></div>
      <div class="explore-grid" id="imExploreGrid"></div>
    </section>
   </div>
   <div class="pcard img-workspace">
     <h3 class="ph3">Result</h3>
     <div id="imResult" class="img-result big-result">Tasveer yahan bari nazar aayegi</div>
     <div id="imCompare" class="hidden">
       <div class="compare-wrap"><img id="cmpAfter" alt="After"><img id="cmpBefore" alt="Before"></div>
       <label>Before / After — slider ghumao</label>
       <input type="range" id="cmpRange" min="0" max="100" value="50" class="pinput">
     </div>
     <div id="imActions" class="row wrap"></div>
     <div id="imGrid" class="img-grid"></div>
   </div>
  </div>
  <div id="imListWrap"><h3 class="ph3" id="imListTitle">Image History</h3><div class="img-grid" id="imList"></div></div>`;

  const $i=id=>$(id);
  const images=()=>store.get('muz_images',[]);
  const saveImages=l=>store.set('muz_images',l.slice(0,80));
  let mode='create';

  function showTab(t){
    mode=t;
    $i('imgTabs').querySelectorAll('button').forEach(x=>x.classList.toggle('active',x.dataset.tab===t));
    panel.querySelectorAll('[data-sec]').forEach(s=>{
      const secs=s.dataset.sec.split(' ');
      s.classList.toggle('hidden',!secs.includes(t));
    });
    $i('imGen').textContent=t==='variations'?'🔀 Variations Banao':'✨ Tasveer Banao';
    $i('imListTitle').textContent=t==='mine'?'🖼️ My Images':'🕘 Image History';
    $i('imListWrap').classList.toggle('hidden',t==='reference');
    renderList(); renderRefs();
  }
  $i('imgTabs').querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>showTab(b.dataset.tab));

  const EXPLORE=[
    ['Islamic Art','beautiful modern mosque at sunset, golden light, Islamic architecture','Islamic Design'],
    ['Islamic Art','ornate Islamic geometric pattern, gold and teal, intricate','Islamic Design'],
    ['Nature','green mountains and lake at sunrise, mist, photorealistic','Realistic Photography'],
    ['Nature','waterfall in lush forest, rainbow, cinematic light','Cinematic'],
    ['Architecture','modern luxury house exterior at dusk, warm lights','Realistic Photography'],
    ['Architecture','old city street with colorful buildings, golden hour','Cinematic'],
    ['Portraits','professional portrait of a smiling man in suit, studio light','Professional Portrait'],
    ['Portraits','elegant woman portrait, soft window light, photorealistic','Professional Portrait'],
    ['3D Art','cute 3D robot character, Pixar style, studio render','3D'],
    ['Anime','anime girl in Tokyo street, cherry blossoms, vibrant','Anime'],
    ['Cartoon','funny cartoon cat chef cooking, bright colors','Cartoon'],
    ['Product','perfume bottle product photography, black background, luxury','Product Photography'],
    ['Posters','motivational poster, mountain climber at dawn, bold space for text','Poster Design'],
    ['Logos','minimal gold lion logo on black, luxury brand','Logo Design'],
    ['Digital Art','futuristic city with flying cars, neon, digital art','Digital Art'],
    ['Photorealistic','white horse running on beach at sunset, photorealistic','Realistic Photography'],
  ];
  let exploreCat='Sab';
  function renderExplore(){
    const cats=['Sab',...new Set(EXPLORE.map(e=>e[0]))];
    const cw=$i('imExploreCats'); cw.innerHTML='';
    cats.forEach(c=>{const b=document.createElement('button');b.className='pbtn small'+(c===exploreCat?' primary':'');b.textContent=c;b.onclick=()=>{exploreCat=c;renderExplore();};cw.appendChild(b);});
    const g=$i('imExploreGrid'); g.innerHTML='';
    EXPLORE.filter(e=>exploreCat==='Sab'||e[0]===exploreCat).forEach((e,idx)=>{
      const seed=1000+idx*17+e[0].length;
      const d=document.createElement('figure');d.className='explore-item';
      d.innerHTML='<img loading="lazy" alt="" src="https://image.pollinations.ai/prompt/'+encodeURIComponent(e[1])+'?width=400&height=400&seed='+seed+'&nologo=true&model=turbo"><figcaption>'+esc(e[0])+' — '+esc(e[1].slice(0,50))+'…</figcaption>';
      d.onclick=()=>{showTab('create');$i('imPrompt').value=e[1];$i('imStyle').value=e[2];$i('imPrompt').focus();};
      g.appendChild(d);
    });
  }
  renderExplore();
  const qu=$i('imQuickUpload'); if(qu)qu.onclick=()=>{showTab('edit');$i('imEditFile').click();};
  $i('imRefStr').oninput=()=>$i('imRefStrVal').textContent=$i('imRefStr').value;
  $i('imStyleStr').oninput=()=>$i('imStyleStrVal').textContent=$i('imStyleStr').value;

  function refNote(){
    $i('imRefNote').textContent=refs.length?('📌 '+refs.length+' reference photo lagi hai ('+refs.map(r=>r.type).join(', ')+') — Reference tab se badlo.'):'';
  }
  function renderRefs(){
    refNote();
    const list=$i('imRefList'); if(!list)return;
    list.innerHTML=refs.length?'':'<p class="note">Abhi koi reference nahi. Upload, Camera ya Library se lagao.</p>';
    refs.forEach(r=>{
      const d=document.createElement('div');d.className='prow';
      d.innerHTML=`<img class="thumb" src="${r.dataUrl}"><div class="grow"><strong>${esc(r.name)}</strong></div>`;
      const sel=document.createElement('select');sel.className='pinput';
      ['Face Reference','Style Reference','Composition Reference'].forEach(o=>{const op=document.createElement('option');op.textContent=o;if(r.type===o)op.selected=true;sel.appendChild(op);});
      sel.onchange=()=>{r.type=sel.value;store.set('muz_refs',refs);refNote();};
      d.appendChild(sel);
      p3btn(d,'💾 Save',()=>{window.addToLibrary({name:'Reference: '+r.name,type:'image',dataUrl:r.dataUrl});alert('Reference Library mein save ho gayi.');});
      p3btn(d,'🗑 Remove',()=>{refs=refs.filter(x=>x.id!==r.id);store.set('muz_refs',refs);renderRefs();});
      list.appendChild(d);
    });
  }
  function addRefFiles(files){
    [...files].forEach(f=>{
      if(f.size>2500000){alert(f.name+' bohat bari hai (2.5MB limit).');return;}
      const r=new FileReader();r.onload=()=>{refs.push({id:uid(),name:f.name,dataUrl:String(r.result),type:'Style Reference'});
        store.set('muz_refs',refs);renderRefs();};r.readAsDataURL(f);
    });
  }
  $i('imRefFile').onchange=e=>addRefFiles(e.target.files);
  $i('imRefCam').onchange=e=>addRefFiles(e.target.files);
  $i('imRefLib').onclick=()=>{
    const lib=store.get('muz_library',[]).filter(i=>i.type==='image'&&(i.dataUrl||i.url));
    if(!lib.length){alert('Library mein koi tasveer nahi hai.');return;}
    const n=prompt(lib.map((i,x)=>(x+1)+' '+i.name).join('\n')+'\n\nNumber likho:');
    const item=lib[Number(n)-1];if(!item)return;
    if(item.dataUrl){refs.push({id:uid(),name:item.name,dataUrl:item.dataUrl,type:'Style Reference'});store.set('muz_refs',refs);renderRefs();}
    else fetch(item.url).then(r=>r.blob()).then(b=>{const fr=new FileReader();fr.onload=()=>{refs.push({id:uid(),name:item.name,dataUrl:String(fr.result),type:'Style Reference'});store.set('muz_refs',refs);renderRefs();};fr.readAsDataURL(b);})
      .catch(()=>alert('Library wali tasveer load nahi hui.'));
  };

  function buildPrompt(base){
    let full=base+', '+$i('imStyle').value+' style (style strength '+$i('imStyleStr').value+'%)';
    const q=$i('imQuality').value;
    if(Number(q)>=1.5)full+=', ultra detailed, high quality, sharp focus';
    const neg=$i('imNeg').value.trim(); if(neg)full+=', avoid: '+neg;
    if(refs.length)full+=', inspired by reference photo ('+refs.map(r=>r.type).join(', ')+', reference strength '+$i('imRefStr').value+'%)';
    if(mode==='variations'){
      const keep=[];
      if($i('imKeepSubject').checked)keep.push('same main subject');
      if($i('imKeepFace').checked)keep.push('same face');
      if($i('imKeepComp').checked)keep.push('same composition');
      if(keep.length)full+=', variation keeping: '+keep.join(', ');
    }
    return full;
  }
  function imageUrl(full,seed){
    const [w,h]=$i('imRatio').value.split('x').map(Number);
    const scale=Number($i('imQuality').value)||1;
    const W=Math.min(2048,Math.round(w*scale)),H=Math.min(2048,Math.round(h*scale));
    return 'https://image.pollinations.ai/prompt/'+encodeURIComponent(full)+
      '?width='+W+'&height='+H+'&seed='+seed+'&nologo=true&model='+$i('imModel').value;
  }
  async function fetchImage(url,signal){
    const ctrl=new AbortController();
    const to=setTimeout(()=>ctrl.abort(new Error('timeout')),90000);
    if(signal)signal.addEventListener('abort',()=>ctrl.abort(signal.reason),{once:true});
    try{
      const r=await fetch(url,{signal:ctrl.signal});
      if(!r.ok)throw new Error('Server error '+r.status+' '+r.statusText);
      const blob=await r.blob();
      if(!blob.type.startsWith('image/'))throw new Error('Jawab tasveer nahi tha ('+blob.type+')');
      return blob;
    }finally{clearTimeout(to);}
  }
  function setBusyUI(busy,msg){
    $i('imGen').classList.toggle('hidden',busy);
    $i('imCancel').classList.toggle('hidden',!busy);
    $i('imProgress').classList.toggle('hidden',!busy);
    if(msg!==undefined)$i('imStatus').textContent=msg;
    clearInterval(timer);
    if(busy){const t0=Date.now();
      timer=setInterval(()=>{$i('imStatus').textContent='⏳ Tasveer ban rahi hai... '+Math.round((Date.now()-t0)/1000)+' sec';},500);}
  }
  function recordImage(item){
    const l=images();l.unshift(item);saveImages(l);renderList();
  }
  function showResult(item,blobUrl){
    current={...item,blobUrl:blobUrl||item.url};
    $i('imCompare').classList.add('hidden');
    $i('imResult').innerHTML='';
    const img=document.createElement('img');img.src=current.blobUrl;img.alt=item.prompt;
    img.onclick=()=>window.openZoom(item.url);
    $i('imResult').appendChild(img);
    const cap=document.createElement('p');cap.className='note';
    cap.textContent=item.prompt+' · '+item.model+' · '+new Date(item.date).toLocaleString();
    $i('imResult').appendChild(cap);
    renderActions();
  }
  function markItem(id,patch){
    const l=images();const it=l.find(x=>x.id===id);if(it){Object.assign(it,patch);saveImages(l);}
    if(current&&current.id===id)Object.assign(current,patch);
  }
  function renderActions(){
    const box=$i('imActions');box.innerHTML='';if(!current)return;
    const it=current;
    const mk=(t,fn)=>p3btn(box,t,fn);
    mk('⬇ Download',async()=>{try{download('muzammil-ai-image.jpg',await(await fetch(it.url)).blob());markItem(it.id,{downloaded:true});}
      catch(e){alert('Download nahi hua: '+e.message);}});
    mk('💾 Library',()=>{window.addToLibrary({name:it.prompt.slice(0,40)||'image',type:'image',url:it.url,
      content:'Prompt: '+it.prompt+'\nModel: '+it.model+'\nDate: '+new Date(it.date).toISOString()+'\nSettings: '+JSON.stringify(it.settings||{})+'\nReference: '+(it.reference||'none')});
      markItem(it.id,{saved:true});alert('Library mein save ho gayi (prompt/model/date/settings ke saath).');});
    mk('✏️ Edit',()=>{showTab('edit');editOriginal=it.url;$i('imEditPrompt').value=it.prompt;
      $i('imEditStatus').textContent='Ye tasveer edit ke liye tayyar hai. Option chuno aur AI Edit ya Local Edit dabao.';});
    mk('↻ Regenerate',()=>generate(it.prompt));
    mk('🔀 Variations',()=>{showTab('variations');$i('imPrompt').value=it.prompt;$i('imCount').value='4';generate(it.prompt);});
    mk(it.fav?'⭐ Favorite':'☆ Favorite',()=>{markItem(it.id,{fav:!it.fav});renderActions();renderList();});
    mk('↗ Share',async()=>{if(navigator.share)await navigator.share({title:'MUZAMMIL AI Image',url:it.url}).catch(()=>{});
      else{await navigator.clipboard.writeText(it.url).catch(()=>{});alert('Link copy ho gaya.');}});
    mk('⛶ Full Screen',()=>{const img=$i('imResult').querySelector('img');
      if(img&&img.requestFullscreen)img.requestFullscreen().catch(()=>window.openZoom(it.url));else window.openZoom(it.url);});
    mk('🔍 Zoom',()=>window.openZoom(it.url));
    mk('💬 Chat mein',()=>useImageInChat(it.url,it.prompt));
  }
  async function generate(basePrompt){
    const p=(basePrompt||$i('imPrompt').value).trim();
    if(!p){alert('Pehle tasveer ki tafseel likho.');return;}
    const count=Number($i('imCount').value)||1;
    const seedBase=$i('imSeedLock').checked?(Number($i('imSeed').value)||1):Math.floor(Math.random()*999999);
    if(!$i('imSeedLock').checked)$i('imSeed').value=seedBase;
    const full=buildPrompt(p);
    aborter=new AbortController();
    setBusyUI(true,'⏳ Tasveer ban rahi hai...');
    $i('imGrid').innerHTML='';
    let done=0;
    try{
      for(let n=0;n<count;n++){
        const seed=seedBase+n,url=imageUrl(full,seed);
        const blob=await fetchImage(url,aborter.signal);
        const item={id:uid(),url,prompt:p,model:$i('imModel').value,date:Date.now(),fav:false,
          kind:mode==='variations'?'variation':'generated',
          settings:{style:$i('imStyle').value,ratio:$i('imRatio').value,quality:$i('imQuality').value,seed,negative:$i('imNeg').value,refStrength:$i('imRefStr').value,styleStrength:$i('imStyleStr').value},
          reference:refs.map(r=>r.name+' ('+r.type+')').join(', ')};
        recordImage(item);done++;if(window.__muzTrack)window.__muzTrack('image',p.length);
        const objUrl=URL.createObjectURL(blob);
        if(count===1)showResult(item,objUrl);
        else{
          const fig=document.createElement('figure');
          const im=document.createElement('img');im.src=objUrl;im.alt=p;
          im.onclick=()=>showResult(item,objUrl);
          const cap=document.createElement('figcaption');cap.textContent='Variation '+(n+1)+' — click karo bara dekhne ke liye';
          fig.appendChild(im);fig.appendChild(cap);$i('imGrid').appendChild(fig);
          if(n===0)showResult(item,objUrl);
        }
      }
      setBusyUI(false,'✅ '+done+' tasveer tayyar hai.');
    }catch(e){
      const cancelled=aborter&&aborter.signal.aborted;
      setBusyUI(false,'');
      $i('imStatus').innerHTML='';
      const span=document.createElement('span');
      span.textContent=cancelled?'⏹ Generation cancel kar di gayi.':
        '❌ Tasveer nahi bani. Wajah: '+(e.name==='AbortError'?'90 sec se zyada waqt laga (timeout)':e.message)+'. Internet check karo.';
      $i('imStatus').appendChild(span);
      if(!cancelled)p3btn($i('imStatus'),'↻ Retry',()=>generate(p));
    }finally{aborter=null;}
  }
  $i('imGen').onclick=()=>generate();
  $i('imCancel').onclick=()=>{if(aborter)aborter.abort();};
  $i('imCopyPrompt').onclick=async()=>{await navigator.clipboard.writeText($i('imPrompt').value).catch(()=>{});alert('Prompt copy ho gaya.');};
  $i('imEnhance').onclick=async()=>{const p=$i('imPrompt').value.trim();if(!p){alert('Pehle prompt likho.');return;}
    $i('imEnhance').textContent='⏳ Behtar ho raha hai...';
    try{const out=await aiText('Improve this image generation prompt. Reply with only the improved English prompt, detailed, no explanation:\n'+p);
      if(out)$i('imPrompt').value=out;}catch{alert('Prompt behtar nahi hua, internet check karo.');}
    $i('imEnhance').textContent='✨ Prompt Behtar Karo (AI)';};

  /* Edit tab */
  $i('imEditFile').onchange=e=>{const f=e.target.files[0];if(!f)return;
    const r=new FileReader();r.onload=()=>{editOriginal=String(r.result);editResult='';
      $i('imResult').innerHTML='<img src="'+editOriginal+'" alt="Original">';
      $i('imEditStatus').textContent='Asal photo lag gayi: '+f.name+' — ye mehfooz rahegi, edit nayi copy par hoga.';};
    r.readAsDataURL(f);};
  function showCompare(before,after){
    $i('imCompare').classList.remove('hidden');
    $i('cmpBefore').src=before;$i('cmpAfter').src=after;
    const set=v=>{$i('cmpBefore').style.clipPath='inset(0 '+(100-v)+'% 0 0)';};
    set(50);$i('cmpRange').value=50;
    $i('cmpRange').oninput=()=>set($i('cmpRange').value);
  }
  function editedItem(dataUrl,label){
    const item={id:uid(),url:dataUrl,prompt:label,model:'local-edit',date:Date.now(),fav:false,kind:'edited',
      settings:{edit:$i('imEditOpt').value},reference:'uploaded photo'};
    recordImage(item);showResult(item,dataUrl);showCompare(editOriginal,dataUrl);
    $i('imEditStatus').textContent='✅ Edit tayyar hai. Asal photo waisi ki waisi hai. Neeche slider se Before/After dekho.';
  }
  $i('imEditAI').onclick=async()=>{
    if(!editOriginal){alert('Pehle photo upload karo ya History se Edit dabao.');return;}
    const opt=$i('imEditOpt').value,extra=$i('imEditPrompt').value.trim();
    const p=opt+(extra?': '+extra:'');
    $i('imEditStatus').textContent='⏳ Tumhari asal photo edit ho rahi hai, chehra wahi rahega...';
    try{
      const refSmall=await downscaleImage(editOriginal,1024);
      const res=await fetch('/api/image',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt:p,reference:refSmall})});
      const data=await res.json().catch(()=>({}));
      if(!res.ok||!data.image) throw new Error(data.error||'Edit nahi hua.');
      const small=await downscaleImage(data.image,1024);
      const item={id:uid(),url:small,prompt:p,model:data.model||'gemini-2.5-flash-image',date:Date.now(),kind:'edited',settings:{edit:opt},reference:'uploaded photo'};
      const list=images();list.unshift(item);saveImages(list);current=item;
      showResult(item);showCompare(editOriginal,small);renderList();
      $i('imEditStatus').textContent='✅ Edit tayyar hai — ye tumhari asal photo hi hai, sirf manga gaya change hua hai. Neeche Before/After dekho.';
    }catch(e){
      $i('imEditStatus').textContent='❌ '+e.message+' Koi dusri ajnabi tasveer nahi di gayi.';
    }
  };
  $i('imEditLocal').onclick=()=>{
    if(!editOriginal){alert('Pehle photo upload karo.');return;}
    const opt=$i('imEditOpt').value;
    const img=new Image();img.crossOrigin='anonymous';
    img.onload=()=>{
      const c=document.createElement('canvas'),ctx=c.getContext('2d');
      let W=img.naturalWidth,H=img.naturalHeight;
      const draw=(filter)=>{ctx.filter=filter||'none';ctx.drawImage(img,0,0,W,H);ctx.filter='none';};
      if(opt.startsWith('Crop')){const s=Math.min(W,H);c.width=s;c.height=s;
        ctx.drawImage(img,(W-s)/2,(H-s)/2,s,s,0,0,s,s);}
      else if(opt.startsWith('Expand')){c.width=Math.round(W*1.4);c.height=Math.round(H*1.4);
        ctx.filter='blur(30px)';ctx.drawImage(img,-W*0.2,-H*0.2,c.width,c.height);ctx.filter='none';
        ctx.drawImage(img,W*0.2,H*0.2,W,H);}
      else if(opt.startsWith('Upscale')){c.width=W*2;c.height=H*2;ctx.imageSmoothingQuality='high';
        ctx.drawImage(img,0,0,c.width,c.height);}
      else if(opt==='Blur Background'){c.width=W;c.height=H;
        ctx.filter='blur(18px)';ctx.drawImage(img,0,0,W,H);ctx.filter='none';
        ctx.save();ctx.beginPath();ctx.ellipse(W/2,H/2,W*0.32,H*0.42,0,0,Math.PI*2);ctx.clip();
        ctx.drawImage(img,0,0,W,H);ctx.restore();}
      else{c.width=W;c.height=H;
        const filters={'Color Correction':'saturate(1.35) contrast(1.1)','Enhancement':'contrast(1.15) saturate(1.2) brightness(1.05)',
          'Lighting Adjustment':'brightness(1.18) contrast(1.05)','Photo Restoration':'contrast(1.2) brightness(1.08) saturate(1.1) sepia(0.15)'};
        draw(filters[opt]||'contrast(1.1) saturate(1.15)');}
      editResult=c.toDataURL('image/jpeg',0.92);
      editedItem(editResult,'Local edit: '+opt);
    };
    img.onerror=()=>alert('Photo load nahi hui, dobara upload karo.');
    img.src=editOriginal;
  };

  /* History / My Images list */
  function renderList(){
    const box=$i('imList');if(!box)return;
    let list=images();
    if(mode==='mine'){
      const q=($i('imMineSearch').value||'').toLowerCase(),f=$i('imMineFilter').value;
      list=list.filter(i=>(!q||i.prompt.toLowerCase().includes(q))&&
        (!f||(f==='fav'?i.fav:f==='downloaded'?i.downloaded:f==='saved'?i.saved:i.kind===f)));
      list.sort((a,b)=>$i('imMineSort').value==='name'?a.prompt.localeCompare(b.prompt):b.date-a.date);
    }else{
      const q=($i('imHistSearch')?$i('imHistSearch').value:'').toLowerCase();
      const d=$i('imHistDate')?$i('imHistDate').value:'',m=$i('imHistModel')?$i('imHistModel').value:'';
      const now=Date.now();
      list=list.filter(i=>(!q||i.prompt.toLowerCase().includes(q))&&(!m||i.model===m)&&
        (!d||(d==='today'?now-i.date<86400000:now-i.date<7*86400000)));
    }
    box.innerHTML=list.length?'':'<p class="note">Koi tasveer nahi mili. Create tab se pehli tasveer banao.</p>';
    list.forEach(i=>{
      const fig=document.createElement('figure');
      const img=document.createElement('img');img.src=i.url;img.alt=i.prompt;img.loading='lazy';
      img.onclick=()=>showResult(i,i.url);
      const cap=document.createElement('figcaption');
      cap.textContent=(i.fav?'⭐ ':'')+i.prompt.slice(0,50)+' · '+(i.model||'')+' · '+new Date(i.date).toLocaleDateString();
      const row=document.createElement('div');row.className='row wrap';
      fig.appendChild(img);fig.appendChild(cap);fig.appendChild(row);
      p3btn(row,'⬇',async()=>{try{download('muzammil-ai-image.jpg',await(await fetch(i.url)).blob());markItem(i.id,{downloaded:true});}catch{window.open(i.url,'_blank');}});
      p3btn(row,i.fav?'⭐':'☆',()=>{markItem(i.id,{fav:!i.fav});renderList();});
      p3btn(row,'💾 Library',()=>{window.addToLibrary({name:i.prompt.slice(0,40)||'image',type:'image',url:i.url,
        content:'Prompt: '+i.prompt+'\nModel: '+i.model+'\nDate: '+new Date(i.date).toISOString()+'\nSettings: '+JSON.stringify(i.settings||{})});
        markItem(i.id,{saved:true});alert('Library mein save ho gayi.');});
      p3btn(row,'↻ Dobara',()=>{showTab('create');$i('imPrompt').value=i.prompt;generate(i.prompt);});
      p3btn(row,'✏️ Edit',()=>{showTab('edit');editOriginal=i.url;$i('imEditPrompt').value=i.prompt;
        $i('imResult').innerHTML='<img src="'+i.url+'" alt="Original">';});
      p3btn(row,'🔀 Variation',()=>{showTab('variations');$i('imPrompt').value=i.prompt;$i('imCount').value='4';generate(i.prompt);});
      p3btn(row,'🗑',()=>{if(confirm('Ye tasveer delete kar dein?')){saveImages(images().filter(x=>x.id!==i.id));renderList();}});
      box.appendChild(fig);
    });
  }
  ['imHistSearch','imMineSearch'].forEach(id=>$i(id).oninput=renderList);
  ['imHistDate','imHistModel','imMineFilter','imMineSort'].forEach(id=>$i(id).onchange=renderList);
  showTab('create');
};


/* ---------- Admin Dashboard (sirf owner) ---------- */
function adminStats(){
  const usage=store.get('muz_usage',{total:{apiCalls:0,messages:0,tokens:0,images:0,voice:0},days:{}});
  const total=usage.total||{}; const days=usage.days||{};
  const settings=store.get('muz_settings',{});
  const images=store.get('muz_images',[]);
  const allMsgs=chats.reduce((n,c)=>n+c.messages.length,0);
  const today=new Date().toISOString().slice(0,10);
  const month=today.slice(0,7);
  const sumDays=(pred)=>Object.keys(days).filter(pred).reduce((a,k)=>{
    const d=days[k]||{};a.messages+=d.messages||0;a.images+=d.images||0;a.voice+=d.voice||0;a.tokens+=d.tokens||0;a.apiCalls+=d.apiCalls||0;return a;
  },{messages:0,images:0,voice:0,tokens:0,apiCalls:0});
  const daily=sumDays(k=>k===today);
  const monthly=sumDays(k=>k.startsWith(month));
  const last7=[];
  for(let i=6;i>=0;i--){
    const dt=new Date(Date.now()-i*86400000);
    const key=dt.toISOString().slice(0,10);
    const d=days[key]||{};
    last7.push({key,label:dt.toLocaleDateString(undefined,{weekday:'short'}),messages:d.messages||0,images:d.images||0});
  }
  const weekAgo=Date.now()-7*86400000;
  const activeLocal=(daily.messages||daily.images||daily.voice)?1:(chats.some(c=>(c.createdAt||0)>weekAgo)?1:0);
  return {usage,total,days,settings,images,allMsgs,daily,monthly,last7,
    registered:(settings.name||settings.email)?1:0,active:activeLocal,
    feedback:store.get('muz_feedback',[]),
    library:store.get('muz_library',[]),projects:store.get('muz_projects',[]),
    assistants:store.get('muz_assistants',[]),
    suspended:localStorage.getItem('muz_suspended')==='1'};
}
function adminBars(last7){
  const max=Math.max(1,...last7.map(d=>Math.max(d.messages,d.images)));
  return `<div class="admin-chart">${last7.map(d=>`
    <div class="admin-bar-col">
      <div class="admin-bars">
        <div class="admin-bar msg" style="height:${Math.max(3,Math.round(d.messages/max*100))}%" title="Messages: ${d.messages}"></div>
        <div class="admin-bar img" style="height:${Math.max(3,Math.round(d.images/max*100))}%" title="Images: ${d.images}"></div>
      </div>
      <small>${esc(d.label)}<br>${d.messages}💬 ${d.images}🖼️</small>
    </div>`).join('')}</div>
  <p class="note">Neeli salai = messages · Hari salai = tasveerein (pichhle 7 din, is browser ka data)</p>`;
}
async function pageAdmin(){
  panel.classList.remove('hidden');document.querySelector('.chat-wrap').classList.add('hidden');document.querySelector('.composer-area').style.display='none';document.querySelector('.chat-wrap').style.display='none';const _tb=$('chatToolbar');if(_tb)_tb.classList.add('hidden');closeSidebar();
  const token=sessionStorage.getItem('muz_admin_token')||'';
  panel.innerHTML=head('🔐 Admin Dashboard','Sirf website owner ke liye. Aam user yahan nahi aa sakta.')+
    `<div class="pcard" id="adminBody"><p class="note">Check ho raha hai...</p></div>`;
  const body=$('adminBody');
  const showLogin=(msg)=>{
    body.innerHTML=`<h3 class="ph3">Owner Login</h3>
      <p class="note">Admin password likho. Password server par check hota hai, is browser mein save nahi hota. Login sirf is tab/session ke liye hai (1 ghanta).</p>
      ${msg?`<p class="note" style="color:#e11d48;font-weight:700">${esc(msg)}</p>`:''}
      <label>Admin Password</label>
      <input type="password" id="adminPass" class="pinput" autocomplete="current-password" placeholder="Owner password">
      <button class="pbtn primary big" id="adminLogin">🔐 Login Karo</button>
      <p class="note">Role-Based Access: sirf <strong>owner</strong> role ko dashboard milta hai. Regular users ke paas admin functions ka koi rasta nahi hai.</p>`;
    const go=async()=>{
      const pw=$('adminPass').value;
      if(!pw){alert('Password likho.');return;}
      $('adminLogin').textContent='⏳ Check ho raha hai...';
      try{
        const res=await fetch('/api/admin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:pw})});
        const data=await res.json().catch(()=>({}));
        if(!res.ok||!data.token){showLogin(data.error||'Login nahi hua.');return;}
        sessionStorage.setItem('muz_admin_token',data.token);
        showDashboard(data);
      }catch(e){showLogin('Server se rabta nahi hua: '+e.message);}
    };
    $('adminLogin').onclick=go;
    $('adminPass').addEventListener('keydown',e=>{if(e.key==='Enter')go();});
    $('adminPass').focus();
  };
  const showDashboard=(server)=>{
    const s=adminStats();
    const card=(icon,label,value,sub)=>`<div class="admin-card"><div class="admin-card-icon">${icon}</div><strong>${value}</strong><span>${label}</span>${sub?`<small>${sub}</small>`:''}</div>`;
    body.innerHTML=`
      <div class="row wrap"><span class="note">✅ Owner login hai · Model: <strong>${esc(server.model||'')}</strong> · Mode: <strong>${esc(server.mode||'')}</strong> · Server time: ${esc(server.serverTime||'')}</span>
      <button class="pbtn small" id="adminLogout">Logout</button>
      <button class="pbtn small" id="adminRefresh">↻ Refresh</button></div>
      <p class="note" style="font-weight:700">⚠️ Sach: ye <u>is browser ka data</u> hai. Sab users ka asal data accounts/database lagne par aayega — abhi har user ka data usi ke browser mein rehta hai, server par nahi.</p>
      <h3 class="ph3">📊 Overview / Analytics</h3>
      <div class="admin-grid">
        ${card('👥','Registered Users (is browser)',s.registered,s.registered?'Local profile bana hai':'Local profile nahi bana')}
        ${card('🟢','Active Users (is browser)',s.active,'Aaj / is haftay istemal')}
        ${card('💬','Total Conversations',chats.length,s.allMsgs+' messages kul')}
        ${card('📅','Aaj ka Usage',s.daily.messages+' messages',s.daily.images+' tasveerein · '+s.daily.voice+' voice')}
        ${card('🗓️','Is Mahine ka Usage',s.monthly.messages+' messages',s.monthly.images+' tasveerein · '+s.monthly.voice+' voice')}
        ${card('🤖','AI API Usage',(s.total.apiCalls||0)+' calls','Chat requests (is browser se)')}
        ${card('🪙','Token Consumption (andaza)',(s.total.tokens||0).toLocaleString(),'Harfoon ÷ 4 ka andaza, asal billing nahi')}
        ${card('🖼️','Image Generation',(s.total.images||0)+' banayi',s.images.length+' history mein mehfooz')}
        ${card('🎙️','Voice Usage',(s.total.voice||0)+' dafa','Mic / voice call shuru')}
        ${card('📚','Library Files',s.library.length,s.projects.length+' projects · '+s.assistants.length+' assistants')}
      </div>
      <h3 class="ph3">📈 Pichhle 7 Din</h3>
      ${adminBars(s.last7)}
      <h3 class="ph3">👤 User Management (local profile)</h3>
      <div class="plist"><div class="prow"><div class="grow">
        <strong>${esc(s.settings.name||'Naam nahi diya')} ${s.suspended?'⛔ Suspended':'✅ Active'}</strong>
        <small>${esc(s.settings.email||'Email nahi di')} · Role: user (local) · ${chats.length} chats — chat ka content admin ko NAHI dikhta</small></div>
        <button class="pbtn small" id="adminSuspend">${s.suspended?'▶️ Unsuspend':'⛔ Suspend'}</button>
        <button class="pbtn small" id="adminDeleteUser">🗑 Account/Data Delete</button>
      </div></div>
      <p class="note">Accounts/database lagne par yahan saare registered users aayenge aur suspend/delete server se hoga. Abhi ye sirf is browser ke local profile par asar karta hai.</p>
      <h3 class="ph3">💳 Subscription Management</h3>
      <p class="note">Abhi MUZAMMIL AI <strong>bilkul free</strong> hai — payment/subscription system nahi laga, is liye koi plan, qeemat ya billing yahan nahi dikhayi ja rahi (jaali nahi). Payment gateway lagne par plans yahan manage honge.</p>
      <h3 class="ph3">📝 Feedback aur Error Reports (${s.feedback.length})</h3>
      <div class="plist" id="adminFeedback">${s.feedback.length?s.feedback.map(f=>`
        <div class="prow"><div class="grow"><strong>${f.type==='error'?'🐞 Error':'💬 Feedback'}${f.auto?' (auto)':''}</strong>
        <small>${esc(f.text||'')} · ${new Date(f.date).toLocaleString()}</small></div>
        <button class="pbtn small" data-fbdel="${esc(f.id)}">🗑</button></div>`).join(''):
        '<p class="note">Abhi koi feedback ya error report nahi. Users Settings se feedback bhej sakte hain (is browser mein save hota hai).</p>'}</div>
      ${s.feedback.length?'<button class="pbtn small" id="adminFbClear">Saari Reports Saaf Karo</button>':''}
      <h3 class="ph3">🔒 Privacy (wazeh aur saaf)</h3>
      <p class="note">• Users ki chats <strong>private hain</strong> — admin dashboard mein chat ka content kahin nahi dikhta, aur owner use nahi parh sakta.<br>
      • Sirf ginti (counts) dikhti hai: kitni chats, kitne messages, kitni tasveerein — alfaaz nahi.<br>
      • Chat content dekhne ka koi hidden rasta nahi hai. Aisa kabhi ho to pehle user ko wazeh batana, uski ijazat aur qanooni wajah zaroori hogi.<br>
      • Anonymous usage stats ki ijazat user Settings mein khud band kar sakta hai (consent toggle). Band ho to counters bhi band.<br>
      • Admin password server env mein hai, code ya browser mein nahi. Token 1 ghante mein khatam ho jata hai.</p>
      <h3 class="ph3">🛡️ Role-Based Access Control</h3>
      <p class="note">Roles: <strong>owner</strong> (ye dashboard, server password se) aur <strong>user</strong> (sirf chat/tools). User role ko admin API jawab nahi deti — bina sahi password/token ke server 401 deta hai.</p>`;
    $('adminLogout').onclick=()=>{sessionStorage.removeItem('muz_admin_token');showLogin('Logout ho gaya.');};
    $('adminRefresh').onclick=()=>pageAdmin();
    $('adminSuspend').onclick=()=>{
      if(s.suspended){localStorage.removeItem('muz_suspended');alert('Account unsuspend ho gaya, chat dobara chalegi.');}
      else if(confirm('Is browser ka local account suspend kar dein? Chat band ho jayegi.')){localStorage.setItem('muz_suspended','1');alert('Suspend ho gaya.');}
      pageAdmin();
    };
    $('adminDeleteUser').onclick=()=>{
      if(!confirm('Is browser ka saara MUZAMMIL AI data (chats, library, settings, usage) hamesha ke liye delete kar dein?'))return;
      Object.keys(localStorage).filter(k=>k.startsWith('muz_')||k===STORE_KEY).forEach(k=>localStorage.removeItem(k));
      sessionStorage.removeItem('muz_admin_token');
      chats=[];activeId=null;renderHistory();renderMessages();
      alert('Local account/data delete ho gaya.');
      openPage('home');
    };
    body.querySelectorAll('[data-fbdel]').forEach(b=>b.onclick=()=>{
      store.set('muz_feedback',store.get('muz_feedback',[]).filter(f=>f.id!==b.dataset.fbdel));pageAdmin();
    });
    const clr=$('adminFbClear');
    if(clr)clr.onclick=()=>{if(confirm('Saari feedback/error reports saaf kar dein?')){store.set('muz_feedback',[]);pageAdmin();}};
  };
  if(!token){showLogin('');return;}
  try{
    const res=await fetch('/api/admin',{headers:{Authorization:'Bearer '+token}});
    const data=await res.json().catch(()=>({}));
    if(!res.ok){sessionStorage.removeItem('muz_admin_token');showLogin(data.error||'Token khatam ho gaya, dobara login karo.');return;}
    showDashboard(data);
  }catch(e){showLogin('Server se rabta nahi hua: '+e.message);}
}
/* #admin hash se seedha admin page */
function checkAdminHash(){if(location.hash==='#admin'){localStorage.setItem('muz_owner','1');const b=document.getElementById('adminSideBtn');if(b)b.style.display='';openPage('admin');}}
window.addEventListener('hashchange',checkAdminHash);
setTimeout(checkAdminHash,50);

/* Settings mein: Admin button + Feedback form + Privacy consent */
const _pageSettingsAdmin=pageSettings;
pageSettings=function(){_pageSettingsAdmin();
  const consent=localStorage.getItem('muz_privacy_consent')!=='0';
  const bar=p3card(`<h3 class="ph3">🔐 Owner / Feedback / Privacy</h3>
    <div class="row wrap"><button class="pbtn primary" id="stAdminBtn">🔐 Admin Dashboard (Owner)</button></div>
    <label>Feedback ya Error Report bhejo</label>
    <select id="fbType" class="pinput"><option value="feedback">💬 Feedback</option><option value="error">🐞 Error / Masla</option></select>
    <textarea id="fbText" rows="2" placeholder="Apni baat likho... (chat ka content khud-ba-khud nahi jata)"></textarea>
    <button class="pbtn" id="fbSend">📩 Feedback Save Karo</button>
    <p class="note">Sach: abhi server/database nahi hai, is liye feedback isi browser mein save hota hai aur owner ko isi browser ke Admin Dashboard mein dikhta hai.</p>
    <label class="check"><input type="checkbox" id="privacyConsent" ${consent?'checked':''}> Anonymous usage stats ki ijazat (sirf ginti — chats/messages/tasveeron ki tadaad, alfaaz kabhi nahi)</label>
    <p class="note">Tumhari chats private hain. Owner/admin tumhari chat ka content nahi dekh sakta. Ye toggle band karne se ginti bhi band ho jayegi.</p>`);
  panel.appendChild(bar);
  $('stAdminBtn').onclick=()=>{location.hash='admin';openPage('admin');};
  $('fbSend').onclick=()=>{
    const text=$('fbText').value.trim();
    if(!text){alert('Pehle feedback likho.');return;}
    const list=store.get('muz_feedback',[]);
    list.unshift({id:uid(),type:$('fbType').value,text:text.slice(0,1000),date:Date.now()});
    store.set('muz_feedback',list.slice(0,100));
    $('fbText').value='';alert('Shukriya! Feedback save ho gaya.');
  };
  $('privacyConsent').onchange=e=>{
    localStorage.setItem('muz_privacy_consent',e.target.checked?'1':'0');
    alert(e.target.checked?'Usage stats ki ijazat ON hai (sirf ginti).':'Usage stats band kar diye. Ab koi ginti save nahi hogi.');
  };
};

/* accent restore */
try{const st=store.get('muz_settings',{});if(st.accent)document.documentElement.style.setProperty('--accent',st.accent);}catch{}
})();

const _asb=document.getElementById('adminSideBtn'); if(_asb){_asb.style.display=localStorage.getItem('muz_owner')==='1'?'':'none';_asb.onclick=()=>{location.hash='admin';window.dispatchEvent(new HashChangeEvent('hashchange'));};}
