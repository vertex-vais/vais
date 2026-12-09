// ApeX Bot – mobile Chat-App (Handy, sobald ein PC verbunden ist): Bot-Liste, Seitenleiste, „…“-Menü, Suche.
// Eigener Code. Zeigt nur diese Ansicht; Einrichtung/Download bleiben für Konten ohne PC.
import { t, LANG } from './i18n.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(`abm.${k}`)); return v ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`abm.${k}`, JSON.stringify(v)); } catch { /* privat */ } },
};

let c = null; // Kontext von apexbot.js
let active = false;
let overview = {};
let allThreads = null; // { botId: [threads] } – erst bei der Suche geladen
let q = '';
let timer = null;
let sheetOnClose = null;

const I = {
  side: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
  plus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  folder: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>',
  folderPlus: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/><path d="M12 11v5M9.5 13.5h5"/>',
  hash: '<path d="M5 9h14M5 15h14M10 4L8 20M16 4l-2 16"/>',
  sort: '<path d="M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3"/>',
  check: '<path d="M4 12l5 5L20 6"/>',
  chat: '<path d="M21 12a8 8 0 01-11.5 7.2L4 20l1-4.5A8 8 0 1121 12z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  flow: '<rect x="3" y="4" width="7" height="6" rx="1.5"/><rect x="14" y="14" width="7" height="6" rx="1.5"/><path d="M10 7h4a3 3 0 013 3v4"/>',
  shop: '<path d="M4 9l1.5-5h13L20 9M4 9h16v10a1 1 0 01-1 1H5a1 1 0 01-1-1zM9 13h6"/>',
  usage: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  book: '<path d="M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3zM5 17a3 3 0 013-3h11"/>',
  screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  people: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-5.5 6-5.5s6 2.2 6 5.5M16 5.2a3 3 0 010 5.6M18 14.8c2 .7 3.3 2.4 3.3 5.2"/>',
  pc: '<rect x="3" y="5" width="18" height="11" rx="2"/><path d="M8 20h8"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.9l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.9-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.9.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.9 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.9l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.9.3h0a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.9-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.9v0a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  web: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/>',
};
const ico = (k, s = 20) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[k] || ''}</svg>`;

async function jget(url) { return c.apiGet(url); }

function when(ts) {
  if (!ts) return '';
  const d = new Date(ts); const n = new Date(); const loc = LANG === 'en' ? 'en' : 'de';
  if (d.toDateString() === n.toDateString()) return d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' });
  if (n - d < 36 * 3600e3 && new Date(n - 86400e3).toDateString() === d.toDateString()) return t('Gestern', 'Yesterday');
  return d.toLocaleDateString(loc, { day: 'numeric', month: 'short' });
}

const seen = () => store.get('seen', {});
const unreadOf = (id) => { const o = overview[id]; return !!o && o.role === 'assistant' && o.created > (seen()[id] || 0); };
const unreadCount = () => c.bots().filter((b) => unreadOf(b.id)).length;
function markSeen(ids) { const s = seen(); for (const id of ids) if (overview[id]) s[id] = overview[id].created; store.set('seen', s); }

export function setMobileApp(on) {
  const v = !!on;
  document.body.classList.toggle('ab-mapp', v);
  const root = $('#abm');
  if (root) root.hidden = !v;
  if (v === active) { if (v) refreshMobile(); return; }
  active = v;
  clearInterval(timer);
  if (v) {
    refreshMobile();
    timer = setInterval(() => { if (!document.hidden && !document.body.classList.contains('ab-chat-full') && !$('#apexbot')?.hidden) refreshMobile(); }, 15000);
  } else {
    closeAll();
  }
}

export async function refreshMobile() {
  if (!active || !c) return;
  await c.loadChannels().catch(() => {});
  const id = $('#ab-device')?.value;
  if (id) {
    try {
      overview = (await jget(`/api/desktop/bot-overview?deviceId=${encodeURIComponent(id)}`)).overview || {};
      if (!store.get('seenInit', false)) { markSeen(Object.keys(overview)); store.set('seenInit', true); }
    } catch { /* offline: alte Werte */ }
  }
  render();
}

// ── Liste ─────────────────────────────────────────
function orderedBots() {
  const bots = [...c.bots()];
  if (store.get('sort', 'recent') === 'name') return bots.sort((a, b) => (a.main ? -1 : b.main ? 1 : a.name.localeCompare(b.name, LANG === 'en' ? 'en' : 'de')));
  return bots.sort((a, b) => (overview[b.id]?.created || 0) - (overview[a.id]?.created || 0) || a.id - b.id);
}
function preview(b) {
  if (c.working().includes(b.id)) return t('arbeitet …', 'working …');
  const o = overview[b.id];
  if (o?.text) return o.text;
  return b.title || b.description || t('Noch keine Nachrichten', 'No messages yet');
}
function rowHtml(b, { thread = null, label = '' } = {}) {
  const o = overview[b.id];
  const un = !thread && unreadOf(b.id);
  return `<li><button type="button" class="abm-row${un ? ' unread' : ''}" data-bot="${b.id}"${thread != null ? ` data-thread="${thread}"` : ''}>
    <span class="abm-av">${c.faceSvg(c.botColor(b), 46)}${c.working().includes(b.id) ? '<i class="abm-spin"></i>' : ''}</span>
    <span class="abm-body"><span class="abm-l1"><b>${esc(b.main ? 'ApeX' : b.name)}</b><time>${esc(thread != null ? '' : when(o?.created))}</time></span>
    <span class="abm-l2">${esc(label || preview(b))}</span></span>${un ? '<i class="abm-dot" aria-label="neu"></i>' : ''}</button></li>`;
}
const chev = (open) => `<i class="abm-chev${open ? '' : ' shut'}"></i>`;

function render() {
  const list = $('#abm-list');
  if (!list || !c) return;
  const hasUn = unreadCount() > 0;
  const mr = $('#abm-markread'); if (mr) mr.disabled = !hasUn;
  if (q.trim()) return renderSearch(list);
  const bots = orderedBots();
  const folders = store.get('folders', []);
  const col = store.get('collapsed', {});
  const inFolder = new Set(folders.flatMap((f) => f.bots));
  let html = '';
  for (const f of folders) {
    const rows = bots.filter((b) => f.bots.includes(b.id));
    const shut = !!col[`f${f.id}`];
    html += `<section class="abm-sec"><header class="abm-sech"><button type="button" class="abm-sect" data-sec="f${f.id}" aria-expanded="${!shut}">${ico('folder', 17)}<span>${esc(f.name)}</span>${chev(!shut)}</button>
      <button type="button" class="abm-ghost" data-fedit="${f.id}" aria-label="${esc(t('Ordner bearbeiten', 'Edit folder'))}">…</button></header>${shut ? '' : `<ul>${rows.map((b) => rowHtml(b)).join('') || `<li class="abm-none">${esc(t('Leer – füge Bots über „Ordner bearbeiten“ hinzu.', 'Empty – add bots via “Edit folder”.'))}</li>`}</ul>`}</section>`;
  }
  const chs = c.channels();
  if (chs.length) {
    const shutC = !!col.channels;
    const nm = (id) => { const b = c.bots().find((x) => x.id === id); return b ? (b.main ? 'ApeX' : b.name) : ''; };
    html += `<section class="abm-sec"><header class="abm-sech"><button type="button" class="abm-sect" data-sec="channels" aria-expanded="${!shutC}"><span>${esc(t('Kanäle', 'Channels'))}</span>${chev(!shutC)}</button>
      <button type="button" class="abm-ghost" data-chmanage aria-label="${esc(t('Kanäle verwalten', 'Manage channels'))}">…</button></header>${shutC ? '' : `<ul>${chs.map((ch) => `<li><button type="button" class="abm-row" data-channel="${ch.id}"><span class="abm-av abm-hash">#</span><span class="abm-body"><span class="abm-l1"><b>${esc(ch.name)}</b></span><span class="abm-l2">${esc(ch.botIds.map(nm).filter(Boolean).join(', '))} · ${esc(t('Leitung', 'Lead'))}: ${esc(nm(ch.leadBotId) || 'ApeX')}</span></span></button></li>`).join('')}</ul>`}</section>`;
  }
  const rest = bots.filter((b) => !inFolder.has(b.id));
  const shut = !!col.bots;
  html += `<section class="abm-sec"><header class="abm-sech"><button type="button" class="abm-sect" data-sec="bots" aria-expanded="${!shut}"><span>${esc(t('Bots', 'Bots'))}</span>${chev(!shut)}</button>
    <button type="button" class="abm-ghost" data-dd-open="sec" aria-label="${esc(t('Mehr', 'More'))}">…</button></header>${shut ? '' : `<ul>${rest.map((b) => rowHtml(b)).join('')}</ul>`}</section>`;
  list.innerHTML = html;
}

