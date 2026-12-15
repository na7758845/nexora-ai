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
      mkB('⬇ Download', () => { const a=document.createElement('a'); a.href=msg.image; a.download='muzammil-ai-image.jpg'; a.click(); });
      mkB('💾 Library', (b) => { if(window.addToLibrary&&window.addToLibrary({name:'Chat image '+(msg.prompt||'').slice(0,40),type:'image',dataUrl:msg.image,url:msg.image})) b.textContent='💾 Saved ✓'; });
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
function speakText(text, onend) {
  if (!window.speechSynthesis) { if (onend) onend(); return; }
  const clean = text.replace(/[*#`_>]/g, '').trim();
  if (!clean) { if (onend) onend(); return; }
  const u = new SpeechSynthesisUtterance(clean);
  u.lang = detectTextLang(clean);
  localStorage.setItem('voice_lang', u.lang);
  const voices = speechSynthesis.getVoices();
  const prefix = u.lang.slice(0, 2).toLowerCase();
  const v = voices.find(x => x.lang && x.lang.toLowerCase().startsWith(prefix))
    || (prefix === 'ur' ? voices.find(x => x.lang && x.lang.toLowerCase().startsWith('hi')) : null);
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
  const img = attachedImage; attachedImage = ''; const pdf = attachedPdf; attachedPdf=''; if (els.preview) { els.preview.innerHTML=''; els.preview.classList.add('hidden'); }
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
function openPage(name){ if(name==='home'){panel.classList.add('hidden');document.querySelector('.chat-wrap').classList.remove('hidden');document.querySelector('.composer-area').style.display='';document.querySelector('.chat-wrap').style.display='';closeSidebar();return;}
  panel.classList.remove('hidden');document.querySelector('.chat-wrap').style.display='none';document.querySelector('.composer-area').style.display='none';closeSidebar();
  ({images:pageImages,library:pageLibrary,customize:pageCustomize,projects:pageProjects,remote:pageRemote,explore:pageExplore,voice:pageVoice,documents:pageDocuments,settings:pageSettings,account:pageAccount,admin:pageAdmin}[name]||pageExplore)();
  panel.scrollTop=0;
}
document.querySelectorAll('.side-menu [data-page]').forEach(b=>b.addEventListener('click',()=>openPage(b.dataset.page)));
window.__muzOpenPage=openPage;
/* If sign-in finished before this ran, return to the selected feature. */
try{const _pending=sessionStorage.getItem('muz_pending_page');
  if(_pending&&window.__muzSignedIn&&window.__muzSignedIn()){sessionStorage.removeItem('muz_pending_page');setTimeout(()=>openPage(_pending),0);}}catch{}
function head(t,s){return `<div class="page-head"><button class="pbtn" onclick="document.querySelector('[data-page=home]').click()">← Chat</button><div><h2>${t}</h2><p>${s||''}</p></div></div>`;}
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
  $('stResetSettings').onclick=async()=>{if(await askConfirm('Reset settings only?')){localStorage.removeItem('muz_settings');toast('Settings reset.');pageSettings();}};
  $('stResetAssistants').onclick=async()=>{if(await askConfirm('Delete all custom assistants?')){localStorage.removeItem('muz_assistants');localStorage.removeItem('muz_active_assistant');toast('Assistants reset.');}};
  $('stResetProjects').onclick=async()=>{if(await askConfirm('Delete all projects? Your chats will be kept.')){localStorage.removeItem('muz_projects');toast('Projects reset.');}};
};
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();openPage('home');activeId=null;renderMessages();renderHistory();els.input.focus();}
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
    const b=document.createElement('button');b.className='pbtn primary big';b.textContent='⬇ Download';
    b.onclick=async()=>{try{download('muzammil-ai-image.jpg',await(await fetch(item.url)).blob());}catch{window.open(item.url,'_blank');}};
    box.appendChild(b);
    const s=document.createElement('button');s.className='pbtn big';s.textContent='💾 Save to Library';
    s.onclick=()=>{if(window.addToLibrary({name:(item.prompt||'image').slice(0,40),type:'image',url:item.url,dataUrl:item.url.startsWith('data:')?item.url:undefined},'images'))toast('Saved to your Library.');};
    box.appendChild(s);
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
      $i('imActions').innerHTML='';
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

