import { t, LANG } from './i18n.js';
import { initRemote, loadTargets, remoteActive, endRemote } from './apexremote.js';
import { initMobileApp, setMobileApp, refreshMobile, openMobileSheet } from './apexmobile.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

let postFn;
let toastFn;
let pollTimer;
let previewTimer;
let camStream;
let bots = [];
let botId = 0;
let threadId = 0;
let threads = [];
let working = [];
let lastLogSig = '';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function setMsg(el, text, kind) {
  if (!el) return;
  el.textContent = text || '';
  el.className = 'msg' + (kind ? ' ' + kind : '');
}

export function applyApexBotAccess(ok) {
  const item = $('#d-apexbot');
  if (item) item.hidden = !ok;
  if (!ok && location.hash === '#apex-bot') {
    history.replaceState(null, '', location.pathname + location.search);
  }
}

export function showApexBot() {
  let code = '';
  try { code = sessionStorage.getItem('apexJoin') || ''; sessionStorage.removeItem('apexJoin'); } catch { /* privat */ }
  if (code) { const i = $('#ab-join-code'); if (i) i.value = code; pendingJoin = true; } else openTab('info', { scroll: false });
  applyMobileApp();
  refreshAll();
  loadServers();
}

async function loadServers() {
  const ul = $('#ab-servers');
  if (!ul) return;
  try {
    const { servers } = await apiGet('/api/desktop/memberships');
    ul.innerHTML = servers.map((x) => `<li><b></b><small></small><button type="button" class="btn ghost-btn small" data-leave="${x.ownerId}">${esc(t('Verlassen', 'Leave'))}</button></li>`).join('');
    servers.forEach((x, i) => { const li = ul.children[i]; li.querySelector('b').textContent = t(`Server von ${x.name}`, `Server of ${x.name}`); li.querySelector('small').textContent = ` · ${x.role}${x.devices.length ? ` · ${x.devices.length} PC` : ''}`; });
  } catch { ul.innerHTML = ''; }
}

async function onJoin(e) {
  e.preventDefault();
  const msg = $('#ab-join-msg');
  const code = $('#ab-join-code').value.trim();
  if (!code) return;
  try {
    const r = await apiSend('POST', '/api/desktop/members/join', { code });
    setMsg(msg, t(`Du bist jetzt Mitglied im Server von ${r.owner.name}.`, `You are now a member of ${r.owner.name}’s server.`), 'ok');
    $('#ab-join-code').value = '';
    loadServers();
  } catch (err) { setMsg(msg, err.message, 'err'); }
}

export function initApexBot({ post, toast }) {
  postFn = post;
  toastFn = toast;
  $('#d-apexbot')?.addEventListener('click', () => {
    location.hash = 'apex-bot';
  });
  $$('.ab-tab').forEach((btn) => btn.addEventListener('click', () => openTab(btn.dataset.ab)));
  $('#ab-pair-form')?.addEventListener('submit', onPair);
  $('#ab-scan')?.addEventListener('click', startScan);
  $('#ab-cam-stop')?.addEventListener('click', stopScan);
  $('#ab-chat-form')?.addEventListener('submit', onChat);
  $('#ab-text')?.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); onChat(e); } });
  $('#ab-bots')?.addEventListener('click', (e) => { const b = e.target.closest('[data-bot]'); if (b) selectBot(Number(b.dataset.bot)); });
  $('#ab-newbot')?.addEventListener('click', () => { const f = $('#ab-newbot-form'); f.hidden = !f.hidden; if (!f.hidden) $('#ab-newbot-name').focus(); });
  $('#ab-newbot-form')?.addEventListener('submit', onNewBot);
  $('#ab-botedit')?.addEventListener('click', () => { const f = $('#ab-botedit-form'); f.hidden = !f.hidden; fillBotEdit(); });
  $('#ab-botedit-form')?.addEventListener('submit', onSaveBot);
  $('#ab-newch')?.addEventListener('click', () => { const f = $('#ab-channel-form'); if (!f.hidden && !f.dataset.cid) f.hidden = true; else channelForm(null); });
  $('#ab-channels')?.addEventListener('click', (e) => { const b = e.target.closest('[data-webchannel]'); if (b) openChannel(Number(b.dataset.webchannel)); });
  $('#ab-channel-form')?.addEventListener('submit', saveChannelFromForm);
  $('#ab-chf-cancel')?.addEventListener('click', () => { $('#ab-channel-form').hidden = true; });
  $('#ab-chedit')?.addEventListener('click', () => { const c = channels.find((x) => x.id === channelId); if (c) channelForm(c); });
  $('#ab-chf-del')?.addEventListener('click', async () => {
    const f = $('#ab-channel-form'); if (!f.dataset.cid) return;
    if (!confirm(t('Kanal löschen? Die Bots und ihre anderen Chats bleiben.', 'Delete channel? The bots and their other chats stay.'))) return;
    const wasOpen = String(channelId) === f.dataset.cid;
    try { await apiSend('DELETE', `/api/desktop/channels/${f.dataset.cid}`); f.hidden = true; await loadChannels(); if (wasOpen) selectBot(0, 0); else paintBots(); } catch (err) { toastFn(err.message); }
  });
  $('#ab-be-delete')?.addEventListener('click', onDeleteBot);
  $('#ab-device')?.addEventListener('change', () => { lastLogSig = ''; loadChat(); startPreview(); });
  $('#ab-pcs')?.addEventListener('click', onPcsClick);
  $('#ab-approvals')?.addEventListener('click', onApprove);
  wireMobileChat();
  initMobileApp(mobileCtx());
  try { hasPc = localStorage.getItem('abm.hasPc') === '1'; } catch { /* privat */ }
  applyMobileApp();
  matchMedia('(max-width: 640px)').addEventListener?.('change', () => applyMobileApp());
  document.addEventListener('vais:view', () => applyMobileApp());
  $('#abm-return')?.addEventListener('click', () => { try { sessionStorage.removeItem('abmSetup'); } catch { /* privat */ } applyMobileApp(); });
  $('#ab-rclose')?.addEventListener('click', closeRemoteFull);
  $('#ab-rdev')?.addEventListener('change', () => startRemote());
  initRemote({ toast: (m) => toastFn?.(m) });
  $('#ab-thread')?.addEventListener('change', async (e) => {
    if (e.target.value === 'new') {
      const title = prompt(t('Name des neuen Threads', 'Name of the new thread'), '');
      if (title == null) { e.target.value = String(threadId); return; }
      try { const r = await apiSend('POST', `/api/desktop/bots/${botId}/threads`, { title }); threadId = r.thread.id; } catch (err) { toastFn?.(err.message); }
    } else threadId = Number(e.target.value) || 0;
    lastLogSig = '';
    await loadThreads();
    loadChat();
  });
  $('#ab-join-form')?.addEventListener('submit', onJoin);
  $('#ab-servers')?.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-leave]');
    if (!b || !confirm(t('Diesen Server verlassen?', 'Leave this server?'))) return;
    try { await apiSend('POST', '/api/desktop/members/leave', { ownerId: Number(b.dataset.leave) }); loadServers(); } catch (err) { setMsg($('#ab-join-msg'), err.message, 'err'); }
  });
  $('#ab-rwho')?.addEventListener('change', (e) => saveRemotePref({ remoteWho: e.target.value }));
  $('#ab-rask')?.addEventListener('change', (e) => saveRemotePref({ remoteAsk: e.target.checked }));
  $('#apexbot')?.addEventListener('click', (e) => {
    const q = e.target.closest('[data-ab-q]');
    if (q) queueAction(q.dataset.abQ);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopPoll();
    else if (!$('#apexbot')?.hidden) startPoll();
  });
}