async function loadAllThreads() {
  if (allThreads) return allThreads;
  const out = {};
  await Promise.all(c.bots().map(async (b) => { try { out[b.id] = (await jget(`/api/desktop/bots/${b.id}/threads`)).threads || []; } catch { out[b.id] = []; } }));
  allThreads = out;
  return out;
}

async function renderSearch(list) {
  const raw = q.trim();
  const th = await loadAllThreads();
  if (raw !== q.trim()) return; // inzwischen weitergetippt
  const bots = orderedBots();
  const norm = (s) => String(s || '').toLowerCase();
  let html = '';
  if (raw.startsWith('@')) {
    const m = raw.slice(1).match(/^(\S*)\s*(.*)$/);
    const name = norm(m[1]); const rest = norm(m[2]);
    const exact = bots.find((b) => norm(b.name) === name || (b.main && name === 'apex'));
    if (exact && (m[2] !== '' || raw.endsWith(' '))) {
      const tl = (th[exact.id] || []).filter((x) => !rest || norm(x.main ? t('Haupt-Chat', 'Main chat') : x.title).includes(rest));
      html += `<section class="abm-sec"><header class="abm-sech"><span class="abm-sect static">${esc(t(`Threads von ${exact.name}`, `Threads of ${exact.name}`))}</span></header><ul>${tl.map((x) => rowHtml(exact, { thread: x.id, label: x.main ? t('Haupt-Chat', 'Main chat') : x.title })).join('')}
        <li><button type="button" class="abm-row" data-newthread="${exact.id}"><span class="abm-av abm-plus">${ico('plus', 24)}</span><span class="abm-body"><span class="abm-l1"><b>${esc(t('Neuer Thread', 'New thread'))}</b></span><span class="abm-l2">${esc(t(`mit ${exact.name}`, `with ${exact.name}`))}</span></span></button></li></ul></section>`;
    } else {
      const hits = bots.filter((b) => norm(b.main ? 'apex' : b.name).startsWith(name));
      html += `<section class="abm-sec"><header class="abm-sech"><span class="abm-sect static">${esc(t('Bot wählen', 'Pick a bot'))}</span></header><ul>${hits.map((b) => `<li><button type="button" class="abm-row" data-pick="${esc(b.main ? 'ApeX' : b.name)}"><span class="abm-av">${c.faceSvg(c.botColor(b), 46)}</span><span class="abm-body"><span class="abm-l1"><b>@${esc(b.main ? 'ApeX' : b.name)}</b></span><span class="abm-l2">${esc(preview(b))}</span></span></button></li>`).join('') || `<li class="abm-none">${esc(t('Kein Bot mit diesem Namen.', 'No bot with that name.'))}</li>`}</ul></section>`;
    }
  } else {
    const n = norm(raw);
    const hitBots = bots.filter((b) => norm(b.name).includes(n) || norm(overview[b.id]?.text).includes(n));
    const hitThreads = [];
    for (const b of bots) for (const x of th[b.id] || []) if (!x.main && norm(x.title).includes(n)) hitThreads.push({ b, x });
    if (hitBots.length) html += `<section class="abm-sec"><header class="abm-sech"><span class="abm-sect static">${esc(t('Bots', 'Bots'))}</span></header><ul>${hitBots.map((b) => rowHtml(b)).join('')}</ul></section>`;
    if (hitThreads.length) html += `<section class="abm-sec"><header class="abm-sech"><span class="abm-sect static">${esc(t('Threads', 'Threads'))}</span></header><ul>${hitThreads.map(({ b, x }) => rowHtml(b, { thread: x.id, label: `${x.title}` })).join('')}</ul></section>`;
    if (!html) html = `<p class="abm-none">${esc(t('Keine Treffer.', 'No results.'))}</p>`;
  }
  list.innerHTML = html;
}

