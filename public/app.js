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
function persistChatsLocal() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(chats.filter(c=>!c.temp).slice(0, 100))); } catch { /* storage full */ }
}
function saveChats() {
  if (window.__muzCloudSave) window.__muzCloudSave();
  persistChatsLocal();
}
function activeChat() { return chats.find((c) => c.id === activeId) || null; }

/* ---------- Google login + cloud chat sync (Supabase) ----------
   Guest mode stays fully working: without sign-in everything is local only.
   The publishable key below is public by design; row-level security in the
   database limits every signed-in user to their own chats. */
(function cloudSync(){
  const SUPABASE_URL = 'https://mxrgnbejqsapeifurbbz.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_7Q9nY3kBRpasn8fgPyxLtw_BiS4KyvB';
  const TOMB_KEY = 'muz_cloud_deleted';
  let sb = null, user = null, state = 'loading', lastSync = 0, lastError = '';
  let syncPromise = null, syncedFor = null, flushTimer = null;
  const baseline = new Map(); /* chat id -> hash at last load/sync */
  const dirty = new Set();    /* chat ids waiting to be uploaded */

  function chatHash(c){
    const s = JSON.stringify([c.title || '', c.messages || []]);
    let h1 = 5381, h2 = 2166136261;
    for (let i = 0; i < s.length; i++){
      const code = s.charCodeAt(i);
      h1 = ((h1 << 5) + h1 + code) >>> 0;
      h2 = Math.imul(h2 ^ code, 16777619) >>> 0;
    }
    return s.length + ':' + h1.toString(36) + ':' + h2.toString(36);
  }
  function resetBaseline(){ baseline.clear(); chats.forEach(c => { if (!c.temp) baseline.set(c.id, chatHash(c)); }); }
  function tombstones(){ try { return JSON.parse(localStorage.getItem(TOMB_KEY) || '{}') || {}; } catch { return {}; } }
  function saveTombstones(t){ try { localStorage.setItem(TOMB_KEY, JSON.stringify(t)); } catch {} }
  function notify(){
    if (window.__muzAccountRefresh && document.getElementById('accStatus')) window.__muzAccountRefresh();
  }
  function setState(s, err){ state = s; if (err !== undefined) lastError = err; notify(); }

  /* Called by saveChats(): stamp changed chats, remember deletions. */
  window.__muzCloudSave = function(){
    const seen = new Set();
    for (const c of chats){
      if (c.temp) continue;
      seen.add(c.id);
      const h = chatHash(c);
      if (baseline.get(c.id) !== h){
        baseline.set(c.id, h);
        c.updatedAt = Date.now();
        if (c.messages && c.messages.length) dirty.add(c.id);
      }
    }
    const t = tombstones(); let tChanged = false;
    for (const id of [...baseline.keys()]){
      if (!seen.has(id)){ baseline.delete(id); dirty.delete(id); t[id] = Date.now(); tChanged = true; }
    }
    if (tChanged) saveTombstones(t);
    if (user && (dirty.size || tChanged)) scheduleFlush();
  };
  resetBaseline();

  function cloudRow(c){
    let messages = c.messages || [];
    let row = { id: c.id, user_id: user.id, title: (c.title || 'New Chat').slice(0, 200),
      messages, updated_at: new Date(c.updatedAt || c.createdAt || Date.now()).toISOString() };
    if (JSON.stringify(row).length > 1000000){
      /* Very large chats (usually inline images): sync the text, skip image data. */
      row = { ...row, messages: messages.map(m => { const copy = { ...m }; delete copy.image; return copy; }) };
    }
    return row;
  }
  async function upsertChats(list){
    const rows = list.filter(c => !c.temp && c.messages && c.messages.length).map(cloudRow);
    for (let i = 0; i < rows.length; i += 20){
      const { error } = await sb.from('chats').upsert(rows.slice(i, i + 20), { onConflict: 'id' });
      if (error) throw error;
    }
  }
  async function deleteRows(ids){
    for (let i = 0; i < ids.length; i += 50){
      const { error } = await sb.from('chats').delete().in('id', ids.slice(i, i + 50));
      if (error) throw error;
    }
  }
  function scheduleFlush(){
    clearTimeout(flushTimer);
    flushTimer = setTimeout(() => { flush().catch(() => {}); }, 1200);
  }
  async function flush(){
    if (!sb || !user) return;
    const t = tombstones(); const delIds = Object.keys(t);
    const upIds = [...dirty];
    if (!delIds.length && !upIds.length) return;
    setState('syncing', '');
    try {
      if (delIds.length){ await deleteRows(delIds); const t2 = tombstones(); delIds.forEach(id => delete t2[id]); saveTombstones(t2); }
      if (upIds.length){
        await upsertChats(chats.filter(c => upIds.includes(c.id)));
        upIds.forEach(id => dirty.delete(id));
      }
      lastSync = Date.now(); setState('synced', '');
    } catch (e){
      setState('error', 'Cloud sync failed. Your chats are safe in this browser and will retry. (' + (e.message || e) + ')');
      throw e;
    }
  }

  async function syncNow(){
    if (!sb || !user) return;
    if (syncPromise) return syncPromise;
    syncPromise = (async () => {
      setState('syncing', '');
      try {
        const { data, error } = await sb.from('chats')
          .select('id,title,messages,updated_at')
          .order('updated_at', { ascending: false }).limit(100);
        if (error) throw error;
        const t = tombstones();
        const deadIds = (data || []).filter(r => t[r.id]).map(r => r.id);
        if (deadIds.length){
          await deleteRows(deadIds);
          const t2 = tombstones(); deadIds.forEach(id => delete t2[id]); saveTombstones(t2);
        }
        const localById = new Map(chats.filter(c => !c.temp).map(c => [c.id, c]));
        const merged = new Map();
        const toPush = [];
        for (const row of (data || [])){
          if (t[row.id]) continue;
          const cloudMs = Date.parse(row.updated_at) || 0;
          const local = localById.get(row.id);
          const cloudChat = { ...(local || {}), id: row.id, title: row.title || 'New Chat',
            messages: Array.isArray(row.messages) ? row.messages : [],
            createdAt: (local && local.createdAt) || cloudMs, updatedAt: cloudMs };
          delete cloudChat.temp;
          if (!local){
            if (cloudChat.messages.length) merged.set(row.id, cloudChat);
          } else if (cloudMs >= (local.updatedAt || local.createdAt || 0)){
            merged.set(row.id, cloudChat); /* cloud is newer (or equal): cloud wins */
          } else {
            merged.set(row.id, local); toPush.push(local); /* local is newer */
          }
          localById.delete(row.id);
        }
        for (const local of localById.values()){
          merged.set(local.id, local);
          if (local.messages && local.messages.length) toPush.push(local);
        }
        chats = [...merged.values()]
          .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
          .slice(0, 100);
        if (activeId && !chats.some(c => c.id === activeId)) activeId = null;
        persistChatsLocal();
        resetBaseline();
        dirty.clear();
        renderHistory(); renderMessages();
        if (toPush.length) await upsertChats(toPush);
        lastSync = Date.now(); setState('synced', '');
      } catch (e){
        setState('error', 'Cloud sync failed. Your chats are safe in this browser. Please try Sync Now again. (' + (e.message || e) + ')');
        throw e;
      } finally { syncPromise = null; }
    })();
    return syncPromise;
  }

  window.__muzCloud = {
    get user(){ return user; },
    get state(){ return state; },
    get lastSync(){ return lastSync; },
    get lastError(){ return lastError; },
    get available(){ return !!sb; },
    async signIn(){
      if (!sb){ toast('Google sign-in could not load. Please check your internet and reload.'); return; }
      setState('redirecting', '');
      const { error } = await sb.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: location.origin + location.pathname },
      });
      if (error){ setState('error', 'Google sign-in failed: ' + error.message); toast('Google sign-in failed. Please try again.'); }
    },
    async signOut(){
      if (!sb) return;
      try { await flush(); } catch { /* unsynced chats stay in this browser */ }
      const { error } = await sb.auth.signOut();
      if (error){ toast('Sign out failed: ' + error.message); return; }
      user = null; syncedFor = null; setState('guest', '');
      toast('You have been signed out. Your chats remain in this browser.');
    },
    syncNow(){ return syncNow().catch(() => {}); },
    /* Global counts only (kind + optional user id, never chat words).
       Anonymous inserts are allowed by the usage_stats insert policy. */
    recordUsage(kind){
      if (!sb || (kind !== 'chat' && kind !== 'image')) return;
      try {
        const row = { kind, user_id: user ? user.id : null };
        Promise.resolve(sb.from('usage_stats').insert(row)).then(() => {}, () => {});
      } catch { /* counting must never break chat/images */ }
    },
    /* Platform-wide totals for the owner Admin Dashboard (password-gated).
       Returns null when not Google-signed-in. */
    async ownerStats(){
      if (!sb || !user) return null;
      const { data, error } = await sb.rpc('owner_stats');
      if (error) throw error;
      return data;
    },
    async deleteCloudChats(){
      if (!sb || !user) return;
      const { error } = await sb.from('chats').delete().eq('user_id', user.id);
      if (error) throw error;
      dirty.clear(); saveTombstones({});
      await sb.auth.signOut();
      user = null; syncedFor = null; setState('guest', '');
    },
  };

  try {
    if (window.supabase && window.supabase.createClient){
      sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true },
      });
    }
  } catch { sb = null; }
  if (!sb){ setState('unavailable', 'Google sign-in could not load. You can still chat as a guest.'); return; }

  sb.auth.onAuthStateChange((event, session) => {
    user = (session && session.user) || null;
    if (user){
      /* Return to the premium feature the guest originally selected. */
      try{
        const pending=sessionStorage.getItem('muz_pending_page');
        if(pending){sessionStorage.removeItem('muz_pending_page');
          setTimeout(()=>{if(window.__muzOpenPage)window.__muzOpenPage(pending);},0);}
      }catch{}
      if (syncedFor !== user.id){
        syncedFor = user.id;
        setState('syncing', '');
        syncNow().then(() => toast('Signed in. Your chats are synced.')).catch(() => {});
      } else notify();
    } else {
      syncedFor = null;
      if (state !== 'redirecting') setState('guest', '');
    }
  });
  window.addEventListener('online', () => { if (user) scheduleFlush(); });
})();