const TAB_TARGETS = { info: 'ab-howto', download: 'ab-download', pair: 'ab-pair', chat: 'ab-chat', remote: 'ab-remote', join: 'ab-join' };

function openTab(name, { scroll = true } = {}) {
  $$('.ab-tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.ab === name)));
  if (scroll) {
    document.getElementById(TAB_TARGETS[name] || 'ab-howto')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  if (name === 'remote') startRemote();
  if (name === 'chat') {
    startPreview();
    if (matchMedia('(max-width: 640px)').matches) { $('#ab-chat-box')?.classList.add('in-chat'); document.body.classList.add('ab-chat-full'); }
  }
}

async function refreshAll() {
  await Promise.all([loadDownloads(), loadPcs(), loadBots()]);
  await loadThreads();
  await loadChat();
  applyMobileApp();
  refreshMobile();
  if (pendingJoin) { pendingJoin = false; if (document.body.classList.contains('ab-mapp')) openMobileSheet('members'); else openTab('join'); }
  startPoll();
}

// ── Handy-Chat-App (sobald ein PC verbunden ist) ──
let pcs = [];
let hasPc = false;
// Server: 0 = eigener; sonst Besitzer-ID eines Servers, in dem ich Mitglied bin (nur mit den Rechten meiner Rolle).
let srvOwner = 0;
let servers = [];
let ownPcs = 0;
function srvHdr() { return srvOwner ? { 'X-Apex-Server': String(srvOwner) } : {}; }
async function pickServer() {
  const own = (await apiGet('/api/desktop/devices', true)).devices || [];
  ownPcs = own.length;
  try { servers = ((await apiGet('/api/desktop/memberships', true)).servers || []).filter((x) => x.canChat); } catch { servers = []; }
  let want = 0; try { want = Number(localStorage.getItem('abm.server')) || 0; } catch { /* privat */ }
  if (want && !servers.some((x) => x.ownerId === want)) want = 0;
  if (!want && !own.length && servers.length) want = servers[0].ownerId;
  if (want !== srvOwner) { srvOwner = want; botId = 0; threadId = 0; channelId = null; lastLogSig = ''; loadBots(); }
  if (!srvOwner) return own;
  try { return (await apiGet('/api/desktop/devices')).devices || []; } catch { srvOwner = 0; return own; }
}
async function switchServer(ownerId) {
  try { localStorage.setItem('abm.server', String(Number(ownerId) || 0)); } catch { /* privat */ }
  await loadPcs(); await loadBots(); await loadThreads(); lastLogSig = ''; await loadChat(); applyMobileApp(); refreshMobile();
}
let channelId = null;
let channelInfo = null;
let channels = [];
async function loadChannels() { try { channels = (await apiGet('/api/desktop/folders')).channels || []; } catch { channels = []; } return channels; }
function paintChannelHead() {
  const c = channelInfo; if (!c) return;
  const lead = bots.find((x) => x.id === c.leadBotId);
  const hn = $('#ab-hname'); if (hn) hn.textContent = `# ${c.name}`;
  const ht = $('#ab-hthread'); if (ht) ht.textContent = t(`Leitung: ${lead ? (lead.main ? 'ApeX' : lead.name) : 'ApeX'}`, `Lead: ${lead ? (lead.main ? 'ApeX' : lead.name) : 'ApeX'}`);
  const hf = $('#ab-hface'); if (hf) hf.innerHTML = '<span class="ab-hash">#</span>';
  const text = $('#ab-text'); if (text) text.placeholder = t(`In #${c.name} schreiben – @Name oder @alle`, `Write in #${c.name} – @name or @all`);
}
function openChannel(id) {
  openTab('chat', { scroll: false });
  channelId = Number(id); channelInfo = channels.find((x) => x.id === channelId) || null;
  lastLogSig = ''; lastMessages = [];
  $('#ab-chat-box')?.classList.add('in-chat');
  if (matchMedia('(max-width: 640px)').matches && !$('#ab-chat')?.hidden) document.body.classList.add('ab-chat-full');
  paintChannelHead();
  paintBots();
  loadChat();
}
let pendingJoin = false;
function applyMobileApp() {
  let setup = false;
  try { setup = sessionStorage.getItem('abmSetup') === '1'; } catch { /* privat */ }
  const mobile = matchMedia('(max-width: 640px)').matches;
  const view = !$('#apexbot')?.hidden;
  const on = mobile && hasPc && !setup && view;
  setMobileApp(on);
  const back = $('#abm-return'); if (back) back.hidden = !(mobile && hasPc && setup);
  if (on) document.body.classList.remove('ab-chat-full');
}
function closeRemoteFull() { endRemote(); document.body.classList.remove('abm-remote'); }
function mobileCtx() {
  return {
    bots: () => bots, working: () => working, devices: () => pcs,
    faceSvg, botColor,
    apiGet, apiSend, toast: (m) => toastFn?.(m), queueAction,
    openBot: (id, thread) => { openTab('chat', { scroll: false }); selectBot(id, thread); },
    createBot: async (name, description) => { const { bot } = await apiSend('POST', '/api/desktop/bots', { name, description }); await loadBots(); return bot; },
    reloadBots: () => loadBots(),
    reloadDevices: async () => { await loadPcs(); applyMobileApp(); },
    openRemote: () => { document.body.classList.add('abm-remote'); startRemote(); },
    setupMode: () => { applyMobileApp(); openTab('pair'); },
    leave: () => { location.hash = ''; },
    servers: () => servers, server: () => srvOwner, ownPcs: () => ownPcs, switchServer,
    channels: () => channels, loadChannels, openChannel,
    createChannel: async (name, botIds, leadBotId) => { const r = await apiSend('POST', '/api/desktop/channels', { name, botIds, leadBotId }); await loadChannels(); return r; },
    updateChannel: async (id, patch) => { await apiSend('PATCH', `/api/desktop/channels/${id}`, patch); await loadChannels(); },
    deleteChannel: async (id) => { await apiSend('DELETE', `/api/desktop/channels/${id}`); await loadChannels(); },
  };
}

async function apiSend(method, url, body) {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json', ...srvHdr() }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || t('Das hat nicht geklappt.', 'That did not work.'));
  return data;
}

const curBot = () => bots.find((b) => b.id === botId) || bots[0] || { id: 0, name: 'ApeX', main: true, color: '#7c3aed' };

function paintBots() {
  const ul = $('#ab-bots');
  if (!ul) return;
  ul.innerHTML = bots.map((b) => `<li><button type="button" class="ab-bot" data-bot="${b.id}" aria-current="${b.id === botId && channelId == null}">
    <span class="ab-bav">${faceSvg(botColor(b), 30)}</span>
    <span class="ab-bname">${esc(b.name)}</span>${working.includes(b.id) ? '<span class="ab-typing" aria-label="arbeitet"><i></i><i></i><i></i></span>' : ''}</button></li>`).join('');
  paintChannelList();
  const inCh = channelId != null && channelInfo;
  const b = inCh ? { ...curBot(), name: `# ${channelInfo.name}`, main: true } : curBot();
  const title = $('#ab-chat-title');
  if (title) title.textContent = b.name;
  const text = $('#ab-text');
  if (text) text.placeholder = t(`${b.name} fragen`, `Ask ${b.name}`);
  const hn = $('#ab-hname'); if (hn) hn.textContent = b.name;
  const hf = $('#ab-hface'); if (hf) hf.innerHTML = faceSvg(botColor(b), 26);
  const edit = $('#ab-botedit');
  if (edit) edit.hidden = !!b.main;
  if (b.main) { const f = $('#ab-botedit-form'); if (f) f.hidden = true; }
  const ce = $('#ab-chedit'); if (ce) ce.hidden = !inCh;
  const ts = $('#ab-thread'); if (ts) ts.hidden = !!inCh;
  if (inCh) paintChannelHead();
  $('#apexbot')?.style.setProperty('--ab-bubble', botColor(b));
  $('#apexbot')?.style.setProperty('--ab-bubble-text', textOn(botColor(b)));
}
// Breite Ansicht: Kanäle unter den Bots (wie Handy-App und Windows-App)
function paintChannelList() {
  const ul = $('#ab-channels'); if (!ul) return;
  if (!channels.length) { ul.innerHTML = `<li class="ab-chnone">${esc(t('Noch keine Kanäle – mit „+“ anlegen.', 'No channels yet – create one with “+”.'))}</li>`; return; }
  const nm = (id) => { const b = bots.find((x) => x.id === id); return b ? (b.main ? 'ApeX' : b.name) : ''; };
  ul.innerHTML = channels.map((c) => `<li><button type="button" class="ab-bot" data-webchannel="${c.id}" aria-current="${c.id === channelId}" title="${esc(c.botIds.map(nm).filter(Boolean).join(', '))}">
    <span class="ab-bav ab-hash">#</span><span class="ab-bname">${esc(c.name)}</span></button></li>`).join('');
}
async function saveChannelFromForm(e) {
  e.preventDefault();
  const f = $('#ab-channel-form');
  const name = $('#ab-chf-name').value.trim();
  const ids = [...f.querySelectorAll('[name="ab-chf-bot"]:checked')].map((x) => Number(x.value));
  const lead = Number($('#ab-chf-lead').value);
  if (!name) return toastFn(t('Bitte gib dem Kanal einen Namen.', 'Please name the channel.'));
  if (!ids.length) return toastFn(t('Wähl mindestens einen Bot.', 'Pick at least one bot.'));
  const body = { name, botIds: ids, leadBotId: ids.includes(lead) ? lead : ids[0] };
  try {
    if (f.dataset.cid) {
      await apiSend('PATCH', `/api/desktop/channels/${f.dataset.cid}`, body);
      await loadChannels();
      if (String(channelId) === f.dataset.cid) channelInfo = channels.find((x) => x.id === channelId) || channelInfo;
      lastLogSig = ''; paintBots(); await loadChat();
    } else {
      const r = await apiSend('POST', '/api/desktop/channels', body);
      await loadChannels();
      if (r?.id) openChannel(r.id);
    }
    f.hidden = true;
  } catch (err) { toastFn(err.message); }
}
function channelForm(ch) {
  const f = $('#ab-channel-form'); if (!f) return;
  f.hidden = false; f.dataset.cid = ch ? String(ch.id) : '';
  $('#ab-chf-title').textContent = ch ? t('Kanal bearbeiten', 'Edit channel') : t('Neuer Kanal', 'New channel');
  $('#ab-chf-save').textContent = ch ? t('Speichern', 'Save') : t('Kanal erstellen', 'Create channel');
  $('#ab-chf-del').hidden = !ch;
  $('#ab-chf-name').value = ch?.name || '';
  const on = (id) => (ch ? ch.botIds.includes(id) : id === 0);
  $('#ab-chf-bots').innerHTML = bots.map((b) => `<label class="ab-chbot"><input type="checkbox" name="ab-chf-bot" value="${b.id}" ${on(b.id) ? 'checked' : ''}><span class="ab-bav">${faceSvg(botColor(b), 24)}</span><span>${esc(b.main ? 'ApeX' : b.name)}</span></label>`).join('');
  const lead = ch ? ch.leadBotId ?? ch.botIds[0] : 0;
  $('#ab-chf-lead').innerHTML = bots.map((b) => `<option value="${b.id}" ${b.id === lead ? 'selected' : ''}>${esc(b.main ? 'ApeX' : b.name)}</option>`).join('');
  $('#ab-chf-name').focus();
}

async function loadBots() {
  try {
    bots = (await apiGet('/api/desktop/bots')).bots || [];
    if (!bots.some((b) => b.id === botId)) botId = 0;
  } catch { bots = [{ id: 0, name: 'ApeX', main: true, color: '#7c3aed' }]; }
  await loadChannels();
  paintBots();
}

async function loadThreads() {
  const sel = $('#ab-thread');
  try { threads = (await apiGet(`/api/desktop/bots/${botId}/threads`)).threads || []; } catch { threads = [{ id: 0, main: true, title: '' }]; }
  if (!threads.some((x) => x.id === threadId)) threadId = 0;
  if (sel) {
    sel.innerHTML = threads.map((x) => `<option value="${x.id}"></option>`).join('') + '<option value="new"></option>';
    [...sel.options].forEach((o, i) => { o.textContent = i < threads.length ? (threads[i].main ? t('Haupt-Chat', 'Main chat') : threads[i].title) : t('＋ Neuer Thread', '＋ New thread'); });
    sel.value = String(threadId);
  }
  const h = $('#ab-hthread');
  const cur = threads.find((x) => x.id === threadId);
  if (h) h.textContent = !cur || cur.main ? t('Haupt-Chat', 'Main chat') : cur.title;
}

function selectBot(id, thread) {
  channelId = null; channelInfo = null;
  if (id !== botId) threadId = 0;
  if (thread !== undefined) threadId = thread;
  botId = id;
  loadThreads();
  openSteps = new Set(); attached = []; paintAttach();
  $('#ab-chat-box')?.classList.add('in-chat');
  if (matchMedia('(max-width: 640px)').matches && !$('#ab-chat')?.hidden) document.body.classList.add('ab-chat-full');
  lastLogSig = '';
  $('#ab-botedit-form') && ($('#ab-botedit-form').hidden = true);
  paintBots();
  loadChat();
}

async function onNewBot(e) {
  e.preventDefault();
  const name = $('#ab-newbot-name').value.trim();
  if (!name) { toastFn(t('Bitte gib dem Bot einen Namen.', 'Please give the bot a name.')); return; }
  try {
    const { bot } = await apiSend('POST', '/api/desktop/bots', { name, description: $('#ab-newbot-desc').value.trim() });
    $('#ab-newbot-name').value = '';
    $('#ab-newbot-desc').value = '';
    $('#ab-newbot-form').hidden = true;
    await loadBots();
    selectBot(bot.id);
  } catch (err) { toastFn(err.message); }
}

function fillBotEdit() {
  const b = curBot();
  $('#ab-be-name').value = b.name || '';
  $('#ab-be-title').value = b.title || '';
  $('#ab-be-instr').value = b.instructions || '';
}

async function onSaveBot(e) {
  e.preventDefault();
  const b = curBot();
  if (b.main) return;
  try {
    await apiSend('PATCH', `/api/desktop/bots/${b.id}`, { name: $('#ab-be-name').value, title: $('#ab-be-title').value, instructions: $('#ab-be-instr').value });
    $('#ab-botedit-form').hidden = true;
    toastFn(t('Gespeichert.', 'Saved.'));
    await loadBots();
  } catch (err) { toastFn(err.message); }
}

async function onDeleteBot() {
  const b = curBot();
  if (b.main || !confirm(t(`${b.name} löschen?`, `Delete ${b.name}?`))) return;
  try {
    await apiSend('DELETE', `/api/desktop/bots/${b.id}`);
    botId = 0;
    await loadBots();
    selectBot(0);
  } catch (err) { toastFn(err.message); }
}

async function apiGet(url, own = false) {
  const res = await fetch(url, { headers: own ? {} : srvHdr() });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || t('Das hat nicht geklappt.', 'That did not work.'));
  return data;
}

async function loadDownloads() {
  const box = $('#ab-downloads');
  if (!box) return;
  try {
    const data = await apiGet('/api/desktop/downloads');
    const card = ({ key, title, hint, cta, cls }) => {
      const d = data?.[key];
      if (d?.ok && d?.url) {
        return `<a class="ab-dl${cls ? ' ' + cls : ''}" href="${esc(d.url)}" rel="noopener"><b>${esc(cta || title)}</b><small>${esc(d.name || hint)}</small></a>`;
      }
      return `<div class="ab-dl soon"><b>${esc(title)}</b><small>${t('bald verfügbar', 'coming soon')} · ${esc(hint)}</small></div>`;
    };
    const win = { key: 'windows', title: 'Windows', hint: t('Empfohlen. Installer (.exe).', 'Recommended. Installer (.exe).'), cta: t('Für Windows herunterladen', 'Download for Windows'), cls: 'ab-dl-win' };
    const mac = { key: 'mac', title: 'macOS', hint: t('Apple-Chip (arm64). Installer (.dmg).', 'Apple silicon (arm64). Installer (.dmg).'), cta: 'macOS', cls: '' };
    const files = [
      ['linux', 'AppImage x64'], ['linuxArm64', 'AppImage arm64'], ['linuxDeb', '.deb x64'], ['linuxDebArm64', '.deb arm64'],
    ].filter(([k]) => data?.[k]?.ok && data[k].url)
      .map(([k, label]) => `<a href="${esc(data[k].url)}" rel="noopener">${esc(label)}</a>`).join(' · ');
    const cmd = `curl -fsSL ${location.origin}/install.sh | bash`;
    const linux = `<div class="ab-dl ab-dl-linux">
      <b>Linux</b>
      <small>${t('Ein Befehl im Terminal – Debian, Ubuntu, Raspberry Pi OS (64-bit), x64 und arm64:', 'One command in the terminal – Debian, Ubuntu, Raspberry Pi OS (64-bit), x64 and arm64:')}</small>
      <div class="ab-cmd"><code id="ab-linux-cmd">${esc(cmd)}</code><button type="button" class="btn ghost-btn small" id="ab-linux-copy">${t('Kopieren', 'Copy')}</button></div>
      ${files ? `<small class="ab-dl-files">${t('Oder Datei laden:', 'Or download a file:')} ${files}</small>` : ''}
    </div>`;
    box.innerHTML = [card(win), linux, card(mac)].join('');
    $('#ab-linux-copy', box)?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(cmd);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = cmd;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } catch { /* egal */ }
        ta.remove();
      }
      const btn = $('#ab-linux-copy');
      if (btn) {
        btn.textContent = t('Kopiert ✓', 'Copied ✓');
        setTimeout(() => { btn.textContent = t('Kopieren', 'Copy'); }, 2000);
      }
    });
  } catch {
    box.innerHTML = `<div class="ab-dl soon"><b>Windows</b><small>${t('bald verfügbar', 'coming soon')}</small></div><div class="ab-dl soon"><b>Linux</b><small>${t('bald verfügbar', 'coming soon')}</small></div><div class="ab-dl soon"><b>macOS</b><small>${t('bald verfügbar', 'coming soon')}</small></div>`;
  }
}

