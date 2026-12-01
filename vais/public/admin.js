// Admin-Seite von ApeX
import { t, LOCALE, translateDom } from './i18n.js';
import { renderChart } from './render.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => Number(n).toLocaleString(LOCALE);
const when = (ts) => new Date(ts).toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const MODE = { agent: 'ApeX', battle: 'Battle', sxs: t('Nebeneinander', 'Side by side'), direct: t('Direkt', 'Direct') };

let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

async function api(path, body) {
  const res = await fetch(`/api/admin/${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  if (res.status === 401) location.replace('/login');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || t('Fehler', 'Error'));
  return data;
}

function tiles(c) {
  const list = [
    [t('Nutzer', 'Users'), c.users, t(`${num(c.new7)} neu in 7 Tagen`, `${num(c.new7)} new in 7 days`)],
    [t('Aktiv heute', 'Active today'), c.active1, t(`${num(c.active7)} in 7 Tagen`, `${num(c.active7)} in 7 days`)],
    [t('Fragen heute', 'Questions today'), c.questions24, t(`${num(c.chats)} Chats insgesamt`, `${num(c.chats)} chats in total`)],
    [t('Fehler heute', 'Errors today'), c.errors24, t(`${num(c.fallbacks24)} Ersatz-Modelle`, `${num(c.fallbacks24)} fallbacks`), c.errors24 > 0],
    [t('Gesperrt', 'Blocked'), c.blocked, t(`${num(c.verified)} bestätigt · ${num(c.blocked24 ?? 0)} Anfragen geblockt`, `${num(c.verified)} verified · ${num(c.blocked24 ?? 0)} requests blocked`)],
  ];
  $('#tiles').innerHTML = list.map(([label, value, sub, warn]) => `
    <div class="adm-tile${warn ? ' warn' : ''}"><span class="adm-tile-label">${esc(label)}</span><b>${num(value)}</b><small>${esc(sub)}</small></div>`).join('');
}

// ── Dashboard: Verlauf, Tageszeit, Modi ─────────────────────────────
const METRICS = [
  ['questions', () => t('Fragen', 'Questions')],
  ['active', () => t('Aktive Nutzer', 'Active users')],
  ['newUsers', () => t('Neue Nutzer', 'New users')],
  ['errors', () => t('Fehler', 'Errors')],
];
const dash = { days: 30, metric: 'questions', data: null };
const shortDay = (key) => new Date(`${key}T12:00:00`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'numeric' });
function drawHistory() {
  const d = dash.data;
  if (!d) return;
  $('#metrics').innerHTML = METRICS.map(([key, label]) => {
    const total = key === 'active' ? d.totals.active : d.totals[key];
    return `<button type="button" class="adm-metric${key === 'errors' && total ? ' warn' : ''}" data-metric="${key}" aria-pressed="${dash.metric === key}"><small>${esc(label())}</small><b>${num(total)}</b></button>`;
  }).join('');
  const label = METRICS.find(([k]) => k === dash.metric)[1]();
  const fig = renderChart({
    type: d.days <= 7 ? 'bar' : 'line',
    maxLabels: 120,
    integer: true,
    labels: d.perDay.map((r) => shortDay(r.day)),
    series: dash.metric === 'errors'
      ? [{ name: t('Fehler', 'Errors'), data: d.perDay.map((r) => r.errors) }, { name: t('Ersatz-Modelle', 'Fallbacks'), data: d.perDay.map((r) => r.fallbacks) }, { name: t('Geblockt', 'Blocked'), data: d.perDay.map((r) => r.blocked) }]
      : [{ name: label, data: d.perDay.map((r) => r[dash.metric]) }],
  });
  $('#history-chart').replaceChildren(...(fig ? [fig] : []));
  const hours = renderChart({ type: 'bar', integer: true, labels: d.hours.map((_, h) => `${h}`), series: [{ name: t('Fragen', 'Questions'), data: d.hours }] });
  $('#hours-chart').replaceChildren(...(hours ? [hours] : []));
  const peak = d.hours.indexOf(Math.max(...d.hours));
  $('#hours-sub').textContent = d.totals.questions
    ? t(`Am meisten los um ${peak} Uhr (deutsche Zeit, letzte ${d.days} Tage)`, `Busiest at ${peak}:00 (German time, last ${d.days} days)`)
    : t('Noch keine Fragen in diesem Zeitraum.', 'No questions in this period yet.');
  const pie = d.modes.length ? renderChart({ type: 'pie', title: t('Modi', 'Modes'), labels: d.modes.map((m) => MODE[m.mode] ?? m.mode), series: [{ name: t('Chats', 'Chats'), data: d.modes.map((m) => m.n) }] }) : null;
  if (pie) pie.classList.add('adm-pie');
  $('#modes').replaceChildren(...(pie ? [pie] : []));
}
async function loadErrors() {
  const list = $('#err-list');
  if (!list) return;
  try {
    const data = await api('provider-errors');
    const rows = data.errors || [];
    list.innerHTML = rows.length ? rows.map((e) => `<li><b>${esc(e.provider)} · ${esc(e.model)}</b><small>${esc(when(e.at))} · HTTP ${esc(e.status ?? '–')}${e.tokens ? ` · ~${esc(e.tokens)} Tokens` : ''}</small><p>${esc(e.message)}</p></li>`).join('') : `<li><p>${esc(t('Noch keine Anbieter-Fehler in diesem Lauf.', 'No provider errors in this run yet.'))}</p></li>`;
  } catch { /* egal */ }
}
async function loadStats() {
  try {
    dash.data = await api(`stats?days=${dash.days}`);
    drawHistory();
  } catch (err) { toast(err.message); }
}
$('#range').addEventListener('click', (e) => {
  const b = e.target.closest('[data-days]');
  if (!b) return;
  dash.days = Number(b.dataset.days);
  document.querySelectorAll('#range [data-days]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  loadStats();
});
$('#metrics').addEventListener('click', (e) => {
  const b = e.target.closest('[data-metric]');
  if (!b) return;
  dash.metric = b.dataset.metric;
  drawHistory();
});

// ── Antwort-Speicher (gespeicherte Antworten, Grundwissen) ───────────
function paintQa(d) {
  const c = d.cache;
  const list = [
    [t('KI-Anfragen gespart', 'AI requests saved'), c.saved, t(`${c.hitRate} % aller passenden Fragen`, `${c.hitRate} % of eligible questions`)],
    [t('Treffer', 'Hits'), c.hits, t(`${num(c.exact)} genau · ${num(c.fuzzy)} ähnlich · ${num(c.semantic)} Bedeutung`, `${num(c.exact)} exact · ${num(c.fuzzy)} similar · ${num(c.semantic)} meaning`)],
    [t('Neu gefragt', 'Misses'), c.misses, t(`${num(c.stored)} gespeichert · ${num(c.skipped)} nicht geeignet`, `${num(c.stored)} stored · ${num(c.skipped)} not suitable`)],
    [t('Ohne KI beantwortet', 'Answered without AI'), (c.smalltalk ?? 0) + (c.knowledgeDirect ?? 0), t(`${num(c.smalltalk)} Smalltalk · ${num(c.knowledgeDirect)} Grundwissen`, `${num(c.smalltalk)} small talk · ${num(c.knowledgeDirect)} knowledge`)],
    [t('Einträge', 'Entries'), c.rows, t(`max. ${num(c.maxRows)} · ${num(Math.round(c.bytes / 1024))} KB`, `max ${num(c.maxRows)} · ${num(Math.round(c.bytes / 1024))} KB`)],
    [t('👎 entfernt', '👎 removed'), c.invalidated, t(`${num(c.knowledgeContext)}× Grundwissen mitgegeben`, `knowledge added ${num(c.knowledgeContext)}×`)],
  ];
  $('#qa-tiles').innerHTML = list.map(([label, value, sub]) => `
    <div class="adm-tile"><span class="adm-tile-label">${esc(label)}</span><b>${num(value ?? 0)}</b><small title="${esc(sub)}">${esc(sub)}</small></div>`).join('');
  const engine = c.engine === 'mysql' ? t('Speicher: MySQL (TiDB)', 'Store: MySQL (TiDB)') : t('Speicher: lokale Datenbank', 'Store: local database');
  const pinned = c.pinned ? ` · ${t(`${num(c.pinned)} fest`, `${num(c.pinned)} pinned`)}` : '';
  $('#qa-info').textContent = `${t('Seit', 'Since')} ${when(c.since)} · ${engine}${pinned} · ${c.semantic ? t('Bedeutungs-Vergleich an (Gemini-Key)', 'Meaning match on (Gemini key)') : t('Bedeutungs-Vergleich aus – mit einem Gemini-Key unter „API-Keys“ erkennt ApeX auch umformulierte Fragen', 'Meaning match off – add a Gemini key under “API keys” to also match reworded questions')} · ${t('Grundwissen', 'Knowledge')}: ${num(d.knowledge.notes)} ${t('Notizen', 'notes')}`;
  $('#qa-list').innerHTML = c.top.length ? c.top.map((r) => `
    <li>
      <p class="adm-faq-q">${r.pinned ? '📌' : (r.web ? '🌐' : '⚡')} ${esc(r.question)} <span class="muted">(${esc(r.lang)})</span></p>
      <small class="muted">${t(`${num(r.hits)}× genutzt`, `used ${num(r.hits)}×`)} · ${r.pinned ? t('bleibt gespeichert', 'kept') : `${t('läuft ab', 'expires')} ${when(r.expires)}`}</small>
      <div class="adm-row"><button class="adm-link danger" data-qa-del="${r.id}">${t('Entfernen', 'Remove')}</button></div>
    </li>`).join('') : `<li class="adm-empty">${t('Noch nichts gespeichert.', 'Nothing stored yet.')}</li>`;
}
async function loadQa() {
  try { paintQa(await api('answer-cache')); } catch (err) { toast(err.message); }
}
$('#qa-clear').addEventListener('click', async () => {
  if (!confirm(t('Automatisch gespeicherte Antworten löschen? Von Hand angelegte (📌) bleiben. Die nächsten Fragen gehen wieder an die KI.', 'Delete automatically stored answers? Manually added ones (📌) stay. The next questions go to the AI again.'))) return;
  try { paintQa(await api('answer-cache/clear', {})); toast(t('Speicher geleert', 'Memory cleared')); } catch (err) { toast(err.message); }
});
$('#qa-list').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-qa-del]');
  if (!del) return;
  try { paintQa(await api('answer-cache/remove', { id: Number(del.dataset.qaDel) })); } catch (err) { toast(err.message); }
});

// ── Eigene Antworten (FAQ) + häufigste Fragen ─────────────────────────
let topDays = 30;
function paintFaq(list) {
  $('#faq-list').innerHTML = list.length ? list.map((f) => `
    <li data-faq="${f.id}">
      <p class="adm-faq-q">❓ ${esc(f.question)}</p>
      <p class="adm-faq-a">${esc(f.answer)}</p>
      <small class="muted">${f.hits ? t(`${num(f.hits)}× beantwortet – ${num(f.hits)} KI-Anfragen gespart`, `answered ${num(f.hits)}× – ${num(f.hits)} AI requests saved`) : t('Noch nie gefragt', 'Not asked yet')}${f.lastHit ? ` · ${t('zuletzt', 'last')} ${when(f.lastHit)}` : ''}</small>
      ${role === 'admin' ? `<div class="adm-row"><button class="adm-link" data-faq-edit="${f.id}">${t('Bearbeiten', 'Edit')}</button><button class="adm-link danger" data-faq-del="${f.id}">${t('Löschen', 'Delete')}</button></div>` : ''}
    </li>`).join('') : `<li class="adm-empty">${t('Noch keine eigenen Antworten.', 'No own answers yet.')}</li>`;
  faqCache = list;
}
let faqCache = [];
async function loadFaq() {
  try { paintFaq((await api('faq')).faq); } catch (err) { toast(err.message); }
  try {
    const d = await api(`top-questions?days=${topDays}`);
    $('#top-sub').textContent = t(`${num(d.users)} Personen haben in den letzten ${d.days} Tagen gefragt. Ähnliche Fragen sind zusammengefasst; gezeigt werden nur Fragen von mindestens 2 Personen.`, `${num(d.users)} people asked in the last ${d.days} days. Similar questions are combined; only questions from at least 2 people are shown.`);
    $('#top-list').innerHTML = d.questions.length ? d.questions.map((q, i) => `
      <li>
        <div class="adm-top-row"><span class="adm-top-rank">${i + 1}</span><b class="adm-top-q">${esc(q.text)}</b><span class="adm-top-pct">${q.percent} %</span></div>
        <span class="adm-bar"><i style="width:${q.percent}%"></i></span>
        <small class="muted">${t(`${num(q.users)} von ${num(d.users)} Personen · ${num(q.count)}× gefragt`, `${num(q.users)} of ${num(d.users)} people · asked ${num(q.count)}×`)}
          ${q.answered ? ` · <span class="adm-ok">✓ ${t('hat eigene Antwort', 'has own answer')}</span>` : role === 'admin' ? ` · <button class="adm-link" data-top-answer="${i}">${t('↳ Antwort festlegen', '↳ Set answer')}</button>` : ''}</small>
      </li>`).join('') : `<li class="adm-empty">${t('Noch keine Frage, die mehrere Leute gestellt haben.', 'No question asked by several people yet.')}</li>`;
    topCache = d.questions;
  } catch (err) { toast(err.message); }
}
let topCache = [];
function editFaq(f) {
  $('#faq-id').value = f?.id ?? '';
  $('#faq-q').value = f?.question ?? '';
  $('#faq-a').value = f?.answer ?? '';
  $('#faq-cancel').hidden = !f?.id;
  $('#faq-save').textContent = f?.id ? t('Änderung speichern', 'Save change') : t('Antwort speichern', 'Save answer');
  $('#faq-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
  (f?.question ? $('#faq-a') : $('#faq-q')).focus();
}
$('#faq-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    paintFaq((await api('faq', { id: Number($('#faq-id').value) || undefined, question: $('#faq-q').value, answer: $('#faq-a').value })).faq);
    toast(t('Gespeichert ✓ – ab jetzt kommt bei dieser Frage deine Antwort.', 'Saved ✓ – from now on this question gets your answer.'));
    editFaq(null);
    loadFaq();
  } catch (err) { toast(err.message); }
});
$('#faq-cancel').addEventListener('click', () => editFaq(null));
$('#faq-list').addEventListener('click', async (e) => {
  const ed = e.target.closest('[data-faq-edit]');
  if (ed) return editFaq(faqCache.find((f) => f.id === Number(ed.dataset.faqEdit)));
  const del = e.target.closest('[data-faq-del]');
  if (del && confirm(t('Diese eigene Antwort löschen?', 'Delete this own answer?'))) {
    try { paintFaq((await api('faq/remove', { id: Number(del.dataset.faqDel) })).faq); loadFaq(); } catch (err) { toast(err.message); }
  }
});
$('#top-list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-top-answer]');
  if (!b) return;
  editFaq({ question: topCache[Number(b.dataset.topAnswer)]?.text ?? '' });
});
$('#top-range').addEventListener('click', (e) => {
  const b = e.target.closest('[data-days]');
  if (!b) return;
  topDays = Number(b.dataset.days);
  document.querySelectorAll('#top-range [data-days]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  loadFaq();
});

// ── Server: Speicher, Laufzeit, Modell-Gesundheit ──────────────────────
function paintServer(m, health) {
  if (!m) return;
  const pct = Math.min(100, Math.round((m.rss / 512) * 100));
  const up = m.uptime < 3600 ? `${Math.round(m.uptime / 60)} min` : m.uptime < 86400 ? `${(m.uptime / 3600).toFixed(1).replace('.', ',')} h` : `${(m.uptime / 86400).toFixed(1).replace('.', ',')} ${t('Tage', 'days')}`;
  $('#server-mem').innerHTML = `
    <div class="adm-key-meter"><small>${t('Arbeitsspeicher', 'Memory')}: <b>${m.rss} MB</b> / 512 MB · ${t('Höchstwert', 'peak')} ${m.peak} MB · ${t('läuft seit', 'up for')} ${up}</small>
      <span class="adm-bar${pct >= 80 ? ' full' : ''}"><i style="width:${pct}%"></i></span></div>
    <small class="muted">${t(`Ab ${m.limit} MB leert ApeX automatisch Zwischenspeicher.`, `From ${m.limit} MB ApeX clears caches automatically.`)}${m.lastClear ? ` ${t('Zuletzt', 'Last')}: ${when(m.lastClear)}` : ''}</small>
    <small class="muted">🔎 ${t('Websuche', 'Web search')}: ${m.search ? `Tavily ${m.search.tavily ? '✓' : '–'} · Exa ${m.search.exa ? '✓' : '–'} · Groq ${m.search.groq === false ? '–' : '✓'} · Wikipedia ✓` : '–'}</small>
    <small class="muted">${m.keepAlive?.on ? `☕ ${t('Wachhalten aktiv', 'Keep-alive on')}${m.keepAlive.last ? ` · ${t('zuletzt', 'last')} ${when(m.keepAlive.last)} ${m.keepAlive.ok ? '✓' : '✕'}` : ''}` : `💤 ${t('Wachhalten aus (nur auf Render aktiv)', 'Keep-alive off (only active on Render)')}`}</small>`;
  const list = [...(health ?? [])].sort((a, b) => Number(a.ok) - Number(b.ok));
  $('#server-health').innerHTML = list.length ? list.map((h) => `<li class="${h.ok ? 'ok' : 'bad'}"><span class="adm-health-dot" aria-hidden="true"></span><b>${esc(h.name ?? h.id)}</b>
      <small>${h.ok ? (h.limited ? t('gerade voll', 'busy right now') : `${t('OK', 'OK')} · ${(h.ms / 1000).toFixed(1).replace('.', ',')} s`) : esc(h.error ?? t('Fehler', 'Error'))}${h.hiddenFor ? ` · ${t('ausgeblendet', 'hidden')} ${Math.ceil(h.hiddenFor / 60000)} min` : ''} · ${when(h.at)}</small></li>`).join('')
    : `<li class="adm-empty">${t('Noch kein Check gelaufen (läuft stündlich; Modelle, die gerade erfolgreich geantwortet haben, werden übersprungen).', 'No check yet (runs hourly; models that answered successfully recently are skipped).')}</li>`;
}
$('#health-run')?.addEventListener('click', async (e) => {
  e.target.disabled = true;
  toast(t('Prüfe die Modelle … (dauert etwas)', 'Checking models … (takes a moment)'));
  try { const { health } = await api('health-check', {}); paintServer(lastServer, health); toast(t('Fertig.', 'Done.')); } catch (err) { toast(err.message); }
  e.target.disabled = false;
});
let lastServer = null;

// ── Meldungen ───────────────────────────────────────────────────────
let repTab = 'open';
const REP_ACTION = { remove: t('Entfernt', 'Removed'), block: t('Entfernt + gesperrt', 'Removed + blocked'), dismiss: t('Abgelehnt', 'Dismissed'), done: t('Erledigt', 'Done') };
async function loadReports() {
  try {
    const { reports, open } = await api(`reports?status=${repTab}`);
    $('#rep-count').hidden = !open;
    $('#rep-count').textContent = String(open);
    $('#reports').innerHTML = reports.length ? reports.map((r) => `
      <li data-rep-id="${r.id}">
        <div class="adm-rep-top">
          <span class="adm-pill ${r.kind}">${r.kind === 'site' ? t('🌐 Webseite', '🌐 Website') : t('💬 Chat', '💬 Chat')}</span>
          <b class="adm-rep-reason">${esc(r.reasonLabel)}</b>
          ${r.sameOpen > 1 && repTab === 'open' ? `<span class="adm-pill warn">${r.sameOpen}× ${t('gemeldet', 'reported')}</span>` : ''}
          <time>${when(r.created)}</time>
        </div>
        <p class="adm-rep-title">${r.exists ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.title)} ↗</a>` : `<span class="muted">${t('Schon entfernt', 'Already removed')} (${esc(r.url)})</span>`}</p>
        ${r.note ? `<p class="adm-rep-note">„${esc(r.note)}“</p>` : ''}
        <small class="muted">${t('Von', 'By')} ${esc(r.owner ?? '?')} · ${t('gemeldet von', 'reported by')} ${esc(r.reporter ?? t('Gast', 'guest'))}${r.handled ? ` · ${REP_ACTION[r.action] ?? r.status} ${t('von', 'by')} ${esc(r.handledBy ?? '')} ${when(r.handled)}` : ''}</small>
        ${repTab === 'open' ? `<div class="adm-row">
          ${r.exists ? `<button class="adm-btn small danger" data-rep-act="remove">${t('Entfernen', 'Remove')}</button>` : ''}
          ${r.ownerId ? `<button class="adm-btn small danger" data-rep-act="block">${t('Entfernen + Ersteller sperren', 'Remove + block creator')}</button>` : ''}
          <button class="adm-btn small" data-rep-act="dismiss">${t('Ist okay', 'It’s fine')}</button>
          ${r.exists ? '' : `<button class="adm-btn small" data-rep-act="done">${t('Erledigt', 'Done')}</button>`}
        </div>` : ''}
      </li>`).join('') : `<li class="adm-empty">${repTab === 'open' ? t('Keine offenen Meldungen. 🎉', 'No open reports. 🎉') : t('Noch nichts erledigt.', 'Nothing handled yet.')}</li>`;
  } catch (err) { toast(err.message); }
}
$('#rep-tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-rep]');
  if (!b) return;
  repTab = b.dataset.rep;
  document.querySelectorAll('#rep-tabs [data-rep]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  loadReports();
});
$('#reports').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-rep-act]');
  if (!b) return;
  const id = Number(b.closest('[data-rep-id]').dataset.repId);
  const action = b.dataset.repAct;
  if (action === 'block' && !confirm(t('Inhalt entfernen UND den Ersteller sperren?', 'Remove the content AND block the creator?'))) return;
  if (action === 'remove' && !confirm(t('Inhalt wirklich entfernen?', 'Really remove the content?'))) return;
  b.disabled = true;
  try { await api('reports/act', { id, action }); toast(REP_ACTION[action] ?? 'OK'); loadReports(); load(); } catch (err) { toast(err.message); b.disabled = false; }
});

