// ApeX Bot – Hauptfenster: erster Start (Sprache → Info → Anmelden → KI wählen → PC-Steuerung), Bots, Chat,
// Bot erstellen, Frage- und Routine-Karten, Module, Einstellungen mit Suche, Server hinzufügen.
// Alles läuft über die App-Brücke (window.apex): der Geräte-Schlüssel bleibt im Hauptprozess.
'use strict';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const COLORS = ['#8b5cf6', '#ef4444', '#f97316', '#eab308', '#84cc16', '#22c55e', '#14b8a6', '#06b6d4', '#0ea5e9', '#3b82f6',
  '#4f46e5', '#6366f1', '#a855f7', '#d946ef', '#ec4899', '#f43f5e', '#9f1239', '#78350f', '#a16207', '#d6b98c'];
const MAIN_COLOR = '#f2f2f2';
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => localStorage.setItem(k, JSON.stringify(v)) };
// Lesbare Schrift auf der Bot-Farbe (Nutzer-Blasen)
function textOn(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  const lin = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L > 0.4 ? '#111111' : '#ffffff';
}
// Fett für Dateinamen und **…** in Bot-Antworten (sonst reiner Text)
function richText(t) {
  return esc(t).replace(/\*\*([^*\n]{1,120})\*\*/g, '<b>$1</b>').replace(/(^|[\s(„"])([\w.-]+\.(?:pdf|docx?|xlsx?|pptx?|txt|md|csv|png|jpe?g|gif|zip|json|js|py|html?))(?=$|[\s),.;:!?“"])/gi, '$1<b>$2</b>');
}

let lang = 'de';
let app = {};
let obStep = null;
let bots = [];
let last = {};
let current = 0;
let threadOf = {}; // botId → aktiver Thread (0 = Hauptchat)
const curThread = () => Number(threadOf[current]) || 0;
let openTabs = store.get('tabs', [0]);
let hist = [0]; let histPos = 0;
let view = 'chat';
let messages = []; let lastSig = ''; let stateData = null;
let seen = store.get('seen', {});
let dividerAt = null;
let usage = null; let models = [{ id: 'apex', name: 'ApeX' }];
let listFilter = 'all';
let nb = { color: COLORS[0], face: 0 };
let editColor = null;

const T = (k, ...a) => window.I18N.text(lang, k, ...a);
const face = (b, size = 32, blink = true) => window.Faces.face(b?.main ? 0 : b?.face ?? 0, b?.main ? MAIN_COLOR : (b?.color || COLORS[0]), { size, blink });
const botById = (id) => bots.find((b) => b.id === Number(id)) ?? (Number(id) === 0 ? { id: 0, name: 'ApeX', main: true, title: '' } : null);
async function api(method, path, body) {
  const r = await window.apex.api(method, path, body);
  if (r.status >= 400) throw Object.assign(new Error(r.data?.error || `Fehler ${r.status}`), { status: r.status });
  return r.data;
}
function toast(text) { const t = $('toast'); t.textContent = text; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 2600); }
const cleanErr = (e) => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

function applyLang() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i]').forEach((el) => { const v = T(el.dataset.i); if (typeof v === 'string') el.textContent = v; });
  document.querySelectorAll('[data-i-ph]').forEach((el) => { el.placeholder = T(el.dataset.iPh); });
  renderTop(); renderList(); renderComposer();
}

// ── Erster Start ─────────────────────────────────
const LANGS = window.I18N.LANGS;
let wheelIdx = 0;
function renderWheel() {
  $('wheel').innerHTML = `<div class="wheel-band"></div><div class="wheel-track" style="transform:translateY(${78 - wheelIdx * 39}px)">${LANGS.map(([, flag, name], i) => {
    const d = Math.abs(i - wheelIdx);
    return `<button type="button" class="wheel-opt ${d === 0 ? 'sel' : d === 1 ? 'near' : 'far'}" data-idx="${i}" role="option" aria-selected="${d === 0}"><span class="flag">${flag}</span>${esc(name)}</button>`;
  }).join('')}</div>`;
}
function setWheel(i) { wheelIdx = Math.max(0, Math.min(LANGS.length - 1, i)); renderWheel(); lang = LANGS[wheelIdx][0]; applyLang(); }
$('wheel').addEventListener('click', (e) => { const b = e.target.closest('[data-idx]'); if (b) setWheel(Number(b.dataset.idx)); });
$('wheel').addEventListener('wheel', (e) => { e.preventDefault(); setWheel(wheelIdx + (e.deltaY > 0 ? 1 : -1)); }, { passive: false });
$('wheel').addEventListener('keydown', (e) => { if (e.key === 'ArrowDown') setWheel(wheelIdx + 1); if (e.key === 'ArrowUp') setWheel(wheelIdx - 1); if (e.key === 'Enter') $('ob-lang-next').click(); });
$('wheel-up').addEventListener('click', () => setWheel(wheelIdx - 1));
$('wheel-down').addEventListener('click', () => setWheel(wheelIdx + 1));
$('ob-lang-next').addEventListener('click', () => { window.apex.setLang(lang); go('info'); });
$('ob-info-next').addEventListener('click', () => go('login'));
$('ob-info-back').addEventListener('click', () => go('lang'));

function go(step) { obStep = step; showView(); }
function showView() {
  let step = null;
  if (!app.paired) step = ['lang', 'info', 'login'].includes(obStep) ? obStep : 'lang';
  else if (!app.onboarded) step = ['setup', 'perm'].includes(obStep) ? obStep : 'setup';
  for (const s of ['lang', 'info', 'login', 'setup', 'perm']) $(`ob-${s}`).hidden = s !== step;
  $('shell').hidden = !!step;
  if (step === 'lang') { wheelIdx = Math.max(0, LANGS.findIndex(([c]) => c === lang)); renderWheel(); }
  if (step === 'setup') renderSetup();
  if (step === 'perm') renderPerms($('perm-list'));
  if (step === 'login') renderPair();
  if (!step && !showView.started) { showView.started = true; startMain(); }
}

let codeMode = false;
$('pw-eye').addEventListener('click', () => { const i = $('login-pw'); i.type = i.type === 'password' ? 'text' : 'password'; $('pw-eye').classList.toggle('on', i.type === 'text'); });
$('login-forgot').addEventListener('click', async () => {
  const email = $('login-email').value.trim();
  $('login-err').textContent = '';
  if (!email) { $('login-err').textContent = T('needEmail'); $('login-email').focus(); return; }
  try {
    await window.apex.loginCodeStart(email);
    codeMode = true; $('pw-wrap').hidden = true; $('login-code').hidden = false; $('login-code').focus();
    $('login-err').textContent = T('codeSent');
  } catch (err) { $('login-err').textContent = cleanErr(err); }
});
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('login-email').value.trim();
  $('login-err').textContent = '';
  if (!email) { $('login-err').textContent = T('needEmail'); return; }
  if (!codeMode && !$('login-pw').value) { $('login-err').textContent = T('needPw'); return; }
  $('login-submit').disabled = true;
  try {
    if (codeMode) await window.apex.loginCode(email, $('login-code').value.trim());
    else await window.apex.login(email, $('login-pw').value);
    $('login-pw').value = ''; obStep = 'setup'; showView();
  } catch (err) { $('login-err').textContent = cleanErr(err); } finally { $('login-submit').disabled = false; }
});
$('login-signup').addEventListener('click', () => window.apex.openUrl('/?signup=1'));
$('login-pair').addEventListener('click', async () => {
  $('login-err').textContent = '';
  try { await window.apex.pairStart(); } catch (err) { $('login-err').textContent = cleanErr(err); }
});
$('pair-cancel').addEventListener('click', () => window.apex.pairCancel());
function renderPair() {
  const p = app.pairing;
  $('pair-box').hidden = !p;
  if (!p) return;
  $('pair-code').textContent = p.code;
  $('pair-qr').hidden = !p.qrDataUrl; if (p.qrDataUrl) $('pair-qr').src = p.qrDataUrl;
  const left = Math.max(0, Math.round((p.expiresAt - Date.now()) / 1000));
  $('pair-exp').textContent = left ? T('expires', Math.floor(left / 60), String(left % 60).padStart(2, '0')) : T('expired');
}
setInterval(() => { if (app.pairing && !$('ob-login').hidden) renderPair(); }, 1000);

const PROVIDERS = [
  { id: 'openai', name: 'OpenAI', short: 'AI', color: '#10a37f' },
  { id: 'anthropic', name: 'Anthropic', short: 'A', color: '#d97757', custom: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-5' },
  { id: 'gemini', name: 'Gemini', short: 'G', color: '#4285f4' },
  { id: 'mistral', name: 'Mistral', short: 'M', color: '#fa520f' },
  { id: 'openrouter', name: 'OpenRouter', short: 'OR', color: '#6467f2' },
  { id: 'groq', name: 'Groq', short: 'Gq', color: '#f55036' },
  { id: 'custom', name: 'OpenAI-kompatibel', short: '{}', color: '#555' },
];
const provIcon = (p) => `<span class="prov-ic" style="background:${p.color}">${esc(p.short)}</span>`;
function renderSetup() {
  const row = [[5, '#ec4899', 44], [3, '#eab308', 52], [1, '#22c55e', 60], [0, MAIN_COLOR, 68], [4, '#3b82f6', 54], [7, '#a855f7', 48], [12, '#f97316', 40]];
  $('faces-row').innerHTML = row.map(([s, c, z]) => window.Faces.face(s, c, { size: z })).join('');
  $('prov-icons').innerHTML = PROVIDERS.slice(0, 4).map(provIcon).join('');
  $('setup-telemetry').checked = !!app.telemetry;
}
$('setup-apex').addEventListener('click', () => go('perm'));
$('setup-own').addEventListener('click', () => openKeyModal(() => go('perm')));
$('setup-telemetry').addEventListener('change', (e) => window.apex.setTelemetry(e.target.checked));

const PERMS = [
  ['screen', 'pScreen', 'pScreenSub', '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>'],
  ['input', 'pInput', 'pInputSub', '<svg viewBox="0 0 24 24"><path d="M5 3l13 7-6 2-2 6z"/></svg>'],
  ['files', 'pFiles', 'pFilesSub', '<svg viewBox="0 0 24 24"><path d="M4 6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/></svg>'],
];
function renderPerms(el) {
  const g = app.grants || {};
  el.innerHTML = PERMS.map(([k, t, s, ic]) => `<div class="perm-row"><span class="perm-ic">${ic}</span><div><b>${esc(T(t))}</b><small>${esc(T(s))}</small></div>${g[k]
    ? `<button type="button" class="blue-btn ok" data-grant="${k}" data-on="0">${esc(T('allowed'))} ✓</button>`
    : `<button type="button" class="blue-btn" data-grant="${k}" data-on="1">${esc(T('allow'))}</button>`}</div>`).join('')
    + (app.platform === 'darwin' ? `<p class="note">${esc(T('macHint'))}</p>` : '');
  $('art-ball').innerHTML = window.Faces.face(0, MAIN_COLOR, { size: 30 });
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-grant]');
  if (b) await window.apex.setGrant(b.dataset.grant, b.dataset.on === '1');
});
$('perm-recheck').addEventListener('click', async () => { app = { ...app, ...(await window.apex.getState()) }; renderPerms($('perm-list')); });
$('perm-open').addEventListener('click', async () => { view = 'new'; obStep = null; await window.apex.finishOnboard(); });

// ── Hauptfenster ─────────────────────────────────
function startMain() {
  loadBots().then(() => { if (view === 'new') openNewBot(); else selectBot(openTabs.includes(current) ? current : 0, { push: false }); });
  loadUsage(); loadModels(); loadFolders(); loadCredits(); scanLocal(); serversList();
  setInterval(() => { if (!$('shell').hidden) loadState(); }, 2500);
  setInterval(() => { if (!$('shell').hidden) loadBots(); }, 9000);
  setInterval(() => { if (!$('shell').hidden) loadUsage(); }, 30000);
  $('promo').hidden = !!store.get('promoClosed', false);
  $('promo-faces').innerHTML = [[0, MAIN_COLOR], [3, '#eab308'], [1, '#22c55e'], [4, '#3b82f6'], [7, '#a855f7']].map(([s, c]) => window.Faces.face(s, c, { size: 30 })).join('');
  window.apex.checkUpdate?.().then((u) => { if (u?.newer) { $('upd-text').textContent = T('updAvail', u.current, u.latest); $('upd-toast').hidden = false; } }).catch(() => {});
}
$('upd-btn').addEventListener('click', () => window.apex.openUpdates());
$('upd-x').addEventListener('click', () => { $('upd-toast').hidden = true; });
async function loadBots() {
  try {
    const [b, l] = await Promise.all([api('GET', '/api/desktop/bots'), api('GET', '/api/desktop/bots/last').catch(() => ({ last: [] }))]);
    bots = b.bots || [];
    last = Object.fromEntries((l.last || []).map((x) => [x.botId, x]));
    openTabs = openTabs.filter((id) => botById(id));
    if (!openTabs.length) openTabs = [0];
    renderList(); renderTop(); renderAccount();
  } catch { /* offline: nächster Versuch */ }
}
async function loadUsage() {
  try { usage = await api('GET', '/api/desktop/usage'); } catch { usage = null; }
  if (view === 'usage') renderUsage();
}
async function loadModels() { try { models = (await api('GET', '/api/desktop/models')).models || models; } catch { /* Standard */ } renderModelPill(); }

function fmtTime(ms) {
  if (!ms) return '';
  const d = new Date(ms); const now = new Date();
  const loc = lang === 'de' ? 'de-DE' : lang;
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return T('yesterday');
  return d.toLocaleDateString(loc, { day: 'numeric', month: 'short' });
}
const isUnread = (b) => { const l = last[b.id]; return !!l && l.role !== 'user' && l.id > (seen[b.id] ?? 0) && b.id !== current; };
function renderList() {
  if (!$('bot-list')) return;
  const q = ($('search')?.value || '').trim().toLowerCase();
  const list = bots.filter((b) => (!q || `${b.name} ${b.description || ''}`.toLowerCase().includes(q)) && (listFilter !== 'unread' || isUnread(b)));
  $('bot-list').innerHTML = list.length ? list.map((b) => {
    const l = last[b.id];
    const prev = l ? (l.kind === 'question' ? `❓ ${l.text}` : l.kind === 'routine' ? `⏰ ${l.text}` : l.text) : (b.main ? T('mainTitle') : b.description || '');
    return `<li class="bot-row ${b.id === current && view === 'chat' ? 'active' : ''} ${isUnread(b) ? 'unread' : ''}" data-bot="${b.id}">${face(b, 36)}<div class="br-main"><div class="br-top"><b>${esc(b.name)}</b>${b.main ? `<span class="br-tag">${esc(T('mainTitle'))}</span>` : b.title ? `<span class="br-tag">${esc(b.title)}</span>` : ''}<span class="br-time">${esc(fmtTime(l?.created))}</span></div><div class="br-prev"><span>${esc(String(prev).slice(0, 120))}</span>${isUnread(b) ? '<i class="dot"></i>' : ''}</div></div></li>`;
  }).join('') : `<li class="empty-list">${esc(T('noResults'))}</li>`;
}
$('bot-list').addEventListener('click', (e) => { const r = e.target.closest('[data-bot]'); if (r) selectBot(Number(r.dataset.bot)); });
$('search').addEventListener('input', renderList);
function setFilter(f) { listFilter = f; document.querySelectorAll('.lt[data-filter]').forEach((x) => x.classList.toggle('active', x.dataset.filter === f)); renderList(); }
document.querySelectorAll('.lt[data-filter]').forEach((t) => t.addEventListener('click', () => setFilter(t.dataset.filter)));
$('filter-btn').addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); setFilter(listFilter === 'unread' ? 'all' : 'unread'); });
$('sort-btn').addEventListener('click', () => { bots.sort((a, b) => (last[b.id]?.created ?? 0) - (last[a.id]?.created ?? 0) || a.id - b.id); renderList(); });

function renderModelPill() {
  const b = botById(current) ?? { main: true };
  const sel = $('top-model'); if (!sel) return;
  sel.innerHTML = models.map((m) => `<option value="${esc(m.id)}">${esc(m.id === 'apex' ? 'ApeX' : `${m.name}${m.model ? ` · ${m.model}` : ''}`)}</option>`).join('');
  sel.value = b.main ? 'apex' : (models.some((m) => m.id === b.model) ? b.model : 'apex');
  sel.disabled = !!b.main; // Haupt-Bot: Modell fest, nie änderbar
  $('mp-ic').innerHTML = sel.value === 'apex' ? window.Faces.face(0, MAIN_COLOR, { size: 14, blink: false }) : '';
  $('model-pill').hidden = view !== 'chat';
}
$('top-model').addEventListener('change', async (e) => {
  const b = botById(current); if (!b || b.main) return;
  try { await api('PATCH', `/api/desktop/bots/${current}`, { model: e.target.value }); await loadBots(); toast(T('saved')); } catch (err) { toast(cleanErr(err)); }
  renderModelPill();
});
$('top-agent').addEventListener('click', () => { if (view === 'chat') { $('side').hidden = false; renderSide(); } });

function renderTop() {
  if (!$('tabs-bar')) return;
  $('tabs-bar').innerHTML = openTabs.map((id) => {
    const b = botById(id); if (!b) return '';
    return `<div class="tab ${id === current && view === 'chat' ? 'active' : ''}" data-tab="${id}" role="button" tabindex="0">${face(b, 16, false)}<span class="t-name">${esc(b.name)}</span>${b.main ? `<span class="t-sub">· ${esc(T('mainTitle'))}</span>` : ''}${openTabs.length > 1 ? `<span class="t-x" data-close="${id}">×</span>` : ''}</div>`;
  }).join('');
  $('nav-back').disabled = histPos <= 0; $('nav-fwd').disabled = histPos >= hist.length - 1;
  const on = app.online === 'online';
  $('status-chip').textContent = on ? '' : app.online === 'connecting' ? T('connecting') : `○ ${T('offline')}`;
  $('online-dot').classList.toggle('on', on);
  renderModelPill();
}
$('tabs-bar').addEventListener('click', (e) => {
  const x = e.target.closest('[data-close]');
  if (x) { e.stopPropagation(); const id = Number(x.dataset.close); openTabs = openTabs.filter((t) => t !== id); store.set('tabs', openTabs); if (current === id) selectBot(openTabs[0] ?? 0); else renderTop(); return; }
  const t = e.target.closest('[data-tab]'); if (t) selectBot(Number(t.dataset.tab));
});
$('tab-plus').addEventListener('click', () => openNewBot());
$('new-bot-btn').addEventListener('click', () => openNewBot());
$('nav-back').addEventListener('click', () => { if (histPos > 0) { histPos--; selectBot(hist[histPos], { push: false }); } });
$('nav-fwd').addEventListener('click', () => { if (histPos < hist.length - 1) { histPos++; selectBot(hist[histPos], { push: false }); } });
$('toggle-list').addEventListener('click', () => $('shell').classList.toggle('no-list'));