// ── Menü „…“, Seitenleiste, Fenster ─────────────────
function closeAll() {
  toggleDd(false); toggleDrawer(false);
  const sh = $('#abm-sheet'); if (sh && !sh.hidden) closeSheet();
}
function toggleDd(open, anchor) {
  const dd = $('#abm-dd'); if (!dd) return;
  const on = open ?? dd.hidden;
  dd.hidden = !on;
  $('#abm-scrim').hidden = !(on || !$('#abm-drawer').hidden);
  $('#abm-more')?.setAttribute('aria-expanded', String(on));
  if (on) { $('#abm-dd-sort').hidden = true; $('#abm-dd-main').hidden = false; dd.classList.toggle('low', anchor === 'sec'); }
}
function toggleDrawer(open) {
  const dr = $('#abm-drawer'); if (!dr) return;
  const on = open ?? dr.hidden;
  dr.hidden = !on;
  $('#abm-root')?.classList.toggle('drawer-open', on);
  $('#abm-scrim').hidden = !(on || !$('#abm-dd').hidden);
  if (on) fillDrawer();
}
async function fillDrawer() {
  const dr = $('#abm-drawer');
  const email = $('#menu-email')?.textContent || '';
  const name = email.split('@')[0] || 'ApeX';
  const online = c.devices().some((d) => d.online);
  const item = (act, k, label, right = '', on = false) => `<button type="button" class="abm-di${on ? ' on' : ''}" data-act="${act}">${ico(k)}<span>${esc(label)}</span>${right ? `<em>${esc(right)}</em>` : ''}</button>`;
  const srv = c.servers().find((x) => x.ownerId === c.server());
  const canSwitch = c.servers().length + (c.ownPcs() ? 1 : 0) > 1;
  dr.innerHTML = `<div class="abm-dhead"><span class="abm-wav"><img src="/icons/apex-192-v3.png" alt="" width="44" height="44"></span>
    <span class="abm-wtxt">${canSwitch ? '<button type="button" class="abm-wsw" data-act="servers">' : ''}<b>${esc(srv ? t(`Server von ${srv.name}`, `${srv.name}’s server`) : 'ApeX Bot')}${canSwitch ? ' <i class="abm-chev"></i>' : ''}</b>${canSwitch ? '</button>' : ''}<small><i class="abm-on${online ? ' live' : ''}"></i><span id="abm-wsub">${esc(srv ? (online ? t('PC des Servers · online', 'Server PC · online') : t('PC des Servers · offline', 'Server PC · offline')) : online ? t('Dein PC · online', 'Your PC · online') : t('Dein PC · offline', 'Your PC · offline'))}</span></small></span>
    <button type="button" class="abm-fab sm" data-act="settings" aria-label="${esc(t('Einstellungen', 'Settings'))}">${ico('gear', 19)}</button></div>
    <nav class="abm-dnav">${item('chats', 'chat', t('Chats', 'Chats'), '', true)}${item('routines', 'clock', t('Zeitplan', 'Schedule'))}${item('tasks', 'flow', t('Aufgaben', 'Tasks'))}${item('market', 'shop', t('Marktplatz', 'Marketplace'))}${item('usage', 'usage', t('Nutzung', 'Usage'), t('Kostenlos', 'Free'))}${item('library', 'book', t('Bibliothek', 'Library'))}${item('remote', 'screen', t('Fernsteuerung', 'Remote control'))}${item('members', 'people', t('Mitglieder', 'Members'), '', false)}${item('computers', 'pc', t('Computer', 'Computers'), String(c.devices().length))}${item('web', 'web', t('ApeX Chat (Web)', 'ApeX Chat (web)'))}</nav>
    <div class="abm-dfoot"><div class="abm-cred"><span id="abm-cred">✦ …</span><small>${esc(t('für Bilder & Videos', 'for images & videos'))}</small><i class="abm-bar"><b id="abm-credbar" style="width:0%"></b></i></div>
    <button type="button" class="abm-acct" data-act="settings"><span class="abm-ini">${esc((name[0] || 'A').toUpperCase())}</span><span class="abm-at"><b>${esc(name)}</b><small>${esc(email)}</small></span><i class="abm-go"></i></button></div>`;
  if (!srv) try { const m = await jget('/api/desktop/members'); const b = $('[data-act="members"]', dr); if (b) b.insertAdjacentHTML('beforeend', `<em>${m.used}/${m.limit}</em>`); const s = $('#abm-wsub'); if (s) s.textContent = `${online ? t('Dein PC', 'Your PC') : t('Dein PC · offline', 'Your PC · offline')} · ${m.used === 1 ? t('1 Mitglied', '1 member') : t(`${m.used} Mitglieder`, `${m.used} members`)}`; } catch { /* egal */ }
  try { const cr = await jget('/api/desktop/credits'); const e = $('#abm-cred'); if (e) e.textContent = `✦ ${cr.balance} ${t('Credits', 'credits')}`; const bar = $('#abm-credbar'); if (bar) bar.style.width = `${Math.max(4, Math.min(100, (cr.balance / 10) * 100))}%`; } catch { /* egal */ }
}