// ── Wartungsmodus ──────────────────────────────────────────────────
function paintMaint(m) {
  $('#maint-on').checked = !!m.on;
  if (document.activeElement !== $('#maint-msg')) $('#maint-msg').value = m.message || '';
  $('#maint-state').textContent = m.on
    ? t(`🛠️ An seit ${when(m.since)} – nur Admins und Mods können chatten.`, `🛠️ On since ${when(m.since)} – only admins and mods can chat.`)
    : t('Aus – alle können ApeX normal nutzen.', 'Off – everyone can use ApeX normally.');
}
async function saveMaint(on) {
  try {
    paintMaint(await api('maintenance', { on, message: $('#maint-msg').value }));
    toast(on ? t('Wartungsmodus ist an.', 'Maintenance mode is on.') : t('Wartungsmodus ist aus.', 'Maintenance mode is off.'));
    load();
  } catch (err) { toast(err.message); $('#maint-on').checked = !on; }
}
$('#maint-on').addEventListener('change', (e) => saveMaint(e.target.checked));
$('#maint-save').addEventListener('click', () => saveMaint($('#maint-on').checked));

function models(list, modes) {
  const max = Math.max(1, ...list.map((m) => m.n));
  $('#models').innerHTML = list.length ? list.map((m) => `
    <li><span class="adm-bar-name">${esc(m.name || m.id)}<small>${esc(m.maker || '')}</small></span>
      <span class="adm-bar"><i style="width:${(m.n / max) * 100}%"></i></span><b>${num(m.n)}</b></li>`).join('')
    : `<li class="adm-empty">${t('Noch keine Antworten.', 'No answers yet.')}</li>`;
}