const VIEWS = { chat: 'view-chat', new: 'view-new', routines: 'view-routines', tasks: 'view-tasks', connections: 'view-connections', access: 'view-access', usage: 'view-usage', help: 'view-help' };
function setView(v) {
  view = v;
  for (const [k, id] of Object.entries(VIEWS)) $(id).hidden = k !== v;
  document.querySelectorAll('.rail-btn[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === (v === 'chat' || v === 'new' ? 'chats' : v)));
  if (v !== 'chat') $('side').hidden = true;
  renderTop(); renderList();
  if (v === 'routines') renderRoutines();
  if (v === 'tasks') renderTasks();
  if (v === 'connections') renderConnections();
  if (v === 'access') renderAccess();
  if (v === 'usage') renderUsage();
  if (v === 'help') renderHelp();
}
document.querySelectorAll('.rail-btn[data-view]').forEach((b) => b.addEventListener('click', () => (b.dataset.view === 'chats' ? selectBot(current, { push: false }) : setView(b.dataset.view))));
$('rail-usage').addEventListener('click', () => setView('usage'));
$('rail-more').addEventListener('click', (e) => { e.stopPropagation(); openMore(); });

function selectBot(id, { push = true } = {}) {
  if (!botById(id)) id = 0;
  if (current !== id) { messages = []; lastSig = ''; renderMessages.done = false; }
  current = id;
  if (!openTabs.includes(id)) { openTabs.push(id); store.set('tabs', openTabs); }
  if (push && hist[histPos] !== id) { hist = hist.slice(0, histPos + 1); hist.push(id); histPos = hist.length - 1; }
  dividerAt = seen[id] ?? 0;
  setView('chat');
  paintThread(); loadThreads();
  renderComposer();
  loadState(true);
  if (!$('side').hidden) renderSide();
}
function renderComposer() {
  const b = botById(current) ?? { name: 'ApeX' };
  if ($('input')) $('input').placeholder = T('messageTo', b.name);
}

// ── Threads (Hauptchat + weitere pro Bot) ─────────
let threadList = [];
function paintThread() {
  const th = threadList.find((x) => x.id === curThread());
  if ($('thread-name')) $('thread-name').textContent = th && !th.main ? th.title : T('mainChat');
}
async function loadThreads() {
  try { threadList = (await api('GET', `/api/desktop/bots/${current}/threads`)).threads || []; } catch { threadList = []; }
  paintThread();
  return threadList;
}
function switchThread(id) {
  if (curThread() === id) return;
  threadOf[current] = id; messages = []; lastSig = ''; renderMessages.done = false;
  paintThread(); loadState(true);
}
async function openThreadMenu() {
  const menu = $('thread-menu');
  if (!menu.hidden) { menu.hidden = true; return; }
  await loadThreads();
  const cur = curThread();
  menu.innerHTML = threadList.map((x) => `<button type="button" role="menuitem" class="th-item ${x.id === cur ? 'on' : ''}" data-th="${x.id}"><span>${esc(x.main ? T('mainChat') : x.title)}</span>${x.busy ? '<i class="th-busy"></i>' : ''}${x.id === cur ? '<b>✓</b>' : ''}</button>`).join('')
    + `<hr><button type="button" class="th-item" data-th-new>＋ ${esc(T('newThread'))}</button>`
    + (cur ? `<button type="button" class="th-item" data-th-ren>${esc(T('renameThread'))}</button><button type="button" class="th-item danger" data-th-del>${esc(T('deleteThread'))}</button>` : '');
  menu.hidden = false;
}
document.addEventListener('click', async (e) => {
  if (e.target.closest('#thread-pick')) { e.stopPropagation(); openThreadMenu(); return; }
  const menu = $('thread-menu');
  if (!menu || menu.hidden) return;
  const it = e.target.closest('.th-item');
  if (!it) { menu.hidden = true; return; }
  menu.hidden = true;
  if (it.dataset.th !== undefined) { switchThread(Number(it.dataset.th)); return; }
  if (it.hasAttribute('data-th-new')) {
    const title = await askText(T('newThread'), '');
    if (title == null) return;
    try { const r = await api('POST', `/api/desktop/bots/${current}/threads`, { title: title || T('newThread') }); threadList.push(r.thread); switchThread(r.thread.id); } catch (err) { toast(cleanErr(err)); }
    return;
  }
  if (it.hasAttribute('data-th-ren')) {
    const th = threadList.find((x) => x.id === curThread());
    const title = await askText(T('renameThread'), th?.title || '');
    if (!title) return;
    await api('PATCH', `/api/desktop/threads/${curThread()}`, { title }).catch((err) => toast(cleanErr(err)));
    await loadThreads();
    return;
  }
  if (it.hasAttribute('data-th-del')) {
    if (!confirm(T('confirmDeleteThread'))) return;
    await api('DELETE', `/api/desktop/threads/${curThread()}`).catch((err) => toast(cleanErr(err)));
    threadOf[current] = 0; await loadThreads(); loadState(true);
  }
});

// ── Chat ─────────────────────────────────────────
let working = []; let sending = false; let replyTo = null; let chatPrefs = { bot: -1, prefs: {} }; // eslint-disable-line no-unused-vars
async function loadState(force) {
  try {
    if (chatPrefs.bot !== current) { const id = current; api('GET', `/api/desktop/bots/${id}/prefs`).then((r) => { chatPrefs = { bot: id, prefs: r.prefs || {} }; sidePrefs = r.prefs; lastSig = ''; renderMessages(); }).catch(() => {}); chatPrefs = { bot: id, prefs: {} }; }
    const s = await api('GET', `/api/desktop/state?botId=${current}&threadId=${curThread()}`).catch((e) => { if (e.status === 404 && curThread()) { threadOf[current] = 0; paintThread(); } throw e; });
    if (Number(s.botId) !== current || Number(s.threadId || 0) !== curThread()) return;
    messages = s.messages || []; working = s.working || []; stateData = s;
    app.approvals = s.approvals || [];
    const top = messages.filter((m) => m.role !== 'user' && m.kind !== 'log').at(-1);
    if (top && view === 'chat') { seen[current] = Math.max(seen[current] ?? 0, top.id); store.set('seen', seen); }
  } catch { /* offline */ }
  if (force) lastSig = '';
  renderMessages();
}
const ICON = {
  react: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1.8 2 5.2 2 7 0M9 9.5h.01M15 9.5h.01"/></svg>',
  reply: '<svg viewBox="0 0 24 24"><path d="M10 8L5 12l5 4M5 12h10a4 4 0 0 1 4 4v2"/></svg>',
  more: '<svg viewBox="0 0 24 24"><path d="M6 12h.01M12 12h.01M18 12h.01"/></svg>',
};
function dayLabel(ms) { const loc = lang === 'de' ? 'de-DE' : lang; return new Date(ms).toLocaleDateString(loc, { weekday: 'short', day: 'numeric', month: 'short' }); }
function questionCard(m) {
  const q = m.meta || {}; const done = messages.some((x) => x.role === 'user' && x.id > m.id);
  return `<div class="q-card ${done ? 'done' : ''}" data-q="${m.id}"><button type="button" class="q-x" data-q-skip="${m.id}" aria-label="${esc(T('skip'))}">×</button><p>${esc(m.text)}</p>${(q.options || []).map((o) => `<button type="button" class="q-opt" data-q-opt="${esc(o.key)}" ${done ? 'disabled' : ''}><span class="q-key">${esc(o.key)}</span><span><b>${esc(o.title)}</b><small>${esc(o.desc || '')}</small></span>${o.recurring ? '<span class="q-rec">⏰</span>' : ''}</button>${o.free ? `<textarea class="q-free" data-q-free rows="2" placeholder="${esc(T('yourAnswer'))}" hidden></textarea>` : ''}`).join('')}<div class="q-foot"><button type="button" class="btn ghost small" data-q-skip="${m.id}" ${done ? 'disabled' : ''}>${esc(T('skip'))}</button><button type="button" class="btn small" data-q-done="${m.id}" ${done ? 'disabled' : ''}>${esc(T('done'))}</button></div></div>`;
}
function routineCardHtml(m) {
  const c = m.meta || {};
  return `<div class="rt-card"><div class="rt-card-top">⏰ <b>${esc(c.name || m.text)}</b></div><div class="rt-pills">${(c.pills || []).map((p, i) => `<span class="${i % 2 ? 'rt-w' : 'rt-p'}">${esc(p)}</span>`).join('')}</div>${c.nextRun ? `<small>${esc(T('nextRun'))}: ${esc(new Date(c.nextRun).toLocaleString(lang === 'de' ? 'de-DE' : lang, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</small>` : ''}<button type="button" class="btn ghost small" data-open-routines>${esc(T('open'))}</button></div>`;
}
function renderMessages() {
  const b = botById(current) ?? { name: 'ApeX', main: true };
  const isWorking = working.includes(current);
  const sig = JSON.stringify([current, messages.map((m) => m.id), isWorking, (app.approvals || []).map((a) => a.id), lang, b.color, store.get('reacts', {})]);
  if (sig === lastSig) return;
  const sc = $('chat-scroll');
  const atBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80;
  lastSig = sig;
  const cc = chatPrefs.bot === current ? chatPrefs.prefs.chatColor : '';
  const bubble = cc === 'none' ? '#3a3a3a' : (cc || (b.main ? MAIN_COLOR : (b.color || COLORS[0])));
  document.documentElement.style.setProperty('--user-bg', bubble);
  document.documentElement.style.setProperty('--user-fg', textOn(bubble));
  const reacts = store.get('reacts', {});
  let html = ''; let lastDay = ''; let pending = []; let lastUser = null; let divider = false;
  if (!messages.length && !isWorking) html += `<li class="chat-empty">${face(b, 72)}<h2>${esc(b.name)}</h2><p>${esc(b.main ? T('mainNote') : (b.description || ''))}</p></li>`;
  for (const m of messages) {
    const day = dayLabel(m.created);
    if (day !== lastDay) { html += `<li class="time-sep">${esc(day)}</li>`; lastDay = day; }
    if (!divider && dividerAt && m.id > dividerAt && m.role !== 'user' && m.kind !== 'log') { divider = true; html += `<li class="new-div"><span>${esc(T('newDivider'))}</span></li>`; }
    if (m.role === 'user') { lastUser = m; pending = []; html += `<li class="msg user" data-mid="${m.id}"><div class="bubble">${esc(m.text)}</div>${reacts[m.id] ? `<span class="reacted">${esc(reacts[m.id])}</span>` : ''}<div class="msg-actions"><button type="button" class="ma" data-react="${m.id}" title="${esc(T('react'))}">${ICON.react}</button><button type="button" class="ma" data-reply="${m.id}" title="${esc(T('reply'))}">${ICON.reply}</button><button type="button" class="ma" data-copy="${m.id}" title="${esc(T('copyText'))}">${ICON.more}</button></div></li>`; continue; }
    if (m.kind === 'log' || m.role === 'system') { pending.push(m); continue; }
    if (m.kind === 'approval') { pending.push(m); continue; }
    let steps = '';
    if (pending.length) {
      const secs = Math.max(1, Math.round((m.created - (lastUser?.created ?? pending[0].created)) / 1000));
      steps = `<details class="steps"><summary>${esc(T('steps', pending.length, secs))} ›</summary><ol>${pending.map((p) => `<li>${esc(stepText(p.text))}</li>`).join('')}</ol></details>`;
      pending = [];
    }
    let body;
    if (m.kind === 'question') body = questionCard(m);
    else if (m.kind === 'routine') body = routineCardHtml(m);
    else if (m.kind === 'credit') { const c = m.meta || {}; const done = messages.some((x) => x.id > m.id && x.kind === 'media'); body = `<div class="credit-card ${done ? 'done' : ''}"><div class="cc-top">✦ <b>${esc(T(c.type === 'video' ? 'creditVideo' : 'creditImage'))}</b></div><p>${esc(m.text)}</p><small>${esc(T('creditPrice', c.price, c.balance))}</small><div class="row"><button type="button" class="btn small" data-credit="${c.requestId}:allow">${esc(T('allow'))}</button><button type="button" class="btn ghost small" data-credit="${c.requestId}:skip">${esc(T('skip'))}</button><button type="button" class="btn ghost small" data-credit="${c.requestId}:never">${esc(T('dontAskAgain'))}</button></div></div>`; }
    else if (m.kind === 'media') body = `<div class="media-box" data-media="${esc(m.meta?.mediaId || '')}"><span class="spinner"></span></div><small class="muted">${esc(m.text)}</small>`;
    else if (m.kind === 'update') body = `<div class="bubble upd"><small>${esc(T('updateFrom', m.meta?.name || ''))}</small>${richText(m.text)}</div>`;
    else body = `<div class="bubble">${richText(m.text)}</div>`;
    html += `<li class="msg bot" data-mid="${m.id}">${steps}${body}${reacts[m.id] ? `<span class="reacted">${esc(reacts[m.id])}</span>` : ''}<div class="msg-actions"><button type="button" class="ma" data-react="${m.id}" title="${esc(T('react'))}">${ICON.react}</button><button type="button" class="ma" data-reply="${m.id}" title="${esc(T('reply'))}">${ICON.reply}</button><button type="button" class="ma" data-copy="${m.id}" title="${esc(T('copyText'))}">${ICON.more}</button></div></li>`;
  }
  if (pending.length && isWorking) html += `<li class="msg bot"><details class="steps" open><summary>${esc(T('steps', pending.length, Math.max(1, Math.round((Date.now() - (lastUser?.created ?? Date.now())) / 1000))))} ›</summary><ol>${pending.map((p) => `<li>${esc(stepText(p.text))}</li>`).join('')}</ol></details></li>`;
  for (const a of app.approvals || []) html += `<li class="approval"><p>${esc(a.summary)}</p><div class="row"><button type="button" class="btn small" data-approve="${a.id}">${esc(T('allow'))}</button><button type="button" class="btn ghost small" data-deny="${a.id}">${esc(T('deny'))}</button></div></li>`;
  if (isWorking) html += `<li class="msg bot typing"><span class="dots"><i></i><i></i><i></i></span></li>`;
  $('msgs').innerHTML = html;
  if (atBottom || !renderMessages.done) sc.scrollTop = sc.scrollHeight;
  renderMessages.done = true;
}
$('msgs').addEventListener('click', async (e) => {
  const el = (s) => e.target.closest(s);
  if (el('[data-approve]') || el('[data-deny]')) {
    const id = Number((el('[data-approve]') || el('[data-deny]')).dataset.approve || el('[data-deny]')?.dataset.deny);
    try { await api('POST', '/api/desktop/approvals', { id, allow: !!el('[data-approve]') }); } catch (err) { toast(cleanErr(err)); }
    return loadState(true);
  }
  if (el('[data-open-routines]')) return setView('routines');
  const opt = el('[data-q-opt]');
  if (opt) {
    const card = opt.closest('.q-card');
    card.querySelectorAll('.q-opt').forEach((o) => o.classList.toggle('sel', o === opt));
    const free = card.querySelector('[data-q-free]');
    if (free) { free.hidden = opt.dataset.qOpt !== 'D'; if (!free.hidden) free.focus(); }
    return;
  }
  if (el('[data-q-skip]')) { el('[data-q-skip]').closest('.q-card').classList.add('done'); return sendText(T('skip')); }
  if (el('[data-q-done]')) {
    const card = el('[data-q-done]').closest('.q-card');
    const sel = card.querySelector('.q-opt.sel');
    if (!sel) return toast(T('questionX'));
    const free = card.querySelector('[data-q-free]');
    const text = sel.dataset.qOpt === 'D' ? (free?.value.trim() || '') : `${sel.querySelector('b').textContent} – ${sel.querySelector('small').textContent}`;
    if (!text) return free?.focus();
    return sendText(text);
  }
  if (el('[data-react]')) { const id = el('[data-react]').dataset.react; const r = store.get('reacts', {}); r[id] = r[id] ? '' : '❤️'; store.set('reacts', r); lastSig = ''; return renderMessages(); }
  if (el('[data-reply]')) { const m = messages.find((x) => x.id === Number(el('[data-reply]').dataset.reply)); if (m) { replyTo = m; $('input').value = `> ${String(m.text).slice(0, 80)}\n`; $('input').focus(); autoGrow(); } return; }
  if (el('[data-copy]')) { const m = messages.find((x) => x.id === Number(el('[data-copy]').dataset.copy)); if (m) { await window.apex.copy(m.text); toast(T('copied')); } }
});
async function sendText(text) {
  if (!text || sending) return;
  sending = true; $('send').disabled = true;
  try {
    await api('POST', '/api/desktop/messages', { text, botId: current, threadId: curThread() });
    if (!working.includes(current)) working = [...working, current];
    await loadState(true); loadBots();
    return true;
  } catch (err) { toast(err.status === 409 ? T('pcOffline') : cleanErr(err)); return false; } finally { sending = false; $('send').disabled = false; }
}
$('composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('input').value.trim();
  if (await sendText(text)) { $('input').value = ''; replyTo = null; autoGrow(); }
});
$('input').addEventListener('keydown', (e) => {
  const enterSends = store.get('enterSends', true);
  if (e.key === 'Enter' && !e.isComposing && (enterSends ? !e.shiftKey : (e.ctrlKey || e.metaKey))) { e.preventDefault(); $('composer').requestSubmit(); }
});
function autoGrow() { const el = $('input'); el.style.height = 'auto'; el.style.height = `${Math.min(180, el.scrollHeight)}px`; }
$('input').addEventListener('input', autoGrow);
$('comp-stop').addEventListener('click', () => { window.apex.stop(); toast(T('stopped')); });
$('comp-plus').addEventListener('click', (e) => { e.stopPropagation(); openPop('plus-menu', $('comp-plus'), 'up'); });
$('pm-routine').addEventListener('click', () => { hidePops(); setView('routines'); $('rt-form').hidden = false; $('rt-bot').value = String(current); });
$('pm-stop').addEventListener('click', () => { hidePops(); window.apex.stop(); toast(T('stopped')); });
let rec = null;
function dictate(btn) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return toast(T('voiceSoon'));
  if (rec) { rec.stop(); return; }
  rec = new SR(); rec.lang = { de: 'de-DE', en: 'en-US', es: 'es-ES', fr: 'fr-FR', it: 'it-IT', tr: 'tr-TR' }[lang] || 'de-DE'; rec.interimResults = false;
  btn.classList.add('on');
  rec.onresult = (ev) => { $('input').value += (($('input').value ? ' ' : '') + ev.results[0][0].transcript); autoGrow(); };
  rec.onerror = () => toast(T('voiceSoon'));
  rec.onend = () => { btn.classList.remove('on'); rec = null; };
  try { rec.start(); } catch { rec = null; btn.classList.remove('on'); toast(T('voiceSoon')); }
}
$('comp-mic').addEventListener('click', () => dictate($('comp-mic')));
$('comp-voice').addEventListener('click', () => toast(T('voiceSoon')));

// ── Bot erstellen ────────────────────────────────
function openNewBot() {
  nb = { color: COLORS[Math.floor(Math.random() * 10)], face: Math.floor(Math.random() * window.Faces.count) };
  $('nb-name').value = ''; $('nb-desc').value = ''; $('nb-err').textContent = '';
  $('nb-model').innerHTML = models.map((m) => `<option value="${esc(m.id)}">${esc(m.id === 'apex' ? 'ApeX' : `${m.name}${m.model ? ` · ${m.model}` : ''}`)}</option>`).join('');
  paintNb(); renderSugg(); setView('new'); $('nb-name').focus();
}
function paintNb() {
  $('nb-face').innerHTML = window.Faces.face(nb.face, nb.color, { size: 120 });
  $('nb-colors').innerHTML = COLORS.map((c) => `<button type="button" class="sw ${c === nb.color ? 'sel' : ''}" style="background:${c}" data-color="${c}" aria-label="${c}"></button>`).join('');
  $('nb-shapes').innerHTML = Array.from({ length: window.Faces.count }, (_, i) => `<button type="button" class="shape ${i === nb.face ? 'sel' : ''}" data-shape="${i}">${window.Faces.face(i, nb.color, { size: 34, blink: false })}</button>`).join('');
}
$('nb-colors').addEventListener('click', (e) => { const s = e.target.closest('[data-color]'); if (s) { nb.color = s.dataset.color; paintNb(); } });
$('nb-shapes').addEventListener('click', (e) => { const s = e.target.closest('[data-shape]'); if (s) { nb.face = Number(s.dataset.shape); paintNb(); } });
function renderSugg() {
  $('nb-sugg').innerHTML = T('sugg').map(([n, d, f, c], i) => `<button type="button" class="sugg" data-sugg="${i}">${window.Faces.face(f, c, { size: 34 })}<b>${esc(n)}</b><small>${esc(d)}</small></button>`).join('');
}
$('nb-sugg').addEventListener('click', (e) => {
  const s = e.target.closest('[data-sugg]'); if (!s) return;
  const [n, d, f, c] = T('sugg')[Number(s.dataset.sugg)];
  $('nb-name').value = n; $('nb-desc').value = d; nb.face = f; nb.color = c; paintNb();
});
$('nb-create').addEventListener('click', async () => {
  const name = $('nb-name').value.trim(); $('nb-err').textContent = '';
  if (!name) { $('nb-err').textContent = T('needName'); $('nb-name').focus(); return; }
  $('nb-create').disabled = true;
  try {
    const { bot } = await api('POST', '/api/desktop/bots', { name, description: $('nb-desc').value.trim(), color: nb.color, face: nb.face, model: $('nb-model').value });
    bots.push(bot); toast(T('created')); await loadBots(); selectBot(bot.id);
  } catch (err) { $('nb-err').textContent = cleanErr(err); } finally { $('nb-create').disabled = false; }
});

// ── Module ───────────────────────────────────────
const WD = () => (lang === 'de' ? ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
async function renderRoutines() {
  $('rt-bot').innerHTML = bots.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join('');
  $('rt-weekday').innerHTML = WD().map((d, i) => `<option value="${i}">${esc(d)}</option>`).join('');
  syncRtForm();
  try {
    const { routines } = await api('GET', '/api/desktop/routines');
    $('rt-list').innerHTML = routines.length ? routines.map((r) => { const b = botById(r.botId) ?? { name: '?' }; return `<li class="rt-item">${face(b, 30)}<div class="rt-main"><b>${esc(r.name)}</b><div class="rt-pills">${r.card.pills.map((p, i) => `<span class="${i % 2 ? 'rt-w' : 'rt-p'}">${esc(p)}</span>`).join('')}</div><small>${esc(b.name)}${r.nextRun ? ` · ${esc(T('nextRun'))}: ${esc(new Date(r.nextRun).toLocaleString(lang === 'de' ? 'de-DE' : lang, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}` : ''}</small></div><label class="switch"><input type="checkbox" data-rt-toggle="${r.id}" ${r.enabled ? 'checked' : ''}><i></i></label><button type="button" class="icon-btn" data-rt-del="${r.id}" title="${esc(T('delete'))}">×</button></li>`; }).join('') : `<li class="empty-list">${esc(T('noRoutines'))}</li>`;
  } catch (err) { $('rt-list').innerHTML = `<li class="empty-list">${esc(cleanErr(err))}</li>`; }
}
function syncRtForm() { const r = $('rt-repeat').value; $('rt-weekday').hidden = r !== 'weekly'; $('rt-date').hidden = r !== 'once'; }
$('rt-repeat').addEventListener('change', syncRtForm);
$('rt-new').addEventListener('click', () => { $('rt-form').hidden = !$('rt-form').hidden; if (!$('rt-time').value) $('rt-time').value = '08:00'; $('rt-name').focus(); });
$('rt-cancel').addEventListener('click', () => { $('rt-form').hidden = true; });
$('rt-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('POST', '/api/desktop/routines', { name: $('rt-name').value, prompt: $('rt-prompt').value, botId: Number($('rt-bot').value), repeat: $('rt-repeat').value, weekday: Number($('rt-weekday').value), date: $('rt-date').value, time: $('rt-time').value });
    $('rt-form').hidden = true; $('rt-name').value = ''; $('rt-prompt').value = ''; toast(T('routineCreated')); renderRoutines();
  } catch (err) { toast(cleanErr(err)); }
});
$('rt-list').addEventListener('click', async (e) => {
  const d = e.target.closest('[data-rt-del]');
  if (d) { try { await api('DELETE', `/api/desktop/routines/${d.dataset.rtDel}`); renderRoutines(); } catch (err) { toast(cleanErr(err)); } }
});
$('rt-list').addEventListener('change', async (e) => {
  const t = e.target.closest('[data-rt-toggle]');
  if (t) { try { await api('PATCH', `/api/desktop/routines/${t.dataset.rtToggle}`, { enabled: t.checked }); renderRoutines(); } catch (err) { toast(cleanErr(err)); } }
});
// eslint-disable-next-line no-unused-vars
async function renderTasksLegacy() {
  const q = stateData?.queue || [];
  $('tasks-list').innerHTML = q.length ? q.map((x) => `<li class="task"><span class="st ${esc(x.status)}">${esc(T(x.status) || x.status)}</span><span>${esc(x.text)}</span></li>`).join('') : `<li class="empty-list">${esc(T('noTasks'))}</li>`;
  $('act-log').innerHTML = (app.log || []).slice(-60).reverse().map((l) => `<li>${esc(l)}</li>`).join('');
}
$('tasks-stop').addEventListener('click', () => { window.apex.stop(); toast(T('stopped')); });
async function renderConnections() {
  await loadModels();
  $('conn-list').innerHTML = models.map((m) => `<li class="conn">${m.id === 'apex' ? window.Faces.face(0, MAIN_COLOR, { size: 30 }) : provIcon(PROVIDERS.find((p) => p.id === m.provider) || PROVIDERS.at(-1))}<div><b>${esc(m.id === 'apex' ? T('apexModels') : m.name)}</b><small>${esc(m.id === 'apex' ? T('standard') : `${m.model || ''}${m.last4 ? ` · ••••${m.last4}` : ''}`)}</small></div>${m.id === 'apex' ? '' : `<button type="button" class="btn ghost small" data-key-del="${esc(m.id.slice(4))}">${esc(T('remove'))}</button>`}</li>`).join('');
}
$('conn-add').addEventListener('click', () => openKeyModal(() => renderConnections()));
$('conn-list').addEventListener('click', async (e) => {
  const d = e.target.closest('[data-key-del]'); if (!d) return;
  try { await api('DELETE', `/api/desktop/keys/${d.dataset.keyDel}`); await loadBots(); renderConnections(); } catch (err) { toast(cleanErr(err)); }
});
function renderAccess() {
  $('access-mode').innerHTML = `<label class="set-row"><div><b>${esc(T('permMode'))}</b></div><select id="acc-perm"><option value="ask">${esc(T('permAsk'))}</option><option value="workspace">${esc(T('permWs'))}</option><option value="full">${esc(T('permFull'))}</option></select></label><label class="set-row"><div><b>${esc(T('preview'))}</b><small>${esc(T('previewSub'))}</small></div><label class="switch"><input type="checkbox" id="acc-preview" ${app.previewEnabled ? 'checked' : ''}><i></i></label></label>`;
  $('acc-perm').value = app.permission || 'ask';
  $('acc-perm').addEventListener('change', (e) => window.apex.setPermission(e.target.value));
  $('acc-preview').addEventListener('change', (e) => window.apex.setPreview(e.target.checked));
  renderPerms($('access-list'));
}
function renderUsage() {
  const u = usage;
  if (!u) { $('usage-card').innerHTML = `<p class="muted">${esc(T('offline'))}</p>`; return; }
  const pct = u.unlimited ? 0 : Math.min(100, Math.round(u.percent || 0));
  $('usage-card').innerHTML = `<div class="u-big">${u.unlimited ? '∞' : esc(String(u.left ?? 0))}<small>${esc(u.unlimited ? T('unlimited') : T('left'))}</small></div>${u.unlimited ? '' : `<div class="u-bar"><i style="width:${pct}%"></i></div><p class="muted">${esc(T('usageToday'))}: ${esc(String(u.used))} / ${esc(String(u.limit))}</p>`}${u.resetsAt ? `<p class="muted">${esc(T('resets'))}: ${esc(new Date(u.resetsAt).toLocaleString(lang === 'de' ? 'de-DE' : lang, { weekday: 'short', hour: '2-digit', minute: '2-digit' }))}</p>` : ''}<p class="muted">${esc(T('activeRoutines'))}: ${esc(String(u.routines || 0))}</p>`;
}
function renderHelp() {
  $('help-card').innerHTML = T('helpItems').map(([q, a]) => `<details class="help-q"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('') + `<p class="muted">Version ${esc(app.version || '')}</p>`;
}

// ── Bausteine für Einstellungs-Seiten ────────────
const ui = () => app.ui || {};
const uiOn = (k, def = true) => (ui()[k] === undefined ? def : !!ui()[k]);
const sw = (attrs, on, dis) => `<label class="switch"><input type="checkbox" ${attrs} ${on ? 'checked' : ''} ${dis ? 'disabled' : ''}><i></i></label>`;
const row = (label, desc, ctl, extra = '') => `<div class="s-row ${extra}"><div class="s-txt"><b>${esc(label)}</b>${desc ? `<small>${esc(desc)}</small>` : ''}</div><div class="s-ctl">${ctl}</div></div>`;
const sel = (attrs, opts, val) => `<select ${attrs}>${opts.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
const uiToggle = (k, def = true, dis = false) => sw(`data-ui="${k}"`, uiOn(k, def), dis);
const uiSelect = (k, opts, def) => sel(`data-ui-sel="${k}"`, opts, ui()[k] ?? def);
const sec = (title, body, right = '') => `<section class="s-sec">${title ? `<div class="s-sec-h"><h3>${esc(title)}</h3>${right}</div>` : ''}<div class="s-card">${body}</div></section>`;
const soon = (title) => `<h1>${esc(title)}</h1><div class="empty-state">${window.Faces.face(0, MAIN_COLOR, { size: 56 })}<p>${esc(T('soonAvail'))}</p></div>`;
const ICONS = {
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/></svg>',
  eye: '<svg viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  bell: '<svg viewBox="0 0 24 24"><path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4"/></svg>',
  mic: '<svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  key: '<svg viewBox="0 0 24 24"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/></svg>',
  user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
  card: '<svg viewBox="0 0 24 24"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>',
  gift: '<svg viewBox="0 0 24 24"><rect x="3" y="8" width="18" height="13" rx="1"/><path d="M12 8v13M3 12h18M12 8c-2-4-6-4-6-1s6 1 6 1 6 2 6-1-4-3-6 1"/></svg>',
  phone: '<svg viewBox="0 0 24 24"><rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/></svg>',
  app: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M3 8h18"/></svg>',
  island: '<svg viewBox="0 0 24 24"><rect x="6" y="4" width="12" height="5" rx="2.5"/><rect x="3" y="2" width="18" height="20" rx="3"/></svg>',
  dock: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M17 7v10"/></svg>',
  cursor: '<svg viewBox="0 0 24 24"><path d="M5 3l13 7-6 2-2 6z"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
  sparkle: '<svg viewBox="0 0 24 24"><path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/></svg>',
  provider: '<svg viewBox="0 0 24 24"><path d="M12 2l9 5v10l-9 5-9-5V7z"/></svg>',
  smile: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1.8 2 5.2 2 7 0M9 9.5h.01M15 9.5h.01"/></svg>',
  bot: '<svg viewBox="0 0 24 24"><rect x="4" y="7" width="16" height="12" rx="4"/><path d="M12 3v4M9 13h.01M15 13h.01"/></svg>',
  brain: '<svg viewBox="0 0 24 24"><path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 6 0V4zM15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-6 0"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>',
  globe: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  link: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/></svg>',
  users: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0M16 4.5a3.5 3.5 0 0 1 0 7M18 13.5a6 6 0 0 1 4 6.5"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
  disk: '<svg viewBox="0 0 24 24"><ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></svg>',
  remote: '<svg viewBox="0 0 24 24"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
  import: '<svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></svg>',
  transfer: '<svg viewBox="0 0 24 24"><path d="M4 8h14l-3-3M20 16H6l3 3"/></svg>',
  flask: '<svg viewBox="0 0 24 24"><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/></svg>',
  apps: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>',
  skill: '<svg viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg>',
  chev: '<svg viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
  hash: '<svg viewBox="0 0 24 24"><path d="M5 9h14M5 15h14M10 4L8 20M16 4l-2 16"/></svg>',
  folder: '<svg viewBox="0 0 24 24"><path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  check: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/></svg>',
  warn: '<svg viewBox="0 0 24 24"><path d="M12 3l10 18H2zM12 10v5M12 18h.01"/></svg>',
  help: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7M12 17h.01"/></svg>',
  book: '<svg viewBox="0 0 24 24"><path d="M4 4h6a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4zM20 4h-6a3 3 0 0 0-3 3"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg>',
  flag: '<svg viewBox="0 0 24 24"><path d="M5 21V4h11l-2 4 2 4H5"/></svg>',
};
let full = null; // { kind: 'me'|'server'|'market', cat }
function openFull(kind, cat) {
  full = { kind, cat: cat || { me: 'general', server: 'providers', market: 'apps' }[kind] };
  $('shell').classList.add('full-on');
  $('full').hidden = false; $('main').hidden = true; $('list-col').hidden = true; $('side').hidden = true;
  document.querySelectorAll('.rail-btn').forEach((b) => b.classList.toggle('active', (kind === 'me' && b.id === 'rail-settings') || (kind === 'server' && b.id === 'rail-more') || (kind === 'market' && b.id === 'rail-store')));
  renderFull();
}
function closeFull() { full = null; $('shell').classList.remove('full-on'); $('full').hidden = true; $('main').hidden = false; $('list-col').hidden = false; }
const CATS = {
  me: () => [
    [null, [['general', 'gear', T('sGeneral')], ['look', 'eye', T('sLook')], ['notify', 'bell', T('sNotify')], ['dictation', 'mic', T('sDictation')], ['keyboard', 'key', T('sKeyboard')]]],
    [T('account'), [['profile', 'user', T('sProfile')], ['billing', 'card', T('sBilling')], ['invite', 'gift', T('sInvite')], ['mobile', 'phone', T('sMobile')]]],
    [T('thisComputer'), [['behavior', 'app', T('sBehavior')], ['island', 'island', 'Dynamic Island'], ['dock', 'dock', T('sDock')], ['pc', 'cursor', T('sPc')], ['updates', 'refresh', T('sUpdates')]]],
  ],
  server: () => [
    [null, [['general', 'gear', T('sGeneral')], ['providers', 'provider', T('sProviders')], ['persona', 'smile', T('sPersona')]]],
    ['Bots', [['botdefaults', 'bot', T('sBotDefaults')], ['memory', 'brain', T('sMemory')], ['vault', 'lock', T('sVault')], ['browsers', 'globe', T('sBrowsers')], ['routines', 'clock', T('routines')], ['websites', 'link', T('sWebsites')]]],
    [T('sPeople'), [['members', 'users', T('sMembers')], ['perms', 'shield', T('sPerms')], ['audit', 'list', T('sAudit')]]],
    ['Server', [['storage', 'disk', T('sStorage')], ['remote', 'remote', T('sRemote')], ['import', 'import', T('sImport')], ['transfer', 'transfer', T('sTransfer')], ['labs', 'flask', T('sLabs')]]],
  ],
  market: () => [[null, [['apps', 'apps', 'Apps'], ['bots', 'bot', 'Bots'], ['skills', 'skill', T('skills')]]]],
};
function renderFull() {
  if (!full) return;
  const q = ($('full-search')?.value || '').trim().toLowerCase();
  const head = full.kind === 'me' ? `<h2 class="f-title">${esc(T('yourSettings'))}</h2>`
    : full.kind === 'server' ? `<div class="f-server"><span class="av-square sm">A</span><b>${esc(serverName())}</b></div>`
      : `<h2 class="f-title">${esc(T('market'))}</h2>`;
  const groups = CATS[full.kind]().map(([h, items]) => {
    const vis = items.filter(([, , l]) => !q || l.toLowerCase().includes(q) || (SEARCH_WORDS[full.kind + ':' + items.find((x) => x[2] === l)[0]] || '').toLowerCase().includes(q));
    if (!vis.length) return '';
    return `${h ? `<div class="f-group">${esc(h)}</div>` : ''}${vis.map(([id, ic, l]) => `<button type="button" class="f-cat ${full.cat === id ? 'active' : ''}" data-fcat="${id}">${ICONS[ic] || ''}<span>${esc(l)}</span></button>`).join('')}`;
  }).join('');
  const foot = full.kind === 'me' ? `<button type="button" class="f-foot" data-fjump="server"><span class="av-square sm">A</span><span>${esc(T('serverSettingsOf'))}</span>${ICONS.chev}</button>`
    : full.kind === 'server' ? `<button type="button" class="f-foot" data-fjump="me">${ICONS.user}<span>${esc(T('yourSettings'))}</span>${ICONS.chev}</button>` : '';
  if (!$('full-left').dataset.kind || $('full-left').dataset.kind !== full.kind) {
    $('full-left').dataset.kind = full.kind;
    $('full-left').innerHTML = `${head}${full.kind !== 'market' ? `<label class="search f-search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input id="full-search" placeholder="${esc(T('searchSettings'))}"></label>` : ''}<nav id="full-nav"></nav><div class="f-spacer"></div>${foot}`;
    $('full-search')?.addEventListener('input', () => { renderFullNav(); });
  }
  renderFullNav(groups);
  renderPane();
}
function renderFullNav(groups) {
  if (groups === undefined) { renderFull(); return; }
  $('full-nav').innerHTML = groups || `<p class="muted small">${esc(T('noResults'))}</p>`;
}
$('full').addEventListener('click', (e) => {
  const c = e.target.closest('[data-fcat]'); if (c) { full.cat = c.dataset.fcat; renderFull(); return; }
  const j = e.target.closest('[data-fjump]'); if (j) { openFull(j.dataset.fjump); }
});
// Wörter, die die Suche zusätzlich findet
const SEARCH_WORDS = {
  'me:general': 'sprache language enter senden', 'me:look': 'theme dunkel hell schrift', 'me:notify': 'ton benachrichtigung', 'me:mobile': 'telefon handy qr',
  'me:behavior': 'autostart hintergrund wach', 'me:updates': 'version kanal beta', 'me:pc': 'steuerung bildschirm klicken', 'me:billing': 'abo plus credits',
  'server:providers': 'modelle opencode ollama gemini claude codex schlüssel api', 'server:audit': 'log protokoll', 'server:storage': 'speicher dateien',
};

// ── Deine Einstellungen ──────────────────────────
async function renderPane() {
  const el = $('full-pane'); const c = full.cat; const k = full.kind;
  el.dataset.pane = `${k}:${c}`;
  const fn = (PANES[k] || {})[c];
  el.innerHTML = fn ? await fn() : soon(c);
  el.querySelectorAll('[data-after]').forEach((x) => AFTER[x.dataset.after]?.(x));
}
const AFTER = {};
const fmtAgo = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? T('justNow') : m < 60 ? T('minAgo', m) : m < 1440 ? T('hAgo', Math.round(m / 60)) : fmtTime(ms); };
const PANES = { me: {}, server: {}, market: {} };
PANES.me.general = () => `<h1>${esc(T('sGeneral'))}</h1>${sec('', row(T('language'), T('languageSub'), sel('id="set-lang2"', window.I18N.LANGS.map(([c, f, n]) => [c, `${f} ${n}`]), lang))
  + row(T('sendKey'), T('sendKeySub'), sel('data-store="enterSends"', [['1', 'Enter'], ['0', 'Strg+Enter']], store.get('enterSends', true) ? '1' : '0'))
  + row(T('restoreWs'), T('restoreWsSub'), uiToggle('restore')))}`;
PANES.me.look = () => `<h1>${esc(T('sLook'))}</h1>${sec('', row(T('theme'), T('themeSub'), uiSelect('theme', [['dark', T('dark')], ['light', T('light')], ['system', T('system')]], 'dark'))
  + row(T('fontSize'), '', uiSelect('fontSize', [['small', T('small')], ['normal', T('normal')], ['large', T('large')]], 'normal'))
  + row(T('bubbleColor'), T('bubbleColorSub'), uiToggle('botColorBubbles')))}`;
PANES.me.notify = () => `<h1>${esc(T('sNotify'))}</h1>${sec('', row(T('notifyOn'), T('notifyOnSub'), uiToggle('notify'))
  + row(T('notifySound'), '', uiToggle('notifySound'))
  + row(T('notifyWhat'), T('notifyWhatSub'), uiSelect('notifyLevel', [['all', T('nAll')], ['mentions', T('nMentions')], ['none', T('nNone')]], 'all'))
  + row(T('muteAll'), T('muteAllSub'), uiSelect('mute', [['0', T('off')], ['1h', '1 h'], ['8h', '8 h'], ['tomorrow', T('untilTomorrow')], ['always', T('always')]], '0')))}`;
PANES.me.dictation = () => `<h1>${esc(T('sDictation'))}</h1>${sec('', row(T('dictLang'), T('dictLangSub'), uiSelect('dictLang', [['auto', T('likeApp')], ['de-DE', 'Deutsch'], ['en-US', 'English'], ['es-ES', 'Español'], ['fr-FR', 'Français'], ['it-IT', 'Italiano'], ['tr-TR', 'Türkçe']], 'auto'))
  + row(T('dictAvail'), (window.SpeechRecognition || window.webkitSpeechRecognition) ? T('dictYes') : T('dictNo'), ''))}`;
PANES.me.keyboard = () => `<h1>${esc(T('sKeyboard'))}</h1>${sec('', [['Strg+Umschalt+Esc', T('kStop')], ['Esc', T('kStopCtl')], ['Enter', T('kSend')], ['Umschalt+Enter', T('kNewline')], ['Strg+K', T('kSearch')], ['Strg+N', T('kNewBot')], ['Strg+,', T('kSettings')]].map(([kk, d]) => row(d, '', `<kbd>${esc(kk)}</kbd>`)).join(''))}`;
PANES.me.profile = () => `<h1>${esc(T('sProfile'))}</h1>${sec('', `<div class="profile-top"><span class="av-square lg">${esc((app.user || 'A')[0].toUpperCase())}</span><div><b>${esc(app.user || '–')}</b><small>${esc(T('signedInAs'))}</small></div></div>`
  + row(T('thisPc'), app.device || 'PC', `<span class="pill-st ${app.online === 'online' ? 'on' : ''}">${esc(app.online === 'online' ? T('online') : T('offline'))}</span>`)
  + row(T('openWeb'), T('profileWebSub'), `<button type="button" class="btn ghost small" data-web="/#account">${esc(T('open'))}</button>`)
  + row(T('logout'), T('logoutSub'), `<button type="button" class="btn danger small" id="me-logout">${esc(T('logout'))}</button>`))}`;
AFTER.billing = async (el) => {
  try {
    const [u, c] = await Promise.all([api('GET', '/api/desktop/usage'), api('GET', '/api/desktop/credits')]);
    el.innerHTML = row(T('plan'), T('planSub'), `<span class="plan-badge">${esc(T('planFree'))}</span>`)
      + row('✦ Credits', T('creditsSub'), `<b>${c.balance}</b>`);
    void u;
  } catch (err) { el.innerHTML = `<p class="muted">${esc(cleanErr(err))}</p>`; }
};
PANES.me.billing = () => `<h1>${esc(T('sBilling'))}</h1><div class="s-card" data-after="billing"><p class="muted">…</p></div>`;
AFTER.invite = async (el) => {
  try {
    const r = await api('GET', '/api/desktop/referral');
    el.innerHTML = `<div class="inv-top"><div><h1>${esc(T('sInvite'))}</h1><p class="muted">${esc(T('inviteSub', r.bonus))}</p></div><div class="inv-art"><span class="inv-pill pink">👤 ${esc(T('invFriend'))}</span>${window.Faces.face(0, MAIN_COLOR, { size: 54 })}<span class="inv-pill green">🎁 ${esc(T('invYou'))}</span></div></div>
      <label class="s-label">${esc(T('yourLink'))}</label><div class="copy-row"><input readonly value="${esc(r.url)}"><button type="button" class="btn small" data-copy-text="${esc(r.url)}">${esc(T('copyLink'))}</button></div>
      <div class="two-cell"><div><small>${esc(T('yourBalance'))}</small><b>${r.balance ? `${r.balance} Credits` : esc(T('none'))}</b><small class="muted">${esc(T('balanceSub'))}</small></div><div><small>${esc(T('earnedTotal'))}</small><b>${r.earned} Credits</b></div></div>
      <h3>${esc(T('friends'))} <span class="muted">${r.friends.length}</span></h3>${r.friends.length ? `<div class="s-card">${r.friends.map((f) => row(f.name, f.active ? T('friendActive') : T('friendPending'), `<small class="muted">${esc(fmtTime(f.since))}</small>`)).join('')}</div>` : `<p class="muted">${esc(T('noFriends'))}</p>`}`;
  } catch (err) { el.innerHTML = `<p class="muted">${esc(cleanErr(err))}</p>`; }
};
PANES.me.invite = () => '<div data-after="invite"></div>';
AFTER.mobile = async (el) => {
  try {
    const r = await api('GET', '/api/desktop/phones');
    const phones = r.phones.filter((p) => p.platform !== 'web' || /link|once/.test(p.via || ''));
    const PIC = { ios: '', android: '🤖', web: '🌐' };
    el.innerHTML = `<div class="cards-row">${phones.map((p) => `<div class="ph-card"><div class="ph-ic">${PIC[p.platform] || '📱'}</div><b>${esc(String(p.device).split(' · ')[0] || 'Telefon')}</b><small>${esc(p.platform === 'ios' ? 'iOS' : p.platform === 'android' ? 'Android' : 'Web')} · ${esc(T('lastActive'))}: ${esc(fmtAgo(p.lastSeen))}</small><button type="button" class="btn ghost small" data-ph-revoke="${esc(p.id)}">${esc(T('disconnect'))}</button><small class="muted">${esc(p.via?.startsWith('link') ? T('permLink') : T('oneTimeCode'))}</small></div>`).join('')}
      <button type="button" class="ph-card add" data-ph-new="link"><div class="ph-ic">＋</div><b>${esc(T('permLinkTitle'))}</b><small>${esc(T('permLinkSub'))}</small></button></div>
      ${r.links.length ? `<div class="s-card">${r.links.map((l) => row(T('permLinkTitle'), `${T('usedTimes', l.uses)} · ${T('validUntil')} ${new Date(l.expiresAt).toLocaleDateString(lang)}`, `<button type="button" class="btn ghost small" data-link-revoke="${esc(l.id)}">${esc(T('revoke'))}</button>`)).join('')}</div>` : ''}
      <p class="muted small">${esc(T('revokeNote'))}</p>`;
  } catch (err) { el.innerHTML = `<p class="muted">${esc(cleanErr(err))}</p>`; }
};
PANES.me.mobile = () => `<div class="pane-head"><div><h1>${esc(T('sMobile'))}</h1><h3>${esc(T('yourPhones'))}</h3><p class="muted">${esc(T('phonesSub'))}</p></div><div class="row">${sel('id="about-apex"', [['', T('aboutApex')], ['web', T('openWeb')], ['help', T('help')]], '')}<button type="button" class="blue-btn" data-ph-new="once">＋ ${esc(T('addPhone'))}</button></div></div><div data-after="mobile"></div>`;
PANES.me.behavior = () => `<h1>${esc(T('sBehavior'))}</h1>${sec(T('startQuit'), row(T('autostart'), T('autostartSub'), uiToggle('autostart'))
  + row(T('restoreWs'), T('restoreWsSub'), uiToggle('restore'))
  + row(T('fastConnect'), T('fastConnectSub'), uiToggle('fastConnect')))}
  ${sec(T('background'), row(T('bgRun'), T('bgRunSub'), uiToggle('background', false))
  + row(T('keepAwake'), T('keepAwakeSub'), uiToggle('keepAwake', false))
  + row(T('keepAwakeBat'), T('keepAwakeBatSub'), uiToggle('keepAwakeBattery', false, !uiOn('keepAwake', false))))}`;
PANES.me.island = () => {
  const w = Number(ui().islandW) || 100; const h = Number(ui().islandH) || 100;
  return `<h1>Dynamic Island</h1>${sec(T('behavior'), row(T('islandOn'), T('islandOnSub'), uiToggle('island'))
    + row(T('islandIdle'), T('islandIdleSub'), uiToggle('islandIdle'))
    + row(T('islandExtra'), T('islandExtraSub'), uiToggle('islandExtra'))
    + row(T('position'), T('islandPosSub'), uiSelect('islandPos', [['center', T('topCenter')], ['left', T('topLeft')], ['right', T('topRight')]], 'center'))
    + row(T('edgeGap'), `${Number.isFinite(ui().islandGap) ? ui().islandGap : 8} px`, `<input type="range" min="0" max="80" value="${Number.isFinite(ui().islandGap) ? ui().islandGap : 8}" data-ui-range="islandGap">`))}
    ${sec('Server', `<p class="muted small">${esc(T('islandServersSub'))}</p><div data-after="islandServers"></div>` + row(T('laterServers'), '', uiToggle('islandNewServers')))}
    ${sec(T('size'), `<div class="isl-preview"><div class="isl" style="width:${Math.round(260 * w / 100)}px;height:${Math.round(34 * h / 100)}px"><img src="../assets/apex-192.png" alt=""><span>${esc(T('helloReady'))}</span><i></i></div></div>`
    + row(T('width'), `${w}%`, `<input type="range" min="60" max="160" value="${w}" data-ui-range="islandW" data-live="isl">`)
    + row(T('height'), `${h}%`, `<input type="range" min="70" max="150" value="${h}" data-ui-range="islandH" data-live="isl">`), `<button type="button" class="link" id="isl-reset">${esc(T('resetDefault'))}</button>`)}`;
};
AFTER.islandServers = async (el) => {
  const devs = await serversList();
  const on = ui().islandServers || null;
  el.innerHTML = devs.map((d) => row(d.name, d.kind === 'server' ? 'Server' : T('thisPc'), sw(`data-isl-srv="${d.id}"`, !on || on.includes(d.id)))).join('');
};
AFTER.displays = async (el) => {
  const ds = await window.apex.displays();
  const cur = ui().dockDisplay || 'window';
  el.innerHTML = sel('data-ui-sel="dockDisplay"', [['window', T('withWindow')], ['primary', T('primaryDisplay')], ...ds.map((d) => [d.id, d.label])], cur);
};
PANES.me.dock = () => `<h1>${esc(T('sDock'))}</h1>${sec(T('behavior'), row(T('dockOn'), T('dockOnSub'), uiToggle('dock'))
  + row(T('position'), T('dockPosSub'), sel('data-ui-sel="dockOver" data-bool="1"', [['1', T('overApps')], ['0', T('onlyInWindow')]], uiOn('dockOver') ? '1' : '0'))
  + row('Display', T('dockDisplaySub'), '<span data-after="displays"></span>')
  + row(T('screenEdge'), T('screenEdgeSub'), uiSelect('dockEdge', [['right', T('right')], ['left', T('left')]], 'right'))
  + `<div class="s-row col"><div class="s-txt"><b>${esc(T('dockSize'))} <span class="muted" id="dock-size-v">${Number(ui().dockSize) || 100}%</span></b><small>${esc(T('dockSizeSub'))}</small></div><input type="range" min="60" max="160" value="${Number(ui().dockSize) || 100}" data-ui-range="dockSize" data-label="dock-size-v"></div>`
  + row(T('dockAutohide'), T('dockAutohideSub'), uiToggle('dockAutohide', false))
  + row(T('dockStrip'), T('dockStripSub'), uiToggle('dockStrip', false, !uiOn('dockAutohide', false)))
  + row(T('dockDone'), T('dockDoneSub'), uiToggle('dockDone'))
  + row(T('dockUnread'), T('dockUnreadSub'), uiToggle('dockUnread')))}`;
AFTER.pc = async (el) => {
  const st = await window.apex.pcStatus();
  const g = app.grants || {};
  const card = (cls, ic, title, text, btns = '') => `<div class="status-card ${cls}">${ICONS[ic]}<div><b>${esc(title)}</b><small>${esc(text)}</small>${btns}</div></div>`;
  let html;
  if (st.level === 'none') html = card('red', 'warn', T('pcNoScreen'), T('pcNoScreenSub'));
  else if (st.os === 'win32') html = card('green', 'check', T('pcReady'), T('pcReadyWin'));
  else if (st.os === 'darwin') html = st.level === 'ok' ? card('green', 'check', T('pcReady'), T('pcReadyMac'))
    : card('yellow', 'warn', T('pcMacNeeds'), T('pcMacNeedsSub'), `<div class="row">${st.accessibility ? '' : `<button type="button" class="blue-btn" data-macpref="accessibility">${esc(T('allow'))}: ${esc(T('pInput'))}</button>`}${st.screen === 'granted' ? '' : `<button type="button" class="blue-btn" data-macpref="screen">${esc(T('allow'))}: ${esc(T('pScreen'))}</button>`}</div>`);
  else html = st.level === 'ok' ? card('green', 'check', T('pcReady'), T('pcReadyX11')) : card('yellow', 'warn', T('pcWayland'), T('pcWaylandSub'));
  html += `<div class="row"><button type="button" class="btn ghost small" id="pc-recheck">${esc(T('recheck'))}</button></div>`;
  html += sec(T('appGrants'), PERMS.map(([kk, t, s]) => row(T(t), T(s), sw(`data-grant-sw="${kk}"`, g[kk] !== false))).join(''));
  el.innerHTML = html;
};
PANES.me.pc = () => `<h1>${esc(T('sPc'))}</h1><div data-after="pc"></div>`;
AFTER.updates = async (el) => {
  const u = await window.apex.update.state();
  const ch = ui().updateChannel === 'beta' ? 'beta' : 'stable';
  const stText = u.status === 'latest' ? T('updLatest', ch === 'beta' ? 'Beta' : T('stable')) : u.status === 'available' || u.status === 'downloading' ? T('updDownloading', u.version, u.progress) : u.status === 'ready' ? T('updReady', u.version) : u.status === 'unsupported' || !u.packaged ? T('updDev') : T('updFollows', ch === 'beta' ? 'Beta' : T('stable'));
  el.innerHTML = row(T('updChannel'), T('updChannelSub'), uiSelect('updateChannel', [['stable', T('stable')], ['beta', 'Beta']], 'stable'))
    + row(`Version ${app.version}`, stText, u.status === 'ready' ? `<button type="button" class="btn small" id="upd-install">${esc(T('installNow'))}</button>` : `<button type="button" class="btn ghost small" id="upd-check">${esc(T('checkUpdates'))}</button>`)
    + row(T('restartApp'), T('restartAppSub'), `<button type="button" class="btn ghost small" id="restart-idle">${esc(T('restartIdle'))}</button>`)
    + row(T('autoDownload'), T('autoDownloadSub'), uiToggle('autoDownload'))
    + row(T('autoInstall'), T('autoInstallSub'), uiToggle('autoInstall', false))
    + row(T('memberUpdates'), T('memberUpdatesSub'), uiToggle('memberUpdates'));
};
PANES.me.updates = () => `<h1>${esc(T('sUpdates'))}</h1><h3>${esc(T('apexUpdates'))}</h3><button type="button" class="wide-grey" id="open-news">${esc(T('newInApex'))}</button><div class="s-card" data-after="updates"></div>`;

// Steuerelemente der Seiten (gemeinsam)
$('full-pane').addEventListener('change', async (e) => {
  const t = e.target;
  if (t.dataset.ui) { await setUi({ [t.dataset.ui]: t.checked }); if (['keepAwake', 'dockAutohide'].includes(t.dataset.ui)) renderPane(); return; }
  if (t.dataset.uiSel) { await setUi({ [t.dataset.uiSel]: t.dataset.bool ? t.value === '1' : t.value }); if (t.dataset.uiSel === 'updateChannel') renderPane(); return; }
  if (t.dataset.uiRange) { await setUi({ [t.dataset.uiRange]: Number(t.value) }); return; }
  if (t.id === 'set-lang2') { lang = t.value; await window.apex.setLang(lang); applyLang(); renderFull(); return; }
  if (t.dataset.store) { store.set(t.dataset.store, t.value === '1'); return; }
  if (t.dataset.grantSw) { await window.apex.setGrant(t.dataset.grantSw, t.checked); return; }
  if (t.dataset.islSrv) {
    const all = (await serversList()).map((d) => d.id); let on = ui().islandServers || all;
    on = t.checked ? [...new Set([...on, Number(t.dataset.islSrv)])] : on.filter((x) => x !== Number(t.dataset.islSrv));
    await setUi({ islandServers: on }); return;
  }
  if (t.id === 'about-apex' && t.value) { if (t.value === 'web') window.apex.openUrl('/'); else openFull('me', 'general'); t.value = ''; }
});
$('full-pane').addEventListener('input', (e) => {
  const t = e.target;
  if (t.dataset.label) $(t.dataset.label).textContent = `${t.value}%`;
  if (t.dataset.live === 'isl') {
    const isl = $('full-pane').querySelector('.isl');
    const w = t.dataset.uiRange === 'islandW' ? Number(t.value) : Number(ui().islandW) || 100; const h = t.dataset.uiRange === 'islandH' ? Number(t.value) : Number(ui().islandH) || 100;
    isl.style.width = `${Math.round(260 * w / 100)}px`; isl.style.height = `${Math.round(34 * h / 100)}px`;
    t.closest('.s-row').querySelector('small').textContent = `${t.value}%`;
  }
});
$('full-pane').addEventListener('click', async (e) => {
  const el = (s) => e.target.closest(s);
  if (el('#me-logout')) return logout();
  if (el('#isl-reset')) { await setUi({ islandW: 100, islandH: 100, islandX: 0, islandGap: 8, islandPos: 'center' }); return renderPane(); }
  if (el('#upd-check')) { el('#upd-check').disabled = true; await window.apex.update.run(); return renderPane(); }
  if (el('#upd-install')) { await window.apex.update.install(); return toast(T('restartSoon')); }
  if (el('#restart-idle')) { await window.apex.restartIdle(); return toast(T('restartSoon')); }
  if (el('#open-news')) return openNews();
  if (el('#pc-recheck')) return renderPane();
  if (el('[data-macpref]')) { await window.apex.openMacPrefs(el('[data-macpref]').dataset.macpref); return; }
  if (el('[data-copy-text]')) { await window.apex.copy(el('[data-copy-text]').dataset.copyText); return toast(T('copied')); }
  if (el('[data-ph-revoke]')) { try { await api('POST', '/api/desktop/phones/revoke', { id: el('[data-ph-revoke]').dataset.phRevoke }); toast(T('disconnected')); } catch (err) { toast(cleanErr(err)); } return renderPane(); }
  if (el('[data-link-revoke]')) { await api('DELETE', `/api/desktop/phones/links/${el('[data-link-revoke]').dataset.linkRevoke}`).catch(() => {}); return renderPane(); }
  if (el('[data-ph-new]')) return phoneModal(el('[data-ph-new]').dataset.phNew);
});
async function setUi(patch) { app.ui = await window.apex.setUi(patch); }
async function phoneModal(kind) {
  try {
    const r = await api('POST', '/api/desktop/phones/code', { kind });
    const qr = r.qrDataUrl;
    showModal(`<h2>${esc(kind === 'link' ? T('permLinkTitle') : T('addPhone'))}</h2><p class="muted">${esc(kind === 'link' ? T('permLinkInfo') : T('phoneQrInfo'))}</p>${qr ? `<img class="qr" src="${qr}" alt="QR">` : ''}<div class="copy-row"><input readonly value="${esc(r.url)}"><button type="button" class="btn small" data-copy-text="${esc(r.url)}">${esc(T('copyLink'))}</button></div>${kind === 'once' ? `<p class="muted small">${esc(T('phoneOnce'))}</p>` : ''}`);
  } catch (err) { toast(cleanErr(err)); }
}
function showModal(html, onClose) {
  const bg = document.createElement('div'); bg.className = 'modal-bg'; bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><button type="button" class="modal-x" aria-label="×">×</button>${html}</div>`;
  document.body.append(bg);
  const close = () => { bg.remove(); onClose?.(); };
  bg.addEventListener('click', async (e) => {
    if (e.target === bg || e.target.closest('.modal-x')) close();
    const c = e.target.closest('[data-copy-text]'); if (c) { await window.apex.copy(c.dataset.copyText); toast(T('copied')); }
  });
  return { el: bg.querySelector('.modal'), close };
}
// Ersatz für prompt() (gibt es in Electron nicht): kleines Eingabefenster
function askText(title, value = '') {
  return new Promise((resolve) => {
    let done = false;
    const m = showModal(`<h2>${esc(title)}</h2><input id="ask-in" maxlength="60" value="${esc(value)}"><div class="row"><button type="button" class="btn" id="ask-ok">${esc(T('save'))}</button></div>`, () => { if (!done) resolve(null); });
    const inp = m.el.querySelector('#ask-in'); inp.focus(); inp.select();
    const ok = () => { done = true; const v = inp.value.trim(); m.close(); resolve(v); };
    m.el.querySelector('#ask-ok').onclick = ok;
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
  });
}
// Schritte nur als kurze, übersetzte Zusammenfassung – nie Modell, Anbieter, Werkzeug oder Prompt (ApeX-Regel)
const STEP_RULES = [[/screenshot|bildschirmfoto|bildschirm/i, 'stScreen'], [/klick|click/i, 'stClick'], [/tipp|type|schreib/i, 'stType'], [/taste|hotkey|key ?press/i, 'stKeys'],
  [/datei|file|ordner|folder/i, 'stFiles'], [/öffne|open|start/i, 'stOpen'], [/such|search|web/i, 'stSearch'], [/routine/i, 'stRoutine'], [/website/i, 'stSite'], [/bild|image|video/i, 'stImage'], [/app:/i, 'stApp'], [/merk|remember|erinner/i, 'stMemory'], [/tabelle|table/i, 'stTable']];
const STEP_SECRET = /(modell|model|anbieter|provider|prompt|system|tool|werkzeug|api|token|key|schlüssel|gpt|claude|gemini|llama|mistral|qwen|deepseek|grok|openai|anthropic|groq|openrouter|ollama|opencode|lokal)/i;
function stepText(raw) {
  const s = String(raw || '').replace(/\*\*|__|`+/g, '').replace(/\s+/g, ' ').trim();
  for (const [re, k] of STEP_RULES) if (re.test(s)) return T(k);
  if (!s || STEP_SECRET.test(s)) return T('stWork');
  return s.length > 90 ? `${s.slice(0, 88)}…` : s;
}
async function logout() {
  if (!confirm(T('confirmLogout'))) return;
  await window.apex.unpair(); closeFull(); obStep = 'lang'; showView.started = false;
}

// ── App-/Server-Einstellungen („…“) ──────────────
let devicesCache = null;
async function serversList(force) {
  if (devicesCache && !force) return devicesCache;
  try { devicesCache = ((await api('GET', '/api/desktop/devices')).devices || []).map((d) => ({ id: Number(d.id), name: d.name, kind: d.kind || 'pc', online: !!d.online, me: !!d.current })); } catch { devicesCache = []; }
  return devicesCache;
}
const serverName = () => (devicesCache || []).find((d) => d.id === target())?.name || app.device || 'ApeX';
let provDetail = null; let localScan = null;
PANES.server.general = () => `<h1>${esc(T('sGeneral'))}</h1>${sec('', row(T('serverName'), T('serverNameSub'), `<b>${esc(serverName())}</b>`)
  + row(T('language'), T('languageSub'), sel('id="set-lang2"', window.I18N.LANGS.map(([c, f, n]) => [c, `${f} ${n}`]), lang))
  + row(T('version'), '', `<span>${esc(app.version || '')}</span>`))}`;
PANES.server.persona = () => `<h1>${esc(T('sPersona'))}</h1><p class="muted">${esc(T('personaSub'))}</p><div data-after="persona"></div>`;
AFTER.persona = async (el) => {
  const p = (await api('GET', '/api/desktop/bots/0/prefs').catch(() => ({ prefs: {} }))).prefs;
  el.innerHTML = `<textarea id="persona-text" rows="8" maxlength="4000" placeholder="${esc(T('personaPh'))}">${esc(p.instructions || '')}</textarea><div class="row"><button type="button" class="btn small" id="persona-save">${esc(T('save'))}</button></div>`;
  $('persona-save').onclick = async () => { await api('PATCH', '/api/desktop/bots/0/prefs', { instructions: $('persona-text').value }); toast(T('saved')); };
};
PANES.server.botdefaults = () => `<h1>${esc(T('sBotDefaults'))}</h1><div data-after="botdefaults"></div>`;
AFTER.botdefaults = async (el) => {
  const s = await api('GET', '/api/desktop/server-settings');
  const cat = await modelCatalog();
  el.innerHTML = sec('', row(T('defaultProvider'), T('defaultProviderSub'), sel('id="def-model"', cat.flat.map((m) => [m.id, m.label]), s.defaultModel))
    + row(T('defaultAccess'), T('defaultAccessSub'), sel('id="def-perm"', [['ask', T('permAsk')], ['workspace', T('permWs')], ['full', T('permFull')]], app.permission || 'ask')));
  $('def-model').onchange = async (e) => { await api('PATCH', '/api/desktop/server-settings', { defaultModel: e.target.value }); toast(T('saved')); };
  $('def-perm').onchange = (e) => window.apex.setPermission(e.target.value);
};
PANES.server.memory = () => `<h1>${esc(T('sMemory'))}</h1><p class="muted">${esc(T('memorySub'))}</p><div data-after="memory"></div>`;
AFTER.memory = async (el) => {
  const rows = [];
  for (const b of bots) { const m = (await api('GET', `/api/desktop/bots/${b.id}/memories`).catch(() => ({ memories: [] }))).memories; for (const x of m) rows.push({ ...x, bot: b }); }
  el.innerHTML = rows.length ? `<div class="s-card">${rows.map((m) => row(m.text, m.bot.name, `<button type="button" class="icon-btn" data-mem-del="${m.bot.id}:${m.id}">${ICONS.trash}</button>`)).join('')}</div>` : `<p class="muted">${esc(T('noMemories'))}</p>`;
};
PANES.server.routines = () => { setTimeout(() => setView('routines'), 0); closeFull(); return ''; };
PANES.server.perms = () => `<h1>${esc(T('sPerms'))}</h1><div data-after="pc"></div>`;
PANES.server.audit = () => `<h1>${esc(T('sAudit'))}</h1><div data-after="audit"></div>`;
AFTER.audit = async (el) => {
  const s = await api('GET', '/api/desktop/server-settings');
  const local = (app.log || []).slice(-40).reverse().map((l) => ({ text: l, at: null }));
  const all = [...s.log, ...local];
  el.innerHTML = all.length ? `<div class="s-card">${all.map((l) => row(l.text, l.at ? new Date(l.at).toLocaleString(lang) : T('thisPc'), '')).join('')}</div>` : `<p class="muted">${esc(T('noEntries'))}</p>`;
};
PANES.server.storage = () => `<h1>${esc(T('sStorage'))}</h1><div data-after="storage"></div>`;
AFTER.storage = async (el) => {
  const s = (await api('GET', '/api/desktop/server-settings')).storage;
  const kb = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1000)} KB`);
  el.innerHTML = `<div class="u-bar"><i style="width:${Math.min(100, Math.round(s.files / s.limit * 100))}%"></i></div>` + sec('', row(T('botFiles'), T('botFilesSub'), kb(s.files)) + row(T('media'), T('mediaSub'), kb(s.media)) + row(T('limit'), '', kb(s.limit)));
};
PANES.server.remote = () => `<h1>${esc(T('sRemote'))}</h1><p class="muted">${esc(T('remoteSub'))}</p><div data-after="remote"></div><div class="row"><button type="button" class="blue-btn" id="srv-add2">＋ ${esc(T('addServer'))}</button></div>`;
AFTER.remote = async (el) => {
  const ds = await serversList(true);
  el.innerHTML = `<div class="s-card">${ds.map((d) => row(d.name, `${d.kind === 'server' ? 'Server' : 'PC'} · ${d.online ? T('online') : T('offline')}`, d.me ? `<small class="muted">${esc(T('thisPc'))}</small>` : `<button type="button" class="btn ghost small" data-dev-revoke="${d.id}">${esc(T('remove'))}</button>`)).join('')}</div>`;
};
PANES.server.members = () => `<h1>${esc(T('sMembers'))}</h1>${sec('', row(app.user || '–', T('owner'), `<span class="pill-st on">${esc(T('owner'))}</span>`))}<p class="muted">${esc(T('membersSoon'))}</p>`;
PANES.server.labs = () => `<h1>${esc(T('sLabs'))}</h1>${sec(T('features'), row('CRM', T('crmSub'), uiToggle('labCrm', false)) + row('E-Mail', T('mailSub'), uiToggle('labMail', false)))}<p class="muted small">${esc(T('labsNote'))}</p>`;
for (const k of ['vault', 'browsers', 'websites', 'import', 'transfer']) PANES.server[k] = () => soon(T({ vault: 'sVault', browsers: 'sBrowsers', websites: 'sWebsites', import: 'sImport', transfer: 'sTransfer' }[k]));

// Anbieter
const MORE_PROVIDERS = [['opencode', 'OpenCode', 'cli'], ['gemini', 'Gemini (Gemini CLI)', 'cli'], ['claude', 'Claude (Claude Code)', 'cli'], ['codex', 'ChatGPT (Codex CLI)', 'cli'], ['qwen', 'Qwen Code', 'cli'], ['ollama', 'Ollama', 'local'],
  ['openai', 'OpenAI', 'key'], ['anthropic', 'Anthropic', 'key'], ['gemini-key', 'Gemini API', 'key'], ['mistral', 'Mistral', 'key'], ['openrouter', 'OpenRouter', 'key'], ['groq', 'Groq', 'key'], ['custom', T('ownProvider'), 'key'],
  ['grok', 'Grok', 'soon'], ['cursor', 'Cursor (cursor-agent)', 'soon'], ['cline', 'Cline', 'soon'], ['deepseek', 'DeepSeek', 'soon']];
async function modelCatalog() {
  const c = await api('GET', '/api/desktop/models/catalog').catch(() => ({ apex: [{ id: 'apex', tag: 'free' }], providers: [] }));
  const apexLabel = (id) => ({ apex: 'ApeX', 'apex:fast': 'ApeX Schnell', 'apex:strong': 'ApeX Stark', 'apex:code': 'ApeX Code', 'apex:vision': 'ApeX Vision', 'apex:think': 'ApeX Denken', 'apex:long': 'ApeX Lang', 'apex:image': 'ApeX Bild' }[id] || 'ApeX');
  const flat = c.apex.filter((m) => m.id !== 'apex:image').map((m) => ({ id: m.id, label: apexLabel(m.id), tag: m.tag }));
  for (const p of c.providers) flat.push({ id: `own:${p.keyId}`, label: `${p.label}${p.model ? ` · ${p.model}` : ''}` });
  for (const id of Object.keys(localScan?.clis || {})) if (localScan.clis[id].installed) flat.push({ id: `local:${id}:${id === 'opencode' ? 'opencode/big-pickle' : ({ gemini: 'gemini-2.5-flash', claude: 'sonnet', codex: 'gpt-5-codex', qwen: 'qwen3-coder-plus' }[id])}`, label: `${MORE_PROVIDERS.find((x) => x[0] === id)[1]} (lokal)` });
  return { ...c, flat, apexLabel };
}
PANES.server.providers = async () => {
  if (provDetail) return providerDetail(provDetail);
  const [s, cat] = await Promise.all([api('GET', '/api/desktop/server-settings').catch(() => ({ defaultModel: 'apex' })), modelCatalog()]);
  const clis = localScan?.clis || {};
  const connected = [[`<span class="prov-ic apex">${window.Faces.face(0, MAIN_COLOR, { size: 20, blink: false })}</span>`, 'ApeX', T('availableHere'), 'apex'],
    ...cat.providers.map((p) => [provIcon(PROVIDERS.find((x) => x.id === p.provider) || PROVIDERS.at(-1)), p.label, `${T('connected')} · ${T('apiKey')}`, `key:${p.keyId}`]),
    ...Object.entries(clis).filter(([, v]) => v.installed).map(([id, v]) => [`<span class="prov-ic">${esc(id.slice(0, 2).toUpperCase())}</span>`, MORE_PROVIDERS.find((x) => x[0] === id)[1], `${T('availableHere')} · ${v.version}`, `cli:${id}`]),
    ...(localScan?.servers || []).map((sv) => ['<span class="prov-ic">🦙</span>', sv.kind === 'ollama' ? 'Ollama' : 'LM Studio', `${T('availableHere')} · ${sv.models.length} ${T('models')}`, 'local:ollama'])];
  const more = MORE_PROVIDERS.filter(([id, , kind]) => !(kind === 'cli' && clis[id]?.installed) && !(kind === 'local' && localScan?.servers?.length));
  const ls = app.local || {};
  return `<h1>${esc(T('sProviders'))}</h1>${sec('', row(T('defaultProvider'), T('defaultProviderSub'), sel('id="def-model2"', cat.flat.map((m) => [m.id, m.label]), s.defaultModel)))}
  <div class="s-sec-h"><h3>${esc(T('connected'))}</h3><div class="row"><button type="button" class="btn ghost small" id="prov-refresh">${ICONS.refresh} ${esc(T('refreshAll'))}</button><input class="mini-search" id="prov-search" placeholder="${esc(T('searchProviders'))}"></div></div>
  <div class="s-card prov-list">${connected.map(([ic, n, st, id]) => `<button type="button" class="s-row link-row" data-prov="${esc(id)}" data-name="${esc(n.toLowerCase())}">${ic}<div class="s-txt"><b>${esc(n)}</b><small>${esc(st)}</small></div>${ICONS.chev}</button>`).join('')}</div>
  <h3>${esc(T('moreProviders'))}</h3><div class="s-card prov-list">${more.map(([id, n, kind]) => `<button type="button" class="s-row link-row" data-prov="more:${id}" data-name="${esc(n.toLowerCase())}"><span class="prov-ic">${esc(n.slice(0, 2))}</span><div class="s-txt"><b>${esc(n)}</b><small>${esc(kind === 'cli' ? T('notInstalled') : kind === 'soon' ? T('soonAvail') : T('notConnected'))}</small></div>${ICONS.chev}</button>`).join('')}</div>
  <div class="s-sec-h"><h3>${esc(T('foundHere'))}</h3><button type="button" class="btn ghost small" id="scan-again">↻ ${esc(T('scanAgain'))}</button></div>
  <div class="s-card"><p class="muted small pad">${localScan ? esc([...Object.entries(clis).filter(([, v]) => v.installed).map(([id, v]) => `${MORE_PROVIDERS.find((x) => x[0] === id)[1]} ${v.version}`), ...(localScan.servers || []).map((x) => `${x.url} (${x.models.length})`)].join(' · ') || T('nothingFound')) : esc(T('scanning'))}</p></div>
  <h3>${esc(T('acpRegistry'))}</h3><p class="muted small">${esc(T('acpSub'))}</p><label class="s-label">${esc(T('searchRegistry'))}</label><div class="copy-row"><input id="acp-q" placeholder="claude, codex, gemini …"><button type="button" class="blue-btn" id="acp-go">${esc(T('searchRegistry'))}</button></div><div id="acp-res"></div>
  <div class="s-sec-h"><h3>${esc(T('ownAgents'))}</h3><button type="button" class="btn ghost small" id="agent-add">＋ ${esc(T('addAgent'))}</button></div><p class="muted small">${esc(T('ownAgentsSub'))}</p>
  <div class="s-card">${(ls.agents || []).length ? ls.agents.map((a, i) => row(a.name, `${a.command} ${a.args}`, `<button type="button" class="icon-btn" data-agent-del="${i}">${ICONS.trash}</button>`)).join('') : `<p class="muted small pad">${esc(T('noAgents'))}</p>`}</div>
  <h3>${esc(T('localDetect'))}</h3><p class="muted small">${esc(T('localDetectSub'))}</p>
  ${sec('', row(T('scanLocal'), T('scanLocalSub'), sw('id="scan-local"', ls.scanLocal !== false)))}
  <h3>${esc(T('moreServers'))}</h3><div class="s-card" id="srv-addrs">${(ls.modelServers || []).map((u, i) => `<div class="s-row"><input class="addr" data-addr="${i}" value="${esc(u)}"><button type="button" class="icon-btn" data-addr-del="${i}">${ICONS.trash}</button></div>`).join('')}<button type="button" class="link pad" id="addr-add">＋ ${esc(T('addAddress'))}</button></div>
  <h3>${esc(T('moreFolders'))}</h3><div class="s-card">${(ls.agentDirs || []).map((u, i) => `<div class="s-row"><input class="addr" data-dir="${i}" value="${esc(u)}"><button type="button" class="icon-btn" data-dir-del="${i}">${ICONS.trash}</button></div>`).join('')}<button type="button" class="link pad" id="dir-add">＋ ${esc(T('addFolder'))}</button></div>`;
};
async function providerDetail(id) {
  const back = `<button type="button" class="link" id="prov-back">‹ ${esc(T('sProviders'))}</button>`;
  if (id === 'apex') return `${back}<h1>ApeX</h1><p class="muted">${esc(T('apexProvSub'))}</p><div class="s-card">${(await modelCatalog()).flat.filter((m) => m.id.startsWith('apex')).map((m) => row(m.label, T(`tag_${m.tag}`), `<span class="tag">${esc(T('free'))}</span>`)).join('')}</div>`;
  const [kind, key] = id.split(':');
  if (kind === 'key') return `${back}<h1>${esc(T('apiKey'))}</h1><div data-after="keymodels" data-key="${esc(key)}"></div><div class="row"><button type="button" class="btn danger small" data-key-del="${esc(key)}">${esc(T('remove'))}</button></div>`;
  const cli = kind === 'cli' ? key : kind === 'more' && ['opencode', 'gemini', 'claude', 'codex', 'qwen'].includes(key) ? key : null;
  if (cli) {
    const st = localScan?.clis?.[cli] || {};
    const name = MORE_PROVIDERS.find((x) => x[0] === cli)[1];
    return `${back}<h1>${esc(name)}</h1><p class="muted">${esc(st.installed ? `${st.version} · ${T('availableHere')}` : T('notInstalled'))}</p>
      ${sec(T('withSub'), row(T('loginSub'), T(`cli_${cli}`), st.installed ? `<button type="button" class="blue-btn" data-cli-login="${cli}">${esc(T('signIn'))}</button>` : `<button type="button" class="blue-btn" data-cli-install="${cli}">${esc(T('install'))}</button>`))}
      <pre class="log" id="cli-log" hidden></pre>${st.installed ? `<h3>${esc(T('models'))}</h3><div data-after="climodels" data-cli="${cli}"><p class="muted">…</p></div>` : ''}
      ${cli === 'opencode' ? `<p class="muted small">${esc(T('opencodeNote'))}</p>` : ''}`;
  }
  if (key === 'ollama' || kind === 'local') return `${back}<h1>Ollama / LM Studio</h1><p class="muted">${esc(T('ollamaSub'))}</p><div data-after="climodels" data-cli="ollama"></div>`;
  if (['openai', 'anthropic', 'gemini-key', 'mistral', 'openrouter', 'groq', 'custom'].includes(key)) { setTimeout(() => openKeyModal(() => { provDetail = null; renderPane(); }, key === 'gemini-key' ? 'gemini' : key), 0); provDetail = null; return PANES.server.providers(); }
  return `${back}${soon(MORE_PROVIDERS.find((x) => x[0] === key)?.[1] || key)}`;
}
AFTER.climodels = async (el) => {
  const id = el.dataset.cli;
  const ms = await window.apex.engines.models(id).catch(() => []);
  el.innerHTML = ms.length ? `<div class="s-card">${ms.slice(0, 300).map((m) => row(m.id.includes('|') ? m.id.split('|')[1] : m.id, '', m.free ? `<span class="tag">${esc(T('free'))}</span>` : '')).join('')}</div>` : `<p class="muted">${esc(T('noModelsFound'))}</p>`;
};
AFTER.keymodels = async (el) => {
  const ms = (await api('GET', `/api/desktop/models/live/${el.dataset.key}`).catch(() => ({ models: [] }))).models;
  el.innerHTML = ms.length ? `<div class="s-card">${ms.slice(0, 300).map((m) => row(m, '', '')).join('')}</div>` : `<p class="muted">${esc(T('noModelsFound'))}</p>`;
};
window.apex.engines?.onLog((line) => { const l = $('cli-log'); if (l) { l.hidden = false; l.textContent += line; l.scrollTop = 1e6; } });
async function scanLocal() { localScan = await window.apex.engines.detect().catch(() => ({ clis: {}, servers: [] })); if (full?.cat === 'providers') renderPane(); }
$('full-pane').addEventListener('click', async (e) => {
  const el = (s) => e.target.closest(s);
  if (el('[data-prov]')) { provDetail = el('[data-prov]').dataset.prov; return renderPane(); }
  if (el('#prov-back')) { provDetail = null; return renderPane(); }
  if (el('#prov-refresh') || el('#scan-again')) { localScan = null; renderPane(); return scanLocal(); }
  if (el('[data-cli-install]')) { const b = el('[data-cli-install]'); b.disabled = true; $('cli-log').hidden = false; const r = await window.apex.engines.install(b.dataset.cliInstall); toast(r.ok ? T('installed') : (r.error || T('installFailed'))); await scanLocal(); return; }
  if (el('[data-cli-login]')) { const ok = await window.apex.engines.login(el('[data-cli-login]').dataset.cliLogin); return toast(ok ? T('loginTerminal') : T('noTerminal')); }
  if (el('[data-key-del]')) { await api('DELETE', `/api/desktop/keys/${el('[data-key-del]').dataset.keyDel}`).catch(() => {}); provDetail = null; return renderPane(); }
  if (el('#acp-go')) {
    $('acp-res').innerHTML = `<p class="muted">…</p>`;
    const r = await window.apex.engines.registry($('acp-q').value);
    $('acp-res').innerHTML = !r ? `<p class="muted">${esc(T('soonAvail'))}</p>` : `<div class="s-card">${r.map((a) => row(`${a.name} ${a.version || ''}`, `${a.description || ''}${a.license ? ` · ${a.license}` : ''}`, a.npx ? `<button type="button" class="btn ghost small" data-acp-install="${esc(a.npx)}">${esc(T('install'))}</button>` : `<small class="muted">${esc(T('soonAvail'))}</small>`)).join('') || `<p class="muted pad">${esc(T('noResults'))}</p>`}</div><pre class="log" id="cli-log" hidden></pre>`;
    return;
  }
  if (el('[data-acp-install]')) { const b = el('[data-acp-install]'); b.disabled = true; const r = await window.apex.engines.installPkg(b.dataset.acpInstall); toast(r.ok ? T('installed') : T('installFailed')); return; }
  if (el('#agent-add')) return agentModal();
  if (el('[data-agent-del]')) { const a = [...(app.local?.agents || [])]; a.splice(Number(el('[data-agent-del]').dataset.agentDel), 1); app.local = await window.apex.setLocal({ agents: a }); return renderPane(); }
  if (el('#addr-add')) { app.local = await window.apex.setLocal({ modelServers: [...(app.local?.modelServers || []), 'http://192.168.1.20:11434/v1'] }); return renderPane(); }
  if (el('[data-addr-del]')) { const a = [...(app.local?.modelServers || [])]; a.splice(Number(el('[data-addr-del]').dataset.addrDel), 1); app.local = await window.apex.setLocal({ modelServers: a }); return renderPane(); }
  if (el('#dir-add')) { app.local = await window.apex.setLocal({ agentDirs: [...(app.local?.agentDirs || []), '~/tools/bin'] }); return renderPane(); }
  if (el('[data-dir-del]')) { const a = [...(app.local?.agentDirs || [])]; a.splice(Number(el('[data-dir-del]').dataset.dirDel), 1); app.local = await window.apex.setLocal({ agentDirs: a }); return renderPane(); }
  if (el('[data-mem-del]')) { const [b, m] = el('[data-mem-del]').dataset.memDel.split(':'); await api('DELETE', `/api/desktop/bots/${b}/memories/${m}`).catch(() => {}); return renderPane(); }
  if (el('[data-dev-revoke]')) { if (!confirm(T('confirmRemoveServer'))) return; await api('POST', '/api/desktop/devices/revoke', { id: Number(el('[data-dev-revoke]').dataset.devRevoke) }).catch((err) => toast(cleanErr(err))); devicesCache = null; return renderPane(); }
  if (el('#srv-add2')) return openServerModal();
});
$('full-pane').addEventListener('change', async (e) => {
  const t = e.target;
  if (t.id === 'def-model2') { await api('PATCH', '/api/desktop/server-settings', { defaultModel: t.value }); toast(T('saved')); }
  if (t.id === 'scan-local') { app.local = await window.apex.setLocal({ scanLocal: t.checked }); scanLocal(); }
  if (t.dataset.addr) { const a = [...(app.local?.modelServers || [])]; a[Number(t.dataset.addr)] = t.value.trim(); app.local = await window.apex.setLocal({ modelServers: a.filter(Boolean) }); }
  if (t.dataset.dir) { const a = [...(app.local?.agentDirs || [])]; a[Number(t.dataset.dir)] = t.value.trim(); app.local = await window.apex.setLocal({ agentDirs: a.filter(Boolean) }); }
});
$('full-pane').addEventListener('input', (e) => {
  if (e.target.id !== 'prov-search') return;
  const q = e.target.value.toLowerCase();
  document.querySelectorAll('.prov-list [data-name]').forEach((r) => { r.hidden = q && !r.dataset.name.includes(q); });
});
function agentModal() {
  const m = showModal(`<h2>${esc(T('addAgent'))}</h2><label class="s-label">${esc(T('name'))}</label><input id="ag-name" maxlength="40"><label class="s-label">${esc(T('command'))}</label><input id="ag-cmd" placeholder="npx"><label class="s-label">${esc(T('args'))}</label><input id="ag-args" placeholder="@agentclientprotocol/claude-agent-acp"><label class="s-label">${esc(T('envVars'))}</label><textarea id="ag-env" rows="3" placeholder="KEY=value"></textarea><div class="row"><button type="button" class="btn" id="ag-save">${esc(T('save'))}</button></div>`);
  m.el.querySelector('#ag-save').onclick = async () => {
    const a = { name: m.el.querySelector('#ag-name').value, command: m.el.querySelector('#ag-cmd').value, args: m.el.querySelector('#ag-args').value, env: m.el.querySelector('#ag-env').value };
    if (!a.name || !a.command) return;
    app.local = await window.apex.setLocal({ agents: [...(app.local?.agents || []), a] }); m.close(); renderPane();
  };
}

// ── Marktplatz ───────────────────────────────────
let mkt = { q: '', cat: 'all', apps: null, tpls: null };
const APP_ICON = (id) => `<span class="app-ic app-${esc(id)}">${esc({ slack: 'S', discord: 'D', telegram: 'T', github: 'GH', whatsapp: 'W', gcal: '31', gmail: 'M', notion: 'N', gdrive: '▲', dropbox: '◆', onedrive: '☁', custom: '{}' }[id] || '•')}</span>`;
PANES.market.apps = async () => {
  try { mkt.apps = await api('GET', '/api/desktop/market/apps'); } catch (err) { return `<p class="muted">${esc(cleanErr(err))}</p>`; }
  const desc = (id) => T(`app_${id}`);
  const q = mkt.q.toLowerCase();
  const list = mkt.apps.apps.filter((a) => !q || `${a.name} ${desc(a.id)}`.toLowerCase().includes(q));
  const group = (cat, title) => { const items = list.filter((a) => a.cat === cat); if (!items.length) return ''; return `<div class="s-sec-h"><h3>${esc(title)} <span class="muted">${items.length}</span></h3><button type="button" class="link">${esc(T('showAll'))} ›</button></div><div class="app-grid">${items.map((a) => `<div class="app-row">${APP_ICON(a.id)}<div class="s-txt"><b>${esc(a.name)}</b><small>${esc(desc(a.id))}</small></div>${a.soon ? `<button type="button" class="btn ghost small" disabled>${esc(T('soonAvail'))}</button>` : a.connected.length ? `<button type="button" class="btn ghost small" data-app-off="${a.connected[0].id}" title="${esc(a.connected[0].label)}">${esc(T('connectedCheck'))}</button>` : `<button type="button" class="btn dark small" data-app-on="${a.id}">＋ ${esc(T('connect'))}</button>`}</div>`).join('')}</div>`; };
  return `<h1>Apps</h1><p class="muted">${esc(T('appsSub'))}</p><div class="copy-row"><label class="search grow"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input id="mkt-q" placeholder="${esc(T('search'))}" value="${esc(mkt.q)}"></label><button type="button" class="btn ghost" id="app-custom">＋ ${esc(T('addOwn'))}</button></div>
    ${group('productivity', T('productivity'))}${group('docs', T('documents'))}
    ${mkt.apps.custom.length ? `<h3>${esc(T('ownConnections'))}</h3><div class="app-grid">${mkt.apps.custom.map((c) => `<div class="app-row">${APP_ICON('custom')}<div class="s-txt"><b>${esc(c.label)}</b><small>${esc(c.url)}</small></div><button type="button" class="btn ghost small" data-app-off="${c.id}">${esc(T('disconnect'))}</button></div>`).join('')}</div>` : ''}`;
};
PANES.market.bots = async () => {
  try { mkt.tpls = await api('GET', `/api/desktop/market/templates?lang=${lang}`); } catch (err) { return `<p class="muted">${esc(cleanErr(err))}</p>`; }
  const q = mkt.q.toLowerCase();
  const list = mkt.tpls.templates.filter((x) => (mkt.cat === 'all' || x.cat === mkt.cat) && (!q || `${x.name} ${x.description}`.toLowerCase().includes(q)));
  return `<h1>Bots</h1><p class="muted">${esc(T('tplSub'))}</p><label class="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input id="mkt-q" placeholder="${esc(T('search'))}" value="${esc(mkt.q)}"></label>
    <div class="chips">${['all', ...mkt.tpls.cats].map((c) => `<button type="button" class="chip-btn ${mkt.cat === c ? 'on' : ''}" data-tcat="${c}">${esc(T(`cat_${c}`))}</button>`).join('')}</div>
    <div class="tpl-grid">${list.map((x) => `<div class="tpl-card">${window.Faces.face(x.face, x.color, { size: 44 })}<b>${esc(x.name)}</b><p>${esc(x.description)}</p><div class="tpl-foot"><span class="tag">${esc(T(`cat_${x.cat}`))}</span><button type="button" class="btn small" data-tpl-add="${esc(x.id)}">＋ ${esc(T('add'))}</button></div></div>`).join('') || `<p class="muted">${esc(T('noResults'))}</p>`}</div>`;
};
PANES.market.skills = () => soon(T('skills'));
$('full-pane').addEventListener('input', (e) => { if (e.target.id === 'mkt-q') { mkt.q = e.target.value; clearTimeout(mkt.t); mkt.t = setTimeout(async () => { await renderPane(); const i = $('mkt-q'); i?.focus(); i?.setSelectionRange(i.value.length, i.value.length); }, 250); } });
$('full-pane').addEventListener('click', async (e) => {
  const el = (s) => e.target.closest(s);
  if (el('[data-tcat]')) { mkt.cat = el('[data-tcat]').dataset.tcat; return renderPane(); }
  if (el('[data-tpl-add]')) {
    const b = el('[data-tpl-add]'); b.disabled = true;
    try {
      const { template: x } = await api('GET', `/api/desktop/market/templates/${b.dataset.tplAdd}?lang=${lang}`);
      const { bot } = await api('POST', '/api/desktop/bots', { name: x.name, description: x.description, instructions: x.instructions, color: x.color, face: x.face });
      toast(T('created')); await loadBots(); closeFull(); selectBot(bot.id);
    } catch (err) { toast(cleanErr(err)); b.disabled = false; }
    return;
  }
  if (el('[data-app-on]')) return appConnectModal(el('[data-app-on]').dataset.appOn);
  if (el('#app-custom')) return appConnectModal('custom');
  if (el('[data-app-off]')) { if (!confirm(T('confirmDisconnect'))) return; await api('DELETE', `/api/desktop/market/apps/link/${el('[data-app-off]').dataset.appOff}`).catch(() => {}); return renderPane(); }
});
function appConnectModal(id) {
  const custom = id === 'custom';
  const m = showModal(`<h2>${esc(custom ? T('addOwn') : `${mkt.apps?.apps.find((a) => a.id === id)?.name || id} ${T('connect')}`)}</h2><p class="muted small">${esc(T(`apphow_${id}`))}</p>
    ${custom ? `<label class="s-label">${esc(T('name'))}</label><input id="ac-name" maxlength="40"><label class="s-label">${esc(T('urlOrMcp'))}</label><input id="ac-url" placeholder="https://…">` : ''}
    <label class="s-label">${esc(custom ? T('apiKeyOptional') : 'Token')}</label><input id="ac-token" type="password" autocomplete="off"><p class="err" id="ac-err"></p><div class="row"><button type="button" class="btn" id="ac-save">${esc(T('connect'))}</button></div><p class="muted small">${esc(T('tokenSafe'))}</p>`);
  m.el.querySelector('#ac-save').onclick = async () => {
    const b = m.el.querySelector('#ac-save'); b.disabled = true;
    try {
      await api('POST', `/api/desktop/market/apps/${id}`, { token: m.el.querySelector('#ac-token').value, name: m.el.querySelector('#ac-name')?.value, url: m.el.querySelector('#ac-url')?.value });
      m.close(); toast(T('connectedCheck')); renderPane();
    } catch (err) { m.el.querySelector('#ac-err').textContent = cleanErr(err); b.disabled = false; }
  };
}

// ── Aufgaben (Threads) ───────────────────────────
let taskBot = 0;
async function renderTasks() {
  const b = botById(taskBot) ?? botById(0);
  $('view-tasks').innerHTML = `<div class="tasks-hero"><h1>${esc(T('taskHero1'))}<br>${esc(T('taskHero2'))} <span class="script">${esc(T('taskHero3'))}</span></h1><p class="muted">${esc(T('taskSub1'))}<br>${esc(T('taskSub2'))}</p>
    <form class="task-input" id="task-form"><button type="button" class="bot-chip" id="task-bot">${face(b, 20)}<span>${esc(b.name)}</span><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button><input id="task-text" maxlength="4000" placeholder="${esc(T('taskPh'))}"><button type="button" class="comp-ic" id="task-mic">${ICONS.mic}</button><button type="submit" class="send-round">↑</button></form></div><div id="task-groups"></div>`;
  $('task-form').onsubmit = async (e) => {
    e.preventDefault(); const text = $('task-text').value.trim(); if (!text) return;
    try { await api('POST', '/api/desktop/messages', { text, botId: taskBot }); $('task-text').value = ''; toast(T('taskStarted')); renderTaskGroups(); } catch (err) { toast(err.status === 409 ? T('pcOffline') : cleanErr(err)); }
  };
  $('task-bot').onclick = (e) => { e.stopPropagation(); const menu = $('filter-menu'); menu.innerHTML = bots.map((x) => `<button type="button" class="pm-row" data-task-bot="${x.id}">${face(x, 18, false)}<span>${esc(x.name)}</span></button>`).join(''); openPop('filter-menu', $('task-bot'), 'down'); };
  $('task-mic').onclick = () => { const inp = $('task-text'); const old = $('input'); dictateInto(inp, $('task-mic')); void old; };
  renderTaskGroups();
}
document.addEventListener('click', (e) => { const t = e.target.closest('[data-task-bot]'); if (t) { taskBot = Number(t.dataset.taskBot); hidePops(); renderTasks(); } });
async function renderTaskGroups() {
  if (view !== 'tasks') return;
  let tasks = [];
  try { tasks = (await api('GET', '/api/desktop/tasks')).tasks; } catch { /* offline */ }
  const g = (st) => tasks.filter((x) => x.status === st);
  const icon = { needs_user: '<i class="ti need"></i>', running: '<i class="ti spin"></i>', queued: '<i class="ti wait"></i>', done: '<i class="ti done">✓</i>' };
  const line = (x) => x.status === 'needs_user' ? (x.line === 'credits' ? T('needsCredits') : T('answerNeeded')) : x.status === 'running' ? (x.line || T('working')) : x.status === 'queued' ? T('waiting') : T('doneWord');
  const grp = (st, title, open = true) => { const items = g(st); if (!items.length) return ''; return `<details class="t-group" ${open ? 'open' : ''}><summary>${esc(title)} <span>${items.length}</span></summary>${items.map((x) => { const bb = botById(x.botId) ?? botById(0); return `<button type="button" class="t-row" data-open-bot="${x.botId}">${icon[st]}<span class="t-title">${esc(x.title)}</span><span class="t-st ${st}">${esc(line(x))}</span>${face(bb, 20, false)}</button>`; }).join('')}</details>`; };
  $('task-groups').innerHTML = grp('needs_user', T('needsYou')) + grp('running', T('workingG')) + grp('queued', T('waitingG')) + grp('done', T('doneG'), false) || `<p class="muted center">${esc(T('noTasks'))}</p>`;
}
setInterval(() => { if (view === 'tasks' && !$('shell').hidden) renderTaskGroups(); }, 4000);
document.addEventListener('click', (e) => { const o = e.target.closest('[data-open-bot]'); if (o) selectBot(Number(o.dataset.openBot)); });
function dictateInto(input, btn) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return toast(T('voiceSoon'));
  const r = new SR(); r.lang = ui().dictLang && ui().dictLang !== 'auto' ? ui().dictLang : ({ de: 'de-DE', en: 'en-US', es: 'es-ES', fr: 'fr-FR', it: 'it-IT', tr: 'tr-TR' }[lang] || 'de-DE');
  btn.classList.add('on'); r.onresult = (ev) => { input.value += (input.value ? ' ' : '') + ev.results[0][0].transcript; }; r.onend = () => btn.classList.remove('on'); r.onerror = () => toast(T('voiceSoon'));
  try { r.start(); } catch { btn.classList.remove('on'); }
}

// ── Bot-Einstellungen (rechte Spalte) ────────────
let sidePage = null; let sidePrefs = null; let sideCounts = {}; let pickColor = false;
async function renderSide() {
  const b = botById(current); if (!b || $('side').hidden) return;
  try { const r = await api('GET', `/api/desktop/bots/${b.id}/prefs`); sidePrefs = r.prefs; sideCounts = r.counts; } catch { sidePrefs = sidePrefs || {}; }
  const P = sidePrefs; const C = sideCounts;
  const cat = await modelCatalog();
  const mLabel = (id) => cat.flat.find((m) => m.id === id)?.label || (String(id).startsWith('local:') ? id.split(':').slice(2).join(':') : String(id).startsWith('own:') ? id.split(':').slice(2).join(':') || T('ownKey') : 'ApeX');
  const head = `<div class="side-head">${ICONS.gear}<b>${esc(sidePage ? T(`sp_${sidePage}`) : T('botSettings'))}</b><span class="grow"></span><button type="button" class="icon-btn" id="side-new" title="${esc(T('newBot'))}">${ICONS.plus}</button><button type="button" class="icon-btn" id="side-wide" title="⤢"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6"/></svg></button><button type="button" class="icon-btn" id="side-x" title="×"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></svg></button></div>`;
  if (sidePage) { $('side').innerHTML = head + `<button type="button" class="link" id="sp-back">‹ ${esc(T('botSettings'))}</button><div class="side-body" id="sp-body"><p class="muted">…</p></div>`; return renderSidePage(b); }
  const r = (id, ic, label, value, title = '') => `<button type="button" class="sp-row" data-sp="${id}" ${title ? `title="${esc(title)}"` : ''}>${ICONS[ic] || ''}<span>${esc(label)}</span><small>${esc(value)}</small>${ICONS.chev}</button>`;
  const s = (id, ic, label, ctl) => `<div class="sp-row">${ICONS[ic] || ''}<span>${esc(label)}</span>${ctl}</div>`;
  const voices = (window.speechSynthesis?.getVoices() || []).slice(0, 40);
  $('side').innerHTML = head + `<div class="side-body">
    <div class="sp-face"><div class="sp-face-in">${face({ ...b, color: editColor || b.color }, 84)}<button type="button" class="pencil" id="sp-pencil" title="${esc(T('edit'))}">✎</button></div></div>
    ${pickColor && !b.main ? `<div class="sp-pick"><div class="nb-colors">${COLORS.map((c) => `<button type="button" class="sw ${c === (editColor || b.color) ? 'sel' : ''}" style="background:${c}" data-pcolor="${c}"></button>`).join('')}</div><div class="nb-shapes">${Array.from({ length: window.Faces.count }, (_, i) => `<button type="button" class="shape ${i === b.face ? 'sel' : ''}" data-pshape="${i}">${window.Faces.face(i, editColor || b.color, { size: 28, blink: false })}</button>`).join('')}</div></div>` : ''}
    <div class="sp-group"><label>${esc(T('name'))}<input id="sp-name" maxlength="60" value="${esc(b.name)}" ${b.main ? 'disabled' : ''}></label><label>${esc(T('titleL'))}<input id="sp-title" maxlength="40" value="${esc(b.title || '')}" placeholder="${esc(T('titlePh'))}"></label><label>${esc(T('descL'))}<textarea id="sp-desc" rows="3" maxlength="400">${esc(b.description || '')}</textarea></label></div>
    <h4>${esc(T('brain'))}</h4><div class="sp-group">${b.main ? s('model', 'brain', T('model'), '<small>ApeX</small>') : r('model', 'brain', T('model'), mLabel(b.model || 'apex'), mLabel(b.model || 'apex'))}${r('fallbacks', 'refresh', T('fallbacks'), P.fallbackMode === 'off' ? T('off') : P.fallbackMode === 'ask' ? T('askFirst') : (P.fallbacks?.length ? `${P.fallbacks.length} · ${T('autoSwitch')}` : T('askFirst')))}${s('color', 'eye', T('chatColor'), sel('id="sp-chatcolor"', [['', T('botColorDef')], ['none', T('none')], ...COLORS.slice(0, 10).map((c) => [c, c])], P.chatColor || ''))}</div>
    <h4>${esc(T('voice'))}</h4><div class="sp-group">${s('talk', 'mic', T('voiceTalk'), sel('id="sp-talk"', [['default', T('standard')], ['off', T('off')]], P.voiceTalk || 'default'))}${s('tts', 'chat', T('ttsAnswers'), sel('id="sp-tts"', [['', T('off')], ['default', T('standard')], ...voices.map((v) => [v.name, v.name])], P.ttsVoice || ''))}</div>
    <h4>${esc(T('knowledge'))}</h4><div class="sp-group">${r('instructions', 'book', T('instructions'), '')}${r('memories', 'brain', T('memories'), T('nSaved', C.memories || 0))}${r('skills', 'skill', T('skills'), T('nLearned', C.skills || 0))}${r('files', 'folder', T('files'), C.fileBytes ? `${Math.max(1, Math.round(C.fileBytes / 1000))} KB` : '0 KB')}${r('tables', 'list', T('tables'), T('nTables', C.tables || 0))}</div>
    <h4>${esc(T('tasks'))}</h4><div class="sp-group">${r('routines', 'clock', T('routines'), T('nSetUp', C.routines || 0))}${r('usage', 'sparkle', T('usage'), T('nDone', C.tasksDone || 0))}${r('apps', 'apps', 'Apps', P.apps ? `${P.apps.length}` : T('allApps'))}${b.main ? '' : r('publish', 'globe', T('publishBot'), '')}</div>
    <h4>${esc(T('rules'))}</h4><div class="sp-group">${s('access', 'shield', T('accessL'), sel('id="sp-access"', [['full', T('accFull')], ['ask', T('askFirst')], ['read', T('accRead')], ['none', T('accNone')]], P.access || 'full'))}${r('folders', 'folder', T('foldersL'), P.folders?.length ? `${P.folders.length}` : T('allFiles'))}${r('advanced', 'gear', T('advanced'), '')}</div>
    <div class="sp-group">${s('notify', 'bell', T('notifyMe'), sel('id="sp-notify"', [['default', T('standard')], ['all', T('nAll')], ['mentions', T('nMentionsQ')], ['none', T('nNone')]], P.notify || 'default'))}</div>
    <p class="muted small">${esc(T('notifyFoot'))}</p>
    ${b.main ? `<p class="muted small">${esc(T('mainNote'))}</p>` : `<button type="button" class="btn danger wide" id="sp-delete">${esc(T('deleteBot'))}</button>`}
    <p class="err" id="sp-err"></p></div>`;
}
async function renderSidePage(b) {
  const el = $('sp-body'); const P = sidePrefs || {};
  const pg = sidePage;
  if (pg === 'instructions') { el.innerHTML = `<textarea id="spp-instr" rows="14" maxlength="4000">${esc(b.main ? (P.instructions || '') : (b.instructions || ''))}</textarea><button type="button" class="btn" id="spp-save-instr">${esc(T('save'))}</button>`; return; }
  if (pg === 'memories') { const m = (await api('GET', `/api/desktop/bots/${b.id}/memories`)).memories; el.innerHTML = m.length ? m.map((x) => `<div class="sp-item"><span>${esc(x.text)}</span><button type="button" class="icon-btn" data-spp-mem="${x.id}">${ICONS.trash}</button></div>`).join('') : `<p class="muted">${esc(T('noMemories'))}</p>`; return; }
  if (pg === 'files' || pg === 'tables') {
    const f = (await api('GET', `/api/desktop/bots/${b.id}/files`)).files.filter((x) => x.kind === (pg === 'files' ? 'file' : 'table'));
    el.innerHTML = `${f.map((x) => `<div class="sp-item"><span>${esc(x.name)} <small class="muted">${Math.max(1, Math.round(x.size / 1000))} KB</small></span><button type="button" class="icon-btn" data-spp-file="${x.id}">${ICONS.trash}</button></div>`).join('') || `<p class="muted">${esc(T(pg === 'files' ? 'noFiles' : 'noTables'))}</p>`}
      ${pg === 'files' ? `<label class="btn ghost small file-btn">${esc(T('uploadFile'))}<input type="file" id="spp-upload" accept=".txt,.md,.csv,.json,.html,.js,.py,.xml,.yml,.yaml,.log" hidden></label><p class="muted small">${esc(T('filesSub'))}</p>` : `<input id="spp-tname" placeholder="${esc(T('name'))}"><textarea id="spp-tcsv" rows="6" placeholder="Spalte A,Spalte B"></textarea><button type="button" class="btn small" id="spp-tsave">${esc(T('save'))}</button>`}`;
    return;
  }
  if (pg === 'skills') {
    const k = (await api('GET', `/api/desktop/bots/${b.id}/skills`).catch(() => ({ skills: [] }))).skills || [];
    el.innerHTML = `<p class="muted small">${esc(T('skillsHint'))}</p>` + (k.length ? k.map((x) => `<div class="sp-item"><span><b>${esc(x.title)}</b>${x.status === 'pending' ? ` <small class="muted">· ${esc(T('skillPending'))}</small>` : x.status === 'off' ? ` <small class="muted">· ${esc(T('off'))}</small>` : ''}<br><small class="muted">${esc(x.steps)}</small></span>${x.status !== 'pending' ? `<button type="button" class="icon-btn" data-spp-skilltog="${x.id}:${x.status === 'on' ? 'off' : 'on'}" title="${esc(x.status === 'on' ? T('off') : T('on'))}">${x.status === 'on' ? ICONS.pause || '⏸' : ICONS.play || '▶'}</button>` : ''}<button type="button" class="icon-btn" data-spp-skilldel="${x.id}">${ICONS.trash}</button></div>`).join('') : `<p class="muted">${esc(T('noSkills'))}</p>`);
    return;
  }
  if (pg === 'routines') { const rs = (await api('GET', '/api/desktop/routines')).routines.filter((r) => r.botId === b.id); el.innerHTML = rs.map((r) => `<div class="sp-item"><span><b>${esc(r.name)}</b><small class="muted"> ${esc(r.card.pills.join(' '))}</small></span></div>`).join('') || `<p class="muted">${esc(T('noRoutines'))}</p>`; el.innerHTML += `<button type="button" class="btn ghost small" data-open-routines>${esc(T('newRoutine'))}</button>`; return; }
  if (pg === 'usage') { const c = await api('GET', '/api/desktop/credits').catch(() => ({ balance: 0 })); el.innerHTML = row(T('tasksDone'), '', String(sideCounts.tasksDone || 0)) + row('✦ Credits', T('creditsSub'), String(c.balance)); return; }
  if (pg === 'apps') {
    const a = await api('GET', '/api/desktop/market/apps'); const conn = [...a.apps.filter((x) => x.connected.length).map((x) => [x.id, x.name]), ...a.custom.map((c) => [c.label, c.label])];
    el.innerHTML = row(T('allApps'), T('allAppsSub'), sw('id="spp-allapps"', !P.apps)) + (conn.length ? conn.map(([id, n]) => row(n, '', sw(`data-spp-app="${esc(id)}"`, !P.apps || P.apps.includes(id), !P.apps))).join('') : `<p class="muted">${esc(T('noAppsYet'))}</p>`);
    return;
  }
  if (pg === 'publish') { el.innerHTML = `<p>${esc(T('publishSub'))}</p><button type="button" class="btn" id="spp-publish">${esc(T('publishBot'))}</button>`; return; }
  if (pg === 'folders') { el.innerHTML = `<p class="muted small">${esc(T('foldersSub'))}</p>${(P.folders || []).map((f, i) => `<div class="sp-item"><span>${esc(f)}</span><button type="button" class="icon-btn" data-spp-fdel="${i}">${ICONS.trash}</button></div>`).join('')}<input id="spp-fadd" placeholder="C:\\Users\\…\\Dokumente"><button type="button" class="btn small" id="spp-fsave">＋ ${esc(T('addFolder'))}</button>`; return; }
  if (pg === 'advanced') { el.innerHTML = row(T('maxSteps'), T('maxStepsSub'), `<input type="number" min="1" max="30" id="spp-steps" value="${P.maxSteps || 8}">`) + row(T('timeout'), T('timeoutSub'), `<input type="number" min="1" max="60" id="spp-timeout" value="${P.timeoutMin || 10}">`) + row(T('internet'), T('internetSub'), sw('id="spp-net"', P.internet !== false)); return; }
}
async function savePrefs(patch) { try { sidePrefs = (await api('PATCH', `/api/desktop/bots/${current}/prefs`, patch)).prefs; chatPrefs = { bot: current, prefs: sidePrefs }; lastSig = ''; renderMessages(); } catch (err) { toast(cleanErr(err)); } }
async function saveBot(patch) { const b = botById(current); if (!b || (b.main && patch.name)) return; try { await api('PATCH', `/api/desktop/bots/${b.id}`, patch); await loadBots(); renderTop(); } catch (err) { toast(cleanErr(err)); } }
$('side').addEventListener('click', async (e) => {
  const el = (s) => e.target.closest(s); const b = botById(current);
  if (el('#side-x')) { $('side').hidden = true; return; }
  if (el('#side-wide')) { $('side').classList.toggle('wide'); return; }
  if (el('#side-new')) return openNewBot();
  if (el('#sp-back')) { sidePage = null; return renderSide(); }
  if (el('#sp-pencil')) { pickColor = !pickColor; return renderSide(); }
  if (el('[data-pcolor]')) { editColor = el('[data-pcolor]').dataset.pcolor; await saveBot({ color: editColor }); return renderSide(); }
  if (el('[data-pshape]')) { await saveBot({ face: Number(el('[data-pshape]').dataset.pshape) }); return renderSide(); }
  if (el('[data-sp]')) {
    const id = el('[data-sp]').dataset.sp;
    if (id === 'model') return openModelPicker({ multi: false, value: b.model || 'apex', onPick: async (m) => { await saveBot({ model: m }); renderSide(); renderModelPill(); } });
    if (id === 'fallbacks') return openModelPicker({ multi: true, value: sidePrefs?.fallbacks || [], mode: sidePrefs?.fallbackMode || 'ask', onPick: async (list, mode) => { await savePrefs({ fallbacks: list, fallbackMode: mode }); renderSide(); } });
    sidePage = id; return renderSide();
  }
  if (el('#sp-delete')) { if (!confirm(T('confirmDelete', b.name))) return; await api('DELETE', `/api/desktop/bots/${b.id}`).catch((err) => toast(cleanErr(err))); openTabs = openTabs.filter((t) => t !== b.id); store.set('tabs', openTabs); $('side').hidden = true; await loadBots(); return selectBot(0); }
  if (el('#spp-save-instr')) { if (b.main) await savePrefs({ instructions: $('spp-instr').value }); else await saveBot({ instructions: $('spp-instr').value }); return toast(T('saved')); }
  if (el('[data-spp-skilldel]')) { if (confirm(T('confirmDeleteSkill'))) await api('DELETE', `/api/desktop/bots/${b.id}/skills/${el('[data-spp-skilldel]').dataset.sppSkilldel}`).catch(() => {}); return renderSidePage(b); }
  if (el('[data-spp-skilltog]')) { const [id, st] = el('[data-spp-skilltog]').dataset.sppSkilltog.split(':'); await api('PATCH', `/api/desktop/bots/${b.id}/skills/${id}`, { status: st }).catch(() => {}); return renderSidePage(b); }
  if (el('[data-spp-mem]')) { await api('DELETE', `/api/desktop/bots/${b.id}/memories/${el('[data-spp-mem]').dataset.sppMem}`); return renderSidePage(b); }
  if (el('[data-spp-file]')) { await api('DELETE', `/api/desktop/bots/${b.id}/files/${el('[data-spp-file]').dataset.sppFile}`); return renderSidePage(b); }
  if (el('#spp-tsave')) { await api('POST', `/api/desktop/bots/${b.id}/files`, { kind: 'table', name: $('spp-tname').value, content: $('spp-tcsv').value }).catch((err) => toast(cleanErr(err))); return renderSidePage(b); }
  if (el('#spp-publish')) { try { await api('POST', `/api/desktop/bots/${b.id}/publish`, {}); toast(T('publishSent')); } catch (err) { toast(cleanErr(err)); } return; }
  if (el('[data-spp-fdel]')) { const f = [...(sidePrefs.folders || [])]; f.splice(Number(el('[data-spp-fdel]').dataset.sppFdel), 1); await savePrefs({ folders: f }); return renderSidePage(b); }
  if (el('#spp-fsave')) { const v = $('spp-fadd').value.trim(); if (v) await savePrefs({ folders: [...(sidePrefs.folders || []), v] }); return renderSidePage(b); }
});
$('side').addEventListener('change', async (e) => {
  const t = e.target; const b = botById(current);
  if (t.id === 'sp-name') return saveBot({ name: t.value });
  if (t.id === 'sp-title') return saveBot({ title: t.value });
  if (t.id === 'sp-desc') return saveBot({ description: t.value });
  if (t.id === 'sp-chatcolor') return savePrefs({ chatColor: t.value });
  if (t.id === 'sp-talk') return savePrefs({ voiceTalk: t.value });
  if (t.id === 'sp-tts') return savePrefs({ ttsVoice: t.value });
  if (t.id === 'sp-access') return savePrefs({ access: t.value });
  if (t.id === 'sp-notify') return savePrefs({ notify: t.value });
  if (t.id === 'spp-upload' && t.files[0]) {
    const f = t.files[0]; if (f.size > 200_000) return toast(T('fileTooBig'));
    await api('POST', `/api/desktop/bots/${b.id}/files`, { kind: 'file', name: f.name, content: await f.text() }).catch((err) => toast(cleanErr(err)));
    return renderSidePage(b);
  }
  if (t.id === 'spp-allapps') { await savePrefs({ apps: t.checked ? null : [] }); return renderSidePage(b); }
  if (t.dataset.sppApp) { const a = new Set(sidePrefs.apps || []); if (t.checked) a.add(t.dataset.sppApp); else a.delete(t.dataset.sppApp); return savePrefs({ apps: [...a] }); }
  if (t.id === 'spp-steps') return savePrefs({ maxSteps: Number(t.value) });
  if (t.id === 'spp-timeout') return savePrefs({ timeoutMin: Number(t.value) });
  if (t.id === 'spp-net') return savePrefs({ internet: t.checked });
});
// Name/Tab oben öffnet die Bot-Einstellungen
$('tabs-bar').addEventListener('dblclick', () => { $('side').hidden = false; sidePage = null; renderSide(); });
document.addEventListener('click', (e) => { const t = e.target.closest('.tab.active .t-name'); if (t) { $('side').hidden = false; sidePage = null; renderSide(); } });

// Gesprochene Antworten (System-Stimmen)
let spokenUpTo = 0;
function speakNew() {
  const v = sidePrefs?.ttsVoice; if (!v || !window.speechSynthesis) return;
  const m = messages.filter((x) => x.role !== 'user' && x.kind === 'text' && x.id > spokenUpTo).at(-1);
  if (!m || !spokenUpTo) { spokenUpTo = messages.at(-1)?.id || 0; return; }
  spokenUpTo = m.id;
  const u = new SpeechSynthesisUtterance(String(m.text).slice(0, 600)); const voice = speechSynthesis.getVoices().find((x) => x.name === v); if (voice) u.voice = voice; u.lang = lang;
  speechSynthesis.speak(u);
}

// ── Modell-Auswahl (Popover) ─────────────────────
async function openModelPicker({ multi, value, mode, onPick }) {
  const cat = await modelCatalog();
  const provs = [{ id: 'apex', name: 'ApeX', sub: T('apexProvSub2'), ic: `<span class="prov-ic apex">${window.Faces.face(0, MAIN_COLOR, { size: 18, blink: false })}</span>` },
    ...cat.providers.map((p) => ({ id: `key:${p.keyId}`, keyId: p.keyId, name: p.label, sub: T('apiKey'), ic: provIcon(PROVIDERS.find((x) => x.id === p.provider) || PROVIDERS.at(-1)) })),
    ...Object.entries(localScan?.clis || {}).filter(([, v]) => v.installed).map(([id, v]) => ({ id: `cli:${id}`, cli: id, name: MORE_PROVIDERS.find((x) => x[0] === id)[1], sub: `${v.version} · ${T('availableHere')}`, ic: `<span class="prov-ic">${esc(id.slice(0, 2).toUpperCase())}</span>` })),
    ...((localScan?.servers || []).length ? [{ id: 'cli:ollama', cli: 'ollama', name: 'Ollama', sub: T('availableHere'), ic: '<span class="prov-ic">🦙</span>' }] : [])];
  let sel = multi ? [...value] : value; let curProv = provs[0]; let q = ''; let fbMode = mode || 'auto';
  const listFor = async (p) => {
    if (p.id === 'apex') return cat.flat.filter((m) => m.id.startsWith('apex')).map((m) => ({ id: m.id, label: m.label, tags: [T('free'), T(`tag_${m.tag}`)] }));
    if (p.keyId) { const ms = (await api('GET', `/api/desktop/models/live/${p.keyId}`).catch(() => ({ models: [] }))).models; return [{ id: `own:${p.keyId}`, label: T('keyDefault'), tags: [] }, ...ms.map((m) => ({ id: `own:${p.keyId}:${m}`, label: m, tags: /free/i.test(m) ? [T('free')] : [] }))]; }
    const ms = await window.apex.engines.models(p.cli).catch(() => []);
    return ms.map((m) => ({ id: `local:${p.cli}:${m.id}`, label: m.id.includes('|') ? m.id.split('|')[1] : m.id, tags: [...(m.free ? [T('free')] : []), ...(/vl|vision/i.test(m.id) ? [T('tag_vision')] : []), ...(/code|coder/i.test(m.id) ? ['Code'] : []), ...(/flash|lite|mini|fast/i.test(m.id) ? [T('tag_fast')] : [])] }));
  };
  const m = showModal(`<div class="mp"><div class="mp-left" id="mp-left"></div><div class="mp-right"><div class="mp-head" id="mp-head"></div><label class="search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input id="mp-q" placeholder="${esc(T('searchModels'))}"></label>${multi ? `<div class="mp-order" id="mp-order"></div>${sel ? '' : ''}<label class="s-label">${esc(T('fallbackMode'))}</label><select id="mp-mode"><option value="auto">${esc(T('autoSwitch'))}</option><option value="ask">${esc(T('askFirst'))}</option><option value="off">${esc(T('off'))}</option></select>` : ''}<div class="mp-list" id="mp-list"></div>${multi ? `<button type="button" class="btn" id="mp-done">${esc(T('done'))}</button>` : ''}</div></div>`);
  m.el.classList.add('wide');
  let items = [];
  const paintLeft = () => { m.el.querySelector('#mp-left').innerHTML = provs.map((p) => `<button type="button" class="mp-prov ${p === curProv ? 'on' : ''}" data-mp-prov="${esc(p.id)}" title="${esc(p.name)}">${p.ic}</button>`).join('') + `<button type="button" class="mp-prov add" data-mp-add="1" title="${esc(T('connect'))}">＋</button>`; };
  const paintOrder = () => { if (!multi) return; m.el.querySelector('#mp-order').innerHTML = sel.map((id, i) => `<div class="mp-ord" draggable="true" data-ord="${i}"><span>${i + 1}.</span><b>${esc(cat.flat.find((x) => x.id === id)?.label || id.split(':').slice(2).join(':') || id)}</b><button type="button" data-ord-up="${i}">↑</button><button type="button" data-ord-x="${i}">×</button></div>`).join('') || `<p class="muted small">${esc(T('noFallbacks'))}</p>`; };
  const paintList = () => {
    const list = items.filter((x) => !q || x.label.toLowerCase().includes(q));
    m.el.querySelector('#mp-list').innerHTML = `<div class="mp-gh">${esc(curProv.name)} · ${list.length}</div>` + list.map((x) => `<button type="button" class="mp-item" data-mp-id="${esc(x.id)}"><i class="${multi ? 'cb' : 'radio'} ${(multi ? sel.includes(x.id) : sel === x.id) ? 'on' : ''}"></i><span>${esc(x.label)}</span>${x.tags.map((t) => `<em class="tag">${esc(t)}</em>`).join('')}</button>`).join('');
  };
  const load = async (p) => { curProv = p; paintLeft(); m.el.querySelector('#mp-head').innerHTML = `${p.ic}<div><b>${esc(p.name)}</b><small>${esc(p.sub)}</small></div>`; m.el.querySelector('#mp-list').innerHTML = '<p class="muted">…</p>'; items = await listFor(p); paintList(); };
  if (multi) { m.el.querySelector('#mp-mode').value = fbMode; m.el.querySelector('#mp-mode').onchange = (e) => { fbMode = e.target.value; }; paintOrder(); }
  m.el.querySelector('#mp-q').oninput = (e) => { q = e.target.value.toLowerCase(); paintList(); };
  m.el.addEventListener('click', async (e) => {
    const p = e.target.closest('[data-mp-prov]'); if (p) return load(provs.find((x) => x.id === p.dataset.mpProv));
    if (e.target.closest('[data-mp-add]')) { m.close(); return setView('connections'); }
    const it = e.target.closest('[data-mp-id]');
    if (it) { const id = it.dataset.mpId; if (!multi) { m.close(); return onPick(id); } sel = sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id].slice(0, 6); paintOrder(); return paintList(); }
    const up = e.target.closest('[data-ord-up]'); if (up) { const i = Number(up.dataset.ordUp); if (i > 0) [sel[i - 1], sel[i]] = [sel[i], sel[i - 1]]; paintOrder(); return; }
    const x = e.target.closest('[data-ord-x]'); if (x) { sel.splice(Number(x.dataset.ordX), 1); paintOrder(); return paintList(); }
    if (e.target.closest('#mp-done')) { m.close(); onPick(sel, fbMode); }
  });
  let dragI = null;
  m.el.addEventListener('dragstart', (e) => { dragI = Number(e.target.closest('[data-ord]')?.dataset.ord); });
  m.el.addEventListener('dragover', (e) => e.preventDefault());
  m.el.addEventListener('drop', (e) => { const t = e.target.closest('[data-ord]'); if (t == null || dragI == null) return; const j = Number(t.dataset.ord); const [v] = sel.splice(dragI, 1); sel.splice(j, 0, v); dragI = null; paintOrder(); });
  const start = multi ? provs[0] : provs.find((p) => (String(value).startsWith('own:') && p.keyId === Number(String(value).split(':')[1])) || (String(value).startsWith('local:') && p.cli === String(value).split(':')[1])) || provs[0];
  load(start);
}

// ── Liste: „+“-Menü, Ordner, Kanäle ──────────────
let folders = []; let channels = []; let currentChannel = null;
async function loadFolders() { try { const r = await api('GET', '/api/desktop/folders'); folders = r.folders; channels = r.channels; } catch { /* offline */ } renderList(); }
const _renderListBase = renderList;
renderList = function renderListWithFolders() { // eslint-disable-line no-func-assign
  _renderListBase();
  if (!$('bot-list') || listFilter === 'unread' || ($('search')?.value || '').trim()) return;
  const rows = [...$('bot-list').querySelectorAll('[data-bot]')];
  const inFolder = new Map(); folders.forEach((f) => f.items.forEach((it) => inFolder.set(it, f.id)));
  const frag = [];
  for (const f of folders) {
    const items = rows.filter((r) => inFolder.get(`b:${r.dataset.bot}`) === f.id);
    const chs = channels.filter((c) => inFolder.get(`c:${c.id}`) === f.id);
    frag.push(`<li class="folder ${f.collapsed ? 'closed' : ''}" data-folder="${f.id}"><button type="button" class="folder-h" data-fold="${f.id}">${ICONS.folder}<b>${esc(f.name)}</b><small>${items.length + chs.length}</small><span class="grow"></span><span class="icon-btn" data-folder-menu="${f.id}">⋯</span></button><ul>${chs.map(channelRow).join('')}${items.map((r) => r.outerHTML).join('')}</ul></li>`);
  }
  const loose = rows.filter((r) => !inFolder.has(`b:${r.dataset.bot}`)).map((r) => r.outerHTML);
  const looseCh = channels.filter((c) => !inFolder.has(`c:${c.id}`)).map(channelRow);
  $('bot-list').innerHTML = frag.join('') + looseCh.join('') + loose.join('');
  $('bot-list').querySelectorAll('[data-bot],[data-channel]').forEach((r) => { r.draggable = true; });
};
const channelRow = (c) => `<li class="bot-row ch ${currentChannel === c.id ? 'active' : ''}" data-channel="${c.id}"><span class="ch-ic">#</span><div class="br-main"><div class="br-top"><b>${esc(c.name)}</b><span class="br-tag">${c.botIds.length} Bots</span></div><div class="br-prev"><span>${esc(c.botIds.map((id) => botById(id)?.name || '').filter(Boolean).join(', '))}</span></div></div></li>`;
$('bot-list').addEventListener('click', async (e) => {
  const fm = e.target.closest('[data-folder-menu]');
  if (fm) { e.stopPropagation(); const f = folders.find((x) => x.id === Number(fm.dataset.folderMenu)); const n = await askText(T('folderRename'), f.name); if (n === '') { if (confirm(T('folderDelete'))) await api('DELETE', `/api/desktop/folders/${f.id}`); } else if (n) await api('PATCH', `/api/desktop/folders/${f.id}`, { name: n }); return loadFolders(); }
  const fo = e.target.closest('[data-fold]');
  if (fo) { const f = folders.find((x) => x.id === Number(fo.dataset.fold)); f.collapsed = !f.collapsed; renderList(); api('PATCH', `/api/desktop/folders/${f.id}`, { collapsed: f.collapsed }).catch(() => {}); return; }
  const ch = e.target.closest('[data-channel]'); if (ch) openChannel(Number(ch.dataset.channel));
});
$('bot-list').addEventListener('contextmenu', (e) => {
  const r = e.target.closest('[data-bot],[data-channel]'); if (!r || !folders.length) return;
  e.preventDefault();
  const item = r.dataset.bot != null ? `b:${r.dataset.bot}` : `c:${r.dataset.channel}`;
  $('filter-menu').innerHTML = `<div class="pm-sec">${esc(T('moveTo'))}</div>${folders.map((f) => `<button type="button" class="pm-row" data-move="${item}|${f.id}">${ICONS.folder}<span>${esc(f.name)}</span></button>`).join('')}<button type="button" class="pm-row" data-move="${item}|0"><span>${esc(T('noFolder'))}</span></button>`;
  openPop('filter-menu', r, 'down');
});
async function moveItem(item, folderId) {
  for (const f of folders) if (f.items.includes(item) && f.id !== folderId) await api('PATCH', `/api/desktop/folders/${f.id}`, { items: f.items.filter((x) => x !== item) });
  const f = folders.find((x) => x.id === folderId);
  if (f && !f.items.includes(item)) await api('PATCH', `/api/desktop/folders/${f.id}`, { items: [...f.items, item] });
  loadFolders();
}
document.addEventListener('click', (e) => { const m = e.target.closest('[data-move]'); if (m) { hidePops(); const [it, f] = m.dataset.move.split('|'); moveItem(it, Number(f)); } });
let dragItem = null;
$('bot-list').addEventListener('dragstart', (e) => { const r = e.target.closest('[data-bot],[data-channel]'); dragItem = r ? (r.dataset.bot != null ? `b:${r.dataset.bot}` : `c:${r.dataset.channel}`) : null; });
$('bot-list').addEventListener('dragover', (e) => { if (dragItem) e.preventDefault(); });
$('bot-list').addEventListener('drop', (e) => { const f = e.target.closest('[data-folder]'); if (dragItem) { e.preventDefault(); moveItem(dragItem, f ? Number(f.dataset.folder) : 0); dragItem = null; } });
$('new-bot-btn').replaceWith($('new-bot-btn').cloneNode(true));
$('new-bot-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  $('filter-menu').innerHTML = `<button type="button" class="pm-row" id="nm-bot">${ICONS.bot}<span>${esc(T('newBot'))}</span></button><button type="button" class="pm-row" id="nm-ch">${ICONS.hash}<span>${esc(T('newChannel'))}</span></button><button type="button" class="pm-row" id="nm-folder">${ICONS.folder}<span>${esc(T('newFolder'))}</span></button>`;
  openPop('filter-menu', $('new-bot-btn'), 'down');
  $('nm-bot').onclick = () => { hidePops(); openNewBot(); };
  $('nm-folder').onclick = async () => { hidePops(); const n = await askText(T('folderName')); if (n) { await api('POST', '/api/desktop/folders', { name: n }).catch((err) => toast(cleanErr(err))); loadFolders(); } };
  $('nm-ch').onclick = () => { hidePops(); channelModal(); };
});
function channelModal(edit) {
  const on = (b) => (edit ? edit.botIds.includes(b.id) : b.main);
  const lead = edit ? edit.leadBotId ?? edit.botIds[0] : 0;
  const m = showModal(`<h2>${esc(edit ? T('editChannel') : T('newChannel'))}</h2><p class="muted small">${esc(T('channelSub'))}</p><label class="s-label">${esc(T('name'))}</label><input id="ch-name" maxlength="40" placeholder="team" value="${esc(edit?.name || '')}"><label class="s-label">Bots</label><div class="ch-bots">${bots.map((b) => `<label class="ch-bot"><input type="checkbox" value="${b.id}" ${on(b) ? 'checked' : ''}>${face(b, 22, false)}<span>${esc(b.name)}</span></label>`).join('')}</div>
    <label class="s-label">${esc(T('chLead'))}</label><select id="ch-lead" class="sel">${bots.map((b) => `<option value="${b.id}" ${b.id === lead ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select><p class="muted small">${esc(T('chLeadSub'))}</p>
    <p class="err" id="ch-err"></p><div class="row">${edit ? `<button type="button" class="btn ghost danger" id="ch-del">${esc(T('delete'))}</button>` : ''}<button type="button" class="btn" id="ch-save">${esc(edit ? T('save') : T('create'))}</button></div>`);
  m.el.querySelector('#ch-save').onclick = async () => {
    const ids = [...m.el.querySelectorAll('.ch-bot input:checked')].map((x) => Number(x.value));
    const l = Number(m.el.querySelector('#ch-lead').value);
    const body = { name: m.el.querySelector('#ch-name').value, botIds: ids, leadBotId: ids.includes(l) ? l : ids[0] };
    try { if (edit) await api('PATCH', `/api/desktop/channels/${edit.id}`, body); else await api('POST', '/api/desktop/channels', body); m.close(); await loadFolders(); if (edit && currentChannel === edit.id) openChannel(edit.id); } catch (err) { m.el.querySelector('#ch-err').textContent = cleanErr(err); }
  };
  const del = m.el.querySelector('#ch-del');
  if (del) del.onclick = async () => { if (!confirm(T('confirmDelChannel'))) return; try { await api('DELETE', `/api/desktop/channels/${edit.id}`); m.close(); if (currentChannel === edit.id) selectBot(0); loadFolders(); } catch (err) { m.el.querySelector('#ch-err').textContent = cleanErr(err); } };
}
// Kanal: gemeinsamer Chat. Nachricht geht an den mit @Name erwähnten Bot, sonst an den ersten.
async function openChannel(id) {
  const c = channels.find((x) => x.id === id); if (!c) return;
  currentChannel = id; setView('chat');
  $('input').placeholder = T('channelPh', c.name);
  let all = []; let busy = [];
  try { const r = await api('GET', `/api/desktop/channels/${id}/messages`); all = (r.messages || []).filter((m) => m.kind !== 'log').map((m) => ({ ...m, bid: m.botId })); busy = r.working || []; } catch { /* offline */ }
  if (currentChannel !== id) return;
  const lead = botById(c.leadBotId ?? c.botIds[0]) ?? botById(0);
  const sig = JSON.stringify([id, all.map((m) => m.id), busy]);
  if (sig !== openChannel.sig) {
    openChannel.sig = sig;
    $('msgs').innerHTML = `<li class="time-sep"># ${esc(c.name)} · ${esc(T('chLead'))}: ${esc(lead?.name || 'ApeX')} <button type="button" class="btn ghost small" id="ch-edit">${esc(T('edit'))}</button></li>` + all.map((m) => { const b = botById(m.bid) ?? botById(0); return m.role === 'user' ? `<li class="msg user"><div class="bubble">${esc(m.text)}</div></li>` : `<li class="msg bot ch-msg">${face(b, 22, false)}<div><small class="muted">${esc(b.name)}</small><div class="bubble">${richText(m.text)}</div></div></li>`; }).join('')
      + (busy.length ? `<li class="msg bot ch-msg"><small class="muted">${esc(busy.map((x) => botById(x)?.name).filter(Boolean).join(', '))} · ${esc(T('thinking'))}</small></li>` : '');
    $('chat-scroll').scrollTop = 1e6;
    const ed = $('ch-edit'); if (ed) ed.onclick = () => channelModal(c);
  }
  renderList();
  clearTimeout(openChannel.timer);
  openChannel.timer = setTimeout(() => { if (currentChannel === id && view === 'chat') openChannel(id); }, busy.length ? 1500 : 4000);
}
const _sendTextBase = sendText;
sendText = async function sendTextChannel(text) { // eslint-disable-line no-func-assign
  if (currentChannel == null || view !== 'chat') return _sendTextBase(text);
  try { await api('POST', `/api/desktop/channels/${currentChannel}/messages`, { text }); openChannel.sig = ''; setTimeout(() => openChannel(currentChannel), 500); return true; } catch (err) { toast(err.status === 409 ? T('pcOffline') : cleanErr(err)); return false; }
};
const _selectBotBase = selectBot;
selectBot = function selectBotNoChannel(id, opts) { currentChannel = null; return _selectBotBase(id, opts); }; // eslint-disable-line no-func-assign
const _loadStateBase = loadState;
loadState = function loadStateMaybeChannel(force) { if (currentChannel != null) return Promise.resolve(); return _loadStateBase(force).then(() => { speakNew(); paintMedia(); }); }; // eslint-disable-line no-func-assign

// ── Credits (Funken unten in der Leiste) ─────────
let credits = null;
async function loadCredits() { try { credits = await api('GET', '/api/desktop/credits'); } catch { credits = null; } $('usage-badge').textContent = credits ? String(credits.balance) : '–'; $('rail-usage').classList.toggle('off', !!credits && !credits.botsMayUse); }
$('rail-usage').replaceWith($('rail-usage').cloneNode(true));
$('rail-usage').addEventListener('click', async (e) => {
  e.stopPropagation(); await loadCredits(); const c = credits || { balance: 0, welcome: 0, botsMayUse: true, askFirst: true };
  $('filter-menu').innerHTML = `<div class="cr-big">✦ ${c.balance} Credits</div><div class="muted small pad">🎁 ${esc(T('freeCredits'))}: ${c.welcome}</div><div class="pm-sep"></div><label class="pm-row">${esc(T('botsMayUse'))}<span class="grow"></span>${sw('id="cr-use"', c.botsMayUse)}</label><label class="pm-row">${esc(T('askWhenNeeded'))}<span class="grow"></span>${sw('id="cr-ask"', c.askFirst)}</label><button type="button" class="pm-row" id="cr-what">${ICONS.help}<span>${esc(T('whatCredits'))}</span></button>`;
  openPop('filter-menu', $('rail-usage'), 'right');
  $('cr-use').onchange = async (ev) => { await api('PATCH', '/api/desktop/credits', { botsMayUse: ev.target.checked }); loadCredits(); };
  $('cr-ask').onchange = async (ev) => { await api('PATCH', '/api/desktop/credits', { askFirst: ev.target.checked }); };
  $('cr-what').onclick = () => { hidePops(); creditsExplainer(); };
});
function creditsExplainer() {
  const pages = [1, 2, 3, 4].map((i) => [T(`crx${i}t`), T(`crx${i}`, credits?.prices?.image ?? 1, credits?.prices?.video ?? 5)]);
  let i = 0;
  const m = showModal('<div id="crx"></div>');
  const paint = () => { m.el.querySelector('#crx').innerHTML = `<div class="crx-ic">✦</div><h2>${esc(pages[i][0])}</h2><p>${esc(pages[i][1])}</p><div class="dots">${pages.map((_, j) => `<i class="${j === i ? 'on' : ''}"></i>`).join('')}</div><div class="row">${i ? `<button type="button" class="btn ghost" id="crx-b">${esc(T('back'))}</button>` : ''}<button type="button" class="btn" id="crx-n">${esc(i < 3 ? T('continue') : T('done'))}</button></div>`; };
  m.el.addEventListener('click', (e) => { if (e.target.id === 'crx-n') { if (i < 3) { i++; paint(); } else m.close(); } if (e.target.id === 'crx-b') { i--; paint(); } });
  paint();
}
$('msgs').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-credit]'); if (!b) return;
  const [id, action] = b.dataset.credit.split(':');
  b.closest('.credit-card').classList.add('done');
  try { await api('POST', `/api/desktop/credits/requests/${id}`, { action }); } catch (err) { toast(cleanErr(err)); }
  loadCredits(); loadState(true);
});
const mediaCache = new Map();
async function paintMedia() {
  for (const el of document.querySelectorAll('[data-media]:not(.loaded)')) {
    el.classList.add('loaded'); const id = el.dataset.media;
    try { const d = mediaCache.get(id) || (await api('GET', `/api/desktop/media/${id}`)).dataUrl; mediaCache.set(id, d); if (/^data:image\//.test(d)) el.innerHTML = `<img src="${d}" alt="">`; } catch { el.textContent = '⚠'; }
  }
}

// ── Server-Wechsel ───────────────────────────────
let targetId = store.get('target', null);
const target = () => targetId || null;
const _apiBase = api;
api = async function apiWithTarget(method, path, body) { // eslint-disable-line no-func-assign
  if (targetId && /^\/api\/desktop\/(state|messages|approvals|bots\/last|routines)(\?|$|\/)/.test(path)) {
    if (method === 'GET') path += `${path.includes('?') ? '&' : '?'}deviceId=${targetId}`;
    else body = { ...(body || {}), deviceId: targetId };
  }
  return _apiBase(method, path, body);
};

// ── Konto/Server-Menü (oranges Quadrat) ──────────
const SRV_COL = ['#f97316', '#3b82f6', '#22c55e', '#a855f7', '#ec4899'];
async function openAccount() {
  await Promise.all([loadCredits(), serversList(true)]);
  const ds = devicesCache || []; const cur = target() || ds.find((d) => d.me)?.id;
  $('account-menu').innerHTML = `<div class="pm-card"><b>${esc(T('yourCredits'))}</b><span class="grow"></span><b>✦ ${credits?.balance ?? 0}</b></div><div class="pm-sec">Server</div>${ds.map((d, i) => `<div class="pm-row srv-row" data-srv="${d.id}"><span class="chk">${d.id === cur ? '✓' : ''}</span><span class="av-square sm" style="background:${SRV_COL[i % SRV_COL.length]}">${esc((d.name || 'A')[0])}</span><span class="grow">${esc(d.me ? `${d.name} · ${T('thisPc')}` : d.name)}</span><i class="odot ${d.online ? 'on' : ''}"></i><button type="button" class="icon-btn" data-srv-sub="${d.id}">${ICONS.chev}</button></div>`).join('')}<div class="pm-sep"></div><button type="button" class="pm-row" id="am-server2">${ICONS.plus}<span>${esc(T('addServer'))}</span></button><button type="button" class="pm-row" id="am-srvset">${ICONS.gear}<span>${esc(T('serverSettings'))}</span></button><button type="button" class="pm-row" id="am-order">${ICONS.list}<span>${esc(T('serverOrder'))}</span><span class="grow"></span><small>${esc(T('serverMenu'))} ›</small></button><div class="pm-sep"></div><button type="button" class="pm-row" id="am-me">${ICONS.user}<span>${esc(app.user || '–')}</span></button><button type="button" class="pm-row danger" id="am-logout2"><span>${esc(T('logout'))}</span></button>`;
  openPop('account-menu', $('rail-account'), 'right-up');
}
$('rail-account').replaceWith($('rail-account').cloneNode(true));
$('rail-account').addEventListener('click', (e) => { e.stopPropagation(); openAccount(); });
$('account-menu').addEventListener('click', async (e) => {
  const el = (s) => e.target.closest(s);
  if (el('[data-srv-sub]')) {
    e.stopPropagation(); const id = Number(el('[data-srv-sub]').dataset.srvSub); const d = devicesCache.find((x) => x.id === id);
    const mute = store.get('srvMute', {})[id] || '0'; const nt = store.get('srvNotify', {})[id] || 'all';
    const m = $('filter-menu');
    m.innerHTML = `<div class="pm-sec">${esc(d.name)}</div><div class="pm-row"><span>${esc(T('serverCredits'))}</span><span class="grow"></span><b>✦ ${credits?.balance ?? 0}</b></div><div class="pm-sec">${esc(T('muteServer'))}</div>${[['1h', '1 h'], ['8h', '8 h'], ['tomorrow', T('untilTomorrow')], ['always', T('always')], ['0', T('off')]].map(([v, l]) => `<button type="button" class="pm-row" data-mute="${id}|${v}"><span class="chk">${mute === v ? '✓' : ''}</span><span>${esc(l)}</span></button>`).join('')}<div class="pm-sec">${esc(T('sNotify'))}</div>${[['all', T('allActivity')], ['mentions', T('nMentionsQ')], ['none', T('nNone')]].map(([v, l]) => `<button type="button" class="pm-row" data-srvnot="${id}|${v}"><span class="chk">${nt === v ? '✓' : ''}</span><span>${esc(l)}</span></button>`).join('')}<button type="button" class="pm-row" data-srvset="${id}">${ICONS.gear}<span>${esc(T('serverSettings'))}</span></button>`;
    m.hidden = false; const r = el('[data-srv-sub]').getBoundingClientRect(); m.style.left = `${r.right + 8}px`; m.style.top = `${Math.max(8, Math.min(window.innerHeight - 380, r.top - 20))}px`; m.style.bottom = 'auto';
    return;
  }
  if (el('[data-srv]')) {
    const id = Number(el('[data-srv]').dataset.srv); const d = devicesCache.find((x) => x.id === id);
    targetId = d.me ? null : id; store.set('target', targetId); hidePops();
    if (!d.online && !d.me) toast(T('serverOffline'));
    lastSig = ''; messages = []; await loadBots(); selectBot(0); return;
  }
  if (el('#am-server2')) { hidePops(); return openServerModal(); }
  if (el('#am-srvset')) { hidePops(); return openFull('server'); }
  if (el('#am-order')) { hidePops(); return toast(T('soonAvail')); }
  if (el('#am-me')) { hidePops(); return openFull('me', 'profile'); }
  if (el('#am-logout2')) { hidePops(); return logout(); }
});
document.addEventListener('click', (e) => {
  const m = e.target.closest('[data-mute]'); if (m) { const [id, v] = m.dataset.mute.split('|'); const s = store.get('srvMute', {}); s[id] = v; store.set('srvMute', s); hidePops(); toast(T('saved')); }
  const n = e.target.closest('[data-srvnot]'); if (n) { const [id, v] = n.dataset.srvnot.split('|'); const s = store.get('srvNotify', {}); s[id] = v; store.set('srvNotify', s); hidePops(); toast(T('saved')); }
  if (e.target.closest('[data-srvset]')) { hidePops(); openFull('server'); }
});

// ── Hilfe-Menü, Neuigkeiten, Feedback ────────────
let news = [];
async function loadNews() { try { news = (await api('GET', '/api/desktop/news')).news; } catch { news = []; } }
$('rail-help').addEventListener('click', async (e) => {
  e.stopPropagation(); if (!news.length) await loadNews();
  $('filter-menu').innerHTML = `<div class="pm-sec">${esc(T('news'))}</div>${news.slice(0, 3).map((n) => `<button type="button" class="pm-row" data-news="1"><span class="grow trunc">${esc(n.title)}</span><small>${esc(fmtTime(new Date(n.date).getTime()))}</small></button>`).join('')}<button type="button" class="pm-row" data-news="1">${ICONS.gift}<span>${esc(T('fullChangelog'))}</span></button><div class="pm-sep"></div><button type="button" class="pm-row" id="hm-guides">${ICONS.book}<span>${esc(T('guides'))}</span></button><button type="button" class="pm-row" id="hm-credits">${ICONS.help}<span>${esc(T('whatCredits'))}</span></button><button type="button" class="pm-row" id="hm-problem">${ICONS.flag}<span>${esc(T('reportProblem'))}</span></button><button type="button" class="pm-row" id="hm-feedback">${ICONS.chat}<span>${esc(T('sendFeedback'))}</span></button>`;
  openPop('filter-menu', $('rail-help'), 'right-up');
  $('hm-guides').onclick = () => { hidePops(); setView('help'); };
  $('hm-credits').onclick = async () => { hidePops(); await loadCredits(); creditsExplainer(); };
  $('hm-problem').onclick = () => { hidePops(); feedbackModal('problem'); };
  $('hm-feedback').onclick = () => { hidePops(); feedbackModal('feedback'); };
});
document.addEventListener('click', (e) => { if (e.target.closest('[data-news]')) { hidePops(); openNews(); } });
async function openNews() {
  if (!news.length) await loadNews();
  showModal(`<h2>${esc(T('fullChangelog'))}</h2><div class="news-list">${news.map((n) => `<div class="news-item"><small class="muted">${esc(new Date(n.date).toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' }))}</small><b>${esc(n.title)}</b><p>${esc(n.text)}</p></div>`).join('')}</div><button type="button" class="link" data-web="/#changelog">${esc(T('openWeb'))}</button>`);
}
function feedbackModal(kind) {
  const m = showModal(`<h2>${esc(T(kind === 'problem' ? 'reportProblem' : 'sendFeedback'))}</h2><p class="muted small">${esc(T(kind === 'problem' ? 'problemSub' : 'feedbackSub'))}</p><textarea id="fb-text" rows="6" maxlength="4000"></textarea><p class="err" id="fb-err"></p><div class="row"><button type="button" class="btn" id="fb-send">${esc(T('send'))}</button></div>`);
  m.el.querySelector('#fb-send').onclick = async () => {
    try { await api('POST', '/api/desktop/feedback', { kind, text: m.el.querySelector('#fb-text').value, version: app.version, log: kind === 'problem' ? (app.log || []).slice(-60) : undefined }); m.close(); toast(T('thanks')); } catch (err) { m.el.querySelector('#fb-err').textContent = cleanErr(err); }
  };
}

// ── Popover, Modale, Leiste ──────────────────────
function hidePops() { document.querySelectorAll('.popover').forEach((p) => { p.hidden = true; }); }
function openPop(id, anchor, where = 'down') {
  hidePops();
  const p = $(id); p.hidden = false; p.style.bottom = 'auto';
  const r = anchor.getBoundingClientRect(); const pw = p.offsetWidth; const ph = p.offsetHeight;
  let x = r.left; let y = r.bottom + 6;
  if (where === 'right') { x = r.right + 8; y = r.top; }
  if (where === 'right-up') { x = r.right + 8; y = r.bottom - ph; }
  if (where === 'up') { x = r.left; y = r.top - ph - 6; }
  p.style.left = `${Math.max(8, Math.min(window.innerWidth - pw - 8, x))}px`;
  p.style.top = `${Math.max(8, Math.min(window.innerHeight - ph - 8, y))}px`;
}
document.addEventListener('click', (e) => { if (!e.target.closest('.popover')) hidePops(); });
document.addEventListener('click', (e) => { const w = e.target.closest('[data-web]'); if (w) { e.preventDefault(); window.apex.openUrl(w.dataset.web); } });
$('promo-x').addEventListener('click', () => { $('promo').hidden = true; store.set('promoClosed', true); });
$('rail-settings').addEventListener('click', () => openFull('me'));
$('rail-more').replaceWith($('rail-more').cloneNode(true));
$('rail-more').addEventListener('click', () => openFull('server'));
$('rail-store').removeAttribute('data-web');
$('rail-store').addEventListener('click', () => openFull('market'));
document.querySelectorAll('.rail-btn[data-view]').forEach((b) => b.addEventListener('click', () => { if (full) closeFull(); }, true));
function openMore() { openFull('server'); }

// Server hinzufügen (einmaliger Befehl, 15 Minuten, danach neu)
let srvClaim = null; let srvTimer = null;
async function openServerModal() {
  $('server-modal').hidden = false; await newClaim();
}
async function newClaim() {
  try {
    srvClaim = await api('POST', '/api/desktop/claim/new', {});
    const server = app.server || 'https://apex-vertex.onrender.com';
    srvClaim.cmd = `curl -fsSL ${server}/install.sh | bash -s -- --claim ${srvClaim.code}`;
    $('srv-cmd').textContent = `curl -fsSL ${server}/install.sh | bash -s -- --claim apxc_••••••••••••`;
    $('srv-open').disabled = true; $('srv-wait').hidden = false;
  } catch (err) { $('srv-cmd').textContent = cleanErr(err); }
  clearInterval(srvTimer);
  srvTimer = setInterval(tickClaim, 1000);
}
async function tickClaim() {
  if ($('server-modal').hidden || !srvClaim) { clearInterval(srvTimer); return; }
  const left = Math.max(0, Math.round((srvClaim.expiresAt - Date.now()) / 1000));
  $('srv-exp').textContent = T('onceExp', Math.floor(left / 60), String(left % 60).padStart(2, '0'));
  if (!left) return newClaim();
  if (left % 3 === 0) {
    try {
      const s = await api('GET', `/api/desktop/claim/${srvClaim.id}`);
      if (s.connected) { $('srv-wait-text').textContent = T('srvConnected'); $('srv-wait').classList.add('ok'); $('srv-open').disabled = false; srvClaim.device = s.device; }
    } catch { /* weiter */ }
  }
}
$('srv-x').addEventListener('click', () => { $('server-modal').hidden = true; });
$('srv-new').addEventListener('click', newClaim);
$('srv-copy').addEventListener('click', async () => { if (srvClaim?.cmd) { await window.apex.copy(srvClaim.cmd); toast(T('copied')); } });
$('srv-copy-agent').addEventListener('click', async () => { if (srvClaim?.cmd) { await window.apex.copy(`${T('agentPrompt')}\n\n${srvClaim.cmd}`); toast(T('copied')); } });
$('srv-open').addEventListener('click', async () => { $('server-modal').hidden = true; devicesCache = null; if (srvClaim?.device) { targetId = srvClaim.device.id; store.set('target', targetId); await loadBots(); selectBot(0); } });
$('am-server')?.addEventListener('click', () => { hidePops(); openServerModal(); });

// Eigene KI verbinden
let keyDone = null; let keyProv = 'openai';
function openKeyModal(done, prov) {
  keyDone = done; keyProv = prov || 'openai';
  $('prov-grid').innerHTML = PROVIDERS.map((p) => `<button type="button" class="prov ${p.id === keyProv ? 'sel' : ''}" data-kprov="${p.id}">${provIcon(p)}<span>${esc(p.name)}</span></button>`).join('');
  syncKeyForm(); $('key-err').textContent = ''; $('key-secret').value = ''; $('key-modal').hidden = false;
}
function syncKeyForm() {
  const p = PROVIDERS.find((x) => x.id === keyProv);
  $('key-base').hidden = !(p.id === 'custom' || p.custom); $('key-base').value = p.custom || '';
  $('key-model').value = p.model || ''; $('key-label').value = p.name;
}
$('prov-grid').addEventListener('click', (e) => { const b = e.target.closest('[data-kprov]'); if (b) { keyProv = b.dataset.kprov; document.querySelectorAll('[data-kprov]').forEach((x) => x.classList.toggle('sel', x === b)); syncKeyForm(); } });
$('key-x').addEventListener('click', () => { $('key-modal').hidden = true; });
$('key-skip').addEventListener('click', () => { $('key-modal').hidden = true; keyDone?.(); });
$('key-form').addEventListener('submit', async (e) => {
  e.preventDefault(); const p = PROVIDERS.find((x) => x.id === keyProv);
  $('key-save').disabled = true; $('key-err').textContent = '';
  try {
    await api('POST', '/api/desktop/keys', { provider: p.custom ? 'custom' : p.id, label: $('key-label').value, key: $('key-secret').value, baseUrl: $('key-base').hidden ? undefined : $('key-base').value, model: $('key-model').value || undefined, useFor: $('key-use').value });
    $('key-modal').hidden = true; toast(T('keySaved')); await loadModels(); keyDone?.();
  } catch (err) { $('key-err').textContent = cleanErr(err); } finally { $('key-save').disabled = false; }
});

// Tastatur
document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === 'Escape') { hidePops(); if (full) closeFull(); document.querySelectorAll('.modal-bg').forEach((m) => { if (m.id) m.hidden = true; else m.remove(); }); }
  if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); $('search').focus(); }
  if (mod && e.key.toLowerCase() === 'n') { e.preventDefault(); openNewBot(); }
  if (mod && e.key === ',') { e.preventDefault(); openFull('me'); }
});
window.apex.onNavigate?.((v) => { if (v?.view === 'new') { closeFull(); openNewBot(); } else if (v?.bot != null) { closeFull(); selectBot(Number(v.bot)); } });

// Darstellung (Thema, Schriftgröße) und Zustand von der App
function applyLook() {
  const u = ui();
  const theme = u.theme === 'system' ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : (u.theme || 'dark');
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.size = u.fontSize || 'normal';
}
function onApp(s) {
  const was = !!app.paired;
  app = { ...app, ...s };
  if (s.lang && s.lang !== lang) { lang = s.lang; applyLang(); }
  if (was && !app.paired) { bots = []; messages = []; lastSig = ''; showView.started = false; }
  applyLook();
  showView(); renderTop(); renderAccount();
}
function renderAccount() { const a = $('rail-account'); if (a) a.innerHTML = `<span class="av-square">${esc((app.user || 'A')[0].toUpperCase())}</span><i class="odot ${app.online === 'online' ? 'on' : ''}" id="online-dot"></i>`; }
window.apex.onState(onApp);
window.apex.getState().then((s) => {
  lang = s.lang || 'de'; app = { ...s };
  if (!s.paired && !s.lang) lang = 'de';
  applyLang(); onApp(s);
  setInterval(() => { if (app.paired) loadCredits(); }, 60000);
});