function setHeroStatus(devices) {
  const el = $('#ab-hero-status');
  if (!el) return;
  const list = Array.isArray(devices) ? devices : [];
  const online = list.filter((d) => d.online);
  el.classList.toggle('online', online.length > 0);
  if (!list.length) {
    el.textContent = t('Noch kein PC verbunden.', 'No PC connected yet.');
    return;
  }
  if (online.length === 1) {
    el.textContent = t(`${online[0].name} ist online.`, `${online[0].name} is online.`);
  } else if (online.length > 1) {
    el.textContent = t(`${online.length} PCs online.`, `${online.length} PCs online.`);
  } else if (list.length === 1) {
    el.textContent = t(`${list[0].name} ist offline.`, `${list[0].name} is offline.`);
  } else {
    el.textContent = t('Verbundene PCs sind offline.', 'Connected PCs are offline.');
  }
}

async function loadPcs() {
  const box = $('#ab-pcs');
  if (!box) return;
  try {
    const devices = await pickServer();
    pcs = devices;
    hasPc = devices.length > 0;
    try { localStorage.setItem('abm.hasPc', hasPc ? '1' : '0'); } catch { /* privat */ }
    setHeroStatus(devices);
    if (!devices.length) {
      box.innerHTML = `<p class="ab-empty">${t('Noch kein PC verbunden. Installiere ApeX auf dem Computer, starte die App und gib den Code hier ein oder scanne den QR-Code.', 'No PC connected yet. Install ApeX on the computer, start the app, and enter the code here or scan the QR code.')}</p>`;
      return;
    }
    const fmt = (ts) => ts ? new Date(ts).toLocaleString(LANG === 'en' ? 'en' : 'de', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–';
    box.innerHTML = `<ul class="ab-device-list">${devices.map((d) => `<li>
      <span class="ab-dev-dot ${d.online ? 'on' : ''}" aria-hidden="true"></span>
      <span><b></b><small>${d.online ? t('online', 'online') : t('offline', 'offline')} · ${t('verbunden', 'connected')} ${fmt(d.created)}${d.lastSeen ? ` · ${t('zuletzt', 'last seen')} ${fmt(d.lastSeen)}` : ''}${d.preview ? ` · ${t('Vorschau an', 'preview on')}` : ''}</small></span>
      <button type="button" class="btn ghost-btn small" data-ab-out="${d.id}">${t('Entkoppeln', 'Unpair')}</button>
    </li>`).join('')}</ul>`;
    devices.forEach((d, i) => { const b = box.querySelectorAll('li b')[i]; if (b) b.textContent = d.name; });
    fillDeviceSelect(devices);
  } catch (err) {
    box.innerHTML = `<p class="msg error">${esc(err.message)}</p>`;
  }
}

let remoteTimer = null;
let remotePrefsLoaded = false;
function startRemote() {
  clearInterval(remoteTimer);
  const img = $('#ab-rprev');
  const off = $('#ab-roff');
  if (!img) return;
  if (!remotePrefsLoaded) loadRemotePrefs();
  loadTargets();
  const tick = async () => {
    const card = $('#ab-remote');
    if ($('#apexbot')?.hidden || !card) { clearInterval(remoteTimer); return; }
    if (remoteActive()) return; // während der Steuerung zeigt die Sitzung das Bild
    if (Date.now() % 15000 < 1500) loadTargets();
    const r = card.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) return; // nur laden, wenn sichtbar
    const id = $('#ab-rdev')?.value;
    if (!id) { img.hidden = true; off.hidden = false; return; }
    try {
      const res = await fetch(`/api/desktop/preview?deviceId=${encodeURIComponent(id)}`, { cache: 'no-store' });
      if (!res.ok) { img.hidden = true; off.hidden = false; return; }
      const url = URL.createObjectURL(await res.blob());
      const prev = img.dataset.url;
      img.src = url;
      img.dataset.url = url;
      if (prev) URL.revokeObjectURL(prev);
      img.hidden = false;
      off.hidden = true;
      img.alt = t('Aktuelle Ansicht des PCs, nur zum Ansehen.', 'Current view of the PC, for viewing only.');
    } catch { /* aus */ }
  };
  tick();
  remoteTimer = setInterval(tick, 1500);
}

