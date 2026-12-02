// ApeX Desktop – Hauptfenster: Bots-Liste, Chat pro Bot, Bot-Einstellungen, Einstellungen, Onboarding.
// Alles läuft über die App-Brücke (window.apex.api): der Geräte-Schlüssel bleibt im Hauptprozess.
'use strict';
const $ = (id) => document.getElementById(id);
const COLORS = ['#2563eb', '#6366f1', '#a855f7', '#ec4899', '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#06b6d4'];
const L = {
  de: {
    chooseLang: 'Wähle deine Sprache', continue: 'Weiter', pairTitle: 'Mit ApeX verbinden', back: 'Zurück', cancel: 'Abbrechen',
    pairHint: 'Öffne ApeX im Browser oder auf dem Handy → ApeX Bot → „PC verbinden“ und gib den Code ein oder scanne den QR-Code.',
    pairStart: 'Code und QR anzeigen', privacyFoot: '🔒 ApeX fragt vor jeder Aktion auf deinem PC. Not-Aus: Strg+Umschalt+Esc.',
    bots: 'Bots', activity: 'Aktivität', stopAll: 'Not-Aus', settings: 'Einstellungen', account: 'Konto', search: 'Suchen', filter: 'Filter',
    newBot: 'Neuer Bot', all: 'Alle', working: 'Arbeitet', botSettings: 'Bot-Einstellungen', send: 'Senden', name: 'Name',
    helpWith: 'Wobei soll der Bot helfen?', helpPh: 'z. B. Reisen planen, Angebote vergleichen oder bei Alltagsaufgaben helfen.', newBotName: 'Neuer Bot',
    createBot: 'Bot erstellen', suggestions: 'Vorschläge', title: 'Titel', description: 'Beschreibung', instructions: 'Anweisungen', chatColor: 'Chat-Farbe',
    save: 'Speichern', deleteBot: 'Bot löschen', mainNote: 'ApeX ist dein Haupt-Bot. Er kann nicht gelöscht werden.', signedInAs: 'Verbunden als',
    thisPc: 'Dieser PC', openWeb: 'ApeX im Browser öffnen', unpair: 'PC entkoppeln', yourSettings: 'Deine Einstellungen', general: 'Allgemein',
    pcSafety: 'PC & Sicherheit', profile: 'Profil & Kopplung', thisComputer: 'Dieser Computer', about: 'Info & Updates', language: 'Sprache',
    languageHint: 'Sprache von Menüs und Knöpfen in ApeX.', sendShortcut: 'Senden', sendHint: 'Enter sendet, Umschalt+Enter macht eine neue Zeile.',
    permission: 'Berechtigung', permissionHint: 'Was ApeX auf diesem PC darf. Der Not-Aus geht immer.', permWs: 'Nur Bildschirmfoto',
    permAsk: 'Vor jeder Aktion fragen', permFull: 'Voller Zugriff', preview: 'Bildschirm-Vorschau',
    previewHint: 'Zeigt deinen Bildschirm in ApeX (nur ansehen). Aus, bis du es einschaltest.', stopHint: 'Esc während der Steuerung oder jederzeit Strg+Umschalt+Esc.',
    stopNow: 'Jetzt stoppen', unpairHint: 'Der Schlüssel dieses PCs wird bei ApeX ungültig. Danach kann ApeX ihn nicht mehr erreichen.', checkUpdates: 'Nach Updates suchen',
    online: 'Online', offline: 'Offline', connecting: 'Verbindet …', messageTo: (n) => `Nachricht an ${n}`, mainTitle: 'Haupt-Bot',
    emptyMain: 'Schreib ApeX, was er für dich tun soll – z. B. „Öffne den Rechner und rechne 12 × 7“. Vor jeder Aktion wirst du gefragt.',
    emptyBot: (n) => `Das ist der Anfang deines Chats mit ${n}.`, you: 'Du', allow: 'Erlauben', deny: 'Ablehnen', approvalNeeded: 'Freigabe nötig',
    confirmUnpair: 'Diesen PC wirklich entkoppeln? ApeX kann ihn dann nicht mehr erreichen.', unpaired: 'PC entkoppelt.',
    confirmDelete: (n) => `${n} wirklich löschen? Der Chat-Verlauf bleibt gespeichert, der Bot verschwindet aus der Liste.`,
    saved: 'Gespeichert ✓', created: 'Bot erstellt ✓', stopped: 'Gestoppt.', needName: 'Bitte gib dem Bot einen Namen.', expires: (m, s) => `Gültig noch ${m}:${s} Min.`,
    expired: 'Abgelaufen. Bitte einen neuen Code holen.', noBots: 'Keine Treffer.', allChats: 'Alle Bots', sentOffline: 'Der PC ist gerade nicht mit ApeX verbunden.',
    sugg: [['Recherche', 'Sucht Infos und fasst sie kurz zusammen.'], ['Reiseplaner', 'Vergleicht Optionen und plant Reisen.'], ['Postfach-Helfer', 'Entwirft Antworten und erinnert an Offenes.'], ['PC-Aufräumer', 'Hilft Ordner und Dateien zu sortieren.']],
  },
  en: {
    chooseLang: 'Choose your language', continue: 'Continue', pairTitle: 'Connect to ApeX', back: 'Back', cancel: 'Cancel',
    pairHint: 'Open ApeX in the browser or on your phone → ApeX Bot → “Connect PC”, then type the code or scan the QR code.',
    pairStart: 'Show code and QR', privacyFoot: '🔒 ApeX asks before every action on your PC. Emergency stop: Ctrl+Shift+Esc.',
    bots: 'Bots', activity: 'Activity', stopAll: 'Emergency stop', settings: 'Settings', account: 'Account', search: 'Search', filter: 'Filter',
    newBot: 'New bot', all: 'All', working: 'Working', botSettings: 'Bot settings', send: 'Send', name: 'Name',
    helpWith: 'What should this bot help with?', helpPh: 'E.g. plan trips, compare options or help with everyday tasks.', newBotName: 'New bot',
    createBot: 'Create bot', suggestions: 'Suggestions', title: 'Title', description: 'Description', instructions: 'Instructions', chatColor: 'Chat colour',
    save: 'Save', deleteBot: 'Delete bot', mainNote: 'ApeX is your main bot. It cannot be deleted.', signedInAs: 'Connected as',
    thisPc: 'This PC', openWeb: 'Open ApeX in the browser', unpair: 'Unpair PC', yourSettings: 'Your settings', general: 'General',
    pcSafety: 'PC & safety', profile: 'Profile & pairing', thisComputer: 'This computer', about: 'About & updates', language: 'Language',
    languageHint: 'Language of menus and buttons in ApeX.', sendShortcut: 'Send', sendHint: 'Enter sends, Shift+Enter adds a new line.',
    permission: 'Permission', permissionHint: 'What ApeX may do on this PC. The emergency stop always works.', permWs: 'Screenshot only',
    permAsk: 'Ask before each action', permFull: 'Full access', preview: 'Screen preview',
    previewHint: 'Shows your screen in ApeX (view only). Off until you turn it on.', stopHint: 'Esc while controlling, or Ctrl+Shift+Esc at any time.',
    stopNow: 'Stop now', unpairHint: 'This PC’s key becomes invalid at ApeX. ApeX can no longer reach it.', checkUpdates: 'Check for updates',
    online: 'Online', offline: 'Offline', connecting: 'Connecting …', messageTo: (n) => `Message ${n}`, mainTitle: 'Main bot',
    emptyMain: 'Tell ApeX what to do for you – e.g. “Open the calculator and work out 12 × 7”. You are asked before every action.',
    emptyBot: (n) => `This is the start of your chat with ${n}.`, you: 'You', allow: 'Allow', deny: 'Deny', approvalNeeded: 'Approval needed',
    confirmUnpair: 'Really unpair this PC? ApeX can no longer reach it.', unpaired: 'PC unpaired.',
    confirmDelete: (n) => `Really delete ${n}? The chat history is kept, the bot disappears from the list.`,
    saved: 'Saved ✓', created: 'Bot created ✓', stopped: 'Stopped.', needName: 'Please give the bot a name.', expires: (m, s) => `Valid for ${m}:${s} min.`,
    expired: 'Expired. Please get a new code.', noBots: 'No matches.', allChats: 'All bots', sentOffline: 'This PC is not connected to ApeX right now.',
    sugg: [['Research', 'Finds information and sums it up.'], ['Trip planner', 'Compares options and plans trips.'], ['Inbox helper', 'Drafts replies and tracks follow-ups.'], ['PC tidy-up', 'Helps sort folders and files.']],
  },
};
let lang = 'de';
const T = (k, ...a) => { const v = (L[lang] || L.de)[k] ?? L.de[k] ?? k; return typeof v === 'function' ? v(...a) : v; };