/* ---------- Guest gating ----------
   Basic chat is free for guests. Premium features (image create/edit,
   Projects, permanent Library saves, saved custom assistants) require a
   real Google sign-in. The selected feature page is kept in sessionStorage
   so the user returns to it right after signing in. */
function muzSignedIn(){return !!(window.__muzCloud&&window.__muzCloud.user);}
function showSignInPopup(){
  if(document.getElementById('signInPopup'))return;
  const ov=document.createElement('div');
  ov.id='signInPopup';ov.className='modal app-modal';
  ov.setAttribute('role','dialog');ov.setAttribute('aria-modal','true');
  ov.innerHTML='<div class="modal-box signin-box">'
    +'<p class="signin-urdu" dir="rtl" lang="ur">یہ فیچر استعمال کرنے کے لیے آپ کو اپنے Google اکاؤنٹ سے سائن اپ کرنا ہوگا۔ براہِ کرم پہلے اپنا اکاؤنٹ بنائیں یا لاگ اِن کریں۔</p>'
    +'<p class="signin-english">Sign up with your Google account to use this feature.</p>'
    +'<div class="signin-btns">'
    +'<button type="button" class="pbtn primary" id="signInGoogle">Continue with Google</button>'
    +'<button type="button" class="pbtn" id="signInLogin">Log In</button>'
    +'<button type="button" class="pbtn" id="signInCancel">Cancel</button>'
    +'</div></div>';
  document.body.appendChild(ov);
  const close=()=>ov.remove();
  const go=()=>{close();if(window.__muzCloud)window.__muzCloud.signIn();};
  ov.querySelector('#signInGoogle').onclick=go;
  ov.querySelector('#signInLogin').onclick=go;
  const cancel=()=>{try{sessionStorage.removeItem('muz_pending_page');}catch{}close();};
  ov.querySelector('#signInCancel').onclick=cancel;
  ov.addEventListener('click',e=>{if(e.target===ov)cancel();});
}
function requireSignIn(featurePage){
  if(muzSignedIn())return true;
  if(window.__muzCloud&&window.__muzCloud.state==='loading'){
    toast('Checking sign-in status... please try again in a moment.');
    return false;
  }
  try{sessionStorage.setItem('muz_pending_page',featurePage||'account');}catch{}
  showSignInPopup();
  return false;
}
window.__muzRequireSignIn=requireSignIn;
window.__muzSignedIn=muzSignedIn;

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
    if((type==='chat'||type==='image')&&window.__muzCloud)window.__muzCloud.recordUsage(type);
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
function openSidebar() { els.sidebar.classList.add('open'); els.overlay.classList.add('show'); }
$('menuBtn').addEventListener('click', openSidebar);
els.overlay.addEventListener('click', closeSidebar);
const _hb=$('historyBtn'); if(_hb)_hb.addEventListener('click',()=>{ const l=$('historyLabel'); if(l)l.scrollIntoView({behavior:'smooth',block:'start'}); els.history.classList.add('history-flash'); setTimeout(()=>els.history.classList.remove('history-flash'),1200); });
// Mobile swipe: right from left edge opens menu, left swipe closes it.
(function(){ let sx=0,sy=0,st=0,tracking=false;
  document.addEventListener('touchstart',(e)=>{ if(e.touches.length!==1){tracking=false;return;} const t=e.touches[0]; const open=els.sidebar.classList.contains('open');
    if(!open && t.clientX>28){tracking=false;return;}
    if(e.target.closest && e.target.closest('textarea,input,select,canvas,.modal')){tracking=false;return;}
    sx=t.clientX; sy=t.clientY; st=Date.now(); tracking=true; },{passive:true});
  document.addEventListener('touchend',(e)=>{ if(!tracking)return; tracking=false; const t=e.changedTouches[0]; const dx=t.clientX-sx, dy=Math.abs(t.clientY-sy);
    if(Date.now()-st>700||dy>60)return;
    if(!els.sidebar.classList.contains('open') && dx>60) openSidebar();
    else if(els.sidebar.classList.contains('open') && dx<-60) closeSidebar(); },{passive:true});
})();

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
      mkB('⬇ HD Download', () => { const a=document.createElement('a'); a.href=msg.image; a.download='muzammil-ai-image.jpg'; a.click(); });
      mkB('💾 Library', (b) => { if(window.addToLibrary&&window.addToLibrary({name:'Chat image '+(msg.prompt||'').slice(0,40),type:'image',dataUrl:msg.image,url:msg.image})) b.textContent='💾 Saved ✓'; });
      mkB('✏️ Edit', () => { attachedImage = msg.image; els.preview.innerHTML='<img alt="Photo" src="'+msg.image+'">'; els.preview.classList.remove('hidden'); els.input.placeholder='Message MUZAMMIL AI'; els.input.focus(); });
      mkB('🔀 Variations', () => { attachedImage = msg.image; els.input.value='Create another version of this image in a slightly different style'; sendMessage(); });
      mkB('↻ Regenerate', () => { els.input.value='Create an image: '+(msg.prompt||''); sendMessage(); });
      mkB('👁 Preview', () => { const z=$('zoomImg'); if(z){z.src=msg.image; $('zoomModal').classList.remove('hidden');} });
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
      const readId = readAloudId(idx, content);
      const readBtn = mk('🔊 Read Aloud', () => toggleReadAloud(readId, content, readBtn, pauseBtn));
      readBtn.classList.add('read-aloud-btn');
      readBtn.setAttribute('aria-label', 'Read this reply aloud');
      const pauseBtn = mk('⏸ Pause', () => toggleReadAloudPause(readId, readBtn, pauseBtn));
      pauseBtn.classList.add('read-aloud-pause', 'hidden');
      pauseBtn.setAttribute('aria-label', 'Pause or resume reading');
      syncReadAloudButtons(readId, readBtn, pauseBtn);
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
      if (window.__muzOpenPage) window.__muzOpenPage('home');
      renderHistory(); renderMessages(); closeSidebar();
    });
    els.history.appendChild(btn);
  }
}
els.search.addEventListener('input', renderHistory);