function openSheet(title, bodyHtml, onClose) {
  const sh = $('#abm-sheet');
  $('#abm-sh-title').textContent = title;
  const body = $('#abm-sh-body'); body.innerHTML = bodyHtml;
  sh.hidden = false; sheetOnClose = onClose || null;
  body.scrollTop = 0;
  return body;
}
function closeSheet() { const sh = $('#abm-sheet'); if (!sh) return; sh.hidden = true; $('#abm-sh-body').innerHTML = ''; const f = sheetOnClose; sheetOnClose = null; if (f) f(); }
const note = (txt) => `<p class="abm-note">${esc(txt)}</p>`;
const WD = () => [t('So', 'Sun'), t('Mo', 'Mon'), t('Di', 'Tue'), t('Mi', 'Wed'), t('Do', 'Thu'), t('Fr', 'Fri'), t('Sa', 'Sat')];

async function panel(act) {
  toggleDrawer(false);
  if (act === 'chats') return;
  if (act === 'servers') return serversSheet();
  if (act === 'settings') { $('#open-settings')?.click(); return; }
  if (act === 'web') { c.leave(); return; }
  if (act === 'remote') { c.openRemote(); return; }
  if (act === 'newbot') return newBotSheet();
  if (act === 'routines') {
    const body = openSheet(t('Zeitplan', 'Schedule'), note(t('Lade …', 'Loading …')));
    try {
      const { routines } = await jget('/api/desktop/routines');
      const bn = (id) => c.bots().find((b) => b.id === id)?.name || 'ApeX';
      body.innerHTML = (routines.length ? `<ul class="abm-ul">${routines.map((r) => `<li><div><b>${esc(r.name)}</b><small>${esc(bn(r.botId))} · ${r.repeat === 'daily' ? t('täglich', 'daily') : r.repeat === 'weekly' ? WD()[r.weekday ?? 0] : esc(r.date || '')} ${esc(r.time)}${r.nextRun && r.enabled ? ` · ${esc(t('nächster Lauf', 'next run'))} ${esc(when(r.nextRun))} ${new Date(r.nextRun).toLocaleTimeString(LANG === 'en' ? 'en' : 'de', { hour: '2-digit', minute: '2-digit' })}` : ''}</small></div>
        <button type="button" class="abm-sw" role="switch" aria-checked="${r.enabled}" data-rt="${r.id}" aria-label="${esc(r.name)}"></button><button type="button" class="abm-x" data-rtdel="${r.id}" aria-label="${esc(t('Löschen', 'Delete'))}">×</button></li>`).join('')}</ul>` : '') + note(t('Neue Routinen legst du an, indem du einem Bot im Chat schreibst, was er regelmäßig tun soll – z. B. „Erinnere mich jeden Morgen um 7 an meine Termine“.', 'Create routines by telling a bot in the chat what it should do regularly – e.g. “Remind me of my appointments every morning at 7”.'));
    } catch (e) { body.innerHTML = note(e.message); }
    return;
  }
  if (act === 'tasks') {
    const body = openSheet(t('Aufgaben', 'Tasks'), note(t('Lade …', 'Loading …')));
    try {
      const id = $('#ab-device')?.value;
      const st = await jget(`/api/desktop/state?deviceId=${encodeURIComponent(id)}&botId=0`);
      const lab = { running: t('läuft', 'running'), queued: t('wartet', 'waiting'), paused: t('pausiert', 'paused') };
      body.innerHTML = (st.queue.length ? `<ul class="abm-ul">${st.queue.map((x) => `<li><div><b>${esc(x.text)}</b><small>${esc(lab[x.status] || x.status)}</small></div></li>`).join('')}</ul>
        <div class="abm-btnrow"><button type="button" class="abm-btn" data-q="pause">${esc(t('Pause', 'Pause'))}</button><button type="button" class="abm-btn" data-q="continue">${esc(t('Weiter', 'Continue'))}</button><button type="button" class="abm-btn danger" data-q="cancel">${esc(t('Alles abbrechen', 'Cancel all'))}</button></div>` : note(t('Gerade läuft nichts.', 'Nothing is running.')));
    } catch (e) { body.innerHTML = note(e.message); }
    return;
  }
  if (act === 'market') {
    const body = openSheet(t('Marktplatz', 'Marketplace'), note(t('Lade …', 'Loading …')));
    try {
      const { templates } = await jget(`/api/desktop/market/templates?lang=${LANG === 'en' ? 'en' : 'de'}`);
      body.innerHTML = `<ul class="abm-ul">${templates.map((x) => `<li><span class="abm-av sm">${c.faceSvg(x.color, 36)}</span><div><b>${esc(x.name)}</b><small>${esc(x.description)}</small></div><button type="button" class="abm-btn sm" data-tpl="${esc(x.id)}">${esc(t('Hinzufügen', 'Add'))}</button></li>`).join('')}</ul>`;
    } catch (e) { body.innerHTML = note(e.message); }
    return;
  }
  if (act === 'usage') {
    const body = openSheet(t('Nutzung', 'Usage'), note(t('Lade …', 'Loading …')));
    try {
      const d = await jget('/api/desktop/usage/stats?days=30');
      const nf = (n) => Number(n).toLocaleString(LANG === 'en' ? 'en' : 'de');
      const capName = { chat: t('Chat', 'Chat'), screen: t('Bildschirm ansehen', 'Viewing the screen'), pc: t('PC steuern', 'Controlling the PC'), sites: t('Websites', 'Websites'), images: t('Bilder', 'Images'), videos: t('Videos', 'Videos'), memory: t('Gedächtnis', 'Memory'), tables: t('Tabellen', 'Tables'), apps: t('Apps', 'Apps'), routines: t('Routinen', 'Routines'), other: t('Sonstiges', 'Other') };
      const tot = Math.max(1, (d.byCap || []).reduce((a, x) => a + x.n, 0));
      body.innerHTML = `<div class="abm-big"><b>${esc(t('Kostenlos', 'Free'))}</b><small>${esc(t('ApeX Bot kostet nichts. Letzte 30 Tage:', 'ApeX Bot is free. Last 30 days:'))}</small></div>
        <ul class="abm-ul"><li><div><b>${esc(t('Tokens', 'Tokens'))}</b></div><em>${esc(nf(d.totals.input + d.totals.output))}</em></li><li><div><b>${esc(t('Nachrichten von dir', 'Your messages'))}</b></div><em>${esc(nf(d.totals.userMsgs))}</em></li>${d.totals.cost > 0 ? `<li><div><b>${esc(t('Geschätzte Kosten eigener Schlüssel', 'Estimated own-key cost'))}</b></div><em>$${esc(d.totals.cost.toFixed(2))}</em></li>` : ''}</ul>
        <h4>${esc(t('Nach Fähigkeit', 'By skill'))}</h4>${(d.byCap || []).length ? `<ul class="abm-ul">${d.byCap.map((x) => `<li><div><b>${esc(capName[x.key] || x.key)}</b></div><em>${esc(nf(x.n))} · ${esc(String(Math.round((x.n / tot) * 100)))} %</em></li>`).join('')}</ul>` : note(t('Noch nichts genutzt.', 'Nothing used yet.'))}`;
    } catch (e) { body.innerHTML = note(e.message); }
    return;
  }
  if (act === 'library') {
    const body = openSheet(t('Bibliothek', 'Library'), note(t('Lade …', 'Loading …')));
    try {
      const rows = [];
      for (const b of c.bots()) { const { files } = await jget(`/api/desktop/bots/${b.id}/files`).catch(() => ({ files: [] })); for (const f of files) rows.push({ b, f }); }
      body.innerHTML = (rows.length ? `<ul class="abm-ul">${rows.map(({ b, f }) => `<li><div><b>${esc(f.name)}</b><small>${esc(b.main ? 'ApeX' : b.name)} · ${esc(f.kind === 'table' ? t('Tabelle', 'Table') : t('Datei', 'File'))} · ${Math.max(1, Math.round(f.size / 1000))} KB</small></div></li>`).join('')}</ul>` : note(t('Noch keine Dateien oder Tabellen.', 'No files or tables yet.'))) + note(t('Dateien und Fotos gibst du einem Bot im Chat über „+“.', 'Give a bot files and photos in the chat via “+”.'));
    } catch (e) { body.innerHTML = note(e.message); }
    return;
  }
  if (act === 'computers') {
    const devs = c.devices();
    const body = openSheet(t('Computer', 'Computers'), `<ul class="abm-ul">${devs.map((d) => `<li><span class="abm-on${d.online ? ' live' : ''}"></span><div><b>${esc(d.name)}</b><small>${d.online ? t('online', 'online') : t('offline', 'offline')}</small></div><button type="button" class="abm-btn sm danger" data-unpair="${d.id}">${esc(t('Entkoppeln', 'Unpair'))}</button></li>`).join('')}</ul>
      <button type="button" class="abm-btn wide" data-setup>${esc(t('Weiteren PC verbinden / Download', 'Connect another PC / download'))}</button>`);
    void body; return;
  }
  if (act === 'members') return membersSheet();
}