function events(list, busy) {
  $('#busy').textContent = busy.length ? `${t('Gerade ausgelastet', 'Busy right now')}: ${busy.slice(0, 8).join(', ')}${busy.length > 8 ? ` +${busy.length - 8}` : ''}` : t('Alle Modelle sind gerade frei.', 'All models are available right now.');
  const KIND = { error: t('Fehler', 'Error'), fallback: t('Ersatz', 'Fallback'), admin: 'Admin', blocked: t('Geblockt', 'Blocked'), alarm: t('Alarm', 'Alarm'), client: t('Browser', 'Browser'), crash: t('Absturz', 'Crash'), health: t('Modell-Check', 'Model check'), memory: t('Speicher', 'Memory') };
  $('#events').innerHTML = list.length ? list.map((e) => `
    <li class="${e.kind}"><span class="adm-ev-kind">${esc(KIND[e.kind] ?? e.kind)}</span>
      <span class="adm-ev-text">${e.model ? `<b>${esc(e.model)}</b> ` : ''}${esc(e.detail)}</span>
      <time>${when(e.at)}</time></li>`).join('')
    : `<li class="adm-empty">${t('Keine Probleme. 🎉', 'No problems. 🎉')}</li>`;
}

function boardState(resetAt) {
  $('#board-state').textContent = resetAt
    ? t(`Zurückgesetzt am ${when(resetAt)} – gezählt werden Stimmen ab dann.`, `Reset on ${when(resetAt)} – votes since then are counted.`)
    : t('Alle Stimmen werden gezählt.', 'All votes are counted.');
  $('#undo-board').hidden = !resetAt;
}

