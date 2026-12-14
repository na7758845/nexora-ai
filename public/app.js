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


/* In-app toast + modal (no browser popups) */
function toast(msg){let box=document.getElementById('toastBox');if(!box){box=document.createElement('div');box.id='toastBox';document.body.appendChild(box);}const d=document.createElement('div');d.className='toast';d.textContent=msg;box.appendChild(d);setTimeout(()=>{d.classList.add('show');},10);setTimeout(()=>{d.classList.remove('show');setTimeout(()=>d.remove(),300);},3400);}
function askModal(msg,withInput,defVal){return new Promise(resolve=>{const ov=document.createElement('div');ov.className='modal app-modal';ov.innerHTML='<div class="modal-box"><p class="modal-msg"></p>'+(withInput?'<input class="pinput modal-input" type="text">':'')+'<div class="row modal-btns"><button type="button" class="pbtn modal-cancel">Cancel</button><button type="button" class="pbtn primary modal-ok">OK</button></div></div>';ov.querySelector('.modal-msg').textContent=msg;document.body.appendChild(ov);const inp=ov.querySelector('.modal-input');if(inp){inp.value=defVal||'';setTimeout(()=>inp.focus(),50);}const done=v=>{ov.remove();resolve(v);};ov.querySelector('.modal-ok').onclick=()=>done(withInput?inp.value:true);ov.querySelector('.modal-cancel').onclick=()=>done(withInput?null:false);ov.addEventListener('click',e=>{if(e.target===ov)done(withInput?null:false);});if(inp)inp.addEventListener('keydown',e=>{if(e.key==='Enter')done(inp.value);});});}
function askConfirm(msg){return askModal(msg,false);}
function askPrompt(msg,defVal){return askModal(msg,true,defVal);}

const STORE_KEY = 'muzammil_chats_v1';
const OLD_STORE_KEY = ['nex','ora_chats_v1'].join('');
const THEME_KEY = 'muzammil_theme';
let chats = loadChats();
let activeId = null; /* har dafa khulne par nayi chat, purani side wali patti mein */
let aborter = null;
let attachedImage = '';
let attachedPdf = '';
let voiceMode = false;
let callMuted = false;

function loadChats() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) || localStorage.getItem(OLD_STORE_KEY) || '[]'); if(!localStorage.getItem(STORE_KEY)&&localStorage.getItem(OLD_STORE_KEY)){localStorage.setItem(STORE_KEY,localStorage.getItem(OLD_STORE_KEY));localStorage.removeItem(OLD_STORE_KEY);}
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
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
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
  catch { b.textContent = 'Copy failed'; }
  setTimeout(() => b.textContent = 'Copy', 1400);
});

function scrollBottom() { els.chatWrap.scrollTop = els.chatWrap.scrollHeight; }

function messageEl(role, content, idx, msg) {
  const wrap = document.createElement('div');
  wrap.className = 'msg ' + role;
  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  if(role==='user'){avatar.textContent='Y';}else{avatar.innerHTML='<img src="data:image/jpeg;base64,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" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%">';avatar.classList.add('avatar-anim');}
  const col = document.createElement('div');
  const bubble = document.createElement('div');
  bubble.className = 'bubble'; bubble.setAttribute('dir','auto');
  bubble.innerHTML = content ? renderMarkdown(content) : '<span class="typing"><i></i><i></i><i></i></span><span class="thinking-label">Thinking...</span>';
  if (msg && msg.image) {
    const im = document.createElement('img'); im.src = msg.image; im.alt = 'Image'; im.className = 'chat-img';
    im.onclick = () => { const z=$('zoomImg'); if(z){z.src=msg.image; $('zoomModal').classList.remove('hidden');} };
    bubble.appendChild(im);
    if (role === 'assistant') {
      const row = document.createElement('div'); row.className = 'img-actions';
      const mkB = (label, fn) => { const b=document.createElement('button'); b.type='button'; b.textContent=label; b.onclick=()=>fn(b); row.appendChild(b); };
      mkB('⬇ Download', () => { const a=document.createElement('a'); a.href=msg.image; a.download='muzammil-ai-image.jpg'; a.click(); });
      mkB('💾 Library', (b) => { if(window.addToLibrary) window.addToLibrary({name:'Chat image '+(msg.prompt||'').slice(0,40),type:'image',dataUrl:msg.image,url:msg.image}); b.textContent='💾 Saved ✓'; });
      mkB('✏️ Edit', () => { attachedImage = msg.image; els.preview.innerHTML='<img alt="Photo" src="'+msg.image+'">'; els.preview.classList.remove('hidden'); els.input.placeholder='Message MUZAMMIL AI'; els.input.focus(); });
      mkB('🔀 Another Version', () => { attachedImage = msg.image; els.input.value='Create another version of this image in a slightly different style'; sendMessage(); });
      mkB('↻ Regenerate', () => { els.input.value='Create an image: '+(msg.prompt||''); sendMessage(); });
      mkB('⛶ Full Screen', () => { const z=$('zoomImg'); if(z){z.src=msg.image; $('zoomModal').classList.remove('hidden');} });
      bubble.appendChild(row);
    }
  }
  col.appendChild(bubble);
  if (content && idx !== undefined) {
    const actions = document.createElement('div');
    actions.className = 'msg-actions';
    const mk = (label, fn) => { const b=document.createElement('button'); b.type='button'; b.textContent=label; b.addEventListener('click',()=>fn(b)); actions.appendChild(b); return b; };
    mk('Copy', async (b)=>{ try{await navigator.clipboard.writeText(content);b.textContent='Copied';}catch{b.textContent='Copy failed';} setTimeout(()=>b.textContent='Copy',1400); });
    if (role==='assistant') {
      mk('👍 Like', (b)=>{ const c=activeChat(); if(c&&c.messages[idx]){c.messages[idx].feedback='like';saveChats();b.textContent='👍 Liked';} });
      mk('👎 Dislike', (b)=>{ const c=activeChat(); if(c&&c.messages[idx]){c.messages[idx].feedback='dislike';saveChats();b.textContent='👎 Disliked';} });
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
  }
  scrollBottom();
}

function renderHistory() {
  const q = els.search.value.trim().toLowerCase();
  els.history.innerHTML = '';
  const visible = chats.filter((c) => !c.temp && !c.archived && (!q || c.title.toLowerCase().includes(q))).sort((a,b)=>(b.pinned?1:0)-(a.pinned?1:0));
  if (!visible.length) {
    els.history.innerHTML = '<div class="history-empty">No chats yet.<br>Type a message below to start your first chat.</div>';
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

$('clearBtn').addEventListener('click', async () => {
  if (!chats.length) return;
  if (!(await askConfirm('Delete all chats? This cannot be undone.'))) return;
  chats = []; activeId = null;
  saveChats(); renderHistory(); renderMessages();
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
    if(st.instructions) ins.push('Custom instructions: '+st.instructions);
    const mems=JSON.parse(localStorage.getItem('muz_memories')||'[]'); if(mems.length) ins.push('Saved memories about the user (use naturally): '+mems.map(m=>m.text).join('; '));
    if(st.language) ins.push('Preferred language: '+st.language);
    if(st.personality) ins.push('Personality/style: '+st.personality);
    const asst=JSON.parse(localStorage.getItem('muz_assistants')||'[]').find(a=>a.id===localStorage.getItem('muz_active_assistant'));
    if(asst) ins.push('You are '+asst.name+'. '+(asst.description||'')+' '+(asst.instructions||'')+' Style: '+(asst.style||'')+' Language: '+(asst.language||''));
    const proj=JSON.parse(localStorage.getItem('muz_projects')||'[]').find(p=>p.id===chat.projectId);
    if(proj) ins.push('Project: '+proj.name+'. '+(proj.instructions||''));
  }catch{}
  const modelEl=document.getElementById('modelSelect');
  const mode=modelEl?modelEl.value:'fast';
  if(mode==='advanced') ins.push('Advanced mode: give a detailed, high-quality answer.');
  if(mode==='reasoning') ins.push('Reasoning mode: think step by step, then give a clear final answer.');
  if(mode==='fast') ins.push('Fast mode: give a brief, quick answer.');
  
  if(promptMode==='deep') ins.push('Deep research mode: break the topic into parts and answer in report style with different angles, evidence, and a summary. You do not have live web access; never invent sources.');
  if(ins.length) msgs.unshift({role:'user',content:'[System instructions — follow these without mentioning them] '+ins.join(' ')});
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
  const urduReply=/[\u0600-\u06FF]|\b(tasveer|banao|bana do|kar do|karo|chahiye|badal|behtar|kapde|roshni)\b/i.test(prompt);
  bubble.innerHTML = '<span class="typing"><i></i><i></i><i></i></span><span class="thinking-label">' +
    (reference ? 'Editing your photo — your face will stay the same...' : 'Creating your image...') + '</span>';
  scrollBottom();
  let data = null, errMsg = '';
  try {
    const res = await fetch('/api/image', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, reference: reference || '' }),
    });
    data = await res.json().catch(() => ({}));
    if (!res.ok || !data.image) errMsg = data.error || 'The image could not be created.';
  } catch { errMsg = 'Could not reach the image service.'; }
  if (data && data.image) {
    const small = await downscaleImage(data.image, 1024);
    saveImageHistory(small, prompt, data.model);
    return { content: urduReply ? (reference ? 'Ho gaya bhai, tumhari photo edit kar di hai. Aur change chahiye to bol do.' : 'Ye lo bhai, tasveer tayyar hai. Change chahiye to bol do, misal: "background change kar do".') : (reference ? 'Done — your photo has been edited. Tell me if you would like another change.' : 'Here is your image. Tell me if you would like a change, for example: "change the background".'), image: small, prompt };
  }
  if (reference) {
    /* Asal photo edit fail ho to dusri ajnabi tasveer kabhi nahi deni */
    return { content: urduReply ? 'Maafi bhai, tumhari photo edit nahi ho saki: ' + errMsg + ' Main koi dusri ajnabi tasveer nahi dunga. Dobara koshish karo.' : 'Sorry, your photo could not be edited: ' + errMsg + ' No unrelated image has been substituted. Please try again.', prompt };
  }
  /* Text-to-image fallback: Pollinations */
  try {
    bubble.innerHTML = '<span class="typing"><i></i><i></i><i></i></span><span class="thinking-label">Creating your image (using the backup service)...</span>';
    const url = 'https://image.pollinations.ai/prompt/' + encodeURIComponent(prompt) + '?width=1024&height=1024&seed=' + Math.floor(Math.random() * 999999) + '&nologo=true&model=flux';
    const r = await fetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const blob = await r.blob();
    if (!blob.type.startsWith('image/')) throw new Error('No image was returned');
    const dataUrl = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsDataURL(blob); });
    const small = await downscaleImage(dataUrl, 1024);
    saveImageHistory(small, prompt, 'flux (Pollinations)');
    return { content: urduReply ? 'Ye lo bhai, tasveer tayyar hai. Change chahiye to bol do.' : 'Here is your image. Tell me if you would like a change.', image: small, prompt };
  } catch {
    return { content: urduReply ? 'Maafi bhai, tasveer nahi bani: ' + errMsg + ' Dobara koshish karo.' : 'Sorry, the image could not be created: ' + errMsg + ' Please try again.', prompt };
  }
}

async function sendMessage() {
  const text = els.input.value.trim() || (attachedImage ? 'Look at this image and tell me what is in it.' : '');
  if (!text || aborter) return;
  if (localStorage.getItem('muz_suspended')==='1') { toast('This account has been suspended by the owner in this browser. Chat is disabled.'); return; }
  if (window.__muzTrack) window.__muzTrack('chat', text.length);
  const img = attachedImage; attachedImage = ''; const pdf = attachedPdf; attachedPdf=''; if (els.preview) { els.preview.innerHTML=''; els.preview.classList.add('hidden'); }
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
      chat.messages.push({ role: 'assistant', content: /[\u0600-\u06FF]|\b(tasveer|banao|kar do|karo)\b/i.test(text) ? 'Maafi bhai, tasveer mein masla aa gaya. Dobara koshish karo.' : 'Sorry, something went wrong while creating the image. Please try again.' });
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
      body: JSON.stringify({ messages: buildPayload(chat), voice: voiceMode, pdf: pdf||undefined }),
      signal: aborter.signal,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'No response from the server.');
    }
    spokenUpTo = 0;
    if (voiceMode) { const s = $('callStatus'); if (s) s.textContent = 'Thinking...'; }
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
          if (json.sources && json.sources.length) { reply += '\n\n**Sources:**\n' + json.sources.map((s,i)=> (i+1)+'. ['+(s.title||s.uri)+']('+s.uri+')').join('\n'); bubble.innerHTML = renderMarkdown(reply); scrollBottom(); }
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
    if (!reply.trim()) reply = 'The response was empty. Please try again.';
  } catch (err) {
    if (err.name === 'AbortError') {
      reply = reply.trim() ? reply + '\n\n*(Stopped)*' : '*(Stopped)*';
    } else {
      reply = 'Sorry, something went wrong: ' + err.message;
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
      els.statusText.textContent = 'Demo Mode (no API key configured)';
      els.modeLabel.textContent = 'AI Assistant · Demo Mode';
    }
  })
  .catch(() => { els.statusText.textContent = 'Cannot reach the server'; });