async function loadRemotePrefs() {
  try {
    const { prefs } = await apiGet('/api/desktop/server-prefs');
    const who = $('#ab-rwho');
    const ask = $('#ab-rask');
    if (who) who.value = prefs.remoteWho || 'me';
    if (ask) ask.checked = prefs.remoteAsk !== false;
    remotePrefsLoaded = true;
  } catch (err) { setMsg($('#ab-rmsg'), err.message, 'err'); }
}

async function saveRemotePref(patch) {
  try {
    await apiSend('PATCH', '/api/desktop/server-prefs', patch);
    setMsg($('#ab-rmsg'), t('Gespeichert.', 'Saved.'), 'ok');
  } catch (err) {
    setMsg($('#ab-rmsg'), err.message, 'err');
    loadRemotePrefs();
  }
}

function fillDeviceSelect(devices) {
  const sel = $('#ab-device');
  if (!sel) return;
  const keep = sel.value;
  sel.innerHTML = devices.map((d) => `<option value="${d.id}"></option>`).join('');
  [...sel.options].forEach((o, i) => { o.textContent = devices[i].name + (devices[i].online ? ' ●' : ''); });
  if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
}

async function onPcsClick(e) {
  const btn = e.target.closest('[data-ab-out]');
  if (!btn) return;
  if (!confirm(t('Diesen PC entkoppeln? Sein Schlüssel wird ungültig und ApeX kann ihn nicht mehr erreichen.', 'Unpair this PC? Its key becomes invalid and ApeX can no longer reach it.'))) return;
  try {
    await postFn('/api/desktop/devices/revoke', { id: Number(btn.dataset.abOut) });
    toastFn(t('PC entkoppelt.', 'PC unpaired.'));
    loadPcs();
    loadChat();
  } catch (err) { toastFn(err.message); }
}