let role = 'admin';
let annLoaded = false;
async function load() {
  $('#refresh').classList.add('spin');
  try {
    const d = await api('overview');
    $('#demo').hidden = !d.demo;
    role = d.role;
    document.querySelectorAll('[data-admin-only]').forEach((el) => { el.hidden = role !== 'admin'; });
    $('.adm-badge').textContent = role === 'admin' ? 'Admin' : 'Mod';
    paintTestMode({ on: d.testMode === true, unlimited: d.testMode === true && role === 'admin' });
    if (role === 'admin' && !annLoaded) { annLoaded = true; loadAnnHistory(); }
    tiles(d.counts);
    models(d.models, d.modes);
    loadStats();
    if (role === 'admin') loadErrors();
    if (role === 'admin') loadQa();
    loadReports();
    loadFaq();
    lastServer = d.server;
    paintServer(d.server, d.health);
    if (role === 'admin') api('maintenance').then(paintMaint).catch(() => {});
    events(d.events, d.busy);
    boardState(d.boardResetAt);
    $('#safety-on').checked = d.safety !== false;
    $('#alarms-on').checked = d.alarms !== false;
  } catch (err) {
    toast(err.message);
  } finally {
    $('#refresh').classList.remove('spin');
  }
}

// Testmodus (nur für das eigene Konto): bedeutet nur noch „keine Limits“ für Admins. ApeX bleibt für alle die einzige KI.
function paintTestMode(d) {
  $('#testmode-on').checked = !!d.on;
  $('#testmode-card').classList.toggle('on', !!d.on);
  if (role !== 'admin') $('#testmode-hint').textContent = t('Du nutzt immer nur ApeX, wie jeder Nutzer. Für Mods ändert der Testmodus nichts an den Limits. Gilt nur für dein eigenes Konto.', 'You always use only ApeX, like every user. For mods, test mode does not change the limits. Only affects your own account.');
  $('#testmode-state').textContent = d.on
    ? (d.unlimited ? t('An: keine Limits für dich (nur ApeX, wie für alle).', 'On: no limits for you (only ApeX, like everyone).') : t('An: deine Limits bleiben gleich (nur ApeX, wie für alle).', 'On: your limits stay the same (only ApeX, like everyone).'))
    : t('Aus: Du hast dieselben Limits wie ein normaler Nutzer.', 'Off: you have the same limits as a normal user.');
  try { localStorage.setItem('apex-test-mode', d.on ? '1' : '0'); } catch { /* egal */ }
}
$('#testmode-on').addEventListener('change', async (e) => {
  try {
    const d = await api('test-mode', { on: e.target.checked });
    paintTestMode(d);
    toast(d.on ? t('Testmodus ist an.', 'Test mode is on.') : t('Testmodus ist aus.', 'Test mode is off.'));
  } catch (err) { toast(err.message); e.target.checked = !e.target.checked; }
});
$('#alarms-on').addEventListener('change', async (e) => {
  try { await api('alarms', { on: e.target.checked }); toast(e.target.checked ? t('Warnungen sind an.', 'Alarms are on.') : t('Warnungen sind aus.', 'Alarms are off.')); } catch (err) { toast(err.message); e.target.checked = !e.target.checked; }
});
$('#alarm-test').addEventListener('click', async () => {
  try { await api('alarms/test', {}); toast(t('Gesendet – schau auf dein Handy.', 'Sent – check your phone.')); load(); } catch (err) { toast(err.message); }
});
$('#safety-on').addEventListener('change', async (e) => {
  try { await api('safety', { on: e.target.checked }); toast(e.target.checked ? t('Jugendschutz ist an.', 'Youth protection is on.') : t('Jugendschutz ist aus.', 'Youth protection is off.')); } catch (err) { toast(err.message); e.target.checked = !e.target.checked; }
});