(function importShared(){try{const m=location.hash.match(/#share=([A-Za-z0-9\-_]+)/);if(!m)return;const data=JSON.parse(decodeURIComponent(escape(atob(m[1].replace(/-/g,'+').replace(/_/g,'/')))));if(!data||!Array.isArray(data.messages))return;const c={id:uid(),title:(data.title||'Shared chat').slice(0,60),messages:data.messages.filter(x=>x&&typeof x.content==='string').map(x=>({role:x.role==='assistant'?'assistant':'user',content:x.content.slice(0,8000)})),createdAt:Date.now()};chats.unshift(c);activeId=c.id;saveChats();history.replaceState(null,'',location.pathname+location.search);}catch{}})();
if('serviceWorker' in navigator){window.addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(()=>{}));}
renderHistory();
renderMessages();
els.input.focus();

/* Voice input: mic dabao, bolo, alfaaz dabbe mein aa jayenge (Chrome). */
(function initVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!els.mic) return;
  function setStatus(t){ const s=$('callStatus'); if(s&&voiceMode)s.textContent=t; els.input.placeholder='Message MUZAMMIL AI'; let ov=document.getElementById('listenOverlay'); if(!ov){ov=document.createElement('div');ov.id='listenOverlay';ov.className='listen-overlay hidden';document.body.appendChild(ov);} ov.textContent='🎙️ '+t; ov.classList.remove('hidden'); clearTimeout(ov._t); ov._t=setTimeout(()=>ov.classList.add('hidden'),4000); } function hideListen(){const ov=document.getElementById('listenOverlay');if(ov)ov.classList.add('hidden'); els.input.placeholder='Message MUZAMMIL AI';}
  if (!SR) { els.mic.addEventListener('click',()=>{setStatus('Open this in Chrome or Edge to use voice.');toast('Open this link in Chrome or Edge to use voice.');}); return; }
  const rec = new SR();
  rec.lang = localStorage.getItem('voice_lang') || 'ur-PK';
  rec.interimResults = true;
  let listening=false;
  rec.onresult=(e)=>{let text='';let final=false;for(const r of e.results){text+=r[0].transcript;if(r.isFinal)final=true;}els.input.value=text;els.input.dispatchEvent(new Event('input'));if(final&&voiceMode){try{rec.stop();}catch{}}};
  rec.onend=()=>{hideListen();listening=false;els.mic.classList.remove('listening');if(voiceMode&&els.input.value.trim())sendMessage();};
  rec.onerror=(e)=>{hideListen();listening=false;els.mic.classList.remove('listening');
    if(e.error==='not-allowed'||e.error==='service-not-allowed'){setStatus('Microphone permission denied. Please tap Allow.');}
    else if(e.error==='language-not-supported'){rec.lang='en-US';localStorage.setItem('voice_lang','en-US');try{rec.start();listening=true;els.mic.classList.add('listening');}catch{}}
    else if(e.error==='no-speech'){setStatus('No speech detected. Please try again.');}
    else setStatus('Voice error: '+e.error);};
  window.__stopRec=()=>{try{rec.abort();}catch{}listening=false;els.mic.classList.remove('listening');};
  els.mic.addEventListener('click',async()=>{
    if(listening){rec.stop();return;}
    try{ if(navigator.mediaDevices&&navigator.mediaDevices.getUserMedia){const st=await navigator.mediaDevices.getUserMedia({audio:true});st.getTracks().forEach(t=>t.stop());} }catch{setStatus('Microphone permission denied. Please tap Allow.');toast('Microphone permission denied. Please tap Allow in your browser.');return;}
    rec.lang=localStorage.getItem('voice_lang')||'ur-PK';
    try{rec.start();listening=true;els.mic.classList.add('listening');setStatus('Listening, please speak...');if(window.__muzTrack)window.__muzTrack('voice',0);}catch{}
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
    else if (k === 'reference') { $('photoInput').click(); els.input.placeholder='Message MUZAMMIL AI'; }
    else if (k === 'drawing') openDrawing();
  }));
  ['photoInput','cameraInput','docInput'].forEach(id => { const el = $(id); if (el) el.addEventListener('change', () => { if (el.files && el.files[0]) handleAttachFile(el.files[0]); }); });
  function openLibraryPicker() {
    let lib = []; try { lib = JSON.parse(localStorage.getItem('muz_library') || '[]'); } catch {}
    const items = lib.filter(i => (i.type === 'image' && (i.url || i.dataUrl)) || i.content);
    $('libraryPicker').classList.remove('hidden');
    const list = $('libPickerList');
    list.innerHTML = items.length ? '' : '<p class="note">Your Library is empty. Save something from the Library or Images Studio first.</p>';
    items.forEach(i => {
      const d = document.createElement('div'); d.className = 'prow';
      d.innerHTML = (i.type === 'image' ? '<img class="thumb" src="' + (i.url || i.dataUrl) + '">' : '<span class="fileico">📄</span>') +
        '<div class="grow"><strong></strong><small>' + i.type + '</small></div>';
      d.querySelector('strong').textContent = i.name;
      const b = document.createElement('button'); b.className = 'pbtn small'; b.textContent = 'Attach';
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
      m.innerHTML = '<div class="modal-box"><div class="row"><h3 class="grow">✏️ Create a Drawing</h3><button class="pbtn small" id="drawClose" type="button">✕</button></div>' +
        '<canvas id="drawCanvas" width="640" height="480" style="width:100%;background:#fff;border-radius:12px;touch-action:none"></canvas>' +
        '<div class="row wrap"><button class="pbtn" id="drawClear" type="button">🧹 Clear</button>' +
        '<button class="pbtn primary" id="drawAttach" type="button">📎 Attach to Chat</button>' +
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
      m.querySelector('#drawSave').onclick = () => { if (window.addToLibrary) window.addToLibrary({ name: 'Drawing ' + new Date().toLocaleString(), type: 'image', dataUrl: cv.toDataURL('image/png') }); toast('Drawing saved to your Library.'); };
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
    } else if (/\.pdf$/i.test(f.name) || f.type==='application/pdf') {
      if(f.size>10*1024*1024){toast('This PDF is too large (max 10 MB). Please send a smaller PDF.');return;}
      const r = new FileReader();
      r.onload = () => { attachedPdf=String(r.result||''); els.preview.innerHTML='<span class="file-chip">📄 '+f.name+' — ask your question about this PDF</span>'; els.preview.classList.remove('hidden'); if(!els.input.value.trim())els.input.value='Summarize this PDF and list the key points.'; autoGrow(); els.input.focus(); };
      r.onerror=()=>toast('Could not read this PDF. Please try another file.');
      r.readAsDataURL(f);
    } else {
      toast('This file type cannot be analyzed directly yet. Please send a PDF, image, .txt, .md or .csv file, or paste the text.');
      if(window.addToLibrary){const r=new FileReader();r.onload=()=>window.addToLibrary({name:f.name,type:'document',dataUrl:String(r.result||'')});r.readAsDataURL(f);}
    }
  }
}
/* Voice call button: bolo, jawab awaz mein suno */
if (els.voice) els.voice.addEventListener('click', () => {
  voiceMode = true; callMuted = false;
  $('callScreen').hidden = false;
  $('callStatus').textContent = 'Listening, please speak...';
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
  $('callStatus').textContent = callMuted ? 'Microphone muted' : 'Listening, please speak...';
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
  ['⚡ Fast Model','Fast, concise answers for everyday questions.','fast'],
  ['🚀 Advanced Model','Detailed, high-quality answers.','advanced'],
  ['🧠 Reasoning Model','Step-by-step reasoning for math, planning, and complex questions.','reasoning'],
  ['🖼️ Image Model','Create images — opens Images Studio (Pollinations service).','image'],
  ['🎙️ Voice Model','Talk by voice — opens Voice Mode (browser voice).','voice'],
  ['🔎 Research Model','Detailed, report-style answers — Deep Research mode.','research'],
];
$('modelInfoBtn').addEventListener('click', () => {
  $('modelList').innerHTML = MODEL_INFO.map(m =>
    '<div class="prow"><div class="grow"><strong>' + m[0] + '</strong><small>' + m[1] + '</small></div>' +
    '<button class="pbtn small" data-model="' + m[2] + '">Select</button></div>').join('');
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
const store={get(k,d){try{return JSON.parse(localStorage.getItem(k))??d}catch{return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch{toast('Storage is full. Delete something from your Library.')}}};
const esc=escapeHtml;
function download(name,blob){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);}
function openPage(name){ if(name==='home'){panel.classList.add('hidden');document.querySelector('.chat-wrap').classList.remove('hidden');document.querySelector('.composer-area').style.display='';document.querySelector('.chat-wrap').style.display='';closeSidebar();return;}
  panel.classList.remove('hidden');document.querySelector('.chat-wrap').style.display='none';document.querySelector('.composer-area').style.display='none';closeSidebar();
  ({images:pageImages,library:pageLibrary,customize:pageCustomize,projects:pageProjects,remote:pageRemote,explore:pageExplore,voice:pageVoice,documents:pageDocuments,settings:pageSettings,account:pageAccount,admin:pageAdmin}[name]||pageExplore)();
  panel.scrollTop=0;
}
document.querySelectorAll('.side-menu [data-page]').forEach(b=>b.addEventListener('click',()=>openPage(b.dataset.page)));
function head(t,s){return `<div class="page-head"><button class="pbtn" onclick="document.querySelector('[data-page=home]').click()">← Chat</button><div><h2>${t}</h2><p>${s||''}</p></div></div>`;}
window.addToLibrary=function(item){const lib=store.get('muz_library',[]);lib.unshift({id:uid(),date:Date.now(),folder:'',fav:false,...item});store.set('muz_library',lib.slice(0,200));};

/* chat toolbar */
if($('tempChatBtn'))$('tempChatBtn').onclick=()=>{window.__tempNext=true;activeId=null;renderMessages();renderHistory();$('modeNote').textContent='Temporary Chat is on — this chat will not be saved.';els.input.focus();};
if($('deepResearchBtn'))$('deepResearchBtn').onclick=()=>{promptMode=promptMode==='deep'?'':'deep';$('modeNote').textContent=promptMode?'Deep Research mode is on — you will get a report-style answer':'';els.input.focus();};
if($('shareChatBtn'))$('shareChatBtn').onclick=async()=>{const c=activeChat();const text=c?c.messages.map(m=>(m.role==='user'?'You: ':'MUZAMMIL AI: ')+m.content).join('\n\n'):location.href;
  if(navigator.share)await navigator.share({title:'MUZAMMIL AI Chat',text}).catch(()=>{});else{await navigator.clipboard.writeText(text).catch(()=>{});toast('Chat copied.');}};
window.chatOptions=async function(chat){
  const choice=await askPrompt('Chat: '+chat.title+'\n\nEnter a number:\n1 Rename\n2 '+(chat.pinned?'Unpin':'Pin')+'\n3 Archive\n4 Delete\n5 Add to a project');
  if(!choice)return;
  if(choice==='1'){const t=await askPrompt('New name:',chat.title);if(t&&t.trim())chat.title=t.trim();}
  else if(choice==='2')chat.pinned=!chat.pinned;
  else if(choice==='3')chat.archived=true;
  else if(choice==='4'){if(!(await askConfirm('Delete this chat?')))return;chats=chats.filter(c=>c.id!==chat.id);if(activeId===chat.id)activeId=null;}
  else if(choice==='5'){const ps=store.get('muz_projects',[]);if(!ps.length){toast('Create a project on the Projects page first.');return;}
    const n=await askPrompt(ps.map((p,i)=>(i+1)+' '+p.name).join('\n'));const p=ps[Number(n)-1];if(p){chat.projectId=p.id;p.chats=[...new Set([...(p.chats||[]),chat.id])];store.set('muz_projects',ps);toast('Chat added to the project.');}}
  else if(choice==='6'){const data={title:chat.title,messages:chat.messages.map(m=>({role:m.role,content:m.content}))};const enc=btoa(unescape(encodeURIComponent(JSON.stringify(data)))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');const url=location.origin+location.pathname+'#share='+enc;if(url.length>60000){toast('This chat is too long for a share link.');return;}if(navigator.share)await navigator.share({title:'MUZAMMIL AI Chat',url}).catch(()=>{});else{await navigator.clipboard.writeText(url).catch(()=>{});toast('Share link copied. Anyone with this link can read this chat.');}return;}
  else if(choice==='6'){download((chat.title||'chat')+'.txt',new Blob([chat.messages.map(m=>(m.role==='user'?'You: ':'MUZAMMIL AI: ')+m.content).join('\n\n')],{type:'text/plain'}));return;}
  else return;
  saveChats();renderHistory();renderMessages();
};
$('chatMenuBtn').onclick=()=>{const c=activeChat();if(c)window.chatOptions(c);else toast('Open or start a chat first.');};

/* ---------- Images Studio ---------- */
function pageImages(){
  const hist=store.get('muz_images',[]);
  panel.innerHTML=head('🖼️ Images Studio','Create images, edit them with a prompt, download, and save to your Library.')+`
  <div class="tabs" id="imgTabs">
    <button data-tab="create" class="active">✨ Create</button><button data-tab="edit">✏️ Edit</button>
    <button data-tab="variations">🔀 Variations</button><button data-tab="history">🕘 History</button>
    <button data-tab="mine">🖼️ My Images</button><button data-tab="reference">📌 Reference</button><button data-tab="explore">🌟 Explore</button>
  </div>`+`
  <div class="pgrid"><div class="pcard">
    <label>Image description (prompt)</label><textarea id="imgPrompt" rows="3" placeholder="Example: sunset in the mountains, a small house"></textarea>
    <label>Style</label><select id="imgStyle"><option>Realistic Photography</option><option>3D Image</option><option>Anime</option><option>Cartoon</option><option>Logo Design</option><option>Poster Design</option><option>Social Media Graphic</option><option>YouTube Thumbnail</option><option>Profile Picture</option><option>Artistic Painting</option></select>
    <label>Size (Aspect Ratio)</label><select id="imgRatio"><option value="1024x1024">1:1 Square</option><option value="1280x720">16:9 Wide</option><option value="720x1280">9:16 Mobile</option><option value="1024x768">4:3</option></select>
    <label>Quality</label><select id="imgQuality"><option value="">Normal</option><option value=", ultra detailed, high quality">High Quality</option></select>
    <label>Number of images</label><select id="imgCount"><option>1</option><option>2</option><option>3</option><option>4</option></select>
    <label>Resolution</label><select id="imgRes"><option value="1">Normal</option><option value="1.5">High (larger size)</option><option value="0.75">Small (fast)</option></select>
    <label>Reference photo (for edits and variations)</label><input type="file" id="imgRef" accept="image/*">
    <div id="imgRefPrev"></div>
    <label>Edit option</label><select id="imgEdit"><option value="">New image</option><option>Change the background</option><option>Remove the background</option><option>Remove an object</option><option>Add an object</option><option>Enhance the quality</option><option>Change the style (restyle)</option><option>Create a variation</option></select>
    <button class="pbtn primary" id="imgGen">✨ Create Image</button>
    <p class="note">Note: reference photos are edited by the AI image service. Background removal is prompt-based, so a perfect cut-out is not guaranteed.</p>
  </div><div class="pcard"><div id="imgResult" class="img-result">Your image will appear here</div><div id="imgActions" class="row"></div></div></div>
  <h3 class="ph3">Image History</h3><div class="img-grid" id="imgHist">${hist.map(i=>`<figure><img src="${i.url}" alt=""><figcaption>${esc(i.prompt.slice(0,60))}</figcaption></figure>`).join('')||'<p class="note">No images created yet.</p>'}</div>`;
  let refName='';
  $('imgRef').onchange=e=>{const f=e.target.files[0];if(!f)return;refName=f.name;const r=new FileReader();r.onload=()=>{$('imgRefPrev').innerHTML=`<img class="ref-prev" src="${r.result}">`;window.addToLibrary({name:f.name,type:'image',dataUrl:String(r.result)});};r.readAsDataURL(f);};
  $('imgGen').onclick=()=>{
    const p=$('imgPrompt').value.trim();if(!p){toast('Please describe the image first.');return;}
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
      $('imgActions').innerHTML='<p class="note">Click the image to zoom. You can also download or save it from History.</p>';
      return;}
    $('imgResult').innerHTML='<p>⏳ Creating your image, please wait...</p>';
    const img=new Image();img.crossOrigin='anonymous';
    img.onclick=()=>window.openZoom(url);
    img.onload=()=>{$('imgResult').innerHTML='';$('imgResult').appendChild(img);
      const hist2=store.get('muz_images',[]);hist2.unshift({url,prompt:p,date:Date.now()});store.set('muz_images',hist2.slice(0,50));
      $('imgActions').innerHTML='';
      const mk=(t,fn)=>{const b=document.createElement('button');b.className='pbtn';b.textContent=t;b.onclick=fn;$('imgActions').appendChild(b);};
      mk('⬇ Download',async()=>{try{const r=await fetch(url);download('muzammil-ai-image.jpg',await r.blob());}catch{window.open(url,'_blank');}});
      mk('💾 Save to Library',()=>{window.addToLibrary({name:p.slice(0,40)||'image',type:'image',url});toast('Saved to your Library.');});
      mk('🔀 Variation',()=>$('imgGen').click());
      pageImagesRefreshHist();
    };
    img.onerror=()=>{$('imgResult').innerHTML='<p>❌ The image could not be created. Check your connection and try again.</p>';};
    img.src=url;
  };
  function pageImagesRefreshHist(){const hist2=store.get('muz_images',[]);$('imgHist').innerHTML=hist2.map(i=>`<figure><img src="${i.url}"><figcaption>${esc(i.prompt.slice(0,60))}</figcaption></figure>`).join('');
    $('imgHist').querySelectorAll('img').forEach(im=>im.onclick=()=>window.openZoom(im.src));}
  pageImagesRefreshHist();
  $('imgTabs').querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{
    $('imgTabs').querySelectorAll('button').forEach(x=>x.classList.toggle('active',x===b));
    const t=b.dataset.tab;
    if(t==='create'){$('imgEdit').value='';$('imgPrompt').focus();window.scrollTo(0,0);panel.scrollTop=0;}
    else if(t==='edit'){$('imgEdit').value='Change the background';$('imgRef').focus();toast('Choose a reference photo, select an edit option, then tap Create Image.');}
    else if(t==='variations'){$('imgEdit').value='Create a variation';$('imgCount').value='4';toast('Variation mode: 4 images will be created. Enter a prompt and tap Create Image.');}
    else if(t==='history'||t==='mine'){$('imgHist').scrollIntoView({behavior:'smooth'});}
    else if(t==='reference'){$('imgRef').click();}
  });
}

/* ---------- Library ---------- */
function pageLibrary(){
  panel.innerHTML=head('📚 Library','Your files, images, and prompts — saved in this browser.')+`
  <div class="row wrap">
    <input id="libSearch" class="pinput" placeholder="🔍 Library search...">
    <select id="libFilter"><option value="">All Files</option><option value="image">Images</option><option value="document">Documents</option><option value="pdf">PDFs</option><option value="prompt">Saved Prompts</option><option value="audio">Audio</option><option value="video">Video</option><option value="fav">⭐ Favorites</option></select>
    <select id="libSort"><option value="date">Sort: Date</option><option value="name">Sort: Name</option></select>
    <label class="pbtn">⬆ Upload File<input type="file" id="libUpload" hidden></label>
    <button class="pbtn" id="libFolder">📁 New Folder</button>
    <button class="pbtn" id="libPrompt">💡 Save a Prompt</button>
  </div><p class="note" id="libStorage"></p><div id="libList" class="plist"></div>
  <h3 class="ph3">Archived Chats</h3><div id="archList" class="plist"></div>`;
  const render=()=>{
    let lib=store.get('muz_library',[]);
    const folders=store.get('muz_folders',[]);
    const q=$('libSearch').value.toLowerCase(),f=$('libFilter').value;
    $('libStorage').textContent=`${lib.length} files · Folders: ${folders.join(', ')||'none'} · Storage: this browser's local storage`;
    let items=lib.filter(i=>(!q||i.name.toLowerCase().includes(q))&&(!f||(f==='fav'?i.fav:i.type===f)));
    items.sort((a,b)=>$('libSort').value==='name'?a.name.localeCompare(b.name):b.date-a.date);
    $('libList').innerHTML=items.length?'':'<p class="note">Nothing found. Upload a file or save an image from Images Studio.</p>';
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
      mk('Rename',async()=>{const n=await askPrompt('New name:',i.name);if(n){i.name=n;store.set('muz_library',lib);render();}});
      mk('Folder',async()=>{const fo=store.get('muz_folders',[]);const n=await askPrompt('Enter a folder name'+(fo.length?' ('+fo.join(', ')+')':''),i.folder||'');if(n!==null){i.folder=n;if(n&&!fo.includes(n)){fo.push(n);store.set('muz_folders',fo);}store.set('muz_library',lib);render();}});
      mk('🗑',async()=>{if(await askConfirm('Delete this item?')){lib=lib.filter(x=>x.id!==i.id);store.set('muz_library',lib);render();}});
      $('libList').appendChild(d);
    });
    const arch=chats.filter(c=>c.archived);
    $('archList').innerHTML=arch.length?'':'<p class="note">No archived chats.</p>';
    arch.forEach(c=>{const d=document.createElement('div');d.className='prow';d.innerHTML=`<div class="grow"><strong>${esc(c.title)}</strong></div>`;
      const b=document.createElement('button');b.className='pbtn small';b.textContent='Restore';b.onclick=()=>{c.archived=false;saveChats();renderHistory();render();};d.appendChild(b);$('archList').appendChild(d);});
  };
  $('libSearch').oninput=render;$('libFilter').onchange=render;$('libSort').onchange=render;
  $('libUpload').onchange=e=>{const f=e.target.files[0];if(!f)return;const type=f.type.startsWith('image/')?'image':f.type.includes('pdf')?'pdf':f.type.startsWith('audio/')?'audio':f.type.startsWith('video/')?'video':'document';
    if(f.size>2500000){toast('This file is too large (over the 2.5 MB local storage limit).');return;}
    const r=new FileReader();r.onload=()=>{window.addToLibrary({name:f.name,type,dataUrl:String(r.result)});render();};r.readAsDataURL(f);};
  $('libFolder').onclick=async()=>{const n=await askPrompt('Folder name:');if(!n)return;const fo=store.get('muz_folders',[]);if(!fo.includes(n))fo.push(n);store.set('muz_folders',fo);render();};
  $('libPrompt').onclick=async()=>{const p=await askPrompt('Enter your prompt:');if(p){window.addToLibrary({name:p.slice(0,50),type:'prompt',content:p});render();}};
  render();
}

/* ---------- Customize ---------- */
function pageCustomize(){
  const list=store.get('muz_assistants',[]);const active=localStorage.getItem('muz_active_assistant');
  panel.innerHTML=head('🤖 Customize AI','Create your own custom assistant — its instructions will apply in chat.')+`
  <div class="pgrid"><div class="pcard">
    <input type="hidden" id="asId">
    <label>Assistant Name</label><input id="asName" class="pinput" placeholder="Example: Business Guru">
    <label>Description</label><input id="asDesc" class="pinput" placeholder="What does this assistant do?">
    <label>Custom Instructions</label><textarea id="asIns" rows="4" placeholder="Example: Always answer with practical examples"></textarea>
    <label>Personality / Style</label><select id="asStyle"><option>Friendly</option><option>Professional</option><option>Teacher-like</option><option>Short and direct</option><option>Humorous</option></select>
    <label>Language</label><select id="asLang"><option>Auto (match question language)</option><option>Urdu</option><option>Roman Urdu</option><option>English</option></select>
    <label class="check"><input type="checkbox" id="asWeb" checked> Web Search mode allowed</label>
    <label class="check"><input type="checkbox" id="asImg" checked> Image generation allowed</label>
    <label class="check"><input type="checkbox" id="asCode" checked> Code tools allowed</label>
    <label>Visibility</label><select id="asVis"><option>Private</option><option>Public (via share link)</option></select>
    <label>Knowledge file (txt)</label><input type="file" id="asFile" accept=".txt,.md">
    <button class="pbtn primary" id="asSave">💾 Save Assistant</button>
  </div><div class="pcard"><h3 class="ph3">Mere Assistants</h3><div id="asList" class="plist"></div></div></div>`;
  let knowledge='';
  $('asFile').onchange=e=>{const f=e.target.files[0];if(f)f.text().then(t=>{knowledge=t.slice(0,4000);toast('Knowledge file attached.');});};
  const render=()=>{const l=store.get('muz_assistants',[]);$('asList').innerHTML=l.length?'':'<p class="note">No assistants yet. Create one using the form.</p>';
    l.forEach(a=>{const d=document.createElement('div');d.className='prow';
      d.innerHTML=`<div class="grow"><strong>${esc(a.name)} ${a.id===localStorage.getItem('muz_active_assistant')?'✅ Active':''}</strong><small>${esc(a.description||'')} · ${esc(a.style||'')} · ${esc(a.visibility||'Private')}</small></div>`;
      const mk=(t,fn)=>{const b=document.createElement('button');b.className='pbtn small';b.textContent=t;b.onclick=fn;d.appendChild(b);};
      mk('Use',()=>{localStorage.setItem('muz_active_assistant',a.id);toast(a.name+' is now active. Chat replies will use this style.');render();});
      mk('Edit',()=>{$('asId').value=a.id;$('asName').value=a.name;$('asDesc').value=a.description||'';$('asIns').value=a.instructions||'';$('asStyle').value=a.style||'Friendly';$('asLang').value=a.language||'Auto (match question language)';});
      mk('Duplicate',()=>{const l2=store.get('muz_assistants',[]);l2.push({...a,id:uid(),name:a.name+' Copy'});store.set('muz_assistants',l2);render();});
      mk('Share',async()=>{const t=`MUZAMMIL AI Assistant: ${a.name}\n${a.description||''}\nInstructions: ${a.instructions||''}`;if(navigator.share)await navigator.share({title:a.name,text:t}).catch(()=>{});else{await navigator.clipboard.writeText(t);toast('Copied.');}});
      mk('🗑',async()=>{if(await askConfirm('Delete this assistant?')){store.set('muz_assistants',store.get('muz_assistants',[]).filter(x=>x.id!==a.id));render();}});
      $('asList').appendChild(d);});
  };
  $('asSave').onclick=()=>{const name=$('asName').value.trim();if(!name){toast('Please enter an assistant name.');return;}
    const l=store.get('muz_assistants',[]);const id=$('asId').value||uid();
    const a={id,name,description:$('asDesc').value,instructions:$('asIns').value+(knowledge?'\nKnowledge: '+knowledge:''),style:$('asStyle').value,language:$('asLang').value,visibility:$('asVis').value,web:$('asWeb').checked,img:$('asImg').checked,code:$('asCode').checked};
    const ix=l.findIndex(x=>x.id===id);if(ix>=0)l[ix]=a;else l.push(a);
    store.set('muz_assistants',l);localStorage.setItem('muz_active_assistant',id);toast('Assistant saved and activated.');render();};
  render();
}

/* ---------- Projects ---------- */
function pageProjects(){
  panel.innerHTML=head('📁 Projects','Each project has its own instructions, chats, and files.')+`
  <div class="pgrid"><div class="pcard">
    <input type="hidden" id="prId">
    <label>Project Name</label><input id="prName" class="pinput" placeholder="Example: My Website">
    <label>Description</label><input id="prDesc" class="pinput">
    <label>Project Instructions</label><textarea id="prIns" rows="4" placeholder="What should the AI remember for this project?"></textarea>
    <button class="pbtn primary" id="prSave">💾 Save Project</button>
  </div><div class="pcard"><input id="prSearch" class="pinput" placeholder="🔍 Project search..."><div id="prList" class="plist"></div></div></div>`;
  const render=()=>{const q=$('prSearch').value.toLowerCase();const l=store.get('muz_projects',[]).filter(p=>!q||p.name.toLowerCase().includes(q));
    $('prList').innerHTML=l.length?'':'<p class="note">No projects yet.</p>';
    l.forEach(p=>{const d=document.createElement('div');d.className='prow';
      const pchats=chats.filter(c=>c.projectId===p.id);
      d.innerHTML=`<div class="grow"><strong>📁 ${esc(p.name)} ${p.archived?'(Archived)':''}</strong><small>${esc(p.description||'')} · ${pchats.length} chats</small>
      <small>${pchats.map(c=>esc(c.title)).join(' · ')}</small></div>`;
      const mk=(t,fn)=>{const b=document.createElement('button');b.className='pbtn small';b.textContent=t;b.onclick=fn;d.appendChild(b);};
      mk('Start Chat',()=>{openPage('home');activeId=null;window.__nextProject=p.id;const orig=sendMessage;els.input.value='';els.input.placeholder='Message MUZAMMIL AI';els.input.focus();
        const iv=setInterval(()=>{const c=activeChat();if(c&&window.__nextProject){c.projectId=window.__nextProject;window.__nextProject=null;saveChats();clearInterval(iv);}},500);setTimeout(()=>clearInterval(iv),120000);});
      mk('Edit',()=>{$('prId').value=p.id;$('prName').value=p.name;$('prDesc').value=p.description||'';$('prIns').value=p.instructions||'';});
      mk(p.archived?'Unarchive':'Archive',()=>{const l2=store.get('muz_projects',[]);const x=l2.find(y=>y.id===p.id);x.archived=!x.archived;store.set('muz_projects',l2);render();});
      mk('Share',async()=>{const t=`Project: ${p.name}\n${p.description||''}\n${p.instructions||''}`;if(navigator.share)await navigator.share({title:p.name,text:t}).catch(()=>{});else{await navigator.clipboard.writeText(t);toast('Copied.');}});
      mk('🗑',async()=>{if(await askConfirm('Delete this project? Its chats will not be deleted.')){store.set('muz_projects',store.get('muz_projects',[]).filter(x=>x.id!==p.id));render();}});
      $('prList').appendChild(d);});
  };
  $('prSearch').oninput=render;
  $('prSave').onclick=()=>{const name=$('prName').value.trim();if(!name){toast('Please enter a project name.');return;}
    const l=store.get('muz_projects',[]);const id=$('prId').value||uid();
    const p={id,name,description:$('prDesc').value,instructions:$('prIns').value,chats:(l.find(x=>x.id===id)||{}).chats||[]};
    const ix=l.findIndex(x=>x.id===id);if(ix>=0)l[ix]={...l[ix],...p};else l.push(p);
    store.set('muz_projects',l);toast('Project saved.');render();};
  render();
}

/* ---------- Remote / AI Agent ---------- */
function pageRemote(){
  const perms=store.get('muz_agent_perms',{confirm:true,files:true,web:false});
  panel.innerHTML=head('🤖 Remote / AI Agent','Give the agent a task — it will plan and work step by step, then deliver a result. Please note: this agent does not control your device or another computer, and no remote backend is connected. Work is delivered as AI answers, research, or documents.')+`
  <div class="pgrid"><div class="pcard"><h3 class="ph3">New Agent Task</h3>
    <label>Describe the task</label><textarea id="agTask" rows="4" placeholder="Example: Create a 7-day marketing plan for my online business"></textarea>
    <label class="check"><input type="checkbox" id="agConfirm" ${perms.confirm?'checked':''}> Ask me before sensitive actions</label>
    <label class="check"><input type="checkbox" id="agFiles" ${perms.files?'checked':''}> Allow use of Library files</label>
    <label class="check"><input type="checkbox" id="agWeb" ${perms.web?'checked':''}> Web research mode (no live web access; AI knowledge only)</label>
    <button class="pbtn primary" id="agRun">▶ Run Task</button>
    <p class="note">Device: ${esc(navigator.platform||'')} · Online: ${navigator.onLine?'✅':'❌'} · Screen: ${screen.width}×${screen.height}</p>
  </div><div class="pcard"><h3 class="ph3">Tasks (Running / Completed / Failed)</h3><div id="agList" class="plist"></div></div></div>`;
  let aborter2=null;
  const savePerms=()=>store.set('muz_agent_perms',{confirm:$('agConfirm').checked,files:$('agFiles').checked,web:$('agWeb').checked});
  ['agConfirm','agFiles','agWeb'].forEach(id=>$(id).onchange=savePerms);
  const render=()=>{
    const tasks=store.get('muz_agent_tasks',[]);
    $('agList').innerHTML=tasks.length?'':'<p class="note">No tasks yet. Run your first task using the form.</p>';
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
      if(t.result){mk('Open in Chat',()=>{openPage('home');activeId=null;renderMessages();els.input.value='Continue working on this agent task result:\n\n'+t.result.slice(0,3000);autoGrow();els.input.focus();});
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
      if(lib.length)context='\n\nLibrary file contents:\n'+lib.map(i=>'['+i.name+'] '+String(i.content).slice(0,1500)).join('\n');}
    const prompt='You are the MUZAMMIL AI Agent. Complete this task in multiple steps. Reply in the same language as the task.\n\nTASK: '+t.title+context+
      '\n\nFirst write a short plan, then complete each step and give the final result. '+
      ($('agWeb').checked?'Give research-style detail and never invent sources. ':'')+
      'End with "✅ Task Complete".';
    try{
      const res=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({messages:[{role:'user',content:prompt}]}),signal:aborter2.signal});
      if(!res.ok)throw new Error('No response from the server ('+res.status+')');
      const reader=res.body.getReader(),dec=new TextDecoder();let buf='',out='';
      for(;;){const{done,value}=await reader.read();if(done)break;buf+=dec.decode(value,{stream:true});
        const lines=buf.split('\n');buf=lines.pop()||'';
        for(const line of lines){const s=line.trim();if(!s.startsWith('data:'))continue;const p=s.slice(5).trim();if(p==='[DONE]')continue;
          try{const j=JSON.parse(p);if(j.error)throw new Error(j.error);if(j.delta){out+=j.delta;t.result=out;render();}}catch(e){if(e.message&&!/JSON|Unexpected/.test(e.message))throw e;}}}
      if(!out.trim())throw new Error('The response was empty');
      t.status='completed';t.result=out;
    }catch(e){
      t.status=(e.name==='AbortError')?'stopped':'failed';
      t.result=(t.result||'')+'\n['+(e.name==='AbortError'?'Task stopped':'Error: '+e.message)+']';
    }
    aborter2=null;store.set('muz_agent_tasks',tasks);render();
  }
  $('agRun').onclick=async()=>{
    const title=$('agTask').value.trim();if(!title){toast('Please describe the task first.');return;}
    if($('agConfirm').checked&&!(await askConfirm('Run this agent task?\n\n'+title)))return;
    savePerms();runTask({id:uid(),title,status:'pending',date:Date.now(),result:''});
  };
  render();
}

/* ---------- Explore ---------- */
const CATALOG=[
 ['Business Guru','Business','Advice on business, marketing, and money','You are a business expert. Give practical advice with numbers. Reply in the user\'s language.'],
 ['Teacher','Education','Help with studying, exams, and learning','You are a teacher. Explain step by step in simple language and end with a short quiz. Reply in the user\'s language.'],
 ['Code Assistant','Programming','Coding, websites, and bug fixes','You are a senior programmer. Write clean code and explain clearly. Reply in the user\'s language.'],
 ['Writer','Writing','Stories, scripts, posts, and captions','You are a professional writer. Write clearly and engagingly. Reply in the user\'s language.'],
 ['Researcher','Research','Detailed, report-style research answers','You are a researcher. Use report style: summary, detail, conclusion. Never invent sources. Reply in the user\'s language.'],
 ['Image Artist','Image','Image prompts and design ideas','You are an image prompt expert. Provide detailed image prompts in English.'],
 ['Marketing Expert','Marketing','Ads, social media, and sales','You are a marketing expert. Provide viral ideas and ad copy. Reply in the user\'s language.'],
 ['Health Coach','Productivity','Routines, health, and good habits','You are a health and routine coach. Give simple, practical plans. Reply in the user\'s language.'],
 ['Designer','Design','Logo, poster, and design ideas','You are a graphic designer. Provide design ideas and image prompts. Reply in the user\'s language.'],
 ['Data Analyst','Data Analysis','Explain numbers, tables, and reports','You are a data analyst. Explain data with tables and simple summaries. Reply in the user\'s language.'],
 ['Translator','Translation','Translate between Urdu, English, and other languages','You are a translator. Give only the translation and preserve the meaning.'],
 ['Social Media Star','Social Media','Facebook, Instagram, and TikTok posts','You are a social media expert. Provide viral post ideas, captions, and hashtags. Reply in the user\'s language.'],
 ['Personal Assistant','Personal Assistants','Daily tasks, reminders, and planning','You are a personal assistant. Create daily plans and task lists. Reply in the user\'s language.'],
 ['⭐ Featured: Business Guru','Featured','Our most-used assistant','You are a business expert. Give practical advice. Reply in the user\'s language.'],
 ['🔥 Popular: Writer','Popular','A popular writing assistant','You are a professional writer. Write engagingly. Reply in the user\'s language.'],
];
function pageExplore(){
  panel.innerHTML=head('✨ Explore AI','Choose an assistant and start chatting instantly.')+`
  <div class="row wrap"><input id="exSearch" class="pinput" placeholder="🔍 Assistant search...">
  <select id="exCat"><option value="">All Categories</option>${[...new Set(CATALOG.map(c=>c[1]))].map(c=>`<option>${c}</option>`).join('')}</select>
  <button class="pbtn" id="exCreate">+ Create Your Own Assistant</button></div>
  <div id="exGrid" class="cards"></div>`;
  const render=()=>{const q=$('exSearch').value.toLowerCase(),cat=$('exCat').value;
    $('exGrid').innerHTML='';
    CATALOG.filter(c=>(!q||(c[0]+c[2]).toLowerCase().includes(q))&&(!cat||c[1]===cat)).forEach(c=>{
      const d=document.createElement('div');d.className='card';
      d.innerHTML=`<strong>🤖 ${esc(c[0])}</strong><small>${esc(c[1])} · ${esc(c[2])}</small>`;
      const b=document.createElement('button');b.className='pbtn primary';b.textContent='Start Chat';
      b.onclick=()=>{const l=store.get('muz_assistants',[]);let a=l.find(x=>x.name===c[0]);
        if(!a){a={id:uid(),name:c[0],description:c[2],instructions:c[3],style:'Professional',language:'Auto (match question language)'};l.push(a);store.set('muz_assistants',l);}
        localStorage.setItem('muz_active_assistant',a.id);openPage('home');activeId=null;renderMessages();
        els.input.value='Hello! Please introduce yourself and tell me how you can help me.';sendMessage();};
      const row=document.createElement('div');row.className='row';
      const sv=document.createElement('button');sv.className='pbtn small';sv.textContent='💾 Save';
      sv.onclick=()=>{const l=store.get('muz_assistants',[]);if(!l.find(x=>x.name===c[0])){l.push({id:uid(),name:c[0],description:c[2],instructions:c[3],style:'Professional',language:'Auto (match question language)'});store.set('muz_assistants',l);}toast(c[0]+' saved to Customize.');};
      const sh=document.createElement('button');sh.className='pbtn small';sh.textContent='↗ Share';
      sh.onclick=async()=>{const t='MUZAMMIL AI Assistant: '+c[0]+' — '+c[2]+'\n'+location.href;if(navigator.share)await navigator.share({title:c[0],text:t}).catch(()=>{});else{await navigator.clipboard.writeText(t);toast('Copied.');}};
      row.append(sv,sh);d.append(b,row);$('exGrid').appendChild(d);});
    if(!$('exGrid').children.length)$('exGrid').innerHTML='<p class="note">No assistants found.</p>';
  };
  $('exSearch').oninput=render;$('exCat').onchange=render;$('exCreate').onclick=()=>openPage('customize');render();
}

/* ---------- Voice page ---------- */
function pageVoice(){
  const voices=window.speechSynthesis?speechSynthesis.getVoices():[];
  panel.innerHTML=head('🎙️ Voice Mode','Speak and the AI will reply by voice. Urdu questions get Urdu replies; English gets English.')+`
  <div class="pcard">
    <button class="pbtn primary big" id="vStart">📞 Start Voice Call</button>
    <label>Voice language</label><select id="vLang"><option value="ur-PK">Urdu</option><option value="en-US">English</option></select>
    <label>Choose a voice (device voices)</label><select id="vVoice">${voices.map((v,i)=>`<option value="${i}">${esc(v.name)} (${esc(v.lang)})</option>`).join('')||'<option>Default voice</option>'}</select>
    <button class="pbtn" id="vTest">🔊 Test Voice</button>
    <p class="note">Voice works best in Chrome or Edge. You will need to allow microphone access the first time. During a call, ✕ ends the call and 🎤 mutes or unmutes the microphone.</p>
    <h3 class="ph3">Voice Chat History</h3>
    <div class="plist">${chats.slice(0,10).map(c=>`<div class="prow"><div class="grow"><strong>${esc(c.title)}</strong><small>${c.messages.length} messages</small></div></div>`).join('')||'<p class="note">No chats yet.</p>'}</div>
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
  panel.innerHTML=head('📄 Documents','Write a document or generate one with AI, then download it.')+`
  <div class="pcard">
    <label>Title</label><input id="docTitle" class="pinput" placeholder="Document name">
    <label>Enter a topic to generate with AI</label>
    <div class="row"><input id="docTopic" class="pinput grow" placeholder="Example: A report on online business"><button class="pbtn" id="docAI">🤖 Write with AI</button></div>
    <label>Content</label><textarea id="docBody" rows="12" placeholder="Write your document here..."></textarea>
    <div class="row wrap">
      <button class="pbtn" data-dl="txt">⬇ TXT</button><button class="pbtn" data-dl="md">⬇ Markdown</button>
      <button class="pbtn" data-dl="doc">⬇ Word (.doc)</button><button class="pbtn" data-dl="csv">⬇ Excel (.csv)</button>
      <button class="pbtn" data-dl="html">⬇ HTML / Presentation</button><button class="pbtn" id="docPdf">🖨 PDF (Print)</button>
      <button class="pbtn primary" id="docSave">💾 Save to Library</button>
    </div>
    <p class="note">Word and Excel files are generated in your browser and open in Word or Excel. For PDF, choose "Save as PDF" in the print dialog.</p>
  </div>`;
  $('docAI').onclick=()=>{const t=$('docTopic').value.trim();if(!t){toast('Please enter a topic.');return;}
    openPage('home');activeId=null;renderMessages();els.input.value='Write a complete document/report for me on this topic, with headings: '+t;sendMessage();};
  panel.querySelectorAll('[data-dl]').forEach(b=>b.onclick=()=>{
    const title=$('docTitle').value.trim()||'muzammil-ai-document',body=$('docBody').value;
    if(b.dataset.dl==='doc')download(title+'.doc',new Blob(['<html><body><h1>'+esc(title)+'</h1><pre style="font-family:Calibri;white-space:pre-wrap">'+esc(body)+'</pre></body></html>'],{type:'application/msword'}));
    else if(b.dataset.dl==='html')download(title+'.html',new Blob(['<!DOCTYPE html><html><head><meta charset="utf-8"><title>'+esc(title)+'</title><style>body{font-family:sans-serif;max-width:800px;margin:40px auto;padding:20px;line-height:1.7}</style></head><body><h1>'+esc(title)+'</h1><pre style="white-space:pre-wrap;font-family:inherit">'+esc(body)+'</pre></body></html>'],{type:'text/html'}));
    else download(title+'.'+b.dataset.dl,new Blob([body],{type:'text/plain;charset=utf-8'}));
  });
  $('docPdf').onclick=()=>{const w=window.open('','_blank');w.document.write('<h1>'+esc($('docTitle').value)+'</h1><pre style="white-space:pre-wrap;font-family:sans-serif">'+esc($('docBody').value)+'</pre>');w.document.close();w.print();};
  $('docSave').onclick=()=>{window.addToLibrary({name:$('docTitle').value.trim()||'Document',type:'document',content:$('docBody').value});toast('Saved to your Library.');};
}


function pageAccount(){
  panel.innerHTML=head('👤 Account','Login and cloud sync status.')+`
  <div class="pcard"><h3 class="ph3">Account & Cloud Sync</h3>
  <p class="note"><strong>Not connected yet.</strong> Google / email login and cloud sync of chat history across devices need an account service (for example Supabase or Firebase) configured by the website owner with its project keys. No fake login is shown.</p>
  <p class="note">Right now your chats, memories and files are saved only in this browser on this device. Use the share link in a chat's options to send a chat to someone.</p>
  <p class="note">Owner setup needed: create a Supabase project, enable Google + Email auth, add SUPABASE_URL and SUPABASE_ANON_KEY in Vercel environment variables, then connect the login here.</p>
  <div class="row wrap"><a class="pbtn" href="privacy.html">Privacy Policy</a><a class="pbtn" href="terms.html">Terms of Service</a></div></div>
  <div class="pcard"><h3 class="ph3">Delete my account and data</h3>
  <p class="note">There is no server account yet, so this deletes all MUZAMMIL AI data stored in this browser (chats, memories, library, projects, settings).</p>
  <button class="pbtn" id="accDelete">🗑 Delete my account and data</button></div>`;
  $('accDelete').onclick=async()=>{if(!(await askConfirm('Delete ALL MUZAMMIL AI data in this browser? This cannot be undone.')))return;Object.keys(localStorage).filter(k=>k.startsWith('muz_')||k===STORE_KEY||k===THEME_KEY||k==='voice_lang').forEach(k=>localStorage.removeItem(k));chats=[];activeId=null;renderHistory();renderMessages();toast('All your data in this browser has been deleted.');openPage('home');};
}

/* ---------- Settings ---------- */
function pageSettings(){
  const st=store.get('muz_settings',{});
  panel.innerHTML=head('⚙️ Settings','Profile, theme, language, instructions, and data — all saved in this browser.')+`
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
        <label>Profile Name</label><input id="stName" class="pinput" value="${esc(s.name||'')}" placeholder="Your name">
        <label>Email (saved only in this browser; no account is created)</label><input id="stEmail" class="pinput" type="email" value="${esc(s.email||'')}" placeholder="name@example.com">
        <button class="pbtn primary" id="stSaveProfile">💾 Save Profile</button>`;
      $('stPic').onchange=e=>{const f=e.target.files[0];if(!f)return;const r=new FileReader();r.onload=()=>{save({pic:String(r.result)});tabs.profile();};r.readAsDataURL(f);};
      $('stSaveProfile').onclick=()=>{save({name:$('stName').value,email:$('stEmail').value});toast('Profile saved.');};
    },
    personal(){
      const s=store.get('muz_settings',{});
      body.innerHTML=`<h3 class="ph3">Personalization</h3>
        <label>Custom Instructions</label><textarea id="stIns" rows="3" placeholder="What should the AI always remember?">${esc(s.instructions||'')}</textarea>
        <label>Personality</label><select id="stPers"><option>Friendly</option><option>Professional</option><option>Teacher-like</option><option>Short and direct</option></select>
        <label>Preferred Language</label><select id="stLang"><option>Auto</option><option>Urdu</option><option>Roman Urdu</option><option>English</option></select>
        <label>Memory (saved facts the AI uses in every chat)</label>
        <div id="memList" class="plist"></div>
        <div class="row"><input id="memNew" class="pinput grow" placeholder="Example: My name is Ahmed, I run a furniture shop"><button class="pbtn" id="memAdd" type="button">Add</button></div>
        <p class="note">Memories are stored only in this browser. Edit or delete them any time.</p>
        <button class="pbtn primary" id="stSavePers">💾 Save</button>`;
      $('stPers').value=s.personality||'Friendly';$('stLang').value=s.language||'Auto';
      const renderMems=()=>{const mems=store.get('muz_memories',[]);$('memList').innerHTML=mems.length?'':'<p class="note">No memories saved yet.</p>';mems.forEach((m,i)=>{const d=document.createElement('div');d.className='prow';d.innerHTML='<div class="grow">'+esc(m.text)+'</div>';const e=document.createElement('button');e.className='pbtn small';e.textContent='Edit';e.onclick=async()=>{const t=await askPrompt('Edit memory:',m.text);if(t&&t.trim()){mems[i].text=t.trim();store.set('muz_memories',mems);renderMems();}};const x=document.createElement('button');x.className='pbtn small';x.textContent='Delete';x.onclick=async()=>{mems.splice(i,1);store.set('muz_memories',mems);renderMems();};d.append(e,x);$('memList').appendChild(d);});};
      renderMems();
      $('memAdd').onclick=()=>{const t=$('memNew').value.trim();if(!t)return;const mems=store.get('muz_memories',[]);mems.push({id:uid(),text:t.slice(0,500)});store.set('muz_memories',mems.slice(0,50));$('memNew').value='';renderMems();};
      $('stSavePers').onclick=()=>{save({instructions:$('stIns').value,personality:$('stPers').value,language:$('stLang').value});toast('Saved.');};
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
      $('stSaveApp').onclick=()=>{save({accent:$('stAccent').value});toast('Appearance saved.');};
    },
    data(){
      body.innerHTML=`<h3 class="ph3">Data Controls</h3>
        <p class="note">${chats.length} chats · ${store.get('muz_library',[]).length} library files · ${store.get('muz_projects',[]).length} projects — all in this browser.</p>
        <div class="row wrap">
        <button class="pbtn" id="stDelChats">🗑 Delete All Chats</button>
        <button class="pbtn" id="stDelAll">🗑 Delete All Data</button></div>
        <p class="note">History will not be available in a different browser, so keep a copy if you need it. Temporary Chats are not saved.</p>`;
      $('stDelChats').onclick=async()=>{if(await askConfirm('Delete all chats?')){chats=[];activeId=null;saveChats();renderHistory();renderMessages();toast('Chats deleted.');tabs.data();}};
      $('stDelAll').onclick=async()=>{if(await askConfirm('Delete all data (chats, library, projects, and settings)?')){Object.keys(localStorage).filter(k=>k.startsWith('muz_')||k===STORE_KEY).forEach(k=>localStorage.removeItem(k));chats=[];activeId=null;renderHistory();renderMessages();toast('All data deleted.');tabs.data();}};
    },
    security(){
      body.innerHTML=`<h3 class="ph3">Security</h3>
        <p class="note">Please note: there is currently no account or password system, so password changes and login sessions are not stored on a server. Data exists only in this browser — anyone using this device can view the chats.</p>
        <div class="plist"><div class="prow"><div class="grow"><strong>This device session</strong>
        <small>${esc(navigator.platform||'')} · ${esc(navigator.language)} · Online: ${navigator.onLine?'✅':'❌'}</small></div>
        <button class="pbtn small" id="stLogout">Clear Data</button></div></div>
        <p class="note">The API key is stored securely on the server and never appears in the website code.</p>`;
      $('stLogout').onclick=async()=>{if(await askConfirm('Clear all MUZAMMIL AI data from this browser?')){Object.keys(localStorage).filter(k=>k.startsWith('muz_')||k===STORE_KEY).forEach(k=>localStorage.removeItem(k));chats=[];activeId=null;renderHistory();renderMessages();toast('Data cleared.');}};
    },
    notif(){
      const s=store.get('muz_settings',{});
      body.innerHTML=`<h3 class="ph3">Notifications</h3>
        <label class="check"><input type="checkbox" id="ntPush" ${s.notifPush?'checked':''}> Push notifications (in this browser)</label>
        <label class="check"><input type="checkbox" id="ntTask" ${s.notifTask?'checked':''}> Task notifications</label>
        <label class="check"><input type="checkbox" id="ntEmail" ${s.notifEmail?'checked':''}> Email notifications (available once accounts exist; for now only the setting is saved)</label>
        <div class="row wrap"><button class="pbtn" id="stNotif">🔔 Allow & Test</button>
        <button class="pbtn primary" id="ntSave">💾 Save</button></div>
        <p class="note">Permission status: ${'Notification' in window?Notification.permission:'not supported in this browser'}</p>`;
      $('stNotif').onclick=async()=>{if(!('Notification' in window)){toast('Notifications are not supported in this browser.');return;}
        const p=await Notification.requestPermission();toast(p==='granted'?'Notifications are on.':'Permission not granted: '+p);
        if(p==='granted')new Notification('MUZAMMIL AI',{body:'Notifications are now enabled.'});tabs.notif();};
      $('ntSave').onclick=()=>{save({notifPush:$('ntPush').checked,notifTask:$('ntTask').checked,notifEmail:$('ntEmail').checked});toast('Notification settings saved.');};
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
  fetch(url).then(r=>r.blob()).then(blob=>{const fr=new FileReader();fr.onload=()=>{attachedImage=String(fr.result);els.preview.innerHTML='<img alt="Photo" src="'+attachedImage+'">';els.preview.classList.remove('hidden');els.input.value='Tell me about this image: '+(prompt||'');autoGrow();els.input.focus();};fr.readAsDataURL(blob);})
  .catch(()=>{els.input.value='Look at this image: '+url;autoGrow();});
}

/* Images deepen */
const _pageImages=pageImages;
pageImages=function(){_pageImages();
  const card=panel.querySelector('.pgrid .pcard');
  const extra=document.createElement('div');
  extra.innerHTML=`<label>Negative prompt (things to avoid)</label><input id="imgNeg" class="pinput" placeholder="Example: blurry, extra fingers, text">
  <label class="check"><input type="checkbox" id="imgSeedLock"> Seed lock (reuse the same style)</label>
  <label>Seed number</label><input id="imgSeed" class="pinput" type="number" value="${Math.floor(Math.random()*999999)}">
  <div class="row wrap"><button class="pbtn" id="imgEnhance">✨ Improve Prompt (AI)</button>
  <button class="pbtn" id="imgCopyPrompt">📋 Prompt Copy</button></div><p class="note" id="imgStatus"></p>`;
  card.appendChild(extra);
  $('imgCopyPrompt').onclick=async()=>{await navigator.clipboard.writeText($('imgPrompt').value).catch(()=>{});toast('Prompt copied.');};
  $('imgEnhance').onclick=async()=>{const p=$('imgPrompt').value.trim();if(!p){toast('Please enter a prompt first.');return;}
    $('imgEnhance').textContent='⏳ Improving...';
    try{const out=await aiText('Improve this image generation prompt. Reply with only the improved English prompt, detailed, no explanation:\n'+p);
      if(out)$('imgPrompt').value=out;}catch{toast('The prompt could not be improved. Check your connection.');}
    $('imgEnhance').textContent='✨ Improve Prompt (AI)';};
  const fixImg=(img)=>{
    if(img.dataset.p3)return;img.dataset.p3='1';
    img.addEventListener('load',()=>{const s=$('imgStatus');if(s)s.textContent='✅ Your image is ready.';});
    img.addEventListener('error',()=>{const s=$('imgStatus');if(s){s.innerHTML='❌ The image failed to load. ';p3btn(s,'↻ Retry',()=>$('imgGen').click());}});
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
    p3btn(row,'📋 Prompt',async()=>{await navigator.clipboard.writeText(item.prompt||'').catch(()=>{});toast('Prompt copied.');});
    p3btn(row,'💬 Use in Chat',()=>useImageInChat(img.src,item.prompt));
    p3btn(row,'🗑',async()=>{if(await askConfirm('Delete this from history?')){store.set('muz_images',store.get('muz_images',[]).filter(i=>i.url!==img.src));fig.remove();}});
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
    <p class="note">${mb} MB used (browser limit is about 5 MB) — ${pct}%</p>
    <div class="row wrap"><button class="pbtn" id="libBulkDel">🗑 Selected Delete</button>
    <button class="pbtn" id="libView">▦ Grid / List</button></div>`);
  panel.insertBefore(bar,panel.children[2]||null);
  const sort=$('libSort');const opt=document.createElement('option');opt.value='size';opt.textContent='Sort: Size';sort.appendChild(opt);
  sort.addEventListener('change',()=>{if(sort.value!=='size')return;
    const list=$('libList');[...list.children].sort((a,b)=>(Number(b.dataset.size)||0)-(Number(a.dataset.size)||0)).forEach(n=>list.appendChild(n));});
  $('libView').onclick=()=>$('libList').classList.toggle('lib-grid');
  $('libBulkDel').onclick=async()=>{const ids=[...panel.querySelectorAll('.lib-check:checked')].map(c=>c.dataset.id);
    if(!ids.length){toast('Select files first using the checkboxes.');return;}
    if(await askConfirm(ids.length+' files? Delete them?')){store.set('muz_library',store.get('muz_library',[]).filter(i=>!ids.includes(i.id)));pageLibrary();}};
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
        else{els.input.value='Work on this file:\n\n'+String(item.content||item.name).slice(0,3000);autoGrow();els.input.focus();}});
    });};
  new MutationObserver(decorate).observe($('libList'),{childList:true});
  decorate();
};