function newBotSheet() {
  const body = openSheet(t('Bot hinzufügen', 'Add bot'), `<form class="abm-form" id="abm-newbot" novalidate><label>${esc(t('Name', 'Name'))}<input id="abm-nb-name" maxlength="60" autocomplete="off"></label><label>${esc(t('Wobei soll er helfen?', 'What should it help with?'))}<input id="abm-nb-desc" maxlength="400" autocomplete="off"></label><button class="abm-btn wide" type="submit">${esc(t('Erstellen', 'Create'))}</button></form>`);
  setTimeout(() => $('#abm-nb-name', body)?.focus(), 80);
}
function channelSheet(ch) {
  const bots = c.bots();
  const nm = (b) => (b.main ? 'ApeX' : b.name);
  const on = (id) => (ch ? ch.botIds.includes(id) : id === 0);
  const body = openSheet(ch ? t('Kanal bearbeiten', 'Edit channel') : t('Neuer Kanal', 'New channel'), `${note(t('Ein Kanal ist ein Chat mit mehreren Bots. Ohne @Name antwortet die Leitung, mit @Name der genannte Bot, mit @alle alle.', 'A channel is one chat with several bots. Without @name the lead answers, with @name that bot, with @all everyone.'))}
    <form class="abm-form" id="abm-channel" data-cid="${ch ? ch.id : ''}" novalidate><label>${esc(t('Name des Kanals', 'Channel name'))}<input id="abm-ch-name" maxlength="40" autocomplete="off" value="${esc(ch?.name || '')}"></label>
    <div class="abm-checks">${bots.map((b) => `<label class="abm-chk"><input type="checkbox" value="${b.id}" ${on(b.id) ? 'checked' : ''}><span class="abm-av sm">${c.faceSvg(c.botColor(b), 30)}</span><span>${esc(nm(b))}</span></label>`).join('')}</div>
    <label>${esc(t('Leitung', 'Lead'))}<select id="abm-ch-lead" class="abm-sel">${bots.map((b) => `<option value="${b.id}" ${(ch ? ch.leadBotId : 0) === b.id ? 'selected' : ''}>${esc(nm(b))}</option>`).join('')}</select></label>
    <button class="abm-btn wide" type="submit">${esc(ch ? t('Speichern', 'Save') : t('Kanal erstellen', 'Create channel'))}</button></form>`);
  setTimeout(() => $('#abm-ch-name', body)?.focus(), 80);
}
function channelsSheet() {
  const chs = c.channels();
  openSheet(t('Kanäle', 'Channels'), `<ul class="abm-ul">${chs.map((ch) => `<li><span class="abm-av sm abm-hash">#</span><div><b>${esc(ch.name)}</b><small>${esc(t(`${ch.botIds.length} Bots`, `${ch.botIds.length} bots`))}</small></div><button type="button" class="abm-btn sm" data-chedit="${ch.id}">${esc(t('Bearbeiten', 'Edit'))}</button><button type="button" class="abm-x" data-chdel="${ch.id}" aria-label="${esc(t('Löschen', 'Delete'))}">×</button></li>`).join('')}</ul>
    <button type="button" class="abm-btn wide" data-dd="channel">${esc(t('Neuer Kanal', 'New channel'))}</button>`);
}
function serversSheet() {
  const list = c.servers();
  const cur = c.server();
  openSheet(t('Server wechseln', 'Switch server'), `<ul class="abm-ul">${c.ownPcs() ? `<li><span class="abm-on${cur ? '' : ' live'}"></span><div><b>${esc(t('Mein Server', 'My server'))}</b><small>${esc(t(`${c.ownPcs()} PC`, `${c.ownPcs()} PC`))}</small></div><button type="button" class="abm-btn sm" data-srv="0" ${cur ? '' : 'disabled'}>${esc(cur ? t('Wechseln', 'Switch') : t('Aktiv', 'Active'))}</button></li>` : ''}
    ${list.map((x) => `<li><span class="abm-on${cur === x.ownerId ? ' live' : ''}"></span><div><b>${esc(t(`Server von ${x.name}`, `${x.name}’s server`))}</b><small>${esc(x.role)} · ${esc(t(`${x.pcs} PC`, `${x.pcs} PC`))}</small></div><button type="button" class="abm-btn sm" data-srv="${x.ownerId}" ${cur === x.ownerId ? 'disabled' : ''}>${esc(cur === x.ownerId ? t('Aktiv', 'Active') : t('Wechseln', 'Switch'))}</button></li>`).join('')}</ul>
    ${note(t('Als Mitglied siehst und darfst du nur, was deine Rolle erlaubt. Tresor und Einstellungen bleiben beim Besitzer.', 'As a member you only see and do what your role allows. Vault and settings stay with the owner.'))}`);
}
function folderSheet(f) {
  const bots = c.bots();
  const body = openSheet(f ? t('Ordner bearbeiten', 'Edit folder') : t('Neuer Ordner', 'New folder'), `<form class="abm-form" id="abm-folder" data-fid="${f ? f.id : ''}" novalidate><label>${esc(t('Name des Ordners', 'Folder name'))}<input id="abm-f-name" maxlength="40" autocomplete="off" value="${esc(f?.name || '')}"></label>
    <div class="abm-checks">${bots.map((b) => `<label class="abm-chk"><input type="checkbox" value="${b.id}" ${f?.bots.includes(b.id) ? 'checked' : ''}><span class="abm-av sm">${c.faceSvg(c.botColor(b), 30)}</span><span>${esc(b.main ? 'ApeX' : b.name)}</span></label>`).join('')}</div>
    <button class="abm-btn wide" type="submit">${esc(t('Speichern', 'Save'))}</button>${f ? `<button class="abm-btn wide danger" type="button" data-fdel="${f.id}">${esc(t('Ordner löschen', 'Delete folder'))}</button>` : ''}</form>`);
  setTimeout(() => $('#abm-f-name', body)?.focus(), 80);
}
async function membersSheet() {
  const body = openSheet(t('Mitglieder', 'Members'), note(t('Lade …', 'Loading …')));
  if (c.server()) { const x = c.servers().find((s2) => s2.ownerId === c.server()); body.innerHTML = `<div class="abm-big"><b>${esc(t(`Server von ${x?.name || ''}`, `${x?.name || ''}’s server`))}</b><small>${esc(t(`Deine Rolle: ${x?.role || ''}`, `Your role: ${x?.role || ''}`))}</small></div>${note(t('Mitglieder verwaltet der Besitzer.', 'The owner manages members.'))}`; return; }
  const paint = async () => {
    try {
      const m = await jget('/api/desktop/members');
      const code = $('#ab-join-code')?.value || '';
      body.innerHTML = `<div class="abm-big"><b>${esc(t(`${m.used} von ${m.limit} Mitgliedern`, `${m.used} of ${m.limit} members`))}</b></div>
        <ul class="abm-ul"><li><div><b>${esc(m.owner.email)}</b><small>${esc(t('Eigentümer', 'Owner'))}</small></div></li>${m.members.map((x) => `<li><div><b>${esc(x.email)}</b><small>${esc(x.roleName || '')}</small></div><button type="button" class="abm-x" data-mdel="${x.id}" aria-label="${esc(t('Entfernen', 'Remove'))}">×</button></li>`).join('')}</ul>
        ${m.used < m.limit ? `<button type="button" class="abm-btn wide" data-minvite>${esc(t('Einladung erstellen (7 Tage)', 'Create invite (7 days)'))}</button>` : note(t('Alle Plätze sind belegt.', 'All seats are taken.'))}
        ${m.invites.length ? `<h4>${esc(t('Offene Einladungen', 'Open invites'))}</h4><ul class="abm-ul">${m.invites.map((i) => `<li><div><b class="abm-code">${esc(i.code)}</b><small>${esc(location.origin)}/#join=${esc(i.code)}</small></div><button type="button" class="abm-btn sm" data-mcopy="${esc(i.code)}">${esc(t('Kopieren', 'Copy'))}</button><button type="button" class="abm-x" data-minvdel="${i.id}" aria-label="${esc(t('Zurückziehen', 'Revoke'))}">×</button></li>`).join('')}</ul>` : ''}
        <h4>${esc(t('Mitglied werden', 'Join'))}</h4><form class="abm-form" id="abm-join" novalidate><label>${esc(t('Einladungscode', 'Invite code'))}<input id="abm-join-code" value="${esc(code)}" maxlength="12" autocomplete="off" autocapitalize="characters"></label><button class="abm-btn wide" type="submit">${esc(t('Beitreten', 'Join'))}</button></form>`;
    } catch (e) { body.innerHTML = note(e.message); }
  };
  body._paint = paint;
  await paint();
}

// ── Ereignisse ────────────────────────────────────
function wire() {
  const root = $('#abm');
  root.addEventListener('click', async (e) => {
    const tg = e.target;
    const b = tg.closest('button, [data-bot]');
    if (!b) return;
    if (b.matches('[data-bot]')) {
      const id = Number(b.dataset.bot); markSeen([id]);
      const th = b.dataset.thread != null ? Number(b.dataset.thread) : undefined;
      q = ''; const inp = $('#abm-q'); if (inp) inp.value = '';
      c.openBot(id, th);
      return;
    }
    if (b.dataset.channel) { q = ''; const inp = $('#abm-q'); if (inp) inp.value = ''; c.openChannel(Number(b.dataset.channel)); return; }
    if (b.dataset.chmanage !== undefined) return channelsSheet();
    if (b.dataset.chedit) { const ch = c.channels().find((x) => String(x.id) === b.dataset.chedit); if (ch) channelSheet(ch); return; }
    if (b.dataset.chdel) { if (!confirm(t('Kanal löschen? Die Bots und ihre anderen Chats bleiben.', 'Delete channel? The bots and their other chats stay.'))) return; try { await c.deleteChannel(Number(b.dataset.chdel)); } catch (er) { c.toast(er.message); } closeSheet(); return render(); }
    if (b.dataset.srv !== undefined) { closeSheet(); await c.switchServer(Number(b.dataset.srv)); return; }
    if (b.id === 'abm-menu') return toggleDrawer(true);
    if (b.id === 'abm-more') return toggleDd(undefined, 'top');
    if (b.dataset.ddOpen) return toggleDd(true, b.dataset.ddOpen);
    if (b.dataset.sec) { const col = store.get('collapsed', {}); col[b.dataset.sec] = !col[b.dataset.sec]; store.set('collapsed', col); return render(); }
    if (b.dataset.dd) {
      const k = b.dataset.dd;
      if (k === 'sort') { $('#abm-dd-main').hidden = true; $('#abm-dd-sort').hidden = false; paintSort(); return; }
      toggleDd(false);
      if (k === 'bot') return newBotSheet();
      if (k === 'folder') return folderSheet(null);
      if (k === 'channel') return channelSheet(null);
      if (k === 'read') { markSeen(c.bots().map((x) => x.id)); return render(); }
    }
    if (b.dataset.sort) { store.set('sort', b.dataset.sort); toggleDd(false); return render(); }
    if (b.id === 'abm-dd-back') { $('#abm-dd-main').hidden = false; $('#abm-dd-sort').hidden = true; return; }
    if (b.dataset.act) return panel(b.dataset.act);
    if (b.dataset.fedit) { const f = store.get('folders', []).find((x) => String(x.id) === b.dataset.fedit); if (f) folderSheet(f); return; }
    if (b.dataset.fdel) {
      if (!confirm(t('Ordner löschen? Die Bots bleiben erhalten.', 'Delete folder? The bots stay.'))) return;
      store.set('folders', store.get('folders', []).filter((x) => String(x.id) !== b.dataset.fdel)); closeSheet(); return render();
    }
    if (b.dataset.pick) { q = `@${b.dataset.pick} `; const inp = $('#abm-q'); inp.value = q; inp.focus(); return render(); }
    if (b.dataset.newthread) { const id = Number(b.dataset.newthread); const title = prompt(t('Name des neuen Threads', 'Name of the new thread'), ''); if (title == null) return; try { const r = await c.apiSend('POST', `/api/desktop/bots/${id}/threads`, { title }); allThreads = null; q = ''; $('#abm-q').value = ''; c.openBot(id, r.thread.id); } catch (er) { c.toast(er.message); } return; }
    if (b.id === 'abm-sh-back') return closeSheet();
    // Fenster-Inhalte
    if (b.dataset.rt) { const on = b.getAttribute('aria-checked') !== 'true'; try { await c.apiSend('PATCH', `/api/desktop/routines/${b.dataset.rt}`, { enabled: on }); b.setAttribute('aria-checked', String(on)); } catch (er) { c.toast(er.message); } return; }
    if (b.dataset.rtdel) { if (!confirm(t('Routine löschen?', 'Delete routine?'))) return; await c.apiSend('DELETE', `/api/desktop/routines/${b.dataset.rtdel}`).catch(() => {}); return panel('routines'); }
    if (b.dataset.q) { await c.queueAction(b.dataset.q); return panel('tasks'); }
    if (b.dataset.tpl) {
      b.disabled = true;
      try {
        const { template: x } = await jget(`/api/desktop/market/templates/${b.dataset.tpl}?lang=${LANG === 'en' ? 'en' : 'de'}`);
        const { bot } = await c.apiSend('POST', '/api/desktop/bots', { name: x.name, description: x.description, instructions: x.instructions, color: x.color, face: x.face });
        closeSheet(); await c.reloadBots(); c.toast(t('Bot erstellt ✓', 'Bot created ✓')); c.openBot(bot.id);
      } catch (er) { c.toast(er.message); b.disabled = false; }
      return;
    }
    if (b.dataset.unpair) { if (!confirm(t('Diesen PC entkoppeln?', 'Unpair this PC?'))) return; try { await c.apiSend('POST', '/api/desktop/devices/revoke', { id: Number(b.dataset.unpair) }); } catch (er) { c.toast(er.message); } await c.reloadDevices(); closeSheet(); return; }
    if (b.dataset.setup !== undefined) { try { sessionStorage.setItem('abmSetup', '1'); } catch { /* privat */ } closeSheet(); c.setupMode(); return; }
    if (b.dataset.minvite !== undefined) { try { const r = await c.apiSend('POST', '/api/desktop/members/invite', { days: 7 }); const link = `${location.origin}/#join=${r.code}`; try { await navigator.clipboard.writeText(link); c.toast(t('Einladungslink kopiert.', 'Invite link copied.')); } catch { c.toast(`${t('Code', 'Code')}: ${r.code}`); } } catch (er) { c.toast(er.message); } return $('#abm-sh-body')._paint?.(); }
    if (b.dataset.mcopy) { const link = `${location.origin}/#join=${b.dataset.mcopy}`; try { await navigator.clipboard.writeText(link); c.toast(t('Einladungslink kopiert.', 'Invite link copied.')); } catch { c.toast(b.dataset.mcopy); } return; }
    if (b.dataset.minvdel) { await c.apiSend('DELETE', `/api/desktop/members/invites/${b.dataset.minvdel}`).catch(() => {}); return $('#abm-sh-body')._paint?.(); }
    if (b.dataset.mdel) { if (!confirm(t('Dieses Mitglied entfernen?', 'Remove this member?'))) return; await c.apiSend('DELETE', `/api/desktop/members/${b.dataset.mdel}`).catch((er) => c.toast(er.message)); return $('#abm-sh-body')._paint?.(); }
  });
  $('#abm-scrim').addEventListener('click', () => { toggleDd(false); toggleDrawer(false); });
  $('#abm-q').addEventListener('input', (e) => { q = e.target.value; render(); });
  $('#abm-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); if (e.key === 'Escape') { q = ''; e.target.value = ''; render(); } });
  $('#abm-searchform').addEventListener('submit', (e) => e.preventDefault());
  $('#abm-sheet').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.id === 'abm-newbot') {
      const name = $('#abm-nb-name').value.trim();
      if (!name) return c.toast(t('Bitte gib dem Bot einen Namen.', 'Please give the bot a name.'));
      try { const bot = await c.createBot(name, $('#abm-nb-desc').value.trim()); closeSheet(); allThreads = null; c.openBot(bot.id); } catch (er) { c.toast(er.message); }
    } else if (f.id === 'abm-folder') {
      const name = $('#abm-f-name').value.trim();
      if (!name) return c.toast(t('Bitte gib dem Ordner einen Namen.', 'Please name the folder.'));
      const ids = $$('input[type=checkbox]:checked', f).map((x) => Number(x.value));
      let folders = store.get('folders', []);
      // ein Bot liegt höchstens in einem Ordner
      folders = folders.map((x) => (String(x.id) === f.dataset.fid ? x : { ...x, bots: x.bots.filter((i) => !ids.includes(i)) }));
      if (f.dataset.fid) folders = folders.map((x) => (String(x.id) === f.dataset.fid ? { ...x, name, bots: ids } : x));
      else folders.push({ id: Date.now(), name, bots: ids });
      store.set('folders', folders); closeSheet(); render();
    } else if (f.id === 'abm-channel') {
      const name = $('#abm-ch-name').value.trim();
      const ids = $$('input[type=checkbox]:checked', f).map((x) => Number(x.value));
      const lead = Number($('#abm-ch-lead').value);
      if (!name) return c.toast(t('Bitte gib dem Kanal einen Namen.', 'Please name the channel.'));
      if (!ids.length) return c.toast(t('Wähl mindestens einen Bot.', 'Pick at least one bot.'));
      try {
        if (f.dataset.cid) { await c.updateChannel(Number(f.dataset.cid), { name, botIds: ids, leadBotId: ids.includes(lead) ? lead : ids[0] }); closeSheet(); render(); }
        else { const r = await c.createChannel(name, ids, ids.includes(lead) ? lead : ids[0]); closeSheet(); render(); if (r?.id) c.openChannel(r.id); }
      } catch (er) { c.toast(er.message); }
    } else if (f.id === 'abm-join') {
      const code = $('#abm-join-code').value.trim(); if (!code) return;
      try { const r = await c.apiSend('POST', '/api/desktop/members/join', { code }); c.toast(t(`Du bist jetzt Mitglied im Server von ${r.owner.name}.`, `You are now a member of ${r.owner.name}’s server.`)); $('#abm-sh-body')._paint?.(); } catch (er) { c.toast(er.message); }
    }
  });
  // zurück aus dem Chat → Liste aktualisieren
  $('#ab-back')?.addEventListener('click', () => setTimeout(refreshMobile, 150));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && active) { if (!$('#abm-sheet').hidden) closeSheet(); else { toggleDd(false); toggleDrawer(false); } } });
}
function paintSort() {
  const cur = store.get('sort', 'recent');
  $$('#abm-dd-sort [data-sort]').forEach((b) => b.classList.toggle('on', b.dataset.sort === cur));
}

export function initMobileApp(ctx) {
  c = ctx;
  if (!$('#abm')) return;
  wire();
}
export function openMobileSheet(name) { if (active) panel(name); }
export const mobileAppActive = () => active;