// ── Nutzer ────────────────────────────────────────────────────────
const PLAN_LABEL = { free: 'Free', plus: 'Plus', pro: 'Pro', ultra: 'Ultra' };
const planLabel = (p) => PLAN_LABEL[p] || 'Free';
const planUntilYmd = (ms) => (ms ? new Date(ms).toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' }) : '');
function planStatus(u) {
  const granted = u.grantedPlan || u.plan || 'free';
  const effective = u.plan || 'free';
  if (u.planExpired && granted !== 'free') {
    return t(`${planLabel(granted)} abgelaufen · jetzt Free`, `${planLabel(granted)} expired · now Free`);
  }
  if (effective === 'free') return 'Free';
  if (u.planUntil) {
    const day = new Date(u.planUntil).toLocaleDateString(LOCALE, { timeZone: 'Europe/Berlin' });
    return `${planLabel(effective)} ${t('bis', 'until')} ${day}`;
  }
  return planLabel(effective);
}

let qTimer;
async function loadUsers() {
  try {
    const { users } = await api(`users?q=${encodeURIComponent($('#user-q').value.trim())}`);
    $('#users').innerHTML = users.length ? users.map((u) => {
      const pics = u.images ? ` · ${num(u.images)} ${t('Bilder', 'images')}` : '';
      const limitText = u.unlimited ? `${t('unbegrenzt', 'unlimited')} · ${num(u.credits.used)} Credits${pics}`
        : `${num(u.credits.used)} / ${num(u.credits.limit)} Credits${pics}${u.custom !== null && u.custom !== -1 ? ` (${num(u.custom)} %)` : ''}`;
      return `
      <li class="${u.blocked ? 'blocked' : ''}" data-user="${u.id}">
        <div class="adm-user-row">
          <span class="adm-user"><b>${esc(u.email)}</b>
            <small>${t('seit', 'since')} ${new Date(u.created).toLocaleDateString(LOCALE)} · ${num(u.chats)} Chats${u.lastActive ? ` · ${t('aktiv', 'active')} ${when(u.lastActive)}` : ''}${u.verified ? '' : ` · ${t('nicht bestätigt', 'not verified')}`}</small></span>
          ${u.mod ? '<span class="adm-pill mod">Mod</span>' : ''}
          ${u.admin ? '<span class="adm-pill">Admin</span>' : `${role === 'admin' ? `<button class="adm-btn small" data-role="${u.id}" data-to="${u.mod ? '' : 'mod'}" data-email="${esc(u.email)}">${u.mod ? t('Mod entziehen', 'Remove mod') : t('Zum Mod machen', 'Make mod')}</button>` : ''}${u.mod && role !== 'admin' ? '' : `<button class="adm-btn small${u.blocked ? '' : ' danger'}" data-block="${u.id}" data-to="${u.blocked ? '0' : '1'}" data-email="${esc(u.email)}">${u.blocked ? t('Entsperren', 'Unblock') : t('Sperren', 'Block')}</button>`}`}
        </div>
        ${role === 'admin' ? `<div class="adm-abo">
          <div class="adm-abo-now"><b>${t('Abo', 'Plan')}</b> <span>${esc(planStatus(u))}</span></div>
          <div class="adm-abo-edit">
            <select class="adm-input" data-abo-plan="${u.id}" aria-label="${t('Abo', 'Plan')}">${['free','plus','pro','ultra'].map((p) => `<option value="${p}" ${((u.grantedPlan || u.plan || 'free') === p) ? 'selected' : ''}>${planLabel(p)}</option>`).join('')}</select>
            <input class="adm-input" type="date" data-abo-until="${u.id}" value="${planUntilYmd(u.planUntil)}" aria-label="${t('Enddatum (optional)', 'End date (optional)')}" title="${t('Enddatum, optional', 'End date, optional')}">
            <button type="button" class="adm-btn small" data-abo-give="${u.id}" data-email="${esc(u.email)}">${t('Abo geben', 'Grant plan')}</button>
            ${(u.grantedPlan && u.grantedPlan !== 'free') || (u.plan && u.plan !== 'free') || u.planExpired ? `<button type="button" class="adm-btn small danger" data-abo-take="${u.id}" data-email="${esc(u.email)}">${t('Abo wegnehmen', 'Remove plan')}</button>` : ''}
          </div>
        </div>` : ''}
        <div class="adm-use">
          <span class="adm-bar${u.percent >= 100 ? ' full' : ''}"><i style="width:${u.unlimited ? 0 : u.percent}%"></i></span>
          <span class="adm-use-text">${u.unlimited ? '∞' : `${u.percent} %`} · ${esc(limitText)}</span>
          ${u.admin || role !== 'admin' ? '' : `<button class="adm-link" data-edit="${u.id}" data-custom="${u.custom ?? ''}">${t('Limit', 'Limit')}</button>`}
          ${u.used ? `<button class="adm-link" data-reset="${u.id}">${t('Auf 0 %', 'Reset')}</button>` : ''}
        </div>
      </li>`;
    }).join('') : `<li class="adm-empty">${t('Niemand gefunden.', 'Nobody found.')}</li>`;
  } catch (err) {
    toast(err.message);
  }
}
$('#user-q').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(loadUsers, 250); });
$('#users').addEventListener('click', async (e) => {
  const give = e.target.closest('[data-abo-give]');
  if (give) {
    const id = Number(give.dataset.aboGive);
    const li = give.closest('[data-user]');
    const plan = li.querySelector('[data-abo-plan]')?.value || 'free';
    const until = li.querySelector('[data-abo-until]')?.value || null;
    const email = give.dataset.email || '';
    if (plan === 'free') {
      if (!confirm(t(`Abo von ${email} wegnehmen? Der Plan wird Free.`, `Remove the plan from ${email}? The plan will be Free.`))) return;
    }
    try {
      await api('plan', { userId: id, plan, until: plan === 'free' ? null : until });
      toast(plan === 'free' ? t('Abo weggenommen.', 'Plan removed.') : t(`Abo gesetzt: ${planLabel(plan)}${until ? ` ${t('bis', 'until')} ${until}` : ''}.`, `Plan set: ${planLabel(plan)}${until ? ` ${t('until', 'until')} ${until}` : ''}.`));
      loadUsers();
    } catch (err) { toast(err.message); }
    return;
  }
  const take = e.target.closest('[data-abo-take]');
  if (take) {
    const email = take.dataset.email || '';
    if (!confirm(t(`Abo von ${email} wegnehmen? Der Plan wird Free.`, `Remove the plan from ${email}? The plan will be Free.`))) return;
    try {
      await api('plan', { userId: Number(take.dataset.aboTake), plan: 'free' });
      toast(t('Abo weggenommen.', 'Plan removed.'));
      loadUsers();
    } catch (err) { toast(err.message); }
    return;
  }
  const roleBtn = e.target.closest('[data-role]');
  if (roleBtn) {
    const make = roleBtn.dataset.to === 'mod';
    if (!confirm(make ? t(`${roleBtn.dataset.email} zum Moderator machen? Mods können Nutzer sperren, Webseiten entfernen und die Übersicht sehen – aber keine Schlüssel, Limits oder Einstellungen ändern.`, `Make ${roleBtn.dataset.email} a moderator? Mods can block users, remove websites and see the overview – but cannot change keys, limits or settings.`) : t(`${roleBtn.dataset.email} die Mod-Rolle entziehen?`, `Remove the mod role from ${roleBtn.dataset.email}?`))) return;
    try { await api('role', { userId: Number(roleBtn.dataset.role), role: make ? 'mod' : null }); toast(make ? t('Ist jetzt Mod ✓', 'Is now a mod ✓') : t('Mod-Rolle entzogen.', 'Mod role removed.')); loadUsers(); } catch (err) { toast(err.message); }
    return;
  }
  const edit = e.target.closest('[data-edit]');
  if (edit) return openLimitEditor(edit);
  const reset = e.target.closest('[data-reset]');
  if (reset) {
    try { await api('reset-usage', { userId: Number(reset.dataset.reset) }); toast(t('Verbrauch auf 0 % gesetzt.', 'Usage reset to 0 %.')); loadUsers(); } catch (err) { toast(err.message); }
    return;
  }
  const save = e.target.closest('[data-save-limit]');
  if (save) {
    const box = save.closest('.adm-limit-edit');
    const mode = box.querySelector('input[name^="lm"]:checked')?.value;
    const limit = mode === 'default' ? null : mode === 'unlimited' ? -1 : box.querySelector('.adm-input').value;
    if (mode === 'custom' && limit === '') return toast(t('Bitte eine Zahl eingeben.', 'Please enter a number.'));
    try { await api('user-limit', { userId: Number(save.dataset.saveLimit), limit }); toast(t('Limit gespeichert.', 'Limit saved.')); loadUsers(); } catch (err) { toast(err.message); }
    return;
  }
  if (e.target.closest('[data-cancel-limit]')) return e.target.closest('.adm-limit-edit').remove();
  const btn = e.target.closest('[data-block]');
  if (!btn) return;
  const block = btn.dataset.to === '1';
  if (block && !confirm(t(`${btn.dataset.email} sperren? Die Person wird sofort abgemeldet.`, `Block ${btn.dataset.email}? They will be signed out immediately.`))) return;
  btn.disabled = true;
  try {
    await api('block', { userId: Number(btn.dataset.block), blocked: block });
    toast(block ? t('Gesperrt.', 'Blocked.') : t('Entsperrt.', 'Unblocked.'));
    await Promise.all([loadUsers(), load()]);
  } catch (err) {
    toast(err.message);
    btn.disabled = false;
  }
});

function openLimitEditor(btn) {
  const li = btn.closest('li');
  li.querySelector('.adm-limit-edit')?.remove();
  const id = btn.dataset.edit;
  const custom = btn.dataset.custom === '' ? null : Number(btn.dataset.custom);
  const mode = custom === null ? 'default' : custom === -1 ? 'unlimited' : 'custom';
  const box = document.createElement('div');
  box.className = 'adm-limit-edit';
  box.innerHTML = `
    <label><input type="radio" name="lm${id}" value="default"${mode === 'default' ? ' checked' : ''}> ${t('Standard', 'Default')} (100 %)</label>
    <label><input type="radio" name="lm${id}" value="custom"${mode === 'custom' ? ' checked' : ''}> ${t('Eigenes:', 'Custom:')}
      <input class="adm-input small" type="number" min="0" max="10000" step="10" inputmode="numeric" value="${mode === 'custom' ? custom : ''}" placeholder="200" aria-label="${t('Prozent vom Standard', 'Percent of default')}"> % <small class="muted">${t('vom Standard (200 = doppelt so viel)', 'of default (200 = twice as much)')}</small></label>
    <label><input type="radio" name="lm${id}" value="unlimited"${mode === 'unlimited' ? ' checked' : ''}> ${t('Unbegrenzt', 'Unlimited')}</label>
    <div class="adm-row"><button class="adm-btn small primary" type="button" data-save-limit="${id}">${t('Speichern', 'Save')}</button><button class="adm-btn small" type="button" data-cancel-limit>${t('Abbrechen', 'Cancel')}</button></div>`;
  box.querySelector('.adm-input').addEventListener('focus', () => { box.querySelector('input[value="custom"]').checked = true; });
  li.append(box);
}

// ── Tagesbudget & Kosten ─────────────────────────────────────────
const LIMIT_LABELS = {
  budget: [t('Credits pro Tag', 'Credits per day'), t('Tagesbudget jedes Nutzers – neu um Mitternacht', 'every user’s daily budget – resets at midnight')],
  image: [t('Bilder höchstens pro Tag', 'Max images per day'), t('Sicherheits-Grenze, auch wenn noch Credits übrig sind', 'safety cap, even with credits left')],
  paidDaily: [t('Premium pro Tag', 'Premium per day'), t('Antworten von Premium-Modellen (nur Testmodus)', 'answers from premium models (test mode only)')],
  burst: [t('Schutz vor Spam', 'Spam protection'), t('Anfragen in 5 Minuten', 'requests in 5 minutes')],
  maxChats: [t('Chats pro Person', 'Chats per person'), t('gespeichert, 0 = unbegrenzt', 'saved, 0 = unlimited')],
};
const COST_LABELS = {
  answer: [t('Antwort (Grundpreis)', 'Answer (base price)'), t('jede Antwort von ApeX', 'every ApeX answer')],
  long: [t('+ Lange Antwort', '+ Long answer'), t('sehr lang, gründlich durchdacht oder mehrere Durchgänge', 'very long, thought through or several passes')],
  web: [t('+ Websuche', '+ Web search'), t('ApeX sucht im Internet', 'ApeX searches the web')],
  webMore: [t('+ je weitere Quelle', '+ per extra source'), t('jede weitere Suche oder gelesene Seite', 'each further search or page read')],
  deep: [t('+ Tiefe Recherche', '+ Deep research'), t('viele Quellen werden gelesen und verglichen', 'many sources read and compared')],
  heavy: [t('+ Schwere Aufgabe', '+ Hard task'), t('mehrere Durchgänge, die sich gegenseitig prüfen', 'several passes checking each other')],
  image: [t('+ je Bild', '+ per image'), t('erstellt oder bearbeitet', 'created or edited')],
  site: [t('+ Webseite / App bauen', '+ Build website / app'), t('in vielen Schritten gebaut und geprüft', 'built and checked in many steps')],
  siteEdit: [t('+ Webseite ändern', '+ Edit website'), t('je Änderung', 'per change')],
  step: [t('+ je weiterer Arbeitsschritt', '+ per extra work step'), t('ab dem 4. Schritt eines Auftrags', 'from the 4th step of a task')],
  max: [t('Höchstens pro Auftrag', 'Max per task'), t('teurer wird eine einzelne Antwort nie', 'a single answer never costs more')],
};
let limitsCache = null;
const fieldHtml = (labels, fields, values, group) => Object.keys(fields).map((k) => `
      <label class="adm-field"><span><b>${esc(labels[k]?.[0] ?? k)}</b><small>${esc(labels[k]?.[1] ?? '')}</small></span>
        <input class="adm-input small" type="number" data-group="${group}" name="${k}" min="${fields[k].min}" max="${fields[k].max}" inputmode="numeric" value="${values[k]}"></label>`).join('');