/* Customize deepen */
const _pageCustomize=pageCustomize;
pageCustomize=function(){_pageCustomize();
  const bar=p3card(`<h3 class="ph3">Import</h3><div class="row wrap">
    <label class="pbtn">⬆ Import<input type="file" id="asImport" accept=".json" hidden></label></div>`);
  $('asImport').onchange=e=>{const f=e.target.files[0];if(!f)return;f.text().then(t=>{try{const arr=JSON.parse(t);
    if(!Array.isArray(arr))throw 0;const l=store.get('muz_assistants',[]);
    arr.forEach(a=>{if(a&&a.name)l.push({...a,id:uid()});});store.set('muz_assistants',l);toast('Assistants imported.');pageCustomize();}
    catch{toast('This is not a valid assistants file.');}});};
  const decorate=()=>{panel.querySelectorAll('#asList .prow').forEach(row=>{
    if(row.dataset.p3)return;row.dataset.p3='1';
    const name=(row.querySelector('strong')||{}).textContent||'?';
    const av=document.createElement('span');av.className='avatar-chip';
    av.textContent=name.trim().charAt(0).toUpperCase();
    av.style.background='hsl('+([...name].reduce((n,c)=>n+c.charCodeAt(0),0)%360)+',70%,45%)';
    row.insertBefore(av,row.firstChild);
    p3btn(row,'🧪 Test',()=>{const a=store.get('muz_assistants',[]).find(x=>name.startsWith(x.name));
      if(a)localStorage.setItem('muz_active_assistant',a.id);
      openPage('home');activeId=null;renderMessages();els.input.value='Hello, please introduce yourself and tell me what you can do.';autoGrow();els.input.focus();});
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
        if(f.size>2500000){toast('This file is too large (2.5 MB limit).');return;}
        const r=new FileReader();r.onload=()=>{window.addToLibrary({name:f.name,type:f.type.startsWith('image/')?'image':'document',dataUrl:String(r.result),projectId:p.id});
          toast('File project "'+p.name+'" ke saath Saved to your Library.');pageProjects();};r.readAsDataURL(f);};
    });};
  new MutationObserver(decorate).observe($('prList'),{childList:true});decorate();
};