async function onPair(e) {
  e.preventDefault();
  const code = $('#ab-code').value.replace(/\s+/g, '');
  const msg = $('#ab-pair-msg');
  try {
    const r = await postFn('/api/desktop/pair/confirm', { code });
    $('#ab-code').value = '';
    setMsg(msg, t(`${r.device} ist verbunden ✓`, `${r.device} is connected ✓`), 'ok');
    stopScan();
    await loadPcs();
    openTab('chat');
  } catch (err) {
    setMsg(msg, err.message, 'error');
  }
}

async function startScan() {
  const video = $('#ab-cam');
  const stop = $('#ab-cam-stop');
  const msg = $('#ab-pair-msg');
  if (!navigator.mediaDevices?.getUserMedia) {
    setMsg(msg, t('Diese Kamera wird hier nicht unterstützt. Tippe den Code ein.', 'Camera is not supported here. Type the code instead.'), 'error');
    return;
  }
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    video.srcObject = camStream;
    video.hidden = false;
    stop.hidden = false;
    await video.play();
    scanLoop(video);
  } catch {
    setMsg(msg, t('Kamera nicht erlaubt. Tippe den Code ein oder erlaube den Kamerazugriff in den Einstellungen.', 'Camera not allowed. Type the code, or allow camera access in Settings.'), 'error');
  }
}

function stopScan() {
  camStream?.getTracks().forEach((tr) => tr.stop());
  camStream = null;
  const video = $('#ab-cam');
  if (video) { video.srcObject = null; video.hidden = true; }
  const stop = $('#ab-cam-stop');
  if (stop) stop.hidden = true;
}