const formValues = (group) => Object.fromEntries([...document.querySelectorAll(`#limits-form input[data-group="${group}"]`)].map((i) => [i.name, Number(i.value) || 0]));
function limitExample() {
  const f = formValues('limits');
  const c = formValues('costs');
  const cap = (n) => Math.min(n, c.max || n);
  const simple = cap(c.answer);
  const search = cap(c.answer + c.web);
  const picture = cap(c.answer + c.image);
  const site = cap(c.answer + c.long + c.site + c.step * 3);
  const per = (n) => (n ? num(Math.floor(f.budget / n)) : '∞');
  $('#limit-example').textContent = t(
    `Beispiel mit ${num(f.budget)} Credits am Tag: ${per(simple)} einfache Antworten (${num(simple)}) oder ${per(search)} mit Websuche (${num(search)}) oder ${per(picture)} Bilder (${num(picture)}) oder etwa ${per(site)} Webseiten (ca. ${num(site)}). Abgerechnet wird erst am Ende – nach dem, was ApeX wirklich gemacht hat. Ohne Antwort kostet es nichts.`,
    `Example with ${num(f.budget)} credits per day: ${per(simple)} simple answers (${num(simple)}) or ${per(search)} with web search (${num(search)}) or ${per(picture)} images (${num(picture)}) or about ${per(site)} websites (approx. ${num(site)}). Charged only at the end – for what ApeX actually did. No answer costs nothing.`,
  );
}
async function loadLimits() {
  try {
    const { limits, fields, costs, costFields } = await api('limits');
    limitsCache = limits;
    $('#limit-fields').innerHTML = fieldHtml(LIMIT_LABELS, fields, limits, 'limits');
    $('#cost-fields').innerHTML = fieldHtml(COST_LABELS, costFields, costs, 'costs');
    limitExample();
  } catch (err) { toast(err.message); }
}
$('#limits-form').addEventListener('input', limitExample);
$('#limits-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const out = await api('limits', { limits: formValues('limits'), costs: formValues('costs') });
    limitsCache = out.limits;
    toast(t('Gespeichert.', 'Saved.'));
    loadUsers();
  } catch (err) { toast(err.message); }
});

// ── API-Keys: Verbrauch pro Schlüssel ───────────────────────────
// Verbrauch eines Schlüssels: eigene Zähler + Limits, die der Anbieter meldet
const kfmt = (n) => (n >= 10000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1).replace('.', ',')}k` : num(n));
const soon = (ms) => (ms === null || ms === undefined ? '' : ms < 60_000 ? `${Math.ceil(ms / 1000)} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1).replace('.', ',')} h`);
function keyUsageHtml(u) {
  if (!u) return `<div class="adm-key-use"><small class="muted">${t('Heute noch nicht benutzt', 'Not used today')}</small></div>`;
  const L = u.limits;
  const bar = (left, limit, label, reset) => {
    if (left === null || limit === null || !limit) return '';
    const pct = Math.max(0, Math.min(100, Math.round((1 - left / limit) * 100)));
    return `<span class="adm-key-meter"><small>${label}: ${kfmt(left)} / ${kfmt(limit)} ${t('übrig', 'left')}${reset ? ` · ${t('voll frei in', 'fully free in')} ${soon(reset)}` : ''}</small><span class="adm-bar${pct >= 90 ? ' full' : ''}"><i style="width:${pct}%"></i></span></span>`;
  };
  const requestsLeft = !L || L.reqLeft == null || L.reqLeft > 0;
  const tpd = u.tpdExhausted && !u.rpdExhausted && requestsLeft
    ? `<small>${t('Tokens heute aufgebraucht, Anfragen noch frei', 'Tokens used up for today, requests still free')}</small>`
    : '';
  return `<div class="adm-key-use">
    <small>${t('Heute', 'Today')}: <b>${num(u.requests)}</b> ${t('Anfragen', 'requests')}${u.limited ? ` · ${num(u.limited)}× ${t('voll', 'full')}` : ''}${u.last ? ` · ${t('zuletzt', 'last')} ${when(u.last)}` : ''}</small>
    ${tpd}
    ${L ? bar(L.reqLeft, L.reqLimit, t('Anfragen pro Tag', 'Requests per day'), L.reqReset) + bar(L.tokLeft, L.tokLimit, t('Tokens pro Minute', 'Tokens per minute'), L.tokReset) : ''}
  </div>`;
}
// ── Mitteilungen ─────────────────────────────────────────────────
const chosen = new Map(); // id → E-Mail
function paintChosen() {
  $('#ann-chosen').textContent = chosen.size ? `${t('Ausgewählt', 'Selected')}: ${[...chosen.values()].join(', ')}` : t('Noch niemand ausgewählt.', 'Nobody selected yet.');
}
async function loadPick() {
  try {
    const { users } = await api(`users?q=${encodeURIComponent($('#ann-q').value.trim())}`);
    $('#ann-list').innerHTML = users.map((u) => `<li><label><input type="checkbox" data-pick="${u.id}" data-email="${esc(u.email)}"${chosen.has(u.id) ? ' checked' : ''}> <span>${esc(u.email)}</span></label></li>`).join('') || `<li class="adm-empty">${t('Niemand gefunden.', 'Nobody found.')}</li>`;
  } catch (err) { toast(err.message); }
}
document.querySelectorAll('input[name="ann-target"]').forEach((r) => r.addEventListener('change', () => {
  const some = document.querySelector('input[name="ann-target"]:checked').value === 'users';
  $('#ann-pick').hidden = !some;
  if (some) { loadPick(); paintChosen(); }
}));
let pickTimer;
$('#ann-q').addEventListener('input', () => { clearTimeout(pickTimer); pickTimer = setTimeout(loadPick, 250); });
$('#ann-list').addEventListener('change', (e) => {
  const box = e.target.closest('[data-pick]');
  if (!box) return;
  if (box.checked) chosen.set(Number(box.dataset.pick), box.dataset.email); else chosen.delete(Number(box.dataset.pick));
  paintChosen();
});
$('#ann-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const target = document.querySelector('input[name="ann-target"]:checked').value;
  const title = $('#ann-title').value.trim();
  const body = $('#ann-body').value.trim();
  if (!title || !body) return toast(t('Bitte Titel und Text ausfüllen.', 'Please fill in title and text.'));
  const who = target === 'all' ? t('alle Nutzer', 'all users') : t(`${chosen.size} Personen`, `${chosen.size} people`);
  if (!confirm(t(`Mitteilung an ${who} senden?`, `Send message to ${who}?`))) return;
  const btn = e.currentTarget.querySelector('button[type=submit]');
  btn.disabled = true;
  try {
    const d = await api('announce', { title, body, target, userIds: [...chosen.keys()] });
    toast(t(`Gesendet ✓ – erreicht ${d.reach} Personen, ${d.pushed} Benachrichtigungen`, `Sent ✓ – reaches ${d.reach} people, ${d.pushed} notifications`));
    $('#ann-title').value = ''; $('#ann-body').value = ''; chosen.clear(); paintChosen();
    loadAnnHistory(); load();
  } catch (err) { toast(err.message); } finally { btn.disabled = false; }
});
async function loadAnnHistory() {
  try {
    const { announcements } = await api('announcements');
    $('#ann-history').innerHTML = announcements.map((a) => `<li class="admin"><span class="adm-ev-kind">📢</span><span class="adm-ev-text"><b>${esc(a.title)}</b> – ${esc(a.body.slice(0, 80))}${a.body.length > 80 ? '…' : ''}<br><small>${a.all ? t('an alle', 'to everyone') : t(`an ${a.count}`, `to ${a.count}`)} · ${t(`${a.reads} gelesen`, `${a.reads} read`)}</small></span><time>${when(a.created)}</time></li>`).join('');
  } catch { /* egal */ }
}

// ── Bewertungen ──────────────────────────────────────────────────
const REASON_LABEL = {
  wrong: t('falsch', 'wrong'), misunderstood: t('nicht verstanden', 'misunderstood'), long: t('zu lang', 'too long'), short: t('zu kurz', 'too short'),
  code: t('Code geht nicht', 'code broken'), outdated: t('veraltet', 'outdated'), language: t('falsche Sprache', 'wrong language'), rude: t('unpassend', 'inappropriate'),
};
async function loadFeedback() {
  try {
    const { models, notes = [] } = await api('feedback');
    $('#feedback-notes').innerHTML = notes.length ? notes.map((n) => `<li><p>${esc(n.text)}</p><small>${esc(new Date(n.at).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' }))}</small></li>`).join('')
      : `<li class="adm-empty">${t('Noch keine Nachrichten.', 'No messages yet.')}</li>`;
    $('#feedback').innerHTML = models.length ? models.map((m) => {
      const total = m.up + m.down;
      const pct = total ? Math.round((m.up / total) * 100) : 0;
      const reasons = Object.entries(m.reasons).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => `${esc(REASON_LABEL[k] ?? k)} ${n}×`).join(' · ');
      return `<li><div class="adm-fb-top"><b>${esc(m.name || m.model)}</b><span>👍 ${num(m.up)} · 👎 ${num(m.down)}</span></div>
        <span class="adm-bar adm-fb-bar" title="${pct} % ${t('positiv', 'positive')}"><i style="width:${pct}%"></i></span>
        ${reasons ? `<small>${t('Kritik', 'Criticism')}: ${reasons}</small>` : ''}</li>`;
    }).join('') : `<li class="adm-empty">${t('Noch keine Bewertungen.', 'No ratings yet.')}</li>`;
  } catch (err) { toast(err.message); }
}