/* Remote/Agent deepen */
const _pageRemote=pageRemote;
pageRemote=function(){_pageRemote();
  const card=panel.querySelector('.pgrid .pcard');
  const extra=document.createElement('div');
  extra.innerHTML=`<label>Task Templates</label><select id="agTemplate" class="pinput">
    <option value="">Choose a template...</option>
    <option>Create a 7-day marketing plan for my business, with daily tasks</option>
    <option>Write a professional business proposal with pricing and benefits</option>
    <option>Create a 30-day study plan, 1 hour a day</option>
    <option>Give me 10 social media post ideas with captions</option>
    <option>Write homepage copy for my website</option></select>
    <label>Schedule note (enter a reminder time)</label>
    <div class="row"><input id="agWhen" type="datetime-local" class="pinput grow"><button class="pbtn" id="agSched">⏰ Save Note</button></div>
    <p class="note" id="agSchedNote">${esc(localStorage.getItem('muz_agent_schedule')||'')}</p>
    <p class="note">Note: scheduling is only a reminder — if the browser is closed, the task will not run automatically, as no background service is connected.</p>`;
  card.appendChild(extra);
  $('agTemplate').onchange=()=>{if($('agTemplate').value)$('agTask').value=$('agTemplate').value;};
  $('agSched').onclick=()=>{const v=$('agWhen').value;if(!v){toast('Please choose a time.');return;}
    const note='⏰ Agla task: '+$('agTask').value.slice(0,60)+' — '+new Date(v).toLocaleString();
    localStorage.setItem('muz_agent_schedule',note);$('agSchedNote').textContent=note;};
  const decorate=()=>{const tasks=store.get('muz_agent_tasks',[]);
    panel.querySelectorAll('#agList .prow').forEach((row,idx)=>{
      if(row.dataset.p3)return;row.dataset.p3='1';
      const t=tasks[idx];if(!t||!t.result)return;
      p3btn(row,'📚 Library',()=>{window.addToLibrary({name:'Agent: '+t.title.slice(0,40),type:'document',content:t.result});toast('Result Saved to your Library.');});
      p3btn(row,'📄 Document',()=>{localStorage.setItem('muz_doc_draft',JSON.stringify({title:t.title,body:t.result}));openPage('documents');});
    });};
  new MutationObserver(decorate).observe($('agList'),{childList:true});decorate();
};