async function scanLoop(video) {
  if (!camStream) return;
  const Detector = window.BarcodeDetector;
  if (Detector) {
    const det = new Detector({ formats: ['qr_code'] });
    try {
      const codes = await det.detect(video);
      const raw = codes[0]?.rawValue || '';
      const m = raw.match(/apex:\/\/pair\/v1\/(\d{6})/i) || raw.match(/\b(\d{6})\b/);
      if (m) {
        $('#ab-code').value = m[1];
        stopScan();
        $('#ab-pair-form')?.requestSubmit();
        return;
      }
    } catch { /* keep scanning */ }
  }
  if (camStream) requestAnimationFrame(() => scanLoop(video));
}

async function loadChat() {
  const empty = $('#ab-chat-empty');
  const box = $('#ab-chat-box');
  if (!empty || !box) return;
  try {
    const { devices } = await apiGet('/api/desktop/devices');
    fillDeviceSelect(devices);
    if (!devices.length) {
      empty.hidden = false;
      box.hidden = true;
      return;
    }
    empty.hidden = true;
    box.hidden = false;
    const id = Number($('#ab-device').value || devices[0].id);
    const dev = devices.find((d) => d.id === id) || devices[0];
    const online = $('#ab-online');
    if (online) {
      online.hidden = false;
      online.classList.toggle('on', !!dev.online);
      online.textContent = dev.online ? t('PC online', 'PC online') : t('PC offline', 'PC offline');
    }
    if (channelId != null) {
      const cid = channelId;
      const st = await apiGet(`/api/desktop/channels/${cid}/messages?deviceId=${id}`);
      if (cid !== channelId) return;
      channelInfo = st.channel; working = st.working || [];
      paintChannelHead();
      paintLog(st.messages || []);
      return;
    }
    const state = await apiGet(`/api/desktop/state?deviceId=${id}&botId=${botId}&threadId=${threadId}`);
    if (Number(state.botId ?? 0) !== botId || Number(state.threadId ?? 0) !== threadId) return;
    const before = working.join();
    working = state.working || [];
    if (before !== working.join()) paintBots();
    paintLog(state.messages || []);
    paintApprovals(state.approvals || []);
    const wrap = $('#ab-preview-wrap');
    if (wrap) wrap.hidden = !dev.preview;
  } catch (err) {
    empty.hidden = false;
    box.hidden = true;
    empty.textContent = err.message;
  }
}