// ── Veröffentlichte Webseiten ────────────────────────────────────
async function loadSitesAdmin() {
  try {
    const { sites } = await api('sites');
    $('#sites').innerHTML = sites.length ? sites.map((x) => `
      <li><div class="adm-user-row"><span class="adm-user"><b><a href="/w/${esc(x.id)}" target="_blank" rel="noopener">${esc(x.title || x.id)}</a></b>
        <small>${esc(x.email ?? '–')} · ${when(x.created)} · ${num(x.views)} ${t('Aufrufe', 'views')}</small></span>
        <button class="adm-btn small danger" data-rm-site="${esc(x.id)}">${t('Entfernen', 'Remove')}</button></div></li>`).join('')
      : `<li class="adm-empty">${t('Noch keine.', 'None yet.')}</li>`;
  } catch (err) { toast(err.message); }
}
$('#sites').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-rm-site]');
  if (!btn || !confirm(t('Diese Webseite entfernen?', 'Remove this website?'))) return;
  try { await api('sites/remove', { id: btn.dataset.rmSite }); toast(t('Entfernt.', 'Removed.')); loadSitesAdmin(); } catch (err) { toast(err.message); }
});

// ── Bestenliste ──────────────────────────────────────────────────
$('#reset-board').addEventListener('click', async () => {
  if (!confirm(t('Bestenliste wirklich zurücksetzen? Danach zählen nur neue Stimmen.', 'Really reset the leaderboard? Only new votes will count.'))) return;
  try { boardState((await api('reset-board', {})).boardResetAt); toast(t('Bestenliste zurückgesetzt.', 'Leaderboard reset.')); load(); } catch (err) { toast(err.message); }
});
$('#undo-board').addEventListener('click', async () => {
  try { boardState((await api('reset-board', { undo: true })).boardResetAt); toast(t('Alte Stimmen zählen wieder.', 'Old votes count again.')); load(); } catch (err) { toast(err.message); }
});
// ── API-Keys (ein Bereich für alle Anbieter, verschlüsselt) ─────
const pkName = (p) => (document.documentElement.dataset.lang === 'en' ? p.labelEn : p.label);
const PK_STATE = () => ({ ok: t('frei', 'free'), partly: t('teilweise voll', 'partly full'), full: t('voll', 'full') });
function pkKeyRow(k) {
  const st = PK_STATE();
  const saved = k.source === 'saved';
  return `
    <li class="ck-row">
      <span class="ck-label"><span>${esc(k.label)}</span> <code>${esc(k.masked)}</code>
        <small class="ck-badge">${saved ? t('gespeichert', 'saved') : 'Render'}</small>
        ${saved && !k.enabled ? '' : `<span class="adm-key-state ${k.state}">${st[k.state] ?? ''}${k.until ? ` ${t('bis', 'until')} ${when(k.until)}` : ''}</span>`}
        ${k.useFor && k.useFor !== 'all' ? `<small class="ck-badge">${k.useFor === 'bot' ? t('nur ApeX Bot', 'ApeX Bot only') : t('nur Chat', 'chat only')}</small>` : `<small class="ck-badge">${t('Chat und ApeX Bot', 'chat and ApeX Bot')}</small>`}
        ${k.baseUrl ? `<small class="muted">${esc(k.baseUrl)} · ${esc(k.model || '')}</small>` : ''}
        ${k.readable ? '' : `<small class="ck-bad">${t('nicht lesbar – bitte neu eintragen', 'unreadable – please add again')}</small>`}</span>
      ${saved ? `
      <label class="ck-on"><input type="checkbox" data-pk-on="${k.id}" ${k.enabled ? 'checked' : ''} aria-label="${t('Aktiv', 'On')}"> <span>${k.enabled ? t('aktiv', 'on') : t('aus', 'off')}</span></label>
      <button type="button" class="adm-btn small" data-pk-test="${k.id}">${t('Testen', 'Test')}</button>
      <button type="button" class="adm-btn small danger" data-pk-del="${k.id}">${t('Löschen', 'Delete')}</button>
      <span class="ck-result" data-pk-result="${k.id}"></span>` : `<small class="muted">${t('in Render ändern', 'change in Render')}</small>`}
      ${k.tracked ? keyUsageHtml(k.usage) : ''}
    </li>`;
}
function renderProviderKeys(data) {
  const warn = $('#pk-warn');
  if (warn) warn.hidden = data.encryption === 'env';
  const fb = $('#nvidia-fallback');
  if (fb && data.nvidiaFallback != null) fb.checked = !!data.nvidiaFallback;
  const providers = data.providers ?? [];
  const sel = $('#pk-provider');
  const addable = providers.filter((p) => !p.retired);
  if (sel && sel.options.length !== addable.length) {
    const current = sel.value || 'cursor';
    sel.innerHTML = addable.map((p) => `<option value="${esc(p.id)}">${esc(pkName(p))}${p.adminOnly ? ` (${t('nur Admin', 'admin only')})` : ''}</option>`).join('');
    sel.value = current;
  }
  $('#pk-extra').hidden = sel?.value !== 'custom';
  $('#pk-nvidia').hidden = sel?.value !== 'nvidia';
  // Eingestellte Anbieter nur zeigen, solange noch ein alter Schlüssel da ist (zum Löschen)
  const shown = providers.filter((p) => !p.retired || p.keys.length);
  $('#pk-keys').innerHTML = shown.map((p) => `
    <div class="adm-keys">
      <p class="adm-keys-head"><b>${esc(pkName(p))}</b>
        <small>${p.keys.length ? `${p.keys.length} ${p.keys.length === 1 ? t('Schlüssel', 'key') : t('Schlüssel', 'keys')}` : t('kein Schlüssel', 'no key')}</small>
        ${p.adminOnly ? `<small class="ck-badge">${t('nur Admin', 'admin only')}</small>` : ''}
        ${p.retired ? `<small class="ck-badge ck-bad">${esc(document.documentElement.dataset.lang === 'en' ? p.retiredNoteEn : p.retiredNote)}</small>` : ''}</p>
      ${p.keys.length ? `<ul class="ck-list">${p.keys.map(pkKeyRow).join('')}</ul>` : ''}
    </div>`).join('');
}
async function loadProviderKeys() {
  try { renderProviderKeys(await api('provider-keys')); } catch (err) { toast(err.message); }
}
$('#nvidia-fallback')?.addEventListener('change', async (e) => {
  try { renderProviderKeys(await api('nvidia-fallback', { on: e.target.checked })); } catch (err) { e.target.checked = !e.target.checked; toast(err.message); }
});
$('#pk-provider')?.addEventListener('change', () => {
  $('#pk-extra').hidden = $('#pk-provider').value !== 'custom';
  $('#pk-nvidia').hidden = $('#pk-provider').value !== 'nvidia';
});
$('#pk-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const provider = $('#pk-provider').value;
  const label = $('#pk-label').value.trim();
  const key = $('#pk-value').value.trim();
  const baseUrl = $('#pk-base').value.trim();
  const model = $('#pk-model').value.trim();
  if (!key) return toast(t('Bitte einen Schlüssel einfügen.', 'Please paste a key.'));
  if (provider === 'custom' && (!baseUrl || !model)) return toast(t('Basis-URL und Modellname eintragen.', 'Enter a base URL and a model name.'));
  const btn = e.currentTarget.querySelector('button');
  btn.disabled = true;
  btn.textContent = t('Teste …', 'Testing …');
  try {
    const data = await api('provider-keys', { provider, label, key, baseUrl, model, useFor: $('#pk-usefor')?.value || 'all' });
    renderProviderKeys(data);
    $('#pk-label').value = '';
    $('#pk-value').value = '';
    toast(data.warning || t('Schlüssel funktioniert und ist gespeichert ✓', 'Key works and is saved ✓'));
  } catch (err) { toast(err.message); } finally { btn.disabled = false; btn.textContent = t('Hinzufügen', 'Add'); }
});
$('#pk-keys')?.addEventListener('change', async (e) => {
  const box = e.target.closest('[data-pk-on]');
  if (!box) return;
  try { renderProviderKeys(await api('provider-keys/toggle', { id: Number(box.dataset.pkOn), enabled: box.checked })); }
  catch (err) { toast(err.message); loadProviderKeys(); }
});
$('#pk-keys')?.addEventListener('click', async (e) => {
  const test = e.target.closest('[data-pk-test]');
  const del = e.target.closest('[data-pk-del]');
  if (test) {
    test.disabled = true;
    const old = test.textContent;
    test.textContent = t('Teste …', 'Testing …');
    try {
      const data = await api('provider-keys/test', { id: Number(test.dataset.pkTest) });
      renderProviderKeys(data);
      const again = document.querySelector(`[data-pk-result="${test.dataset.pkTest}"]`);
      if (again) {
        again.textContent = data.ok ? t('OK', 'OK') : (data.message || t('Fehler', 'Error'));
        again.className = `ck-result ${data.ok ? 'ok' : 'bad'}`;
      }
    } catch (err) { toast(err.message); }
    finally {
      const btn = document.querySelector(`[data-pk-test="${test.dataset.pkTest}"]`);
      if (btn) { btn.disabled = false; btn.textContent = old; }
    }
    return;
  }
  if (del) {
    if (!confirm(t('Diesen Schlüssel löschen?', 'Delete this key?'))) return;
    try { renderProviderKeys(await api('provider-keys/remove', { id: Number(del.dataset.pkDel) })); toast(t('Entfernt.', 'Removed.')); }
    catch (err) { toast(err.message); }
  }
});