/* Explore deepen */
const _pageExplore=pageExplore;
pageExplore=function(){_pageExplore();
  const recent=store.get('muz_recent_assistants',[]);
  if(recent.length){const bar=p3card('<h3 class="ph3">🕐 Recently Used</h3><p class="note">'+recent.map(esc).join(' · ')+'</p>');
    panel.insertBefore(bar,panel.children[2]||null);}
  const decorate=()=>{panel.querySelectorAll('#exGrid .card').forEach(cardEl=>{
    if(cardEl.dataset.p3)return;cardEl.dataset.p3='1';
    const name=(cardEl.querySelector('strong')||{}).textContent||'';
    const desc=(cardEl.querySelector('small')||{}).textContent||'';
    p3btn(cardEl,'ℹ️ Details',e=>{e.stopPropagation();
      const m=document.createElement('div');m.className='modal-back';
      m.innerHTML=`<div class="modal-box"><h3>${esc(name)}</h3><p>${esc(desc)}</p>
      <p class="note">Ye assistant chat mein khaas instructions ke saath jawab deta hai. Start karne ke liye card par "Chat Shuru" dabao.</p>
      <button class="pbtn primary">Close</button></div>`;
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
  const bar=p3card(`<h3 class="ph3">Voice Settings</h3>
    <label>Speaking rate: <span id="vRateVal">${rate}</span></label>
    <input type="range" id="vRate" min="0.6" max="1.4" step="0.05" value="${rate}" class="pinput">
    <label>Voice pitch: <span id="vPitchVal">${pitch}</span></label>
    <input type="range" id="vPitch" min="0.6" max="1.4" step="0.05" value="${pitch}" class="pinput">
    <div class="row wrap"><button class="pbtn" id="vTranscript">⬇ Download Transcript</button></div>`);
  $('vRate').oninput=()=>{localStorage.setItem('muz_voice_rate',$('vRate').value);$('vRateVal').textContent=$('vRate').value;};
  $('vPitch').oninput=()=>{localStorage.setItem('muz_voice_pitch',$('vPitch').value);$('vPitchVal').textContent=$('vPitch').value;};
  $('vTranscript').onclick=()=>{const text=chats.map(c=>'# '+c.title+'\n'+c.messages.map(m=>(m.role==='user'?'You: ':'MUZAMMIL AI: ')+m.content).join('\n')).join('\n\n');
    download('muzammil-ai-transcript.txt',new Blob([text||'No conversations yet.'],{type:'text/plain'}));};
};

/* Documents deepen */
const _pageDocuments=pageDocuments;
pageDocuments=function(){_pageDocuments();
  const draft=store.get('muz_doc_draft',null);
  if(draft&&draft.body&&!$('docBody').value){$('docTitle').value=draft.title||'';$('docBody').value=draft.body;}
  const bar=p3card(`<h3 class="ph3">Templates & Tools</h3>
    <label>Template</label><select id="docTemplate" class="pinput">
      <option value="">Choose a template...</option><option value="letter">✉️ Letter</option>
      <option value="report">📊 Report</option><option value="resume">👤 Resume / CV</option></select>
    <p class="note" id="docWords">0 words</p>
    <label>Table builder — one row per line: Name, Price, Details</label>
    <textarea id="docTable" rows="3" placeholder="Product A, 500, High quality"></textarea>
    <div class="row wrap"><button class="pbtn" id="docTableAdd">➕ Insert Table into Document</button>
    <button class="pbtn" id="docSlides">⬇ Slides (Presentation HTML)</button></div>
    <p class="note">Your draft saves automatically — close the page and it will be here when you return.</p>`);
  const TEMPLATES={
    letter:'Dear Sir/Madam,\n\nI hope you are well. I am writing to...\n\n[Write your message here]\n\nThank you.\n\nKind regards,\n[Your Name]',
    report:'Report Title\n\n1. Introduction\n[Describe the issue or topic here]\n\n2. Details\n[Key points]\n\n3. Conclusion\n[Summary and recommendations]',
    resume:'[Your Name]\n[Phone] · [Email] · [City]\n\nPROFILE\n[Two lines about yourself]\n\nEXPERIENCE\n- [Role] — [Company] ([Year])\n\nEDUCATION\n- [Degree] — [Institution]\n\nSKILLS\n- [Skill 1], [Skill 2]'};
  $('docTemplate').onchange=()=>{const t=TEMPLATES[$('docTemplate').value];if(t){$('docBody').value=t;saveDraft();}};
  const count=()=>{const w=$('docBody').value.trim();$('docWords').textContent=(w?w.split(/\s+/).length:0)+' words · '+$('docBody').value.length+' characters';};
  const saveDraft=()=>{store.set('muz_doc_draft',{title:$('docTitle').value,body:$('docBody').value});count();};
  $('docBody').addEventListener('input',saveDraft);$('docTitle').addEventListener('input',saveDraft);count();
  $('docTableAdd').onclick=()=>{const rows=$('docTable').value.trim().split('\n').filter(Boolean);
    if(!rows.length){toast('Please enter table rows.');return;}
    const cells=rows.map(r=>r.split(',').map(c=>c.trim()));
    const head=cells[0];const md='| '+head.join(' | ')+' |\n| '+head.map(()=>'---').join(' | ')+' |\n'+
      cells.slice(1).map(r=>'| '+r.join(' | ')+' |').join('\n');
    $('docBody').value=($('docBody').value+'\n\n'+md).trim();saveDraft();toast('Table inserted into the document.');};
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
  const bar=p3card(`<h3 class="ph3">📊 Usage</h3>
    <p class="note">${chats.length} chats · ${msgs} messages · ${store.get('muz_images',[]).length} images · ${store.get('muz_library',[]).length} library files · ${store.get('muz_projects',[]).length} projects · ${store.get('muz_assistants',[]).length} assistants</p>
    <h3 class="ph3">⌨️ Keyboard Shortcuts</h3>
    <p class="note">Ctrl+K — New Chat · Ctrl+/ — Search Chats · Enter — Send · Shift+Enter — New Line</p>
    <h3 class="ph3">Reset</h3><div class="row wrap">
    <button class="pbtn" id="stResetSettings">Settings Reset</button>
    <button class="pbtn" id="stResetAssistants">Assistants Reset</button>
    <button class="pbtn" id="stResetProjects">Projects Reset</button></div>`);
  panel.insertBefore(bar,panel.children[2]||null);
  $('stResetSettings').onclick=async()=>{if(await askConfirm('Reset settings only?')){localStorage.removeItem('muz_settings');toast('Settings reset.');pageSettings();}};
  $('stResetAssistants').onclick=async()=>{if(await askConfirm('Delete all custom assistants?')){localStorage.removeItem('muz_assistants');localStorage.removeItem('muz_active_assistant');toast('Assistants reset.');}};
  $('stResetProjects').onclick=async()=>{if(await askConfirm('Delete all projects? Your chats will be kept.')){localStorage.removeItem('muz_projects');toast('Projects reset.');}};
};
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();openPage('home');activeId=null;renderMessages();renderHistory();els.input.focus();}
  if((e.ctrlKey||e.metaKey)&&e.key==='/'){e.preventDefault();openPage('home');const s=$('searchInput');if(s)s.focus();}
});


/* ---------- Phase 4: Complete Images Studio ---------- */
pageImages=function(){
  const STYLES=['Realistic Photography','Cinematic','3D','Anime','Cartoon','Digital Art','Illustration','Professional Portrait','Islamic Design','Product Photography','Logo Design','Poster Design','YouTube Thumbnail','Social Media Graphic','Profile Picture','Artistic Painting'];
  const EDITS=['Background Change','Background Removal','Object Removal','Object Addition','Face-preserving Edit','Clothing Change','Color Correction','Enhancement','Lighting Adjustment','Photo Restoration','Upscale (larger image)','Expand Image','Replace Sky','Blur Background','Crop (center square)'];
  let refs=store.get('muz_refs',[]); // {id,name,dataUrl,type}
  let editOriginal='', editResult='', current=null, aborter=null, timer=null;
  panel.innerHTML=head('🖼️ Images Studio','Create images, edit them, make variations, and view history — all in one place. Provider: Pollinations (free).')+`
  <div class="tabs img-tabs" id="imgTabs">
    <button data-tab="create" class="active">✨ Create</button><button data-tab="edit">✏️ Edit</button>
    <button data-tab="variations">🔀 Variations</button><button data-tab="history">🕘 History</button>
    <button data-tab="mine">🖼️ My Images</button><button data-tab="reference">📌 Reference</button>
  </div>
  <div class="row wrap" style="margin:10px 0"><button class="pbtn primary big" id="imQuickUpload">📷 Upload Your Picture (Change Background / Edit)</button></div>
  <div class="img-layout">
   <div class="pcard img-controls">
    <section data-sec="create variations">
      <label>Image description (prompt)</label>
      <textarea id="imPrompt" rows="3" placeholder="Example: sunset in the mountains, a small house, golden light"></textarea>
      <div class="row wrap"><button class="pbtn small" id="imEnhance">✨ Improve Prompt (AI)</button>
      <button class="pbtn small" id="imCopyPrompt">📋 Prompt Copy</button></div>
      <label>Negative prompt (things to avoid)</label><input id="imNeg" class="pinput" placeholder="blurry, extra fingers, watermark">
      <label>Image Model</label><select id="imModel" class="pinput">
        <option value="flux">Flux — best quality (Pollinations)</option>
        <option value="turbo">Turbo — fast (Pollinations)</option></select>
      <label>Style</label><select id="imStyle" class="pinput">${STYLES.map(s=>`<option>${s}</option>`).join('')}</select>
      <label>Aspect Ratio</label><select id="imRatio" class="pinput">
        <option value="1024x1024">1:1 Square</option><option value="1280x720">16:9 Wide</option>
        <option value="720x1280">9:16 Mobile</option><option value="1024x768">4:3</option><option value="768x1024">3:4 Portrait</option></select>
      <label>Quality / Resolution</label><select id="imQuality" class="pinput">
        <option value="0.75">Standard (fast)</option><option value="1" selected>High</option>
        <option value="1.5">Very High</option><option value="2">4K-like (large, may be slower)</option></select>
      <label>Number of images</label><select id="imCount" class="pinput"><option>1</option><option>2</option><option>3</option><option>4</option></select>
      <label>Seed number</label><input id="imSeed" class="pinput" type="number" value="${Math.floor(Math.random()*999999)}">
      <label class="check"><input type="checkbox" id="imSeedLock"> Seed lock (reuse the same look)</label>
      <label>Reference strength: <span id="imRefStrVal">50</span>%</label>
      <input type="range" id="imRefStr" min="0" max="100" value="50" class="pinput">
      <label>Style strength: <span id="imStyleStrVal">70</span>%</label>
      <input type="range" id="imStyleStr" min="0" max="100" value="70" class="pinput">
      <div data-sec="variations" class="hidden">
        <label class="check"><input type="checkbox" id="imKeepSubject" checked> Keep the main subject</label>
        <label class="check"><input type="checkbox" id="imKeepFace" checked> Keep the same face</label>
        <label class="check"><input type="checkbox" id="imKeepComp" checked> Keep the composition</label>
      </div>
      <p class="note" id="imRefNote"></p>
      <div class="row wrap">
        <button class="pbtn primary big" id="imGen">✨ Create Image</button>
        <button class="pbtn big hidden" id="imCancel">⏹ Cancel</button>
      </div>
      <div class="gen-progress hidden" id="imProgress"><div class="gen-bar"></div></div>
      <p class="note" id="imStatus"></p>
    </section>
    <section data-sec="edit" class="hidden">
      <label>Upload your picture to change its background or edit it</label>
      <label class="pbtn primary big" style="display:block;text-align:center;cursor:pointer">📷 UPLOAD PICTURE<input type="file" id="imEditFile" accept="image/*" hidden></label>
      <label>Edit option</label><select id="imEditOpt" class="pinput">${EDITS.map(s=>`<option>${s}</option>`).join('')}</select>
      <label>Edit description (prompt)</label>
      <textarea id="imEditPrompt" rows="2" placeholder="Example: put a beach in the background, keep the same face"></textarea>
      <div class="row wrap">
        <button class="pbtn primary big" id="imEditAI">🤖 AI Edit (new image)</button>
        <button class="pbtn big" id="imEditLocal">🛠 Local Edit (crop/blur/color/enhance)</button>
      </div>
      <p class="note">Please note: AI Edit creates a new image from your prompt (the face is not guaranteed to stay 100% identical). Crop, background blur, color, lighting, enhancement, expansion, and upscaling are applied to your actual photo with Local Edit.</p>
      <p class="note" id="imEditStatus"></p>
    </section>
    <section data-sec="history" class="hidden">
      <input id="imHistSearch" class="pinput" placeholder="🔍 History search (prompt)...">
      <div class="row wrap">
        <select id="imHistDate" class="pinput grow"><option value="">All dates</option><option value="today">Today</option><option value="week">This week</option></select>
        <select id="imHistModel" class="pinput grow"><option value="">All models</option><option value="flux">Flux</option><option value="turbo">Turbo</option></select>
      </div>
    </section>
    <section data-sec="mine" class="hidden">
      <input id="imMineSearch" class="pinput" placeholder="🔍 Search my images...">
      <div class="row wrap">
        <select id="imMineFilter" class="pinput grow"><option value="">All Images</option><option value="fav">⭐ Favorites</option>
        <option value="downloaded">⬇ Downloaded</option><option value="saved">💾 Saved (Library)</option>
        <option value="edited">✏️ Edited</option><option value="generated">✨ Generated</option></select>
        <select id="imMineSort" class="pinput grow"><option value="date">Sort: Date</option><option value="name">Sort: Name</option></select>
      </div>
    </section>
    <section data-sec="reference" class="hidden">
      <label>Reference photos (you can add several)</label>
      <div class="row wrap">
        <label class="pbtn">⬆ Upload<input type="file" id="imRefFile" accept="image/*" multiple hidden></label>
        <label class="pbtn">📷 Camera<input type="file" id="imRefCam" accept="image/*" capture="environment" hidden></label>
        <button class="pbtn" id="imRefLib">📚 From Library</button>
      </div>
      <div id="imRefList" class="plist"></div>
      <p class="note">Choose a type for each reference: Face, Style, or Composition. These instructions are included in the prompt when generating. Please note: Pollinations does not read your photo pixel by pixel, so its influence works through the prompt.</p>
    </section>

    <section data-sec="explore" class="hidden">
      <label>🌟 Explore — tap an example to use its style for your image</label>
      <div class="row wrap" id="imExploreCats"></div>
      <div class="explore-grid" id="imExploreGrid"></div>
    </section>
   </div>
   <div class="pcard img-workspace">
     <h3 class="ph3">Result</h3>
     <div id="imResult" class="img-result big-result">Your image will appear here in large preview</div>
     <div id="imCompare" class="hidden">
       <div class="compare-wrap"><img id="cmpAfter" alt="After"><img id="cmpBefore" alt="Before"></div>
       <label>Before / After — move the slider</label>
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
    $i('imGen').textContent=t==='variations'?'🔀 Create Variations':'✨ Create Image';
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
    $i('imRefNote').textContent=refs.length?('📌 '+refs.length+' reference photo(s) attached ('+refs.map(r=>r.type).join(', ')+') — change them in the Reference tab.'):'';
  }
  function renderRefs(){
    refNote();
    const list=$i('imRefList'); if(!list)return;
    list.innerHTML=refs.length?'':'<p class="note">No references yet. Add one by upload, camera, or from your Library.</p>';
    refs.forEach(r=>{
      const d=document.createElement('div');d.className='prow';
      d.innerHTML=`<img class="thumb" src="${r.dataUrl}"><div class="grow"><strong>${esc(r.name)}</strong></div>`;
      const sel=document.createElement('select');sel.className='pinput';
      ['Face Reference','Style Reference','Composition Reference'].forEach(o=>{const op=document.createElement('option');op.textContent=o;if(r.type===o)op.selected=true;sel.appendChild(op);});
      sel.onchange=()=>{r.type=sel.value;store.set('muz_refs',refs);refNote();};
      d.appendChild(sel);
      p3btn(d,'💾 Save',()=>{window.addToLibrary({name:'Reference: '+r.name,type:'image',dataUrl:r.dataUrl});toast('Reference Saved to your Library.');});
      p3btn(d,'🗑 Remove',()=>{refs=refs.filter(x=>x.id!==r.id);store.set('muz_refs',refs);renderRefs();});
      list.appendChild(d);
    });
  }
  function addRefFiles(files){
    [...files].forEach(f=>{
      if(f.size>2500000){toast(f.name+' is too large (2.5 MB limit).');return;}
      const r=new FileReader();r.onload=()=>{refs.push({id:uid(),name:f.name,dataUrl:String(r.result),type:'Style Reference'});
        store.set('muz_refs',refs);renderRefs();};r.readAsDataURL(f);
    });
  }
  $i('imRefFile').onchange=e=>addRefFiles(e.target.files);
  $i('imRefCam').onchange=e=>addRefFiles(e.target.files);
  $i('imRefLib').onclick=async()=>{
    const lib=store.get('muz_library',[]).filter(i=>i.type==='image'&&(i.dataUrl||i.url));
    if(!lib.length){toast('There are no images in your Library.');return;}
    const n=await askPrompt(lib.map((i,x)=>(x+1)+' '+i.name).join('\n')+'\n\nEnter a number:');
    const item=lib[Number(n)-1];if(!item)return;
    if(item.dataUrl){refs.push({id:uid(),name:item.name,dataUrl:item.dataUrl,type:'Style Reference'});store.set('muz_refs',refs);renderRefs();}
    else fetch(item.url).then(r=>r.blob()).then(b=>{const fr=new FileReader();fr.onload=()=>{refs.push({id:uid(),name:item.name,dataUrl:String(fr.result),type:'Style Reference'});store.set('muz_refs',refs);renderRefs();};fr.readAsDataURL(b);})
      .catch(()=>toast('The Library image could not be loaded.'));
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
      if(!blob.type.startsWith('image/'))throw new Error('The response was not an image ('+blob.type+')');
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
      timer=setInterval(()=>{$i('imStatus').textContent='⏳ Creating your image... '+Math.round((Date.now()-t0)/1000)+' sec';},500);}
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
      catch(e){toast('Download failed: '+e.message);}});
    mk('💾 Library',()=>{window.addToLibrary({name:it.prompt.slice(0,40)||'image',type:'image',url:it.url,
      content:'Prompt: '+it.prompt+'\nModel: '+it.model+'\nDate: '+new Date(it.date).toISOString()+'\nSettings: '+JSON.stringify(it.settings||{})+'\nReference: '+(it.reference||'none')});
      markItem(it.id,{saved:true});toast('Saved to your Library (with prompt, model, date, and settings).');});
    mk('✏️ Edit',()=>{showTab('edit');editOriginal=it.url;$i('imEditPrompt').value=it.prompt;
      $i('imEditStatus').textContent='This image is ready to edit. Choose an option, then tap AI Edit or Local Edit.';});
    mk('↻ Regenerate',()=>generate(it.prompt));
    mk('🔀 Variations',()=>{showTab('variations');$i('imPrompt').value=it.prompt;$i('imCount').value='4';generate(it.prompt);});
    mk(it.fav?'⭐ Favorite':'☆ Favorite',()=>{markItem(it.id,{fav:!it.fav});renderActions();renderList();});
    mk('⛶ Full Screen',()=>{const img=$i('imResult').querySelector('img');
      if(img&&img.requestFullscreen)img.requestFullscreen().catch(()=>window.openZoom(it.url));else window.openZoom(it.url);});
    mk('🔍 Zoom',()=>window.openZoom(it.url));
    mk('💬 Use in Chat',()=>useImageInChat(it.url,it.prompt));
  }
  async function generate(basePrompt){
    const p=(basePrompt||$i('imPrompt').value).trim();
    if(!p){toast('Please describe the image first.');return;}
    const count=Number($i('imCount').value)||1;
    const seedBase=$i('imSeedLock').checked?(Number($i('imSeed').value)||1):Math.floor(Math.random()*999999);
    if(!$i('imSeedLock').checked)$i('imSeed').value=seedBase;
    const full=buildPrompt(p);
    aborter=new AbortController();
    setBusyUI(true,'⏳ Creating your image...');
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
          const cap=document.createElement('figcaption');cap.textContent='Variation '+(n+1)+' — click to view larger';
          fig.appendChild(im);fig.appendChild(cap);$i('imGrid').appendChild(fig);
          if(n===0)showResult(item,objUrl);
        }
      }
      setBusyUI(false,'✅ '+done+' image(s) ready.');
    }catch(e){
      const cancelled=aborter&&aborter.signal.aborted;
      setBusyUI(false,'');
      $i('imStatus').innerHTML='';
      const span=document.createElement('span');
      span.textContent=cancelled?'⏹ Generation cancelled.':
        '❌ The image could not be created. Wajah: '+(e.name==='AbortError'?'it took longer than 90 seconds (timeout)':e.message)+'. Please check your connection.';
      $i('imStatus').appendChild(span);
      if(!cancelled)p3btn($i('imStatus'),'↻ Retry',()=>generate(p));
    }finally{aborter=null;}
  }
  $i('imGen').onclick=()=>generate();
  $i('imCancel').onclick=()=>{if(aborter)aborter.abort();};
  $i('imCopyPrompt').onclick=async()=>{await navigator.clipboard.writeText($i('imPrompt').value).catch(()=>{});toast('Prompt copied.');};
  $i('imEnhance').onclick=async()=>{const p=$i('imPrompt').value.trim();if(!p){toast('Please enter a prompt first.');return;}
    $i('imEnhance').textContent='⏳ Improving...';
    try{const out=await aiText('Improve this image generation prompt. Reply with only the improved English prompt, detailed, no explanation:\n'+p);
      if(out)$i('imPrompt').value=out;}catch{toast('The prompt could not be improved. Check your connection.');}
    $i('imEnhance').textContent='✨ Improve Prompt (AI)';};

  /* Edit tab */
  $i('imEditFile').onchange=e=>{const f=e.target.files[0];if(!f)return;
    const r=new FileReader();r.onload=()=>{editOriginal=String(r.result);editResult='';
      $i('imResult').innerHTML='<img src="'+editOriginal+'" alt="Original">';
      $i('imEditStatus').textContent='Original photo attached: '+f.name+' — it will be kept safe; edits are made on a new copy.';};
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
    $i('imEditStatus').textContent='✅ Edit ready. Your original photo is unchanged. Use the slider below to compare before and after.';
  }
  $i('imEditAI').onclick=async()=>{
    if(!editOriginal){toast('Upload a photo first, or tap Edit on an image in History.');return;}
    const opt=$i('imEditOpt').value,extra=$i('imEditPrompt').value.trim();
    const p=opt+(extra?': '+extra:'');
    $i('imEditStatus').textContent='⏳ Editing your original photo — your face will stay the same...';
    try{
      const refSmall=await downscaleImage(editOriginal,1024);
      const res=await fetch('/api/image',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt:p,reference:refSmall})});
      const data=await res.json().catch(()=>({}));
      if(!res.ok||!data.image) throw new Error(data.error||'The edit failed.');
      const small=await downscaleImage(data.image,1024);
      const item={id:uid(),url:small,prompt:p,model:data.model||'gemini-2.5-flash-image',date:Date.now(),kind:'edited',settings:{edit:opt},reference:'uploaded photo'};
      const list=images();list.unshift(item);saveImages(list);current=item;
      showResult(item);showCompare(editOriginal,small);renderList();
      $i('imEditStatus').textContent='✅ Edit ready — this is your original photo with only the requested change. Compare before and after below.';
    }catch(e){
      $i('imEditStatus').textContent='❌ '+e.message+' No unrelated image was substituted.';
    }
  };
  $i('imEditLocal').onclick=()=>{
    if(!editOriginal){toast('Please upload a photo first.');return;}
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
    img.onerror=()=>toast('The photo could not be loaded. Please upload it again.');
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
    box.innerHTML=list.length?'':'<p class="note">No images found. Create your first image in the Create tab.</p>';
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
        markItem(i.id,{saved:true});toast('Saved to your Library.');});
      p3btn(row,'↻ Regenerate',()=>{showTab('create');$i('imPrompt').value=i.prompt;generate(i.prompt);});
      p3btn(row,'✏️ Edit',()=>{showTab('edit');editOriginal=i.url;$i('imEditPrompt').value=i.prompt;
        $i('imResult').innerHTML='<img src="'+i.url+'" alt="Original">';});
      p3btn(row,'🔀 Variation',()=>{showTab('variations');$i('imPrompt').value=i.prompt;$i('imCount').value='4';generate(i.prompt);});
      p3btn(row,'🗑',async()=>{if(await askConfirm('Delete this image?')){saveImages(images().filter(x=>x.id!==i.id));renderList();}});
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
  <p class="note">Blue bars = messages · Green bars = images (last 7 days, this browser's data)</p>`;
}
async function pageAdmin(){
  panel.classList.remove('hidden');document.querySelector('.chat-wrap').classList.add('hidden');document.querySelector('.composer-area').style.display='none';document.querySelector('.chat-wrap').style.display='none';const _tb=$('chatToolbar');if(_tb)_tb.classList.add('hidden');closeSidebar();
  const token=sessionStorage.getItem('muz_admin_token')||'';
  panel.innerHTML=head('🔐 Admin Dashboard','For the website owner only. Regular users cannot access this area.')+
    `<div class="pcard" id="adminBody"><p class="note">Checking...</p></div>`;
  const body=$('adminBody');
  const showLogin=(msg)=>{
    body.innerHTML=`<h3 class="ph3">Owner Login</h3>
      <p class="note">Enter the admin password. It is verified on the server and is not saved in this browser. Login lasts for this tab/session only (1 hour).</p>
      ${msg?`<p class="note" style="color:#e11d48;font-weight:700">${esc(msg)}</p>`:''}
      <label>Admin Password</label>
      <input type="password" id="adminPass" class="pinput" autocomplete="current-password" placeholder="Owner password">
      <button class="pbtn primary big" id="adminLogin">🔐 Log In</button>
      <p class="note">Role-based access: only the <strong>owner</strong> role can access the dashboard. Regular users have no access to admin functions.</p>`;
    const go=async()=>{
      const pw=$('adminPass').value;
      if(!pw){toast('Please enter the password.');return;}
      $('adminLogin').textContent='⏳ Checking...';
      try{
        const res=await fetch('/api/admin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:pw})});
        const data=await res.json().catch(()=>({}));
        if(!res.ok||!data.token){showLogin(data.error||'Login failed.');return;}
        sessionStorage.setItem('muz_admin_token',data.token);
        showDashboard(data);
      }catch(e){showLogin('Cannot reach the server hua: '+e.message);}
    };
    $('adminLogin').onclick=go;
    $('adminPass').addEventListener('keydown',e=>{if(e.key==='Enter')go();});
    $('adminPass').focus();
  };
  const showDashboard=(server)=>{ensureAdminMenu();
    const s=adminStats();
    const card=(icon,label,value,sub)=>`<div class="admin-card"><div class="admin-card-icon">${icon}</div><strong>${value}</strong><span>${label}</span>${sub?`<small>${sub}</small>`:''}</div>`;
    body.innerHTML=`
      <div class="row wrap"><span class="note">✅ Signed in as owner · Model: <strong>${esc(server.model||'')}</strong> · Mode: <strong>${esc(server.mode||'')}</strong> · Server time: ${esc(server.serverTime||'')}</span>
      <button class="pbtn small" id="adminLogout">Logout</button>
      <button class="pbtn small" id="adminRefresh">↻ Refresh</button></div>
      <p class="note" style="font-weight:700">⚠️ Please note: this is <u>this browser's data</u>. Data for all users will be available once accounts and a database are connected — currently each user's data stays in their own browser, not on the server.</p>
      <h3 class="ph3">📊 Overview / Analytics</h3>
      <div class="admin-grid">
        ${card('👥','Registered Users (this browser)',s.registered,s.registered?'Local profile created':'No local profile created')}
        ${card('🟢','Active Users (this browser)',s.active,'Used today / this week')}
        ${card('💬','Total Conversations',chats.length,s.allMsgs+' messages in total')}
        ${card('📅','Usage Today',s.daily.messages+' messages',s.daily.images+' images · '+s.daily.voice+' voice')}
        ${card('🗓️','Usage This Month',s.monthly.messages+' messages',s.monthly.images+' images · '+s.monthly.voice+' voice')}
        ${card('🤖','AI API Usage',(s.total.apiCalls||0)+' calls','Chat requests (is browser se)')}
        ${card('🪙','Token Consumption (estimate)',(s.total.tokens||0).toLocaleString(),'Estimated as characters ÷ 4; not actual billing')}
        ${card('🖼️','Image Generation',(s.total.images||0)+' created',s.images.length+' saved in history')}
        ${card('🎙️','Voice Usage',(s.total.voice||0)+' times','Microphone / voice calls started')}
        ${card('📚','Library Files',s.library.length,s.projects.length+' projects · '+s.assistants.length+' assistants')}
      </div>
      <h3 class="ph3">📈 Last 7 Days</h3>
      ${adminBars(s.last7)}
      <h3 class="ph3">👤 User Management (local profile)</h3>
      <div class="plist"><div class="prow"><div class="grow">
        <strong>${esc(s.settings.name||'No name provided')} ${s.suspended?'⛔ Suspended':'✅ Active'}</strong>
        <small>${esc(s.settings.email||'No email provided')} · Role: user (local) · ${chats.length} chats — chat content is NOT visible to the admin</small></div>
        <button class="pbtn small" id="adminSuspend">${s.suspended?'▶️ Unsuspend':'⛔ Suspend'}</button>
        <button class="pbtn small" id="adminDeleteUser">🗑 Account/Data Delete</button>
      </div></div>
      <p class="note">Once accounts and a database are connected, all registered users will appear here and suspension/deletion will be handled on the server. For now, this only affects this browser's local profile.</p>
      <h3 class="ph3">💳 Subscription Management</h3>
      <p class="note">MUZAMMIL AI is currently <strong>completely free</strong> — no payment or subscription system is connected, so no plans, prices, or billing are shown here (nothing is faked). Plans will be managed here once a payment gateway is connected.</p>
      <h3 class="ph3">📝 Feedback & Error Reports (${s.feedback.length})</h3>
      <div class="plist" id="adminFeedback">${s.feedback.length?s.feedback.map(f=>`
        <div class="prow"><div class="grow"><strong>${f.type==='error'?'🐞 Error':'💬 Feedback'}${f.auto?' (auto)':''}</strong>
        <small>${esc(f.text||'')} · ${new Date(f.date).toLocaleString()}</small></div>
        <button class="pbtn small" data-fbdel="${esc(f.id)}">🗑</button></div>`).join(''):
        '<p class="note">No feedback or error reports yet. Users can send feedback from Settings (saved in this browser).</p>'}</div>
      ${s.feedback.length?'<button class="pbtn small" id="adminFbClear">Clear All Reports</button>':''}
      <h3 class="ph3">🔒 Privacy (clear and transparent)</h3>
      <p class="note">• User chats are <strong>private</strong> — chat content never appears in the admin dashboard, and the owner cannot read it.<br>
      • Only counts are shown: how many chats, messages, and images — never the words.<br>
      • There is no hidden way to view chat content. Any such access would first require clear disclosure to the user, their consent, and a lawful basis.<br>
      • Users can turn off anonymous usage statistics themselves in Settings (consent toggle). When off, counters stop too.<br>
      • The admin password lives in server environment variables, not in code or the browser. Tokens expire after 1 hour.</p>
      <h3 class="ph3">🛡️ Role-Based Access Control</h3>
      <p class="note">Roles: <strong>owner</strong> (this dashboard, via the server password) and <strong>user</strong> (chat and tools only). The admin API does not respond to the user role — without a valid password or token, the server returns 401.</p>`;
    $('adminLogout').onclick=()=>{removeAdminMenu();sessionStorage.removeItem('muz_admin_token');showLogin('You have been logged out.');};
    $('adminRefresh').onclick=()=>pageAdmin();
    $('adminSuspend').onclick=async()=>{
      if(s.suspended){localStorage.removeItem('muz_suspended');toast('Account unsuspended. Chat is available again.');}
      else if(await askConfirm('Suspend the local account in this browser? Chat will be disabled.')){localStorage.setItem('muz_suspended','1');toast('Account suspended.');}
      pageAdmin();
    };
    $('adminDeleteUser').onclick=async()=>{
      if(!(await askConfirm('Permanently delete all MUZAMMIL AI data in this browser (chats, library, settings, and usage)?')))return;
      Object.keys(localStorage).filter(k=>k.startsWith('muz_')||k===STORE_KEY).forEach(k=>localStorage.removeItem(k));
      sessionStorage.removeItem('muz_admin_token');
      chats=[];activeId=null;renderHistory();renderMessages();
      toast('Local account and data deleted.');
      openPage('home');
    };
    body.querySelectorAll('[data-fbdel]').forEach(b=>b.onclick=()=>{
      store.set('muz_feedback',store.get('muz_feedback',[]).filter(f=>f.id!==b.dataset.fbdel));pageAdmin();
    });
    const clr=$('adminFbClear');
    if(clr)clr.onclick=async()=>{if(await askConfirm('Clear all feedback and error reports?')){store.set('muz_feedback',[]);pageAdmin();}};
  };
  if(!token){showLogin('');return;}
  try{
    const res=await fetch('/api/admin',{headers:{Authorization:'Bearer '+token}});
    const data=await res.json().catch(()=>({}));
    if(!res.ok){sessionStorage.removeItem('muz_admin_token');showLogin(data.error||'Your session has expired. Please log in again.');return;}
    showDashboard(data);
  }catch(e){showLogin('Cannot reach the server hua: '+e.message);}
}
/* #admin hash se seedha admin page */
function ensureAdminMenu(){if(document.getElementById('adminSideBtn'))return;const nav=document.querySelector('.side-menu');if(!nav)return;const b=document.createElement('button');b.type='button';b.id='adminSideBtn';b.textContent='🔐 Admin Dashboard';b.onclick=()=>{location.hash='admin';openPage('admin');};nav.appendChild(b);}
function removeAdminMenu(){const b=document.getElementById('adminSideBtn');if(b)b.remove();}
async function verifyAdminMenu(){const token=sessionStorage.getItem('muz_admin_token');if(!token){removeAdminMenu();return;}try{const r=await fetch('/api/admin',{headers:{Authorization:'Bearer '+token}});if(r.ok)ensureAdminMenu();else{sessionStorage.removeItem('muz_admin_token');removeAdminMenu();}}catch{removeAdminMenu();}}
function checkAdminHash(){if(location.hash==='#admin'){openPage('admin');}}
window.addEventListener('hashchange',checkAdminHash);
setTimeout(checkAdminHash,50);verifyAdminMenu();

/* Settings mein: Admin button + Feedback form + Privacy consent */
const _pageSettingsAdmin=pageSettings;
pageSettings=function(){_pageSettingsAdmin();
  const consent=localStorage.getItem('muz_privacy_consent')!=='0';
  const bar=p3card(`<h3 class="ph3">🔐 Owner / Feedback / Privacy</h3>
    <label>Send Feedback or an Error Report</label>
    <select id="fbType" class="pinput"><option value="feedback">💬 Feedback</option><option value="error">🐞 Error / Issue</option></select>
    <textarea id="fbText" rows="2" placeholder="Write your feedback... (chat content is never sent automatically)"></textarea>
    <button class="pbtn" id="fbSend">📩 Save Feedback</button>
    <p class="note">Please note: there is no server or database yet, so feedback is saved in this browser and shown to the owner in this browser's Admin Dashboard.</p>
    <label class="check"><input type="checkbox" id="privacyConsent" ${consent?'checked':''}> Allow anonymous usage statistics (counts only — numbers of chats, messages, and images, never the words)</label>
    <p class="note">Your chats are private. The owner/admin cannot view your chat content. Turning this toggle off also stops the counters.</p>`);
  panel.appendChild(bar);
  $('fbSend').onclick=()=>{
    const text=$('fbText').value.trim();
    if(!text){toast('Please write your feedback first.');return;}
    const list=store.get('muz_feedback',[]);
    list.unshift({id:uid(),type:$('fbType').value,text:text.slice(0,1000),date:Date.now()});
    store.set('muz_feedback',list.slice(0,100));
    $('fbText').value='';toast('Thank you! Your feedback has been saved.');
  };
  $('privacyConsent').onchange=e=>{
    localStorage.setItem('muz_privacy_consent',e.target.checked?'1':'0');
    toast(e.target.checked?'Usage statistics are on (counts only).':'Usage statistics are off. No counts will be saved.');
  };
};

/* accent restore */
try{const st=store.get('muz_settings',{});if(st.accent)document.documentElement.style.setProperty('--accent',st.accent);}catch{}
})();