// Schritt-Zeilen für die Vorschau: nur kurze, übersetzte Zusammenfassungen – nie Modelle, Anbieter, Werkzeuge oder Prompts (ApeX-Regel).
const SECRET_RE = /(modell|model|anbieter|provider|prompt|system|tool|werkzeug|api|token|key|schlüssel|gpt|claude|gemini|llama|mistral|qwen|deepseek|grok|openai|anthropic|groq|openrouter|ollama|opencode)/i;
const STEP_MAP = [
  [/screenshot|bildschirmfoto|bildschirm/i, ['Schaut auf den Bildschirm', 'Looking at the screen']],
  [/klick|click/i, ['Klickt etwas an', 'Clicking something']],
  [/tipp|type|schreib/i, ['Schreibt Text', 'Typing text']],
  [/taste|key ?press|hotkey/i, ['Drückt Tasten', 'Pressing keys']],
  [/datei|file|ordner|folder/i, ['Arbeitet mit Dateien', 'Working with files']],
  [/öffne|open|start/i, ['Öffnet ein Programm', 'Opening a program']],
  [/such|search|web|internet/i, ['Sucht nach Informationen', 'Looking things up']],
  [/routine/i, ['Richtet eine Routine ein', 'Setting up a routine']],
  [/bild|image|video/i, ['Erstellt ein Bild', 'Creating an image']],
  [/app:/i, ['Nutzt eine verbundene App', 'Using a connected app']],
  [/merk|remember|erinner/i, ['Merkt sich etwas', 'Remembering something']],
  [/tabelle|table/i, ['Schreibt in eine Tabelle', 'Writing to a table']],
];
function stepText(raw) {
  const s = String(raw || '').replace(/\*\*|__|`+|^#+\s*|\[(.*?)\]\(.*?\)/gm, '$1').replace(/\s+/g, ' ').trim();
  for (const [re, [de, en]] of STEP_MAP) if (re.test(s)) return t(de, en);
  if (!s || SECRET_RE.test(s)) return t('Arbeitet an deiner Aufgabe', 'Working on your task');
  return s.length > 90 ? s.slice(0, 88) + '…' : s;
}
function plain(text) { return String(text || '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/^#{1,6}\s+/gm, '').replace(/`{3}[\w-]*\n?/g, '').replace(/`([^`]+)`/g, '$1'); }
function fmtDur(ms) {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return t(`${s} s`, `${s}s`);
  const m = Math.floor(s / 60); const r = s % 60;
  return r ? t(`${m} min ${r} s`, `${m} min ${r}s`) : t(`${m} min`, `${m} min`);
}
const BRAIN = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M9 4a3 3 0 00-3 3 3 3 0 00-2 5 3 3 0 002 5 3 3 0 003 3h1V4zm6 0a3 3 0 013 3 3 3 0 012 5 3 3 0 01-2 5 3 3 0 01-3 3h-1V4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
function okColor(c) { return /^#[0-9a-f]{6}$/i.test(c) ? c : '#7c3aed'; }
// ApeX (Haupt-Bot) mit unveränderter Standardfarbe erscheint im Web-Chat lila.
function botColor(b) { return b?.main && (!b.color || String(b.color).toLowerCase() === '#2563eb') ? '#7c3aed' : okColor(b?.color); }
function textOn(hex) { const n = parseInt(hex.slice(1), 16); const l = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; return l > 0.62 ? '#111' : '#fff'; }
export function faceSvg(color, size = 28) {
  const c = okColor(color);
  return `<svg class="ab-face" viewBox="0 0 40 40" width="${size}" height="${size}" aria-hidden="true"><circle cx="20" cy="20" r="19" fill="${c}"/><circle cx="13" cy="13" r="9" fill="#fff" opacity=".16"/><g class="ab-eyes" fill="${textOn(c)}"><ellipse cx="14.5" cy="19" rx="2.6" ry="3.6"/><ellipse cx="25.5" cy="19" rx="2.6" ry="3.6"/></g></svg>`;
}
let openSteps = new Set();
let lastMessages = [];
function paintLog(messages) {
  const log = $('#ab-log');
  if (!log) return;
  lastMessages = messages || [];
  paintCtx();
  const busy = channelId != null ? working.length > 0 : working.includes(botId);
  const sig = JSON.stringify([channelId, botId, lastMessages.map((m) => m.id), busy, [...openSteps], LANG]);
  if (sig === lastLogSig) return;
  lastLogSig = sig;
  const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  const b = curBot();
  const rows = []; const texts = [];
  let lastUser = null; let steps = [];
  const stepRow = (key, from, to, list) => {
    if (!from) return '';
    const n = list.length; const open = openSteps.has(key);
    const head = `${BRAIN}<span>${esc(t(`${fmtDur(to - from)} nachgedacht`, `Thought for ${fmtDur(to - from)}`))}${n ? ` · ${esc(t(n === 1 ? '1 Schritt' : `${n} Schritte`, n === 1 ? '1 step' : `${n} steps`))}` : ''}</span>${n ? `<i class="ab-chev">${open ? '⌄' : '›'}</i>` : ''}`;
    return `<li class="ab-think"><button type="button" class="ab-think-btn" data-steps="${key}" ${n ? '' : 'disabled'} aria-expanded="${open}">${head}</button>${open ? `<ol class="ab-steplist">${list.map((x) => `<li>${esc(stepText(x.text))}</li>`).join('')}</ol>` : ''}</li>`;
  };
  for (const m of lastMessages) {
    if (m.role === 'user') { lastUser = m; steps = []; rows.push('<li class="ab-msg user"><div class="ab-body"></div></li>'); texts.push(m.text || ''); continue; }
    if (m.kind === 'log' || m.role === 'system' || m.role === 'action') { steps.push(m); continue; }
    if (m.kind === 'approval') { rows.push('<li class="ab-msg action"><div class="ab-body"></div></li>'); texts.push(stepText(m.text)); continue; }
    if (lastUser) { rows.push(stepRow(String(m.id), lastUser.created, m.created, steps)); lastUser = null; steps = []; }
    if (channelId != null && m.botId != null) { const mb = bots.find((x) => x.id === m.botId); rows.push(`<li class="ab-msg bot ab-chmsg"><span class="ab-from">${faceSvg(botColor(mb), 18)}${esc(mb ? (mb.main ? 'ApeX' : mb.name) : '?')}</span><div class="ab-body"></div></li>`); } else rows.push('<li class="ab-msg bot"><div class="ab-body"></div></li>');
    texts.push(plain(m.text || m.content || ''));
  }
  if (busy) {
    const cur = steps.length ? stepText(steps[steps.length - 1].text) : t('Liest deine Nachricht', 'Reading your message');
    rows.push(`<li class="ab-working"><div class="ab-wrow">${faceSvg(botColor(b), 22)}<b>${esc(t('Denkt nach…', 'Thinking…'))}</b><i class="ab-chev">›</i></div><p class="ab-wprev">${esc(cur)}</p></li>`);
  }
  if (!rows.length) rows.push(`<li class="ab-empty-chat">${b.main ? t('Schreib ApeX, was er auf deinem PC tun soll. Vor jeder Aktion wirst du gefragt.', 'Tell ApeX what to do on your PC. You are asked before every action.') : esc(b.description || t(`Das ist der Anfang deines Chats mit ${b.name}.`, `This is the start of your chat with ${b.name}.`))}</li>`);
  log.innerHTML = rows.join('');
  [...log.querySelectorAll('.ab-body')].forEach((el, i) => { el.textContent = texts[i] ?? ''; });
  if (nearBottom || !log.dataset.seen) log.scrollTop = log.scrollHeight;
  log.dataset.seen = '1';
  paintSend();
}
// Kontext: so viel, wie der Bot bei der nächsten Antwort liest (letzte 12 Nachrichten + Grundanweisung) im Verhältnis zum Platz, den der Server nutzt.
const CTX_BUDGET = 60000; const CTX_BASE = 5000;
function paintCtx() {
  const used = lastMessages.filter((m) => m.kind === 'text' || !m.kind).slice(-12).reduce((n, m) => n + String(m.text || '').length, CTX_BASE) + String($('#ab-text')?.value || '').length;
  const pct = Math.min(100, Math.round((used / CTX_BUDGET) * 100));
  const ring = $('#ab-ctx-ring'); if (ring) ring.setAttribute('stroke-dasharray', `${(pct / 100) * 94.25} 94.25`);
  const lab = $('#ab-ctx-pct'); if (lab) lab.textContent = t(`${pct} %`, `${pct}%`);
}
function paintSend() {
  const busy = working.includes(botId);
  const btn = $('#ab-send'); if (!btn) return;
  btn.classList.toggle('stop', busy);
  btn.setAttribute('aria-label', busy ? t('Stoppen', 'Stop') : t('Senden', 'Send'));
  btn.type = busy ? 'button' : 'submit';
}
function togglePlus(open) {
  const menu = $('#ab-plusmenu'); const btn = $('#ab-plus'); if (!menu || !btn) return;
  const on = open ?? menu.hidden;
  menu.hidden = !on; btn.classList.toggle('open', on); btn.setAttribute('aria-expanded', String(on));
  if (on) paintCtx();
}
async function readAsText(file) { return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = no; r.readAsText(file); }); }
async function shrinkImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const k = Math.min(1, 768 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.72);
  } finally { URL.revokeObjectURL(url); }
}
let attached = [];
function paintAttach() {
  const box = $('#ab-attach'); if (!box) return;
  box.hidden = !attached.length;
  box.innerHTML = attached.map((a, i) => `<span class="ab-chip">📎 ${esc(a)}<button type="button" data-unattach="${i}" aria-label="${esc(t('Entfernen', 'Remove'))}">×</button></span>`).join('');
}
async function onPick(input, image) {
  const file = input.files?.[0]; input.value = '';
  if (!file) return;
  try {
    if (!image && file.size > 200_000) throw new Error(t('Die Datei ist zu groß (höchstens 200 KB Text).', 'The file is too big (max. 200 KB of text).'));
    const content = image ? await shrinkImage(file) : await readAsText(file);
    const name = (file.name || (image ? t('Foto.jpg', 'Photo.jpg') : t('Datei', 'File'))).slice(0, 80);
    await apiSend('POST', `/api/desktop/bots/${botId}/files`, { name, content, kind: 'file' });
    attached.push(name); paintAttach();
    toastFn(t(`„${name}“ hinzugefügt.`, `“${name}” added.`));
  } catch (err) { toastFn(err.message); }
}
let rec = null;
function onMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = $('#ab-mic');
  if (!SR) { toastFn(t('Spracheingabe gibt es in diesem Browser nicht.', 'Voice input is not available in this browser.')); return; }
  if (rec) { rec.stop(); return; }
  rec = new SR(); rec.lang = LANG === 'en' ? 'en-US' : 'de-DE'; rec.interimResults = true;
  const ta = $('#ab-text'); const before = ta.value ? ta.value + ' ' : '';
  rec.onresult = (e) => { ta.value = before + [...e.results].map((r) => r[0].transcript).join(''); paintCtx(); };
  rec.onend = () => { rec = null; btn?.classList.remove('on'); };
  btn?.classList.add('on'); rec.start();
}
function wireMobileChat() {
  $('#ab-plus')?.addEventListener('click', (e) => { e.stopPropagation(); togglePlus(); });
  document.addEventListener('click', (e) => { if (!e.target.closest('#ab-plusmenu, #ab-plus')) togglePlus(false); if (!e.target.closest('#ab-moremenu, #ab-more')) toggleMore(false); });
  $('#ab-plusmenu')?.addEventListener('click', (e) => { const k = e.target.closest('[data-ab-add]')?.dataset.abAdd; if (!k) return; togglePlus(false); $(`#ab-${k}`)?.click(); });
  $('#ab-file')?.addEventListener('change', (e) => onPick(e.target, false));
  $('#ab-photo')?.addEventListener('change', (e) => onPick(e.target, true));
  $('#ab-camera')?.addEventListener('change', (e) => onPick(e.target, true));
  $('#ab-attach')?.addEventListener('click', (e) => { const i = e.target.closest('[data-unattach]')?.dataset.unattach; if (i != null) { attached.splice(Number(i), 1); paintAttach(); } });
  $('#ab-mic')?.addEventListener('click', onMic);
  $('#ab-send')?.addEventListener('click', (e) => { if (working.includes(botId)) { e.preventDefault(); queueAction('cancel'); } });
  $('#ab-text')?.addEventListener('input', (e) => { e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 140) + 'px'; });
  $('#ab-log')?.addEventListener('click', (e) => { const k = e.target.closest('[data-steps]')?.dataset.steps; if (!k) return; openSteps.has(k) ? openSteps.delete(k) : openSteps.add(k); lastLogSig = ''; paintLog(lastMessages); });
  $('#ab-more')?.addEventListener('click', (e) => { e.stopPropagation(); toggleMore(); });
  $('#ab-hpill')?.addEventListener('click', () => { toggleMore(true); if (!curBot().main) { const f = $('#ab-botedit-form'); if (f) { f.hidden = false; fillBotEdit(); } } });
  $('#ab-back')?.addEventListener('click', () => { $('#ab-chat-box')?.classList.remove('in-chat'); document.body.classList.remove('ab-chat-full'); });
}
function toggleMore(open) {
  const m = $('#ab-moremenu'); const b = $('#ab-more'); if (!m || !b) return;
  const on = open ?? !m.classList.contains('open');
  m.classList.toggle('open', on); b.setAttribute('aria-expanded', String(on));
}