let app = {}; // Zustand aus dem Hauptprozess
let bots = [];
let current = 0;
let working = [];
let messages = [];
let filter = 'all';
let lastSig = '';
let nbColor = COLORS[1];
let bsColor = COLORS[0];
let pollTimer = null;
let sending = false;

function applyLang() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i]').forEach((el) => { el.textContent = T(el.dataset.i); });
  document.querySelectorAll('[data-i-title]').forEach((el) => { el.title = T(el.dataset.iTitle); el.setAttribute('aria-label', T(el.dataset.iTitle)); });
  document.querySelectorAll('[data-i-ph]').forEach((el) => { el.placeholder = T(el.dataset.iPh); });
  $('set-lang').value = lang;
  renderSugg();
  renderAll();
}

function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.hidden = true; }, 2600);
}
const cleanErr = (err) => String(err?.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

async function api(method, path, body) {
  const r = await window.apex.api(method, path, body);
  if (!r || r.status >= 400) {
    const e = new Error(r?.data?.error || (lang === 'de' ? 'Das hat nicht geklappt.' : 'That did not work.'));
    e.status = r?.status;
    throw e;
  }
  return r.data;
}

function avatar(bot, cls = '') {
  const el = document.createElement('span');
  el.className = `av ${cls}`;
  el.style.background = bot.color || COLORS[0];
  if (bot.main) { const img = document.createElement('img'); img.src = '../assets/apex-192.png'; img.alt = ''; el.append(img); el.style.background = '#111'; }
  else el.textContent = (bot.name || '?').trim().charAt(0).toUpperCase();
  return el;
}
function dots() { const d = document.createElement('span'); d.className = 'dots'; d.setAttribute('aria-label', T('working')); d.append(document.createElement('i'), document.createElement('i'), document.createElement('i')); return d; }
const botById = (id) => bots.find((b) => b.id === id) || bots[0];
const displayTitle = (b) => (b.main ? T('mainTitle') : b.title);

// ── Ansichten ──────────────────────────────────────────────
function showView() {
  const onboarded = !!app.onboarded;
  const paired = !!app.paired;
  $('ob-lang').hidden = onboarded;
  $('ob-pair').hidden = !onboarded || paired;
  $('shell').hidden = !onboarded || !paired;
  if (!onboarded) paintWheel();
  if (onboarded && !paired) paintPair();
  if (onboarded && paired) startPoll(); else stopPoll();
}

function paintWheel() {
  document.querySelectorAll('.wheel-opt').forEach((b) => b.classList.toggle('sel', b.dataset.lang === lang));
}

let pairTimer = null;
function paintPair() {
  const p = app.pairing;
  $('pair-idle').hidden = !!p;
  $('pair-box').hidden = !p;
  clearInterval(pairTimer);
  if (!p) return;
  $('pair-code').textContent = `${p.code.slice(0, 3)} ${p.code.slice(3)}`;
  if (p.qrDataUrl) { $('pair-qr').src = p.qrDataUrl; $('pair-qr').hidden = false; }
  const tick = () => {
    const left = Math.max(0, Math.round((p.expiresAt - Date.now()) / 1000));
    $('pair-exp').textContent = left ? T('expires', Math.floor(left / 60), String(left % 60).padStart(2, '0')) : T('expired');
  };
  tick();
  pairTimer = setInterval(tick, 1000);
}

function renderList() {
  const q = $('search').value.trim().toLowerCase();
  const ul = $('bot-list');
  ul.replaceChildren();
  const shown = bots.filter((b) => (filter !== 'working' || working.includes(b.id))
    && (!q || `${b.name} ${b.title} ${b.description}`.toLowerCase().includes(q)));
  for (const b of shown) {
    const li = document.createElement('li');
    li.className = `bot-row${b.id === current ? ' active' : ''}`;
    li.dataset.id = String(b.id);
    li.tabIndex = 0;
    li.setAttribute('role', 'button');
    const mid = document.createElement('div');
    mid.style.minWidth = '0';
    const nm = document.createElement('div');
    nm.className = 'nm';
    const name = document.createElement('b');
    name.textContent = b.name;
    nm.append(name);
    if (displayTitle(b)) { const c = document.createElement('span'); c.className = 'chip'; c.textContent = displayTitle(b); nm.append(c); }
    const sub = document.createElement('div');
    sub.className = 'sub';
    sub.textContent = b.description || '';
    mid.append(nm, sub);
    const right = document.createElement('div');
    if (working.includes(b.id)) right.append(dots());
    li.append(avatar(b), mid, right);
    ul.append(li);
  }
  if (!shown.length) { const li = document.createElement('li'); li.className = 'muted small center'; li.style.padding = '18px'; li.textContent = T('noBots'); ul.append(li); }
}

function renderTop() {
  const b = botById(current);
  if (!b) return;
  const av = avatar(b, 'sm');
  av.id = 'top-av';
  $('top-av').replaceWith(av);
  $('top-name').textContent = b.name;
  $('top-title').textContent = displayTitle(b) || '';
  $('input').placeholder = T('messageTo', b.name);
  const pill = $('status-pill');
  const on = app.online === 'online';
  pill.textContent = on ? T('online') : app.online === 'connecting' ? T('connecting') : T('offline');
  pill.classList.toggle('on', on);
  $('online-dot').classList.toggle('on', on);
  document.documentElement.style.setProperty('--bubble', b.color || COLORS[0]);
}

function renderMessages() {
  const b = botById(current);
  const ol = $('msgs');
  const isWorking = working.includes(current);
  const sig = JSON.stringify([current, messages.map((m) => m.id), isWorking, (app.approvals || []).map((a) => a.id), lang]);
  if (sig === lastSig) return;
  const atBottom = $('chat-scroll').scrollHeight - $('chat-scroll').scrollTop - $('chat-scroll').clientHeight < 80;
  lastSig = sig;
  ol.replaceChildren();
  const empty = $('chat-empty');
  empty.hidden = messages.length > 0 || isWorking;
  if (!empty.hidden && b) {
    empty.replaceChildren(avatar(b, 'xl'));
    const h = document.createElement('h2'); h.textContent = b.name;
    const p = document.createElement('p'); p.textContent = b.main ? T('emptyMain') : (b.description || T('emptyBot', b.name));
    empty.append(h, p);
  }
  let lastDay = '';
  for (const m of messages) {
    const day = new Date(m.created).toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
    if (day !== lastDay) {
      const sep = document.createElement('li'); sep.className = 'time-sep';
      sep.textContent = `${day} · ${new Date(m.created).toLocaleTimeString(lang === 'de' ? 'de-DE' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}`;
      ol.append(sep);
      lastDay = day;
    }
    const li = document.createElement('li');
    const kind = m.role === 'user' ? 'user' : (m.kind === 'log' || m.kind === 'approval' || m.role === 'system') ? 'log' : 'bot';
    li.className = `msg ${kind}`;
    li.textContent = m.text;
    ol.append(li);
  }
  for (const a of app.approvals || []) {
    const li = document.createElement('li');
    li.className = 'approval';
    const p = document.createElement('p');
    p.textContent = `${T('approvalNeeded')}: ${a.summary}`;
    const row = document.createElement('div'); row.className = 'row';
    const ok = document.createElement('button'); ok.className = 'btn small'; ok.textContent = T('allow'); ok.dataset.approve = String(a.id);
    const no = document.createElement('button'); no.className = 'btn ghost small'; no.textContent = T('deny'); no.dataset.deny = String(a.id);
    row.append(ok, no);
    li.append(p, row);
    ol.append(li);
  }
  if (isWorking) {
    const li = document.createElement('li');
    li.className = 'msg bot typing';
    li.id = 'typing';
    li.append(dots());
    ol.append(li);
  }
  if (atBottom || sig !== renderMessages.prevBot) $('chat-scroll').scrollTop = $('chat-scroll').scrollHeight;
  renderMessages.prevBot = sig;
}

function renderSide() {
  const b = botById(current);
  if (!b || $('side').hidden) return;
  const av = avatar(b, 'xl'); av.id = 'bs-av';
  $('bs-av').replaceWith(av);
  $('bs-main-note').hidden = !b.main;
  for (const [id, key] of [['bs-name', 'name'], ['bs-title', 'title'], ['bs-desc', 'description'], ['bs-instr', 'instructions']]) {
    const el = $(id);
    if (document.activeElement !== el) el.value = b.main && key === 'title' ? T('mainTitle') : (b[key] || '');
    el.disabled = !!b.main;
  }
  bsColor = b.color || COLORS[0];
  paintSwatches($('bs-colors'), bsColor, (c) => { bsColor = c; paintSwatches($('bs-colors'), c); }, !!b.main);
  $('bs-save').hidden = !!b.main;
  $('bs-delete').hidden = !!b.main;
}

function paintSwatches(box, sel, onPick, disabled) {
  if (onPick) box.onPick = onPick;
  box.replaceChildren(...COLORS.map((c) => {
    const s = document.createElement('button');
    s.type = 'button'; s.className = `sw${c === sel ? ' sel' : ''}`; s.style.background = c; s.title = c; s.disabled = !!disabled;
    s.addEventListener('click', () => box.onPick?.(c));
    return s;
  }));
}

function renderAccount() {
  $('am-user').textContent = app.user || '–';
  $('set-user').textContent = app.user || '–';
  $('am-device').textContent = app.device || 'PC';
  $('set-device').textContent = app.device || 'PC';
  for (const id of ['am-online', 'set-online']) { $(id).textContent = app.online === 'online' ? T('online') : T('offline'); $(id).classList.toggle('on', app.online === 'online'); }
  $('set-perm').value = app.permission || 'ask';
  $('set-preview').checked = !!app.previewEnabled;
  $('set-version').textContent = app.version ? `Version ${app.version}` : '';
  $('activity-log').replaceChildren(...(app.log || []).slice(-60).reverse().map((l) => { const li = document.createElement('li'); li.textContent = l; return li; }));
}

function renderAll() {
  renderList();
  renderTop();
  renderMessages();
  renderSide();
  renderAccount();
}

function renderSugg() {
  $('nb-sugg').replaceChildren(...T('sugg').map(([n, d]) => {
    const b = document.createElement('button'); b.type = 'button';
    const bb = document.createElement('b'); bb.textContent = n;
    const s = document.createElement('small'); s.textContent = d;
    b.append(bb, s);
    b.addEventListener('click', () => { $('nb-name').value = n; $('nb-desc').value = d; paintNbAvatar(); });
    return b;
  }));
}

// ── Daten ──────────────────────────────────────────────────
async function loadBots() {
  try {
    bots = (await api('GET', '/api/desktop/bots')).bots || [];
    if (!bots.some((b) => b.id === current)) current = 0;
  } catch (err) { if (err.status === 401) return; }
  renderList();
  renderTop();
  renderSide();
}

async function loadState() {
  try {
    const s = await api('GET', `/api/desktop/state?botId=${current}`);
    if (Number(s.botId) !== current) return;
    messages = s.messages || [];
    working = s.working || [];
    app.approvals = s.approvals || [];
  } catch { /* offline: letzte Ansicht behalten */ }
  renderList();
  renderMessages();
}

function startPoll() {
  if (pollTimer) return;
  loadBots().then(loadState);
  let n = 0;
  pollTimer = setInterval(() => {
    if (document.hidden) return;
    n += 1;
    loadState();
    if (n % 8 === 0) loadBots();
  }, 1500);
}
function stopPoll() { clearInterval(pollTimer); pollTimer = null; }

function selectBot(id) {
  current = id;
  messages = [];
  lastSig = '';
  $('new-bot').hidden = true;
  renderAll();
  loadState();
  $('input').focus();
}

// ── Aktionen ───────────────────────────────────────────────
async function send(e) {
  e?.preventDefault();
  const text = $('input').value.trim();
  if (!text || sending) return;
  sending = true;
  $('send').disabled = true;
  try {
    await api('POST', '/api/desktop/messages', { text, botId: current });
    $('input').value = '';
    autoGrow();
    if (!working.includes(current)) working = [...working, current];
    await loadState();
  } catch (err) {
    toast(err.status === 409 ? T('sentOffline') : cleanErr(err));
  } finally {
    sending = false;
    $('send').disabled = false;
  }
}

function autoGrow() { const el = $('input'); el.style.height = 'auto'; el.style.height = `${Math.min(160, el.scrollHeight)}px`; }

function paintNbAvatar() {
  const b = { name: $('nb-name').value || T('newBotName'), color: nbColor };
  const av = avatar(b, 'xl'); av.id = 'nb-av';
  $('nb-av').replaceWith(av);
}

async function createBot() {
  const name = $('nb-name').value.trim();
  $('nb-err').textContent = '';
  if (!name) { $('nb-err').textContent = T('needName'); return; }
  try {
    const { bot } = await api('POST', '/api/desktop/bots', { name, description: $('nb-desc').value.trim(), color: nbColor });
    bots.push(bot);
    toast(T('created'));
    selectBot(bot.id);
  } catch (err) { $('nb-err').textContent = cleanErr(err); }
}

async function saveBot() {
  const b = botById(current);
  if (!b || b.main) return;
  $('bs-err').textContent = '';
  try {
    const { bot } = await api('PATCH', `/api/desktop/bots/${b.id}`, {
      name: $('bs-name').value, title: $('bs-title').value, description: $('bs-desc').value, instructions: $('bs-instr').value, color: bsColor,
    });
    bots = bots.map((x) => (x.id === bot.id ? bot : x));
    lastSig = '';
    renderAll();
    toast(T('saved'));
  } catch (err) { $('bs-err').textContent = cleanErr(err); }
}

async function deleteBot() {
  const b = botById(current);
  if (!b || b.main || !confirm(T('confirmDelete', b.name))) return;
  try {
    await api('DELETE', `/api/desktop/bots/${b.id}`);
    bots = bots.filter((x) => x.id !== b.id);
    $('side').hidden = true;
    selectBot(0);
  } catch (err) { $('bs-err').textContent = cleanErr(err); }
}

async function unpair() {
  if (!confirm(T('confirmUnpair'))) return;
  try { await window.apex.unpair(); toast(T('unpaired')); } catch (err) { toast(cleanErr(err)); }
  hidePops();
  $('settings').hidden = true;
}

function hidePops() { $('account-menu').hidden = true; $('filter-menu').hidden = true; }
function openPop(id, anchor, place = 'below') {
  const pop = $(id);
  const wasOpen = !pop.hidden;
  hidePops();
  if (wasOpen) return;
  pop.hidden = false;
  const r = anchor.getBoundingClientRect();
  if (place === 'right') { pop.style.left = `${r.right + 8}px`; pop.style.top = 'auto'; pop.style.bottom = `${window.innerHeight - r.bottom}px`; }
  else { pop.style.left = `${r.left}px`; pop.style.top = `${r.bottom + 6}px`; pop.style.bottom = 'auto'; }
}

function openFilter() {
  const m = $('filter-menu');
  const counts = { all: bots.length, working: bots.filter((b) => working.includes(b.id)).length };
  m.replaceChildren(...[['all', T('allChats')], ['working', T('working')]].map(([k, label]) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'pm-row';
    const s = document.createElement('span'); s.className = 'check'; s.textContent = filter === k ? '✓' : ' ';
    const l = document.createElement('span'); l.textContent = label;
    const c = document.createElement('span'); c.className = 'count'; c.textContent = String(counts[k]);
    b.append(s, l, c);
    b.addEventListener('click', () => { setFilter(k); hidePops(); });
    return b;
  }));
  openPop('filter-menu', $('filter-btn'));
}
function setFilter(k) {
  filter = k;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.filter === k));
  renderList();
}