// ---------- chat actions ----------
function newChat() {
  activeId = null;
  attachedImage = ''; attachedPdf = '';
  if (els.preview) { els.preview.innerHTML = ''; els.preview.classList.add('hidden'); }
  els.input.value = '';
  els.input.placeholder = 'Message MUZAMMIL AI';
  els.input.dispatchEvent(new Event('input', { bubbles: true }));
  if (window.__muzOpenPage) window.__muzOpenPage('home');
  renderHistory(); renderMessages(); closeSidebar();
  els.input.focus();
}
window.__muzNewChat = newChat;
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
/* Automatic language/script detection: Urdu script, Roman Urdu, Hindi, English. */
function detectTextLang(text) {
  const t = String(text || '');
  if (/[\u0900-\u097F]/.test(t)) return 'hi-IN';
  if (/[\u0600-\u06FF]/.test(t)) return 'ur-PK';
  const words = t.toLowerCase().replace(/[^a-z\s'-]/g, ' ').split(/\s+/).filter(Boolean);
  const romanUrdu = new Set('mujhe mera meri main mein hum aap tum hai hain kar karo karna chahiye nahi kya kyun kaise kahan batao btao samjhao likho banao banana banani bhai yaar assalam alaikum walaikum shukriya tasveer acha theek bilkul zaroor raha rahi gaya gayi hoga hogi sakta sakti chahta chahti'.split(' '));
  const english = new Set('the and or what why how where who is are was were do does can could should would will please thanks thank hello welcome help explain write make create tell give show'.split(' '));
  let u = 0, e = 0;
  for (const w of words) { if (romanUrdu.has(w)) u++; if (english.has(w)) e++; }
  if (/\b(assalam|alaikum|mujhe|chahiye|banani|banao|karo|batao|samjhao|shukriya)\b/i.test(t)) u += 2;
  if (u >= 2 && u >= e) return 'ur-PK'; // Roman Urdu: speak/listen with Urdu voice, reply stays Roman Urdu
  if (u === 1 && e === 0 && words.length <= 4) return 'ur-PK';
  return 'en-US';
}
function cleanSpeechText(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/[*#`_>|~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function makeUtterance(text, lang) {
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang || detectTextLang(text);
  try { localStorage.setItem('voice_lang', u.lang); } catch {}
  const voices = speechSynthesis.getVoices ? speechSynthesis.getVoices() : [];
  const prefix = u.lang.slice(0, 2).toLowerCase();
  const v = voices.find(x => x.lang && x.lang.toLowerCase() === u.lang.toLowerCase())
    || voices.find(x => x.lang && x.lang.toLowerCase().startsWith(prefix))
    || (prefix === 'ur' ? voices.find(x => x.lang && x.lang.toLowerCase().startsWith('hi')) : null);
  if (v) u.voice = v;
  u.rate = Number(localStorage.getItem('muz_voice_rate')) || 0.95;
  u.pitch = Number(localStorage.getItem('muz_voice_pitch')) || 1;
  return u;
}
function speakText(text, onend) {
  if (!window.speechSynthesis) { if (onend) onend(); return; }
  const clean = cleanSpeechText(text);
  if (!clean) { if (onend) onend(); return; }
  const u = makeUtterance(clean);
  if (onend) u.onend = onend;
  speechSynthesis.speak(u);
}

/* ---------- Read Aloud (🔊) under every AI reply ---------- */
let readAloudState = null; // {id, session, paused, mainBtn, pauseBtn}
let readAloudSession = 0;
function readAloudId(idx, content) {
  let h = 0; const s = String(content || '');
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return (typeof activeId !== 'undefined' && activeId ? activeId : 'chat') + ':' + idx + ':' + h;
}
function syncReadAloudButtons(id, mainBtn, pauseBtn) {
  const active = readAloudState && readAloudState.id === id;
  if (active) { readAloudState.mainBtn = mainBtn; readAloudState.pauseBtn = pauseBtn; }
  mainBtn.textContent = active ? '⏹ Stop' : '🔊 Read Aloud';
  mainBtn.classList.toggle('speaking', !!active);
  mainBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
  pauseBtn.classList.toggle('hidden', !active);
  pauseBtn.textContent = active && readAloudState.paused ? '▶ Resume' : '⏸ Pause';
}
function resetReadAloudButtons() {
  if (!readAloudState) return;
  const { mainBtn, pauseBtn } = readAloudState;
  readAloudState = null;
  if (mainBtn) { mainBtn.textContent = '🔊 Read Aloud'; mainBtn.classList.remove('speaking'); mainBtn.setAttribute('aria-pressed', 'false'); }
  if (pauseBtn) { pauseBtn.textContent = '⏸ Pause'; pauseBtn.classList.add('hidden'); }
}
function stopReadAloud() {
  readAloudSession++;
  resetReadAloudButtons();
  if (window.speechSynthesis) speechSynthesis.cancel();
}
function speechChunks(text) {
  const parts = text.match(/[^.!?؟۔\n]+[.!?؟۔]?/g) || [text];
  const chunks = [];
  for (let part of parts) {
    part = part.trim();
    while (part.length > 220) {
      let cut = part.lastIndexOf(' ', 220);
      if (cut < 80) cut = 220;
      chunks.push(part.slice(0, cut).trim());
      part = part.slice(cut).trim();
    }
    if (part) chunks.push(part);
  }
  return chunks.filter(Boolean);
}
function toggleReadAloud(id, content, mainBtn, pauseBtn) {
  if (readAloudState && readAloudState.id === id) { stopReadAloud(); return; }
  if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') {
    toast('Read aloud is not supported in this browser. Please use Chrome or Edge.');
    return;
  }
  const clean = cleanSpeechText(content);
  if (!clean) { toast('Nothing to read aloud in this reply.'); return; }
  stopReadAloud(); // stop any other reply / voice-call speech first
  const session = ++readAloudSession;
  const lang = detectTextLang(clean);
  const chunks = speechChunks(clean);
  readAloudState = { id, session, paused: false, mainBtn, pauseBtn };
  syncReadAloudButtons(id, mainBtn, pauseBtn);
  let remaining = chunks.length;
  const finishOne = () => {
    if (!readAloudState || readAloudState.session !== session) return;
    if (--remaining <= 0) resetReadAloudButtons();
  };
  for (const chunk of chunks) {
    const u = makeUtterance(chunk, lang);
    u.onend = finishOne;
    u.onerror = (e) => {
      if (e && (e.error === 'interrupted' || e.error === 'canceled')) return;
      finishOne();
    };
    speechSynthesis.speak(u);
  }
}
function toggleReadAloudPause(id, mainBtn, pauseBtn) {
  if (!readAloudState || readAloudState.id !== id || !window.speechSynthesis) return;
  if (readAloudState.paused) {
    speechSynthesis.resume();
    readAloudState.paused = false;
  } else {
    speechSynthesis.pause();
    readAloudState.paused = true;
  }
  syncReadAloudButtons(id, mainBtn, pauseBtn);
}
let promptMode = '';
function buildPayload(chat){
  const _recent = chat.messages.slice(-20); let _lastImg = -1; _recent.forEach((m,i)=>{ if(m.image) _lastImg=i; }); const msgs = _recent.map((m,i)=>({role:m.role,content:m.content,...(m.image&&i===_lastImg?{image:m.image}:{})}));
  const ins = [];
  try{
    const st=JSON.parse(localStorage.getItem('muz_settings')||'{}');
    if(st.instructions) ins.push('Custom instructions: '+st.instructions);
    const mems=JSON.parse(localStorage.getItem('muz_memories')||'[]'); if(mems.length) ins.push('Saved memories about the user (use naturally): '+mems.map(m=>m.text).join('; '));
    if(st.language && !/auto/i.test(st.language)) ins.push('Preferred language only if the latest user message is ambiguous: '+st.language+'. The latest user message language/script always wins.');
    if(st.personality) ins.push('Personality/style: '+st.personality);
    const asst=JSON.parse(localStorage.getItem('muz_assistants')||'[]').find(a=>a.id===localStorage.getItem('muz_active_assistant'));
    if(asst) ins.push('You are '+asst.name+'. '+(asst.description||'')+' '+(asst.instructions||'')+' Style: '+(asst.style||'')+' Assistant language only if the latest user message is ambiguous: '+(asst.language||'')+'. The latest user message language/script always wins.');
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
      try {
        let limit = max || 1024, quality = 0.82, out = dataUrl;
        for (let i = 0; i < 4; i++) {
          const scale = Math.min(1, limit / Math.max(im.width, im.height));
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(im.width * scale)); c.height = Math.max(1, Math.round(im.height * scale));
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
          ctx.drawImage(im, 0, 0, c.width, c.height);
          out = c.toDataURL('image/jpeg', quality);
          if (out.length < 650000) break;
          limit = Math.round(limit * 0.75); quality = Math.max(0.55, quality - 0.12);
        }
        resolve(out.length < dataUrl.length ? out : dataUrl);
      } catch { resolve(dataUrl); }
    };
    im.onerror = () => resolve(dataUrl);
    im.src = dataUrl;
  });
}
function isImageCreate(t) {
  const s = ' ' + String(t || '').toLowerCase().replace(/[^a-z\u0600-\u06FF0-9: ]+/g, ' ') + ' ';
  const noun = /(tasveer|tasveir|taswir|tasver|image|img|photo|foto|picture|pic|pics|drawing|poster|logo|wallpaper|thumbnail|banner|dp|avatar|illustration|sketch|painting|تصویر|عکس|پوسٹر|لوگو)/.test(s);
  const verb = /(bana|banao|banakr|banakar|banake|banado|bana do|bana dein|bana den|bnado|bna do|bnao|create|generate|draw|make|design|chahiye|chahie|dedo|de do|dikhao|بناؤ|بنا|بنادو|چاہیے)/.test(s);
  return noun && verb;
}
function isImageEdit(t) {
  const s = String(t || '').toLowerCase();
  return /(background|پس منظر|lighting|roshni|kapde|kapray|clothes|garden|bagh|realistic|9:16|16:9|1:1|remove|hata|dusri version|doosri version|another version|variation|edit|change kar|badal|behtar kar|behtar banao|enhance|style badal|rang badal|sky|aasman|professional kar|professional bana|hd kar|saaf kar|clear kar|blur|filter|cartoon bana|3d bana|suit pehna|kapde badal)/.test(s);
}
function lastChatImage(chat) {
  for (let i = chat.messages.length - 1; i >= 0; i--) if (chat.messages[i].image) return chat.messages[i].image;
  return '';
}
function saveImageHistory(url, prompt, model) {
  try {
    const h = JSON.parse(localStorage.getItem('muz_images') || '[]');
    h.unshift({ url, prompt, model: model || 'MUZAMMIL AI', date: Date.now(), settings: { source: 'chat' } });
    localStorage.setItem('muz_images', JSON.stringify(h.slice(0, 60)));
  } catch {}
  if (window.__muzTrack) window.__muzTrack('image', 0);
}