// ── User APIs: eigene Schlüssel der Nutzer ───────────────────────
const UK_STATE = { ok: ['good', t('funktioniert', 'working')], full: ['warn', t('voll', 'full')], error: ['bad', t('Fehler', 'error')], admin: ['bad', t('vom Admin aus', 'off (admin)')], off: ['', t('vom Nutzer aus', 'off (user)')] };
const revealed = new Map(); // id → ganzer Schlüssel (nur in dieser Seite, bis zum Verbergen)
function renderUserKeys(data) {
  const keys = data.keys ?? [];
  $('#uk-table').innerHTML = keys.length ? `<thead><tr>
      <th>${t('Nutzer', 'User')}</th><th>${t('Anbieter', 'Provider')}</th><th>Key</th><th>${t('Status', 'Status')}</th>
      <th>${t('Letzter Fehler', 'Last error')}</th><th>${t('Sichtbarkeit', 'Visibility')}</th><th>${t('Nutzung', 'Usage')}</th><th>${t('Erstellt', 'Created')}</th><th></th></tr></thead><tbody>${keys.map((k) => {
    const st = UK_STATE[k.adminDisabled ? 'admin' : !k.userEnabled ? 'off' : k.status] ?? UK_STATE.ok;
    const full = revealed.get(k.id);
    return `<tr>
      <td>${esc(k.user)}</td>
      <td>${esc(k.providerLabel)}${k.baseUrl ? `<br><small class="muted">${esc(k.baseUrl)} · ${esc(k.model || '')}</small>` : ''}</td>
      <td><code>${esc(full ?? k.masked)}</code></td>
      <td><span class="uk-state ${st[0]}">${esc(st[1])}</span></td>
      <td class="uk-err">${esc(k.lastError || '–')}</td>
      <td>${k.visibility === 'public' ? `💙 ${t('Öffentlich', 'Public')}<br><small class="muted">${t('für andere', 'for others')}: ${num(k.poolRequests)} · ${t('heute', 'today')} ${num(k.poolToday)}/${num(k.poolDaily)}</small>` : t('Privat', 'Private')}${k.poolNotice ? `<br><small class="muted">${esc(k.poolNotice)}</small>` : ''}</td>
      <td>${num(k.requests)}${k.lastUsed ? `<br><small class="muted">${when(k.lastUsed)}</small>` : ''}</td>
      <td>${when(k.created)}</td>
      <td><span class="uk-actions">
        <button type="button" class="adm-btn small" data-uk-eye="${k.id}" title="${full ? t('Verbergen', 'Hide') : t('Ganzen Key anzeigen (wird protokolliert)', 'Show full key (logged)')}">${full ? '🙈' : '👁'}</button>
        <button type="button" class="adm-btn small${k.adminDisabled ? '' : ' danger'}" data-uk-off="${k.id}" data-off="${k.adminDisabled ? '' : '1'}">${k.adminDisabled ? t('Erlauben', 'Allow') : t('Deaktivieren', 'Disable')}</button>
      </span></td></tr>`;
  }).join('')}</tbody>` : `<tbody><tr><td class="muted">${t('Noch keine Nutzer-Keys.', 'No user keys yet.')}</td></tr></tbody>`;
  const log = data.reveals ?? [];
  $('#uk-log').innerHTML = log.length ? log.map((r) => `<li>${when(r.at)} · <b>${esc(r.admin)}</b> ${t('hat den Key', 'viewed the key')} ${esc(r.provider)} ${esc(r.masked)} ${t('von', 'of')} ${esc(r.user || '?')} ${t('angesehen', '')}</li>`).join('')
    : `<li>${t('Noch keine Einsicht.', 'No views yet.')}</li>`;
}
async function loadUserKeys() {
  try { renderUserKeys(await api('user-keys')); } catch (err) { toast(err.message); }
}
$('#uk-reload')?.addEventListener('click', loadUserKeys);
$('#uk-table')?.addEventListener('click', async (e) => {
  const eye = e.target.closest('[data-uk-eye]');
  const off = e.target.closest('[data-uk-off]');
  try {
    if (eye) {
      const id = Number(eye.dataset.ukEye);
      if (revealed.has(id)) { revealed.delete(id); return loadUserKeys(); }
      if (!confirm(t('Ganzen Key anzeigen? Das wird mit deinem Namen und der Uhrzeit protokolliert.', 'Show the full key? This is logged with your name and the time.'))) return;
      const out = await api('user-keys/reveal', { id });
      revealed.set(id, out.key);
      await loadUserKeys();
    } else if (off) {
      const disable = !!off.dataset.off;
      if (disable && !confirm(t('Diesen Nutzer-Key deaktivieren? Der Nutzer kann ihn dann nicht mehr einschalten.', 'Disable this user key? The user can no longer turn it on.'))) return;
      renderUserKeys(await api('user-keys/disable', { id: Number(off.dataset.ukOff), disabled: disable }));
      toast(disable ? t('Deaktiviert.', 'Disabled.') : t('Wieder erlaubt.', 'Allowed again.'));
    }
  } catch (err) { toast(err.message); }
});

$('#refresh').addEventListener('click', () => { load(); loadUsers(); if (role === 'admin') { loadProviderKeys(); loadUserKeys(); } });

translateDom();
// Erst die Rolle kennen (Admin oder Mod), dann den Rest laden
load().then(() => {
  loadUsers();
  loadSitesAdmin();
  loadFeedback();
  if (role === 'admin') { loadLimits(); loadProviderKeys(); loadUserKeys(); }
});