function paintApprovals(rows) {
  const box = $('#ab-approvals');
  if (!box) return;
  const pending = (rows || []).filter((a) => a.status === 'pending' || !a.status);
  if (!pending.length) { box.innerHTML = ''; return; }
  box.innerHTML = pending.map((a) => `<div class="ab-card" data-ap="${a.id}">
    <p></p>
    <div class="ab-card-actions">
      <button type="button" class="btn" data-ab-ok="${a.id}">${t('Erlauben', 'Allow')}</button>
      <button type="button" class="btn ghost-btn" data-ab-no="${a.id}">${t('Ablehnen', 'Deny')}</button>
    </div>
  </div>`).join('');
  pending.forEach((a, i) => { const p = box.querySelectorAll('p')[i]; if (p) p.textContent = a.summary || a.action || t('ApeX möchte etwas auf dem PC tun.', 'ApeX wants to do something on the PC.'); });
}

async function onApprove(e) {
  const ok = e.target.closest('[data-ab-ok]');
  const no = e.target.closest('[data-ab-no]');
  const id = Number((ok || no)?.dataset.abOk || (ok || no)?.dataset.abNo);
  if (!id) return;
  try {
    await apiSend('POST', '/api/desktop/approvals', { deviceId: Number($('#ab-device').value), id, allow: !!ok });
    loadChat();
  } catch (err) { toastFn(err.message); }
}

async function onChat(e) {
  e.preventDefault();
  if (channelId == null ? working.includes(botId) : working.length > 0) { queueAction('cancel'); return; }
  const raw = $('#ab-text').value.trim();
  if (!raw && !attached.length) return;
  const text = (attached.length ? attached.map((a) => t(`[Angehängt: ${a}]`, `[Attached: ${a}]`)).join(' ') + (raw ? '\n' : '') : '') + raw;
  const deviceId = Number($('#ab-device').value);
  try {
    if (channelId != null) await apiSend('POST', `/api/desktop/channels/${channelId}/messages`, { deviceId, text });
    else await apiSend('POST', '/api/desktop/messages', { deviceId, text, botId, threadId });
    $('#ab-text').value = ''; $('#ab-text').style.height = ''; attached = []; paintAttach();
    if (channelId == null && !working.includes(botId)) { working = [...working, botId]; paintBots(); }
    lastLogSig = '';
    await loadChat();
  } catch (err) { toastFn(err.message); }
}

async function queueAction(action) {
  const deviceId = Number($('#ab-device').value);
  if (!deviceId) return;
  try {
    await apiSend('POST', '/api/desktop/queue', { deviceId, action });
    toastFn(action === 'pause' ? t('Pause.', 'Paused.') : action === 'continue' ? t('Weiter.', 'Continued.') : t('Abgebrochen.', 'Cancelled.'));
    loadChat();
  } catch (err) { toastFn(err.message); }
}

function startPoll() {
  stopPoll();
  pollTimer = setInterval(() => {
    if ($('#apexbot')?.hidden) return;
    loadPcs();
    loadChat();
  }, 2000);
  startPreview();
}

function stopPoll() {
  clearInterval(pollTimer);
  pollTimer = null;
  stopPreview();
}

function startPreview() {
  stopPreview(false);
  const img = $('#ab-preview');
  const wrap = $('#ab-preview-wrap');
  if (!img || !wrap) return;
  const tick = async () => {
    if ($('#apexbot')?.hidden) return;
    if (srvOwner && !(servers.find((x) => x.ownerId === srvOwner)?.perms || []).includes('pc')) return;
    const id = $('#ab-device')?.value;
    if (!id) return;
    try {
      const res = await fetch(`/api/desktop/preview?deviceId=${id}`, { cache: 'no-store', headers: srvHdr() });
      if (!res.ok) { wrap.hidden = true; return; }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const prev = img.dataset.url;
      img.src = url;
      img.dataset.url = url;
      if (prev) URL.revokeObjectURL(prev);
      wrap.hidden = false;
      img.alt = t('Aktuelle Ansicht des PCs, nur zum Ansehen.', 'Current view of the PC, for viewing only.');
    } catch { /* preview off or stale */ }
  };
  tick();
  previewTimer = setInterval(tick, 1500);
}

function stopPreview(hide) {
  clearInterval(previewTimer);
  previewTimer = null;
  if (hide !== false) { /* keep last frame visible while chatting */ }
}

document.addEventListener('vais:view', (e) => {
  if (e.detail !== 'apexbot') { clearInterval(remoteTimer); endRemote(); stopPoll(); stopScan(); document.body.classList.remove('ab-chat-full'); }
});