/* Daily AI image limit: max 3 per day per browser (create + edit + variations) */
const IMG_DAILY_MAX = 3;
function imgDailyState(){const d=new Date();const key=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
  try{const v=JSON.parse(localStorage.getItem('muz_img_daily')||'{}');if(v.date===key)return v;}catch{}
  return {date:key,count:0};}
function imgDailyRemaining(){return Math.max(0,IMG_DAILY_MAX-imgDailyState().count);}
function imgDailyAdd(n){const v=imgDailyState();v.count+=n;try{localStorage.setItem('muz_img_daily',JSON.stringify(v));}catch{}}
function imgLimitMsg(urdu){return urdu
  ? 'Bhai, aaj ki free limit khatam ho gayi hai (roz sirf 3 tasveerein/edit). Kal dobara koshish karna.'
  : "Today's free limit is finished (only 3 images/edits per day). Please try again tomorrow.";}
function imgQuotaMsg(urdu){return urdu
  ? 'Bhai, aaj ki free limit khatam ho gayi hai, kal dobara koshish karna. Main koi dusri ajnabi tasveer nahi dunga.'
  : "Today's free limit is finished. Please try again tomorrow. No unrelated image has been substituted.";}
function isQuotaErr(data,msg){return (data&&data.code==='quota')||/quota|free limit|rate limit/i.test(msg||'');}
async function generateChatImage(prompt, reference, bubble) {
  const urduReply=/[\u0600-\u06FF]|\b(tasveer|banao|bana do|kar do|karo|chahiye|badal|behtar|kapde|roshni)\b/i.test(prompt);
  if(imgDailyRemaining()<1) return { content: imgLimitMsg(urduReply), prompt };
  bubble.innerHTML = '<span class="typing"><i></i><i></i><i></i></span><span class="thinking-label">' +
    (reference ? 'Editing your photo — your face will stay the same...' : 'Creating your image...') + '</span>';
  scrollBottom();
  let data = null, errMsg = '', quotaErr = false;
  try {
    const res = await fetch('/api/image', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, reference: reference || '' }),
    });
    data = await res.json().catch(() => ({}));
    if (!res.ok || !data.image) { errMsg = data.error || 'The image could not be created.'; quotaErr = isQuotaErr(data, errMsg); }
  } catch { errMsg = 'Could not reach the image service.'; }
  if (data && data.image) {
    imgDailyAdd(1);
    const small = await downscaleImage(data.image, 1024);
    saveImageHistory(small, prompt, 'MUZAMMIL AI');
    return { content: urduReply ? (reference ? 'Ho gaya bhai, tumhari photo edit kar di hai. Aur change chahiye to bol do.' : 'Ye lo bhai, tasveer tayyar hai. Change chahiye to bol do, misal: "background change kar do".') : (reference ? 'Done — your photo has been edited. Tell me if you would like another change.' : 'Here is your image. Tell me if you would like a change, for example: "change the background".'), image: small, prompt };
  }
  if (quotaErr) return { content: imgQuotaMsg(urduReply), prompt };
  if (reference) {
    /* Asal photo edit fail ho to dusri ajnabi tasveer kabhi nahi deni */
    return { content: urduReply ? 'Maafi bhai, tumhari photo edit nahi ho saki: ' + errMsg + ' Main koi dusri ajnabi tasveer nahi dunga. Dobara koshish karo.' : 'Sorry, your photo could not be edited: ' + errMsg + ' No unrelated image has been substituted. Please try again.', prompt };
  }
  return { content: urduReply ? 'Maafi bhai, tasveer nahi bani: ' + errMsg + ' Main apni taraf se koi faltu tasveer nahi dunga. Dobara koshish karo.' : 'Sorry, the image could not be created: ' + errMsg + ' No substitute image has been given. Please try again. / Maafi bhai, tasveer nahi bani, koi dusri tasveer nahi di gayi.', prompt };
}