function openSettings(sec = 'general') {
  hidePops();
  $('settings').hidden = false;
  document.querySelectorAll('.set-link').forEach((l) => l.classList.toggle('active', l.dataset.sec === sec));
  document.querySelectorAll('.set-sec').forEach((s) => { s.hidden = s.dataset.sec !== sec; });
}

// ── Ereignisse ─────────────────────────────────────────────
$('wheel').addEventListener('click', (e) => { const o = e.target.closest('.wheel-opt'); if (o) { lang = o.dataset.lang; window.apex.setLang(lang); applyLang(); paintWheel(); } });
$('wheel').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { lang = lang === 'de' ? 'en' : 'de'; window.apex.setLang(lang); applyLang(); paintWheel(); e.preventDefault(); }
  if (e.key === 'Enter') $('ob-lang-next').click();
});
$('ob-lang-next').addEventListener('click', () => window.apex.finishOnboard());
$('ob-back').addEventListener('click', () => window.apex.resetOnboard());
$('pair-start').addEventListener('click', async () => { $('pair-err').textContent = ''; try { await window.apex.pairStart(); } catch (err) { $('pair-err').textContent = cleanErr(err); } });
$('pair-cancel').addEventListener('click', () => window.apex.pairCancel());

$('bot-list').addEventListener('click', (e) => { const row = e.target.closest('.bot-row'); if (row) selectBot(Number(row.dataset.id)); });
$('bot-list').addEventListener('keydown', (e) => { const row = e.target.closest('.bot-row'); if (row && e.key === 'Enter') selectBot(Number(row.dataset.id)); });
$('search').addEventListener('input', renderList);
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => setFilter(t.dataset.filter)));
$('filter-btn').addEventListener('click', (e) => { e.stopPropagation(); openFilter(); });
$('new-bot-btn').addEventListener('click', () => {
  $('new-bot').hidden = false; $('nb-name').value = ''; $('nb-desc').value = ''; $('nb-err').textContent = '';
  nbColor = COLORS[(bots.length) % COLORS.length];
  paintSwatches($('nb-colors'), nbColor, (c) => { nbColor = c; paintSwatches($('nb-colors'), c); paintNbAvatar(); });
  paintNbAvatar();
  $('nb-name').focus();
});
$('nb-name').addEventListener('input', paintNbAvatar);
$('nb-cancel').addEventListener('click', () => { $('new-bot').hidden = true; });
$('nb-create').addEventListener('click', createBot);
$('composer').addEventListener('submit', send);
$('input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) send(e); });
$('input').addEventListener('input', autoGrow);
$('msgs').addEventListener('click', async (e) => {
  const ok = e.target.closest('[data-approve]'); const no = e.target.closest('[data-deny]');
  if (!ok && !no) return;
  try { await api('POST', '/api/desktop/approvals', { id: Number((ok || no).dataset.approve || (ok || no).dataset.deny), allow: !!ok }); lastSig = ''; loadState(); } catch (err) { toast(cleanErr(err)); }
});
$('toggle-settings').addEventListener('click', () => { $('side').hidden = !$('side').hidden; renderSide(); });
$('side-close').addEventListener('click', () => { $('side').hidden = true; });
$('bs-save').addEventListener('click', saveBot);
$('bs-delete').addEventListener('click', deleteBot);
$('rail-bots').addEventListener('click', () => { $('activity').hidden = true; $('bot-list').hidden = false; $('rail-bots').classList.add('active'); $('rail-activity').classList.remove('active'); });
$('rail-activity').addEventListener('click', () => { $('activity').hidden = false; $('bot-list').hidden = true; $('rail-activity').classList.add('active'); $('rail-bots').classList.remove('active'); });
$('rail-stop').addEventListener('click', () => { window.apex.stop(); toast(T('stopped')); });
$('rail-settings').addEventListener('click', () => openSettings());
$('rail-account').addEventListener('click', (e) => { e.stopPropagation(); openPop('account-menu', $('rail-account'), 'right'); });
$('am-settings').addEventListener('click', () => openSettings('account'));
$('am-web').addEventListener('click', () => { window.apex.openWeb(); hidePops(); });
$('am-unpair').addEventListener('click', unpair);
$('set-unpair').addEventListener('click', unpair);
$('set-close').addEventListener('click', () => { $('settings').hidden = true; });
document.querySelectorAll('.set-link').forEach((l) => l.addEventListener('click', () => openSettings(l.dataset.sec)));
$('set-lang').addEventListener('change', (e) => { lang = e.target.value; window.apex.setLang(lang); applyLang(); });
$('set-perm').addEventListener('change', (e) => window.apex.setPermission(e.target.value));
$('set-preview').addEventListener('change', (e) => window.apex.setPreview(e.target.checked));
$('set-stop').addEventListener('click', () => { window.apex.stop(); toast(T('stopped')); });
$('set-updates').addEventListener('click', () => window.apex.openUpdates());
document.addEventListener('click', (e) => { if (!e.target.closest('.popover')) hidePops(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { hidePops(); if (!$('settings').hidden) $('settings').hidden = true; } });

function onApp(s) {
  const was = !!app.paired;
  app = { ...app, ...s };
  if (s.lang && s.lang !== lang) { lang = s.lang; applyLang(); }
  if (was && !app.paired) { bots = []; messages = []; lastSig = ''; }
  showView();
  renderTop();
  renderAccount();
}
window.apex.onState(onApp);
window.apex.getState().then((s) => { lang = s.lang || 'de'; applyLang(); onApp(s); });