async function sendMessage() {
  const text = els.input.value.trim() || (attachedImage ? 'Look at this image and tell me what is in it.' : '');
  if (!text || aborter) return;
  if (localStorage.getItem('muz_suspended')==='1') { toast('This account has been suspended by the owner in this browser. Chat is disabled.'); return; }
  /* Image generation/editing is a signed-in feature; plain chat stays free. */
  const _chat0=activeChat();
  const _ref0=attachedImage||(_chat0&&isImageEdit(text)?lastChatImage(_chat0):'');
  if((isImageCreate(text)||(_ref0&&isImageEdit(text)))&&!requireSignIn('images'))return;
  if (window.__muzTrack) window.__muzTrack('chat', text.length);
  let img = attachedImage; attachedImage = ''; if (img) img = await downscaleImage(img, 1024); const pdf = attachedPdf; attachedPdf=''; if (els.preview) { els.preview.innerHTML=''; els.preview.classList.add('hidden'); }
  els.input.value = '';
  autoGrow();

  let chat = activeChat();
  if (!chat) {
    chat = { id: uid(), title: text.slice(0, 42), messages: [], createdAt: Date.now(), temp: !!window.__tempNext }; window.__tempNext=false;
    chats.unshift(chat);
    activeId = chat.id;
  }
  try { localStorage.setItem('voice_lang', detectTextLang(text)); } catch {}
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
    let res = null, lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ messages: buildPayload(chat), voice: voiceMode, pdf: pdf||undefined }),
          signal: aborter.signal,
        });
        if (res.ok) break;
        const data = await res.json().catch(() => ({}));
        lastErr = new Error(data.error || 'No response from the server.');
        if (res.status < 500) break; /* client error: retry se faida nahi */
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        lastErr = e; res = null;
      }
      if (attempt === 0) await new Promise(r => setTimeout(r, 1200));
    }
    if (!res || !res.ok) throw lastErr || new Error('No response from the server.');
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
      reply = /failed to fetch|network|load failed/i.test(err.message||'') ? (/[\u0600-\u06FF]|\b(kya|hai|mujhe|mhuje|bhai|tasveer|pic|photo)\b/i.test(text) ? 'Maafi bhai, internet/server se rabta nahi ho saka. Photo chhoti kar di hai, ek dafa dobara bhejo.' : 'Sorry, could not reach the server. Please check your internet and send again.') : 'Sorry, something went wrong: ' + err.message;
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
      els.statusText.textContent = 'Live';
      els.modeLabel.textContent = 'AI Assistant · Live';
    } else {
      els.statusText.textContent = 'Demo Mode';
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
      m.querySelector('#drawSave').onclick = () => { if (window.addToLibrary&&window.addToLibrary({ name: 'Drawing ' + new Date().toLocaleString(), type: 'image', dataUrl: cv.toDataURL('image/png') })) toast('Drawing saved to your Library.'); };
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
      r.onload = async () => { attachedImage = await downscaleImage(String(r.result || ''), 1024); els.preview.innerHTML = '<img alt="Photo" src="' + attachedImage + '">'; els.preview.classList.remove('hidden'); els.input.focus(); }; r.onerror = () => toast('Photo nahi khuli. Dobara try karo. / Could not read this photo. Please try again.');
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
  ['🖼️ Image Model','Create images — opens Images Studio.','image'],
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
const MUZ_PAGES=['home','images','library','customize','projects','remote','explore','voice','documents','settings','account','admin'];
let currentPage='home';
let navDepth=(history.state&&history.state.muzDepth)||0;
function pageFromHash(){
  if(location.hash==='#admin')return 'admin';
  const m=location.hash.match(/^#\/([a-z]+)$/);
  return m&&MUZ_PAGES.includes(m[1])?m[1]:null;
}
function renderPage(name){
  if(!MUZ_PAGES.includes(name))name='home';
  currentPage=name;
  document.querySelectorAll('.side-menu [data-page]').forEach(b=>b.classList.toggle('active',b.dataset.page===name));
  if(name==='home'){panel.classList.add('hidden');panel.innerHTML='';document.querySelector('.chat-wrap').classList.remove('hidden');document.querySelector('.composer-area').style.display='';document.querySelector('.chat-wrap').style.display='';closeSidebar();return;}
  panel.classList.remove('hidden');document.querySelector('.chat-wrap').style.display='none';document.querySelector('.composer-area').style.display='none';closeSidebar();
  ({images:pageImages,library:pageLibrary,customize:pageCustomize,projects:pageProjects,remote:pageRemote,explore:pageExplore,voice:pageVoice,documents:pageDocuments,settings:pageSettings,account:pageAccount,admin:pageAdmin}[name]||pageExplore)();
  panel.scrollTop=0;
}
function openPage(name,opts){
  opts=opts||{};
  if(!MUZ_PAGES.includes(name))name='home';
  if(name===currentPage&&!opts.force){closeSidebar();return;}
  if(opts.push!==false){
    navDepth+=1;
    const url=location.pathname+location.search+(name==='home'?'':'#/'+name);
    try{history.pushState({muzPage:name,muzDepth:navDepth},'',url);}catch{}
  }
  renderPage(name);
}
window.__muzBack=function(){
  if(navDepth>0){history.back();return;}
  openPage('home');
};
panel.addEventListener('click',e=>{
  const b=e.target.closest&&e.target.closest('[data-muz-back]');
  if(b){e.preventDefault();window.__muzBack();}
});
window.addEventListener('popstate',e=>{
  const st=e.state||{};
  navDepth=st.muzDepth||0;
  renderPage(st.muzPage||pageFromHash()||'home');
});
/* Initial entry: keep #admin / #/page deep links, otherwise mark home.
   OAuth/share hashes are left untouched. */
(function initNav(){
  const fromHash=pageFromHash();
  if(fromHash){
    try{history.replaceState({muzPage:fromHash,muzDepth:navDepth},'',location.href);}catch{}
    if(fromHash!=='home')setTimeout(()=>renderPage(fromHash),0);
  }else if(!location.hash){
    try{history.replaceState({muzPage:'home',muzDepth:navDepth},'',location.href);}catch{}
  }
})();
document.querySelectorAll('.side-menu [data-page]').forEach(b=>b.addEventListener('click',()=>openPage(b.dataset.page)));
window.__muzOpenPage=openPage;
/* If sign-in finished before this ran, return to the selected feature. */
try{const _pending=sessionStorage.getItem('muz_pending_page');
  if(_pending&&window.__muzSignedIn&&window.__muzSignedIn()){sessionStorage.removeItem('muz_pending_page');setTimeout(()=>openPage(_pending),0);}}catch{}
function head(t,s){return `<div class="page-head"><button type="button" class="pbtn page-back-btn" aria-label="Back" data-muz-back="1">← Back</button><div><h2>${t}</h2><p>${s||''}</p></div></div>`;}
window.addToLibrary=function(item,featurePage){if(!requireSignIn(featurePage||'library'))return false;const lib=store.get('muz_library',[]);lib.unshift({id:uid(),date:Date.now(),folder:'',fav:false,...item});store.set('muz_library',lib.slice(0,200));return true;};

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
if($('chatMenuBtn'))$('chatMenuBtn').onclick=()=>{const c=activeChat();if(c)window.chatOptions(c);else toast('Open or start a chat first.');};

/* ---------- Images Studio (final version below) ---------- */
function pageImages(){}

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
  $('libUpload').onchange=e=>{const f=e.target.files[0];e.target.value='';if(!f)return;if(!requireSignIn('library'))return;const type=f.type.startsWith('image/')?'image':f.type.includes('pdf')?'pdf':f.type.startsWith('audio/')?'audio':f.type.startsWith('video/')?'video':'document';
    if(f.size>2500000){toast('This file is too large (over the 2.5 MB local storage limit).');return;}
    const r=new FileReader();r.onload=()=>{window.addToLibrary({name:f.name,type,dataUrl:String(r.result)});render();};r.readAsDataURL(f);};
  $('libFolder').onclick=async()=>{if(!requireSignIn('library'))return;const n=await askPrompt('Folder name:');if(!n)return;const fo=store.get('muz_folders',[]);if(!fo.includes(n))fo.push(n);store.set('muz_folders',fo);render();};
  $('libPrompt').onclick=async()=>{if(!requireSignIn('library'))return;const p=await askPrompt('Enter your prompt:');if(p){window.addToLibrary({name:p.slice(0,50),type:'prompt',content:p});render();}};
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
      mk('Duplicate',()=>{if(!requireSignIn('customize'))return;const l2=store.get('muz_assistants',[]);l2.push({...a,id:uid(),name:a.name+' Copy'});store.set('muz_assistants',l2);render();});
      mk('Share',async()=>{const t=`MUZAMMIL AI Assistant: ${a.name}\n${a.description||''}\nInstructions: ${a.instructions||''}`;if(navigator.share)await navigator.share({title:a.name,text:t}).catch(()=>{});else{await navigator.clipboard.writeText(t);toast('Copied.');}});
      mk('🗑',async()=>{if(await askConfirm('Delete this assistant?')){store.set('muz_assistants',store.get('muz_assistants',[]).filter(x=>x.id!==a.id));render();}});
      $('asList').appendChild(d);});
  };
  $('asSave').onclick=()=>{if(!requireSignIn('customize'))return;const name=$('asName').value.trim();if(!name){toast('Please enter an assistant name.');return;}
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
  $('prSave').onclick=()=>{if(!requireSignIn('projects'))return;const name=$('prName').value.trim();if(!name){toast('Please enter a project name.');return;}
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
      sv.onclick=()=>{if(!requireSignIn('customize'))return;const l=store.get('muz_assistants',[]);if(!l.find(x=>x.name===c[0])){l.push({id:uid(),name:c[0],description:c[2],instructions:c[3],style:'Professional',language:'Auto (match question language)'});store.set('muz_assistants',l);}toast(c[0]+' saved to Customize.');};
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
  panel.innerHTML=head('🎙️ Voice Mode','Speak and the AI will reply by voice in the same language: Urdu script, Roman Urdu, Hindi or English.')+`
  <div class="pcard">
    <button class="pbtn primary big" id="vStart">📞 Start Voice Call</button>
    <label>Voice language</label><select id="vLang"><option value="ur-PK">Urdu / Roman Urdu</option><option value="hi-IN">Hindi</option><option value="en-US">English</option></select>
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
  $('docSave').onclick=()=>{if(window.addToLibrary({name:$('docTitle').value.trim()||'Document',type:'document',content:$('docBody').value},'documents'))toast('Saved to your Library.');};
}


function pageAccount(){
  const cloud=window.__muzCloud;
  const user=cloud?cloud.user:null;
  const state=cloud?cloud.state:'unavailable';
  const escEmail=user?esc(user.email||''):'';
  const meta=(user&&user.user_metadata)||{};
  const name=user?esc(meta.full_name||meta.name||''):''; 
  const avatarUrl=user?esc(meta.avatar_url||meta.picture||''):'';
  let status='';
  if(state==='loading')status='Checking sign-in status...';
  else if(state==='redirecting')status='Opening Google sign-in...';
  else if(state==='syncing')status='Syncing your chats...';
  else if(state==='synced')status='✅ Chats synced'+(cloud.lastSync?' · Last synced '+new Date(cloud.lastSync).toLocaleTimeString():'');
  else if(state==='error')status='⚠️ '+esc(cloud.lastError||'Cloud sync failed.');
  else if(state==='unavailable')status='⚠️ '+esc(cloud?cloud.lastError:'Google sign-in could not load. You can still chat as a guest.');
  else status=user?'Signed in.':'You are using MUZAMMIL AI as a guest. Your chats are saved only in this browser.';
  panel.innerHTML=head('👤 Account','Google sign-in and cloud chat sync.')+`
  <div class="pcard"><h3 class="ph3">Account & Cloud Sync</h3>
  <p class="note" id="accStatus">${status}</p>
  ${user?`
  <div class="account-profile">${avatarUrl?'<img id="accAvatar" class="account-avatar" src="'+avatarUrl+'" alt="" referrerpolicy="no-referrer">':''}<div>${name?'<strong>'+name+'</strong><br>':''}${escEmail?'<span class="note">'+escEmail+'</span>':''}</div></div>
  <p class="note">Signed in${name?' as <strong>'+name+'</strong>':''}${escEmail?' ('+escEmail+')':''}.<br>
  Your chats sync automatically to your account. Sign in with the same Google account on another phone or computer to see them there. Only you can access your chats.</p>
  <div class="row wrap">
    <button class="pbtn primary" id="accSync" ${state==='syncing'?'disabled':''}>🔄 Sync Now</button>
    <button class="pbtn" id="accLogout">Sign Out</button>
  </div>
  <p class="note">Signing out keeps a copy of your chats in this browser. Use "Delete my account and data" below to erase them from this device as well.</p>`
  :`
  <p class="note">Sign in with Google to save your chat history in the cloud and continue your conversations on any phone or computer. Chats already in this browser will be added to your account when you sign in. No password is stored by MUZAMMIL AI.</p>
  <div class="row wrap">
    <button class="pbtn primary" id="accGoogle" ${(state==='loading'||state==='redirecting'||state==='unavailable')?'disabled':''}>Sign in with Google</button>
  </div>
  <p class="note">You can also keep using MUZAMMIL AI as a guest without signing in.</p>`}
  <div class="row wrap"><a class="pbtn" href="privacy.html">Privacy Policy</a><a class="pbtn" href="terms.html">Terms of Service</a></div></div>
  <div class="pcard"><h3 class="ph3">Delete my account and data</h3>
  <p class="note">${user?'This permanently deletes your synced chats from the cloud, signs you out, and deletes all MUZAMMIL AI data in this browser. Your Google account itself is not deleted.':'This deletes all MUZAMMIL AI data stored in this browser (chats, memories, library, projects, settings).'}</p>
  <button class="pbtn" id="accDelete">🗑 Delete my account and data</button></div>`;
  if($('accAvatar'))$('accAvatar').onerror=e=>{e.target.remove();};
  if($('accGoogle'))$('accGoogle').onclick=()=>cloud&&cloud.signIn();
  if($('accSync'))$('accSync').onclick=()=>cloud&&cloud.syncNow();
  if($('accLogout'))$('accLogout').onclick=async()=>{if(cloud)await cloud.signOut();pageAccount();};
  $('accDelete').onclick=async()=>{
    if(!(await askConfirm(user?'Permanently delete your synced cloud chats AND all MUZAMMIL AI data in this browser? This cannot be undone.':'Delete ALL MUZAMMIL AI data in this browser? This cannot be undone.')))return;
    if(user&&cloud){
      try{await cloud.deleteCloudChats();}
      catch(e){toast('Cloud chats could not be deleted: '+(e.message||e)+' Nothing was deleted. Please try again.');return;}
    }
    Object.keys(localStorage).filter(k=>k.startsWith('muz_')||k===STORE_KEY||k===THEME_KEY||k==='voice_lang').forEach(k=>localStorage.removeItem(k));
    chats=[];activeId=null;renderHistory();renderMessages();
    toast(user?'Your cloud chats and browser data have been deleted.':'All your data in this browser has been deleted.');
    openPage('home');
  };
}
window.__muzAccountRefresh=pageAccount;

/* ---------- Settings ---------- */
function pageSettings(){
  const st=store.get('muz_settings',{});
  panel.innerHTML=head('⚙️ Settings','Profile, theme, language, instructions, and data — all saved in this browser.')+`
  <div class="tabs" id="stTabs">
    <button data-tab="profile" class="active">👤 Profile</button><button data-tab="personal">🎨 Personalization</button>
    <button data-tab="appearance">🌙 Appearance</button><button data-tab="apps">📱 Apps</button><button data-tab="data">🗄️ Data</button>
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
        <label>Email (saved only in this browser; Google sign-in is on the Account page)</label><input id="stEmail" class="pinput" type="email" value="${esc(s.email||'')}" placeholder="name@example.com">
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
    apps(){
      const signed=!!(window.__muzCloud&&window.__muzCloud.user);
      body.innerHTML=`<h3 class="ph3">Apps &amp; Connected Services</h3>
        <div class="plist">
          <div class="prow"><div class="grow"><strong>Google Account</strong>
          <small>${signed?'Signed in — cloud chat sync is on.':'Not signed in — chat works as guest; sign in for cloud sync and premium features.'}</small></div>
          <button class="pbtn small" id="appAccount" type="button">Account</button></div>
          <div class="prow"><div class="grow"><strong>Images Studio</strong>
          <small>Create and edit images (Google sign-in required).</small></div>
          <button class="pbtn small" id="appImages" type="button">Open</button></div>
          <div class="prow"><div class="grow"><strong>Voice Mode</strong>
          <small>Talk to MUZAMMIL AI by voice in this browser.</small></div>
          <button class="pbtn small" id="appVoice" type="button">Open</button></div>
          <div class="prow"><div class="grow"><strong>Install App</strong>
          <small>On Android Chrome: menu ⋮ → Add to Home screen / Install app. This option appears in Chrome, not inside other apps.</small></div></div>
        </div>`;
      $('appAccount').onclick=()=>openPage('account');
      $('appImages').onclick=()=>openPage('images');
      $('appVoice').onclick=()=>openPage('voice');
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
        <p class="note">Google sign-in is available on the Account page; signed-in chats sync to your private cloud account. As a guest, data exists only in this browser — anyone using this device can view the chats. Signing out keeps a copy in this browser; use Delete my account and data on the Account page to erase it.</p>
        <div class="plist"><div class="prow"><div class="grow"><strong>This device session</strong>
        <small>${esc(navigator.platform||'')} · ${esc(navigator.language)} · Online: ${navigator.onLine?'✅':'❌'}</small></div>
        <button class="pbtn small" id="stLogout">Clear Data</button></div></div>`;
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
      p3btn(row,'⧉ Copy',()=>{if(!requireSignIn('library'))return;const l=store.get('muz_library',[]);l.unshift({...item,id:uid(),name:item.name+' Copy',date:Date.now()});store.set('muz_library',l);pageLibrary();});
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
  $('asImport').onchange=e=>{const f=e.target.files[0];e.target.value='';if(!f)return;if(!requireSignIn('customize'))return;f.text().then(t=>{try{const arr=JSON.parse(t);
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
      p3btn(row,'⧉ Duplicate',()=>{if(!requireSignIn('projects'))return;const l=store.get('muz_projects',[]);l.push({...p,id:uid(),name:p.name+' Copy',chats:[]});store.set('muz_projects',l);pageProjects();});
      const lab=document.createElement('label');lab.className='pbtn small';lab.textContent='⬆ File';
      const inp=document.createElement('input');inp.type='file';inp.hidden=true;lab.appendChild(inp);row.appendChild(lab);
      inp.onchange=()=>{const f=inp.files[0];inp.value='';if(!f)return;if(!requireSignIn('projects'))return;
        if(f.size>2500000){toast('This file is too large (2.5 MB limit).');return;}
        const r=new FileReader();r.onload=()=>{if(window.addToLibrary({name:f.name,type:f.type.startsWith('image/')?'image':'document',dataUrl:String(r.result),projectId:p.id},'projects'))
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
      p3btn(row,'📚 Library',()=>{if(window.addToLibrary({name:'Agent: '+t.title.slice(0,40),type:'document',content:t.result},'library'))toast('Result Saved to your Library.');});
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
  const bar=p3card(`<h3 class="ph3">📊 Your Usage (personal only)</h3>
    <p class="note">These counts are only yours, from this browser. Platform-wide statistics are never shown here — they are owner-only.</p>
    <p class="note">${chats.length} chats · ${msgs} messages · ${store.get('muz_images',[]).length} images · ${store.get('muz_library',[]).length} library files · ${store.get('muz_projects',[]).length} projects · ${store.get('muz_assistants',[]).length} assistants</p>
    <h3 class="ph3">⌨️ Keyboard Shortcuts</h3>
    <p class="note">Ctrl+K — New Chat · Ctrl+/ — Search Chats · Enter — Send · Shift+Enter — New Line</p>
    <h3 class="ph3">Reset</h3><div class="row wrap">
    <button class="pbtn" id="stResetSettings">Settings Reset</button>
    <button class="pbtn" id="stResetAssistants">Assistants Reset</button>
    <button class="pbtn" id="stResetProjects">Projects Reset</button></div>`);
  panel.insertBefore(bar,panel.children[2]||null);
  $('stResetSettings').onclick=async()=>{if(await askConfirm('Reset settings only? Chats, projects and assistants will NOT be deleted.')){localStorage.removeItem('muz_settings');toast('Settings reset.');pageSettings();}};
  $('stResetAssistants').onclick=async()=>{if(await askConfirm('Reset assistants only? Delete all custom assistants? Chats and projects will NOT be deleted.')){localStorage.removeItem('muz_assistants');localStorage.removeItem('muz_active_assistant');toast('Assistants reset.');}};
  $('stResetProjects').onclick=async()=>{if(await askConfirm('Reset projects only? Delete all projects? Your chats and assistants will NOT be deleted.')){localStorage.removeItem('muz_projects');toast('Projects reset.');}};
};
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();newChat();}
  if((e.ctrlKey||e.metaKey)&&e.key==='/'){e.preventDefault();openPage('home');const s=$('searchInput');if(s)s.focus();}
});


/* ---------- Images Studio (simple) ---------- */
pageImages=function(){
  let myPhoto='', current=null, busy=false;
  panel.innerHTML=head('🖼️ Images Studio','Write what you want, or upload your photo and change its background.')+`
  <div class="pcard">
    <label style="font-size:18px;font-weight:700">What image do you want?</label>
    <textarea id="imPrompt" rows="4" style="font-size:18px;width:100%" placeholder="Example: a beautiful mosque at sunset"></textarea>
    <label style="font-weight:700">Style</label>
    <div class="row wrap" id="imStyles" style="gap:8px"></div>
    <label style="font-weight:700">Size</label>
    <div class="row wrap" id="imSizes" style="gap:8px"></div>
    <p class="note" id="imDailyNote"></p>
    <div class="row wrap" style="gap:10px">
      <button class="pbtn primary big" id="imGen" style="flex:1;min-height:56px;font-size:18px">✨ Create Image</button>
    </div>
    <div class="row wrap" style="gap:10px;margin-top:10px">
      <label class="pbtn big" style="flex:1;min-height:56px;font-size:18px;display:flex;align-items:center;justify-content:center;cursor:pointer">📷 Upload My Photo<input type="file" id="imPhoto" accept="image/*" hidden></label>
      <button class="pbtn primary big" id="imEdit" style="flex:1;min-height:56px;font-size:18px">✏️ Edit My Photo (Change Background)</button>
    </div>
    <p class="note" id="imStatus"></p>
  </div>
  <div class="pcard">
    <h3 class="ph3">Result</h3>
    <div id="imResult" class="img-result big-result">Your image will appear here</div>
    <div id="imActions" class="row wrap"></div>
  </div>
  <div><h3 class="ph3">My Images</h3><div class="img-grid" id="imList"></div></div>`;

  const $i=id=>$(id);
  const images=()=>store.get('muz_images',[]);
  const saveImages=l=>store.set('muz_images',l.slice(0,80));
  function dailyNote(){$i('imDailyNote').textContent='Daily free limit: '+imgDailyRemaining()+' of 3 images/edits left today.';}
  dailyNote();
  let selStyle='Realistic', selSize='1:1';
  function chips(id,vals,get,set){const box=$i(id);vals.forEach(v=>{const b=document.createElement('button');b.className='pbtn chip'+(get()===v?' primary':'');b.textContent=v;b.onclick=()=>{set(v);box.querySelectorAll('button').forEach(x=>x.classList.toggle('primary',x.textContent===v));};box.appendChild(b);});}
  chips('imStyles',['Realistic','Cartoon','3D','Islamic','Poster'],()=>selStyle,v=>selStyle=v);
  chips('imSizes',['1:1','16:9','9:16'],()=>selSize,v=>selSize=v);

  function showResult(item){
    current=item;
    $i('imResult').innerHTML='';
    const img=document.createElement('img');img.src=item.url;img.alt=item.prompt||'';
    img.onclick=()=>window.openZoom(item.url);
    $i('imResult').appendChild(img);
    const box=$i('imActions');box.innerHTML='';
    const b=document.createElement('button');b.className='pbtn primary big';b.textContent='⬇ HD Download';
    b.onclick=async()=>{try{download('muzammil-ai-image.jpg',await(await fetch(item.url)).blob());}catch{window.open(item.url,'_blank');}};
    box.appendChild(b);
    const s=document.createElement('button');s.className='pbtn big';s.textContent='💾 Save to Library';
    s.onclick=()=>{if(window.addToLibrary({name:(item.prompt||'image').slice(0,40),type:'image',url:item.url,dataUrl:item.url.startsWith('data:')?item.url:undefined},'images'))toast('Saved to your Library.');};
    box.appendChild(s);
    const pv=document.createElement('button');pv.className='pbtn big';pv.textContent='👁 Preview';
    pv.onclick=()=>window.openZoom(item.url);box.appendChild(pv);
    const vr=document.createElement('button');vr.className='pbtn big';vr.textContent='🔀 Variations';
    vr.onclick=()=>{if(!requireSignIn('images'))return;run('Create another version of this image in a slightly different style, keep the same subject',item.url);};
    box.appendChild(vr);
    const rg=document.createElement('button');rg.className='pbtn big';rg.textContent='↻ Regenerate';
    rg.onclick=()=>{if(!requireSignIn('images'))return;const pr=(item.prompt||$i('imPrompt').value.trim());if(!pr){toast('Please write what image you want first.');return;}run(pr,'');};
    box.appendChild(rg);
  }
  function renderList(){
    const box=$i('imList');const list=images();
    box.innerHTML=list.length?'':'<p class="note">No images yet. Create your first image above.</p>';
    list.forEach(i=>{
      const fig=document.createElement('figure');
      const img=document.createElement('img');img.src=i.url;img.alt=i.prompt||'';img.loading='lazy';
      img.onclick=()=>showResult(i);
      const cap=document.createElement('figcaption');cap.textContent=(i.prompt||'').slice(0,50);
      fig.appendChild(img);fig.appendChild(cap);box.appendChild(fig);
    });
  }
  renderList();

  $i('imPhoto').onchange=e=>{
    const f=e.target.files[0];if(!f)return;
    const r=new FileReader();
    r.onload=()=>{myPhoto=String(r.result);
      $i('imResult').innerHTML='<img src="'+myPhoto+'" alt="My photo">';
      const _box=$i('imActions');_box.innerHTML='';
      const _vr=document.createElement('button');_vr.className='pbtn big';_vr.textContent='🔀 Variations';
      _vr.onclick=()=>{if(!requireSignIn('images'))return;run('Create another version of this photo in a slightly different style, keep the same person and face',myPhoto);};
      _box.appendChild(_vr);
      $i('imStatus').textContent='✅ Your photo is ready. Now write what change you want above, then tap "Edit My Photo".';};
    r.readAsDataURL(f);
  };

  async function run(prompt,reference){
    if(!requireSignIn('images'))return;
    if(busy)return;
    if(imgDailyRemaining()<1){$i('imStatus').textContent='❌ '+imgLimitMsg(false);toast(imgLimitMsg(false));dailyNote();return;}
    busy=true;
    $i('imGen').disabled=true;$i('imEdit').disabled=true;
    const t0=Date.now();const tick=()=>{$i('imStatus').innerHTML='<span class="typing"><i></i><i></i><i></i></span> '+(reference?'Editing your photo — your face will stay the same':'Creating your image')+'... '+Math.round((Date.now()-t0)/1000)+' sec';};tick();const timer=setInterval(tick,500);
    try{
      const refSmall=reference?await downscaleImage(reference,1024):'';
      const res=await fetch('/api/image',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({prompt,reference:refSmall})});
      const data=await res.json().catch(()=>({}));
      if(!res.ok||!data.image){const e=new Error(data.error||'The image could not be created.');e.quota=isQuotaErr(data,e.message);throw e;}
      imgDailyAdd(1);dailyNote();
      if(window.__muzTrack)window.__muzTrack('image',0);
      const url=await downscaleImage(data.image,1024);
      const item={id:uid(),url,prompt,model:'MUZAMMIL AI',date:Date.now(),kind:reference?'edited':'generated'};
      const list=images();list.unshift(item);saveImages(list);
      showResult(item);renderList();
      $i('imStatus').textContent='✅ Done. '+imgDailyRemaining()+' left today.';
    }catch(e){
      $i('imStatus').textContent=e.quota?'❌ '+imgQuotaMsg(false):
        '❌ '+(reference?'Your photo could not be edited. No unrelated image has been substituted. ':'The image could not be created. No substitute image has been given. ')+e.message;
    }finally{clearInterval(timer);busy=false;$i('imGen').disabled=false;$i('imEdit').disabled=false;dailyNote();}
  }

  $i('imGen').onclick=()=>{
    if(!requireSignIn('images'))return;
    const p=$i('imPrompt').value.trim();
    if(!p){toast('Please write what image you want first.');$i('imPrompt').focus();return;}
    run(p+', '+selStyle+' style, '+selSize+' aspect ratio','');
  };
  $i('imEdit').onclick=()=>{
    if(!requireSignIn('images'))return;
    if(!myPhoto){toast('Please upload your photo first.');return;}
    const p=$i('imPrompt').value.trim()||'Change the background to a beautiful place, keep the same person and face';
    run(p,myPhoto);
  };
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
      <div class="row wrap"><span class="note">✅ Signed in as owner · Mode: <strong>${esc(server.mode||'')}</strong> · Server time: ${esc(server.serverTime||'')}</span>
      <button class="pbtn small" id="adminLogout">Logout</button>
      <button class="pbtn small" id="adminRefresh">↻ Refresh</button></div>
      <h3 class="ph3">🌍 Platform Totals (all users, owner only)</h3>
      <div id="adminGlobal"><p class="note">Loading platform totals...</p></div>
      <p class="note" style="font-weight:700">⚠️ The detailed overview below is <u>this browser's data</u>. The platform totals above are counts only — chat content is never shown.</p>
      <h3 class="ph3">📊 Overview / Analytics (this browser)</h3>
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
    (async()=>{
      const box=$('adminGlobal'); if(!box)return;
      if(!(window.__muzCloud&&window.__muzCloud.user)){
        box.innerHTML='<p class="note">Sign in with Google as the owner (Account page) to see platform totals for all users.</p>';
        return;
      }
      try{
        const g=await window.__muzCloud.ownerStats();
        if(!g){box.innerHTML='<p class="note">Sign in with Google as the owner (Account page) to see platform totals for all users.</p>';return;}
        const num=v=>Number(v||0).toLocaleString();
        box.innerHTML='<div class="admin-grid">'
          +card('👥','Registered Users (all)',num(g.users),'Google accounts')
          +card('💬','Conversations (all)',num(g.chats),'Cloud-synced chats')
          +card('✉️','Messages (all)',num(g.messages),'In cloud-synced chats')
          +card('🖼️','Images Generated (all)',num(g.images),'Counted generations/edits')
          +card('🤖','Chat Calls (all)',num(g.chat_calls),'Counted chat requests')
          +'</div>';
      }catch(e){
        box.innerHTML='<p class="note">Platform totals could not load. Make sure you are signed in with Google as the owner and the database setup is complete. ('+esc(e.message||String(e))+')</p>';
      }
    })();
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
function ensureAdminMenu(){if(document.getElementById('adminSideBtn'))return;const nav=document.querySelector('.side-menu');if(!nav)return;const b=document.createElement('button');b.type='button';b.id='adminSideBtn';b.textContent='🔐 Admin Dashboard';b.onclick=()=>openPage('admin');nav.appendChild(b);}
function removeAdminMenu(){const b=document.getElementById('adminSideBtn');if(b)b.remove();}
async function verifyAdminMenu(){const token=sessionStorage.getItem('muz_admin_token');if(!token){removeAdminMenu();return;}try{const r=await fetch('/api/admin',{headers:{Authorization:'Bearer '+token}});if(r.ok)ensureAdminMenu();else{sessionStorage.removeItem('muz_admin_token');removeAdminMenu();}}catch{removeAdminMenu();}}
function checkAdminHash(){if(location.hash==='#admin'&&currentPage!=='admin'){try{history.replaceState({muzPage:'admin',muzDepth:navDepth},'',location.href);}catch{}renderPage('admin');}}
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

