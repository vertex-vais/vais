// ApeX Bot 0.4 – weitere Seiten: Nutzung, Persönlichkeit, Standardwerte, Gedächtnis, Websites, Berechtigungen,
// Protokoll, Speicher, Fernsteuerung, Importieren, Übertragung. Nutzt die Bausteine aus app.js (row, sec, sel, sw …).
/* global $, esc, T, api, toast, PANES, AFTER, SEARCH_WORDS, sec, row, sel, sw, ICONS, bots, lang, face, COLORS, modelCatalog, loadCredits, cleanErr, full, renderFull, loadBots, botById */
/* global renderUsage: writable */
'use strict';
(() => {
  const L = [
    ['uAllBots', 'Alle Bots', 'All bots'], ['uCost', 'Kosten', 'Cost'], ['uTokens', 'Tokens', 'Tokens'], ['uDays', (n) => `${n} Tage`, (n) => `${n} days`], ['refresh', 'Aktualisieren', 'Refresh'],
    ['uShare', (p, n) => `${p} % der bekannten Kosten · ${n} Tokens`, (p, n) => `${p}% of known cost · ${n} tokens`], ['uTotals', 'Gesamtwerte', 'Totals'],
    ['uNoCache', 'Tokens ohne Cache-Lesevorgänge', 'Tokens without cache reads'], ['uWithCache', 'Verarbeitete Tokens mit Cache-Lesevorgängen', 'Processed tokens incl. cache reads'],
    ['uCacheIn', 'Eingabe aus dem Cache', 'Input from cache'], ['uNoCacheIn', 'Eingabe ohne Cache', 'Input without cache'], ['uCacheWrite', 'Cache-Erstellung', 'Cache creation'], ['uOut', 'Ausgabe', 'Output'],
    ['uUserMsgs', 'Nutzernachrichten', 'User messages'], ['uAsstMsgs', 'Abgeschlossene Assistentennachrichten', 'Completed assistant messages'], ['uBreakdown', 'Aufschlüsselung', 'Breakdown'],
    ['uModel', 'Modell', 'Model'], ['uBot', 'Bot', 'Bot'], ['uDay', 'Tag', 'Day'], ['uSkill', 'Fähigkeit', 'Skill'], ['uShareCol', 'Anteil', 'Share'], ['uSince', (d, t) => `Erfasst seit ${d} · Aktualisiert ${t}`, (d, t) => `Tracked since ${d} · Updated ${t}`],
    ['uNone', 'Noch keine Nutzung in diesem Zeitraum.', 'No usage in this period yet.'], ['uNoSkills', 'Fähigkeiten werden noch nicht einzeln erfasst.', 'Skills are not tracked separately yet.'], ['ownKey', 'Eigener Schlüssel', 'Own key'],
    ['replyStyle', 'Antwortstil', 'Reply style'], ['replyStyleSub', 'Natürlich: kurze Zwischenstände, während der Bot arbeitet. Klassisch: eine Antwort, wenn er fertig ist.', 'Natural: short updates while the bot works. Classic: one answer when it is done.'],
    ['natural', 'Natürlich', 'Natural'], ['classic', 'Klassisch', 'Classic'], ['personaText', 'Grundhaltung aller Bots', 'Base personality of all bots'],
    ['threadsTz', 'Threads und Zeitzone', 'Threads and time zone'], ['tz', 'Zeitzone', 'Time zone'], ['tzSub', 'Für Routinen und Zeitangaben der Bots.', 'For routines and times the bots use.'], ['auto', 'Automatisch', 'Automatic'],
    ['threadsMax', 'Threads gleichzeitig', 'Threads at once'], ['threadsMaxSub', 'Wie viele Aufgaben dieser Server parallel bearbeitet.', 'How many tasks this server works on in parallel.'],
    ['threadsPerBot', 'Parallele Threads pro Bot', 'Parallel threads per bot'], ['standardN', (n) => `Standard (${n})`, (n) => `Default (${n})`],
    ['botsMax', 'Bots auf diesem Server', 'Bots on this server'], ['botsNow', (n) => `Dieser Server hat jetzt ${n} Bots.`, (n) => `This server has ${n} bots now.`],
    ['creditsMay', 'Bots dürfen Credits verwenden', 'Bots may use credits'], ['creditsMaySub', 'Für Bilder und Videos. Chatten kostet nie Credits.', 'For images and videos. Chatting never costs credits.'],
    ['askAbove', 'Fragen bei mehr als', 'Ask above'], ['askAboveSub', 'Credits pro Erstellung – darüber fragt der Bot immer.', 'credits per generation – above this the bot always asks.'],
    ['askNeeded', 'Fragen, wenn Credits nötig sind', 'Ask when credits are needed'], ['defaults', 'Standardwerte', 'Defaults'], ['defaultsSub', 'Bots folgen diesen Standardwerten, außer du änderst sie für einen Bot.', 'Bots follow these defaults unless you change them for a bot.'],
    ['defModel', 'Modell', 'Model'], ['defFallbacks', 'Ersatzmodelle', 'Fallback models'], ['noneSel', 'Keine', 'None'], ['defAccess', 'Zugriff', 'Access'],
    ['accFull', 'Voller Zugriff', 'Full access'], ['accAsk', 'Erst fragen', 'Ask first'], ['accRead', 'Nur lesen', 'Read only'], ['accNone', 'Kein PC-Zugriff', 'No PC access'],
    ['memories', 'Erinnerungen', 'Memories'], ['memPerBot', 'Erinnerungen pro Bot', 'Memories per bot'], ['memPerBotSub', 'Ältere bleiben, neue kommen nicht mehr dazu, wenn das Limit erreicht ist.', 'When the limit is reached, no new ones are added.'],
    ['memCheck', 'Erinnerungsprüfung', 'Memory check'], ['memCheckSub', 'Der Bot liest den Verlauf im Hintergrund und merkt sich wichtige Fakten.', 'The bot reads the history in the background and keeps important facts.'], ['everyN', (n) => `Alle ${n} Runden`, (n) => `Every ${n} turns`],
    ['learning', 'Lernen', 'Learning'], ['learnSkills', 'Fähigkeiten lernen', 'Learn skills'], ['learnSkillsSub', 'Wiederkehrende Abläufe als Fähigkeit speichern.', 'Save recurring workflows as a skill.'], ['ask', 'Fragen', 'Ask'],
    ['learnBrowse', 'Aus meinem Browsen lernen', 'Learn from my browsing'], ['learnBrowseSub', 'Wenn du den Browser eines Bots bedienst, merkt er sich den Aufbau der Seiten. Getippter Text wird nie gespeichert.', 'When you drive a bot’s browser it remembers how sites are built. Typed text is never stored.'],
    ['savedMemories', 'Gespeicherte Erinnerungen', 'Saved memories'],
    ['pubSites', 'Veröffentlichte Websites', 'Published websites'], ['nOfSites', (n, m) => `${n} von ${m} Website`, (n, m) => `${n} of ${m} website`],
    ['sitesSub', 'Websites laufen 30 Tage nach dem Veröffentlichen ab. Bitte einen Bot, eine Seite zu veröffentlichen oder zu aktualisieren.', 'Websites expire 30 days after publishing. Ask a bot to publish or update a page.'],
    ['noSites', 'Noch keine Website veröffentlicht.', 'No website published yet.'], ['expires', 'Läuft ab', 'Expires'], ['confirmDelSite', 'Diese Website offline nehmen?', 'Take this website offline?'],
    ['everyone', 'Alle', 'Everyone'], ['allMembers', 'Alle Mitglieder', 'All members'], ['roles', 'Rollen', 'Roles'], ['createRole', 'Rolle erstellen', 'Create role'], ['roleName', 'Name der Rolle', 'Role name'],
    ['pChat', 'Mit Bots chatten', 'Chat with bots'], ['pBots', 'Bots erstellen und bearbeiten', 'Create and edit bots'], ['pRoutines', 'Routinen verwalten', 'Manage routines'], ['pPc', 'PC-Steuerung nutzen', 'Use PC control'],
    ['pSettings', 'Servereinstellungen ändern', 'Change server settings'], ['pMembers', 'Mitglieder verwalten', 'Manage members'], ['pCredits', 'Credits verwenden', 'Use credits'], ['confirmDelRole', 'Rolle löschen?', 'Delete role?'],
    ['changes', 'Änderungen', 'Changes'], ['allChanges', 'Alle Änderungen', 'All changes'], ['noChanges', 'Noch keine Änderungen.', 'No changes yet.'], ['fSettings', 'Einstellungen', 'Settings'], ['fRoles', 'Rollen', 'Roles'], ['fSites', 'Websites', 'Websites'], ['fImport', 'Import/Export', 'Import/export'],
    ['apexHere', 'ApeX Bot auf diesem Computer', 'ApeX Bot on this computer'], ['measuredFree', (t, f) => `Gemessen ${t} · ${f} auf diesem Datenträger frei`, (t, f) => `Measured ${t} · ${f} free on this disk`], ['remeasure', 'Erneut messen', 'Measure again'],
    ['stWork', 'Arbeitsbereiche', 'Workspaces'], ['stChats', 'Chatverlauf', 'Chat history'], ['stRuntimes', 'Anbieter-Laufzeiten', 'Provider runtimes'], ['stApp', 'App-Daten', 'App data'],
    ['nFilesChats', (f, c) => `${f} Dateien · ${c} Chats`, (f, c) => `${f} files · ${c} chats`], ['biggestChats', 'Größte Chats', 'Largest chats'], ['nMsgs', (n) => `${n} Nachrichten`, (n) => `${n} messages`],
    ['freeUp', 'Speicher freigeben', 'Free up space'], ['logsRow', 'Protokolle', 'Logs'], ['logsSub', 'Diagnoseprotokolle und Absturzberichte dieser App.', 'Diagnostic logs and crash reports of this app.'], ['clear', 'Leeren', 'Clear'], ['confirmClearLogs', 'Protokolle dieser App löschen?', 'Delete this app’s logs?'],
    ['remoteHost', 'ApeX Remote-Host', 'ApeX remote host'], ['hostSoon', 'Remote-Sitzungen kommen bald', 'Remote sessions coming soon'], ['unattended', (n) => `Unbeaufsichtigt: nicht verfügbar · Aktive Sitzungen: ${n}/4`, (n) => `Unattended: not available · Active sessions: ${n}/4`],
    ['remoteNoPw', 'Es gibt kein separates Passwort. Wer zugreifen darf, bestimmst du hier – angemeldet mit seinem ApeX-Konto.', 'There is no separate password. You decide here who may connect – signed in with their ApeX account.'],
    ['remoteWho', 'Wer diesen Computer steuern darf', 'Who may control this computer'], ['onlyAdmins', 'Nur Admins', 'Admins only'], ['onlyMe', 'Nur ich', 'Only me'], ['nobody', 'Niemand', 'Nobody'],
    ['remoteAsk', 'Auf diesem Computer fragen', 'Ask on this computer'], ['remoteAskSub', 'Jede Sitzung wartet, bis du sie hier erlaubst. Nach 30 Sekunden ohne Antwort wird abgelehnt.', 'Each session waits until you allow it here. Without an answer it is declined after 30 seconds.'],
    ['whereBots', 'Wo sind deine Bots gerade?', 'Where are your bots right now?'], ['whereBotsSub', 'ApeX Bot kopiert sie auf diesen Computer. Du siehst jedes Element, bevor sich etwas ändert.', 'ApeX Bot copies them to this computer. You see every item before anything changes.'],
    ['otherApex', 'Anderer ApeX-Computer', 'Another ApeX computer'], ['useTransfer', 'Nutze die Übertragung', 'Use the transfer'], ['zipFile', 'ZIP-Datei', 'ZIP file'], ['zipSub', 'Eine ApeX-Exportdatei', 'An ApeX export file'],
    ['otherTools', 'Andere Bot-Apps', 'Other bot apps'], ['importPreview', 'Das wird übernommen', 'This will be imported'], ['importNow', 'Jetzt importieren', 'Import now'], ['imported', 'Import abgeschlossen.', 'Import finished.'],
    ['nBots', (n) => `${n} Bots`, (n) => `${n} bots`], ['nMem', (n) => `${n} Erinnerungen`, (n) => `${n} memories`], ['nFiles', (n) => `${n} Dateien`, (n) => `${n} files`], ['nRoutinesOff', (n) => `${n} Routinen (kommen ausgeschaltet an)`, (n) => `${n} routines (arrive switched off)`], ['nFolders', (n) => `${n} Ordner/Kanäle`, (n) => `${n} folders/channels`],
    ['moveServer', 'Diesen Server auf einen anderen Computer umziehen', 'Move this server to another computer'], ['step1', 'Vom alten Server exportieren', 'Export from the old server'], ['step2', 'Die .zip-Datei kopieren', 'Copy the .zip file'], ['step3', 'In den neuen Server importieren', 'Import into the new server'],
    ['exportHere', 'Von diesem Server exportieren', 'Export from this server'], ['exportHereSub', 'Bots, Anweisungen, Erinnerungen, Dateien, Tabellen, Routinen, Ordner und Kanäle als .zip.', 'Bots, instructions, memories, files, tables, routines, folders and channels as .zip.'],
    ['importHere', 'In diesen Server importieren', 'Import into this server'], ['importHereSub', 'Eine .zip von einem anderen ApeX-Server einlesen.', 'Read a .zip from another ApeX server.'], ['export', 'Exportieren', 'Export'], ['import', 'Importieren', 'Import'],
    ['noSecrets', 'API-Keys, Anmeldungen, Verbindungen und App-Einstellungen werden nicht übertragen.', 'API keys, sign-ins, connections and app settings are not transferred.'], ['exported', (p) => `Gespeichert: ${p}`, (p) => `Saved: ${p}`], ['now', 'gerade eben', 'just now'],
  ];
  const DE = {}; const EN = {}; for (const [k, d, e] of L) { DE[k] = d; EN[k] = e; }
  window.I18N.extend('de', DE); window.I18N.extend('en', EN);
})();

const nf = (n, d = 0) => Number(n || 0).toLocaleString(lang === 'de' ? 'de-DE' : lang, { minimumFractionDigits: d, maximumFractionDigits: d });
const money = (n) => `${nf(n, 2)} $`;
const bytes = (n) => { n = Number(n || 0); const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; while (n >= 1000 && i < u.length - 1) { n /= 1000; i++; } return `${nf(n, i ? 1 : 0)} ${u[i]}`; };
const botOf = (id) => botById(id) || { name: `Bot ${id}`, id };
const PALETTE = ['#60a5fa', '#a78bfa', '#f472b6', '#34d399', '#fbbf24', '#f87171', '#22d3ee'];
const ring = (pct, label) => `<span class="mini-ring" title="${esc(label)} ${pct} %"><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15" class="bg"/><circle cx="18" cy="18" r="15" class="fg" stroke-dasharray="${(pct / 100) * 94.25} 94.25"/></svg><small>${esc(label)} ${pct}%</small></span>`;

// ── Nutzung ────────────────────────────────────
const U = { bot: 'all', metric: 'cost', days: 30, by: 'bot', data: null, sys: { cpu: 0, ram: 0 } };
async function loadUsageStats() {
  try { U.data = await api('GET', `/api/desktop/usage/stats?days=${U.days}&bot=${U.bot}`); } catch { U.data = null; }
  renderUsage();
}
renderUsage = function renderUsageFull() {
  const el = $('view-usage'); if (!el) return;
  if (!U.data && !renderUsage.loading) { renderUsage.loading = true; loadUsageStats().finally(() => { renderUsage.loading = false; }); }
  const d = U.data; const tot = d?.totals || {};
  const totalCost = tot.cost || 0; const totalTok = (tot.input || 0) + (tot.output || 0);
  const labelRows = (d?.byLabel || []).sort((a, b) => (b.input + b.output) - (a.input + a.output)).map((r, i) => {
    const tk = r.input + r.output; const share = totalCost ? (r.cost / totalCost) * 100 : 0;
    return `<div class="u-prov"><i style="background:${PALETTE[i % PALETTE.length]}"></i><b>${esc(r.key === 'Eigener Schlüssel' ? T('ownKey') : r.key)}</b><span class="u-cost">${esc(money(r.cost))}</span><small>${esc(T('uShare', nf(share, 1), nf(tk)))}</small></div>`;
  }).join('');
  // Diagramm: Balken pro Tag, gestapelt nach Label
  const days = []; for (let i = U.days - 1; i >= 0; i--) days.push(new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10));
  const byDay = new Map((d?.byDay || []).map((r) => [r.key, r]));
  const val = (r) => (!r ? 0 : U.metric === 'cost' ? r.cost : r.input + r.output);
  const max = Math.max(1e-9, ...days.map((x) => val(byDay.get(x))));
  const chart = `<div class="u-chart">${days.map((x) => { const v = val(byDay.get(x)); return `<span title="${esc(x)} · ${esc(U.metric === 'cost' ? money(v) : nf(v))}"><i style="height:${Math.max(v ? 3 : 0, Math.round((v / max) * 100))}%"></i></span>`; }).join('')}</div>`;
  const cells = [['uNoCache', (tot.input || 0) - (tot.cacheRead || 0) + (tot.output || 0)], ['uWithCache', totalTok], ['uCacheIn', tot.cacheRead], ['uNoCacheIn', (tot.input || 0) - (tot.cacheRead || 0)], ['uCacheWrite', tot.cacheWrite], ['uOut', tot.output], ['uUserMsgs', tot.userMsgs], ['uAsstMsgs', tot.asstMsgs]]
    .map(([k, v]) => `<div class="u-cell"><small>${esc(T(k))}</small><b>${esc(nf(v))}</b></div>`).join('');
  const groups = U.by === 'model' ? (d?.byLabel || []).map((r) => ({ name: r.key === 'Eigener Schlüssel' ? T('ownKey') : r.key, ...r }))
    : U.by === 'bot' ? (d?.byBot || []).map((r) => ({ name: botOf(r.key).name, face: botOf(r.key), ...r }))
      : U.by === 'day' ? (d?.byDay || []).slice().reverse().map((r) => ({ name: new Date(r.key).toLocaleDateString(lang, { day: 'numeric', month: 'short' }), ...r })) : [];
  const gTok = groups.reduce((n, g) => n + g.input + g.output, 0) || 1;
  const table = U.by === 'skill' ? `<p class="muted">${esc(T('uNoSkills'))}</p>` : groups.length ? `<table class="u-table"><thead><tr><th>${esc(T({ model: 'uModel', bot: 'uBot', day: 'uDay' }[U.by]))}</th><th>${esc(T('uCost'))}</th><th>${esc(T('uShareCol'))}</th><th>${esc(T('uTokens'))}</th></tr></thead><tbody>${groups.map((g) => `<tr><td>${g.face ? face(g.face, 18) : ''}<span>${esc(g.name)}</span></td><td>${esc(money(g.cost))}</td><td>${esc(nf(((g.input + g.output) / gTok) * 100, 1))} %</td><td>${esc(nf(g.input + g.output))}</td></tr>`).join('')}</tbody></table>` : `<p class="muted">${esc(T('uNone'))}</p>`;
  const since = d?.trackedSince ? new Date(d.trackedSince).toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' }) : '–';
  el.innerHTML = `<div class="u-head"><h1>${esc(T('usage'))}</h1><div class="u-tools">${ring(U.sys.cpu, 'CPU')}${ring(U.sys.ram, 'RAM')}
    ${sel('id="u-bot"', [['all', T('uAllBots')], ...bots.map((b) => [String(b.id), b.name])], U.bot)}
    ${sel('id="u-metric"', [['cost', T('uCost')], ['tokens', T('uTokens')]], U.metric)}
    ${sel('id="u-days"', [7, 30, 90].map((n) => [String(n), T('uDays', n)]), String(U.days))}
    <button type="button" class="icon-btn" id="u-refresh" title="${esc(T('refresh'))}">${ICONS.refresh || '↻'}</button></div></div>
    <div class="u-provs">${labelRows || `<p class="muted">${esc(T('uNone'))}</p>`}</div>${chart}
    <h3>${esc(T('uTotals'))}</h3><div class="u-grid">${cells}</div>
    <div class="u-bd-h"><h3>${esc(T('uBreakdown'))}</h3><div class="seg">${['model', 'bot', 'day', 'skill'].map((k) => `<button type="button" data-uby="${k}" class="${U.by === k ? 'on' : ''}">${esc(T({ model: 'uModel', bot: 'uBot', day: 'uDay', skill: 'uSkill' }[k]))}</button>`).join('')}</div></div>${table}
    <p class="muted small u-foot">${esc(T('uSince', since, d ? new Date(d.now).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' }) : '–'))}</p>`;
  $('u-bot').onchange = (e) => { U.bot = e.target.value; loadUsageStats(); };
  $('u-metric').onchange = (e) => { U.metric = e.target.value; renderUsage(); };
  $('u-days').onchange = (e) => { U.days = Number(e.target.value); loadUsageStats(); };
  $('u-refresh').onclick = () => loadUsageStats();
  el.querySelectorAll('[data-uby]').forEach((b) => { b.onclick = () => { U.by = b.dataset.uby; renderUsage(); }; });
};
setInterval(async () => {
  if ($('view-usage')?.hidden) return;
  try { U.sys = await window.apex.sysStats(); } catch { return; }
  const rs = $('view-usage').querySelectorAll('.mini-ring');
  if (rs.length === 2) { rs[0].outerHTML = ring(U.sys.cpu, 'CPU'); $('view-usage').querySelectorAll('.mini-ring')[1].outerHTML = ring(U.sys.ram, 'RAM'); }
}, 2000);

// ── Server-Einstellungen: gemeinsame Werte ──────
let SP = null;
async function loadSP() { const r = await api('GET', '/api/desktop/server-prefs'); SP = r.prefs; SP._bots = r.bots; return SP; }
async function saveSP(patch) { const r = await api('PATCH', '/api/desktop/server-prefs', patch); SP = { ...r.prefs, _bots: SP?._bots }; toast(T('saved')); }
const spSel = (k, opts) => sel(`data-sp="${k}"`, opts, String(SP[k]));
const spSw = (k) => sw(`data-sp="${k}"`, !!SP[k]);
$('full').addEventListener('change', (e) => {
  const x = e.target.closest('[data-sp]'); if (!x) return;
  const k = x.dataset.sp; let v = x.type === 'checkbox' ? x.checked : x.value;
  if (x.type === 'number' || /^\d+$/.test(String(v))) v = Number(v);
  if (k === 'defaultFallbacks') v = [...document.querySelectorAll('[data-fb]:checked')].map((c) => c.value);
  saveSP({ [k]: v });
});

PANES.server.persona = () => `<h1>${esc(T('sPersona'))}</h1><div data-after="persona2"></div>`;
AFTER.persona2 = async (el) => {
  await loadSP();
  const p = (await api('GET', '/api/desktop/bots/0/prefs').catch(() => ({ prefs: {} }))).prefs;
  el.innerHTML = sec('Bots', row(T('replyStyle'), T('replyStyleSub'), spSel('replyStyle', [['natural', T('natural')], ['classic', T('classic')]])))
    + `<section class="s-sec"><div class="s-sec-h"><h3>${esc(T('personaText'))}</h3></div><textarea id="persona-text" rows="7" maxlength="4000" placeholder="${esc(T('personaPh'))}">${esc(p.instructions || '')}</textarea><div class="row"><button type="button" class="btn small" id="persona-save">${esc(T('save'))}</button></div></section>`;
  $('persona-save').onclick = async () => { await api('PATCH', '/api/desktop/bots/0/prefs', { instructions: $('persona-text').value }); toast(T('saved')); };
};

PANES.server.botdefaults = () => `<h1>${esc(T('sBotDefaults'))}</h1><div data-after="botdefaults2"></div>`;
AFTER.botdefaults2 = async (el) => {
  await loadSP();
  const [c, s, cat] = await Promise.all([api('GET', '/api/desktop/credits').catch(() => ({})), api('GET', '/api/desktop/server-settings').catch(() => ({})), modelCatalog()]);
  const tzName = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones = (Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [tzName]).map((z) => [z, z]);
  el.innerHTML = sec(T('threadsTz'), row(T('tz'), T('tzSub'), spSel('timezone', [['auto', `${T('auto')} (${tzName})`], ...zones]))
      + row(T('threadsMax'), T('threadsMaxSub'), spSel('threadsMax', [['auto', T('auto')], ...[1, 2, 3, 4, 6, 8].map((n) => [String(n), String(n)])]))
      + row(T('threadsPerBot'), '', spSel('threadsPerBot', [1, 2, 3, 4, 6, 8].map((n) => [String(n), n === 4 ? T('standardN', 4) : String(n)])))
      + row(T('botsMax'), T('botsNow', SP._bots), spSel('botsMax', [5, 10, 20, 30].map((n) => [String(n), n === 30 ? T('standardN', 30) : String(n)]))))
    + sec('Credits', row(T('creditsMay'), T('creditsMaySub'), sw('id="bd-cmay"', !!c.botsMayUse))
      + row(T('askAbove'), T('askAboveSub'), `<input type="number" min="0" max="100000" class="num" data-sp="creditsAskAbove" value="${esc(SP.creditsAskAbove)}">`)
      + row(T('askNeeded'), '', sw('id="bd-cask"', !!c.askFirst)))
    + sec(T('defaults'), `<p class="muted small s-pad">${esc(T('defaultsSub'))}</p>`
      + row(T('defModel'), '', sel('id="def-model"', cat.flat.map((m) => [m.id, m.label]), s.defaultModel || 'apex'))
      + `<div class="s-row col"><div class="s-txt"><b>${esc(T('defFallbacks'))}</b></div><div class="fb-list">${cat.flat.slice(0, 24).map((m) => `<label class="chk"><input type="checkbox" data-fb value="${esc(m.id)}" ${SP.defaultFallbacks.includes(m.id) ? 'checked' : ''} data-sp="defaultFallbacks"> ${esc(m.label)}</label>`).join('')}</div></div>`
      + row(T('defAccess'), '', spSel('defaultAccess', [['full', T('accFull')], ['ask', T('accAsk')], ['read', T('accRead')], ['none', T('accNone')]])));
  $('bd-cmay').onchange = (e) => api('PATCH', '/api/desktop/credits', { botsMayUse: e.target.checked }).then(() => { toast(T('saved')); loadCredits(); });
  $('bd-cask').onchange = (e) => api('PATCH', '/api/desktop/credits', { askFirst: e.target.checked }).then(() => { toast(T('saved')); loadCredits(); });
  $('def-model').onchange = async (e) => { await api('PATCH', '/api/desktop/server-settings', { defaultModel: e.target.value }); toast(T('saved')); };
};

PANES.server.memory = () => `<h1>${esc(T('sMemory'))}</h1><div data-after="memory2"></div>`;
AFTER.memory2 = async (el) => {
  await loadSP();
  const rows = [];
  for (const b of bots) { const m = (await api('GET', `/api/desktop/bots/${b.id}/memories`).catch(() => ({ memories: [] }))).memories || []; for (const x of m) rows.push({ ...x, bot: b }); }
  el.innerHTML = sec(T('memories'), row(T('memPerBot'), T('memPerBotSub'), spSel('memPerBot', [32, 64, 128, 256, 512].map((n) => [String(n), String(n)])))
      + row(T('memCheck'), T('memCheckSub'), spSel('memCheckEvery', [['0', T('off')], ...[5, 10, 20, 50].map((n) => [String(n), T('everyN', n)])])))
    + sec(T('learning'), row(T('learnSkills'), T('learnSkillsSub'), spSel('learnSkills', [['auto', T('auto')], ['ask', T('ask')], ['off', T('off')]]))
      + row(T('learnBrowse'), T('learnBrowseSub'), spSw('learnBrowse')))
    + sec(`${T('savedMemories')} · ${rows.length}`, rows.length ? rows.map((m) => row(m.text, m.bot.name, `<button type="button" class="icon-btn" data-mem-del="${m.bot.id}:${m.id}">${ICONS.trash}</button>`)).join('') : `<p class="muted s-pad">${esc(T('noMemories'))}</p>`);
};

PANES.server.websites = () => `<h1>${esc(T('sWebsites'))}</h1><div data-after="sites"></div>`;
AFTER.sites = async (el) => {
  const r = await api('GET', '/api/desktop/sites');
  el.innerHTML = `<div class="s-sec-h"><h3>${esc(T('pubSites'))}</h3><small class="muted">${esc(T('nOfSites', r.sites.length, r.limit))}</small></div><p class="muted">${esc(T('sitesSub'))}</p>`
    + (r.sites.length ? `<div class="s-card">${r.sites.map((s) => row(s.title, `${s.url} · ${T('expires')}: ${new Date(s.expires).toLocaleDateString(lang)}`, `<button type="button" class="btn ghost small" data-open-url="${esc(s.url)}">${esc(T('open'))}</button><button type="button" class="icon-btn" data-site-del="${s.id}">${ICONS.trash}</button>`)).join('')}</div>`
      : `<div class="empty-state">${ICONS.link || ''}<p>${esc(T('noSites'))}</p></div>`);
  el.querySelectorAll('[data-open-url]').forEach((b) => { b.onclick = () => window.apex.openUrl(b.dataset.openUrl); });
  el.querySelectorAll('[data-site-del]').forEach((b) => { b.onclick = async () => { if (!confirm(T('confirmDelSite'))) return; await api('DELETE', `/api/desktop/sites/${b.dataset.siteDel}`); AFTER.sites(el); }; });
};

PANES.server.perms = () => `<h1>${esc(T('sPerms'))}</h1><div data-after="roles"></div>`;
AFTER.roles = async (el) => {
  const r = await api('GET', '/api/desktop/roles');
  const L = { chat: 'pChat', bots: 'pBots', routines: 'pRoutines', pc: 'pPc', settings: 'pSettings', members: 'pMembers', credits: 'pCredits' };
  el.innerHTML = `<div class="s-card"><div class="s-row">${ICONS.users || ''}<div class="s-txt"><b>${esc(T('everyone'))}</b></div><div class="s-ctl"><span class="av-stack">${r.members.map((m) => `<span class="av-square sm">${esc((m.email || '?')[0].toUpperCase())}</span>`).join('')}</span><small class="muted">${esc(T('allMembers'))} ›</small></div></div></div>
    <div class="s-sec-h"><h3>${esc(T('roles'))} – ${r.roles.length}</h3><button type="button" class="blue-btn" id="role-new">＋ ${esc(T('createRole'))}</button></div>
    <form id="role-form" class="s-card s-pad" hidden><input id="role-name" maxlength="40" placeholder="${esc(T('roleName'))}"><div class="role-colors">${COLORS.slice(0, 10).map((c, i) => `<label><input type="radio" name="role-c" value="${c}" ${i === 9 ? 'checked' : ''}><i style="background:${c}"></i></label>`).join('')}</div>
      ${r.perms.map((p) => `<label class="chk"><input type="checkbox" name="role-p" value="${p}" ${p === 'chat' ? 'checked' : ''}> ${esc(T(L[p]))}</label>`).join('')}<div class="row"><button type="submit" class="btn small">${esc(T('save'))}</button></div></form>
    ${r.roles.length ? `<div class="s-card">${r.roles.map((x) => row(x.name, x.perms.map((p) => T(L[p])).join(' · '), `<i class="role-dot" style="background:${esc(x.color)}"></i><button type="button" class="icon-btn" data-role-del="${x.id}">${ICONS.trash}</button>`)).join('')}</div>` : ''}`;
  $('role-new').onclick = () => { $('role-form').hidden = !$('role-form').hidden; $('role-name').focus(); };
  $('role-form').onsubmit = async (e) => { e.preventDefault(); try { await api('POST', '/api/desktop/roles', { name: $('role-name').value, color: el.querySelector('[name="role-c"]:checked')?.value, perms: [...el.querySelectorAll('[name="role-p"]:checked')].map((c) => c.value) }); AFTER.roles(el); } catch (err) { toast(cleanErr(err)); } };
  el.querySelectorAll('[data-role-del]').forEach((b) => { b.onclick = async () => { if (!confirm(T('confirmDelRole'))) return; await api('DELETE', `/api/desktop/roles/${b.dataset.roleDel}`); AFTER.roles(el); }; });
};

const AUDIT_TEXT = (s) => {
  const [kind, a, b] = String(s).split(':');
  if (kind === 'settings') return `${T('fSettings')}: ${a}`;
  if (kind === 'role') return `${T('fRoles')}: ${a === 'create' ? '+' : '−'} ${b || ''}`;
  if (kind === 'site') return `${T('fSites')}: ${a}`;
  if (kind === 'import' || kind === 'export') return `${T('fImport')}: ${kind}`;
  return s;
};
PANES.server.audit = () => `<h1>${esc(T('sAudit'))}</h1><div data-after="audit2"></div>`;
AFTER.audit2 = async (el, kind = '', q = '') => {
  const r = await api('GET', `/api/desktop/audit${kind ? `?kind=${kind}` : ''}`);
  const list = r.entries.map((e) => ({ ...e, label: AUDIT_TEXT(e.text) })).filter((e) => !q || e.label.toLowerCase().includes(q.toLowerCase()));
  el.innerHTML = `<div class="s-sec-h"><h3>${esc(T('changes'))}</h3><div class="row">${sel('id="au-kind"', [['', T('allChanges')], ['settings', T('fSettings')], ['role', T('fRoles')], ['site', T('fSites')], ['import', T('fImport')]], kind)}<label class="search"><input id="au-q" placeholder="${esc(T('kSearch'))}" value="${esc(q)}"></label></div></div>`
    + (list.length ? `<div class="s-card">${list.map((e) => row(e.label, new Date(e.at).toLocaleString(lang), '')).join('')}</div>` : `<div class="empty-state"><p>${esc(T('noChanges'))}</p></div>`);
  $('au-kind').onchange = (e) => AFTER.audit2(el, e.target.value, $('au-q').value);
  $('au-q').onchange = (e) => AFTER.audit2(el, $('au-kind').value, e.target.value);
};

PANES.server.storage = () => `<h1>${esc(T('sStorage'))}</h1><div data-after="storage2"><p class="muted">…</p></div>`;
AFTER.storage2 = async (el) => {
  const [m, s] = await Promise.all([window.apex.storageMeasure(), api('GET', '/api/desktop/storage/details').catch(() => ({ bots: [], chatBytes: 0, media: 0 }))]);
  const parts = [['stWork', s.bots.reduce((n, b) => n + b.bytes - b.chatBytes, 0) + s.media, '#60a5fa'], ['stChats', s.chatBytes, '#a78bfa'], ['stRuntimes', m.runtimes, '#f472b6'], ['stApp', m.appData + m.logs, '#34d399']];
  const total = parts.reduce((n, p) => n + p[1], 0) || 1;
  const maxBot = Math.max(1, ...s.bots.map((b) => b.bytes));
  const chats = s.bots.filter((b) => b.chatBytes).sort((a, b) => b.chatBytes - a.chatBytes).slice(0, 5);
  el.innerHTML = `<div class="st-top"><small class="muted">${esc(T('apexHere'))}</small><div class="st-big">${esc(bytes(total))}</div><small class="muted">${esc(T('measuredFree', T('now'), m.free != null ? bytes(m.free) : '–'))}</small><button type="button" class="btn ghost small" id="st-again">${esc(T('remeasure'))}</button></div>
    <div class="st-bar">${parts.map(([, n, c]) => `<i style="width:${(n / total) * 100}%;background:${c}"></i>`).join('')}</div>
    <div class="st-legend">${parts.map(([k, n, c]) => `<span><i style="background:${c}"></i>${esc(T(k))} <b>${esc(bytes(n))}</b> <small>${esc(nf((n / total) * 100, 1))} %</small></span>`).join('')}</div>
    ${sec('Bots', s.bots.length ? s.bots.map((b) => { const bb = botOf(b.botId); return `<div class="s-row">${face(bb, 22)}<div class="s-txt"><b>${esc(bb.name)}</b><small>${esc(T('nFilesChats', b.files, b.chats))}</small></div><div class="st-mini"><i style="width:${(b.bytes / maxBot) * 100}%"></i></div><div class="s-ctl"><span>${esc(bytes(b.bytes))}</span><small class="muted">${esc(nf((b.bytes / total) * 100, 1))} %</small></div></div>`; }).join('') : `<p class="muted s-pad">–</p>`)}
    ${chats.length ? sec(T('biggestChats'), chats.map((b) => row(botOf(b.botId).name, T('nMsgs', b.messages), bytes(b.chatBytes))).join('')) : ''}
    ${sec(T('freeUp'), row(T('logsRow'), T('logsSub'), `<span class="muted">${esc(bytes(m.logs))}</span><button type="button" class="btn ghost small" id="st-clear">${esc(T('clear'))}</button>`))}`;
  $('st-again').onclick = () => AFTER.storage2(el);
  $('st-clear').onclick = async () => { if (!confirm(T('confirmClearLogs'))) return; await window.apex.storageClearLogs(); AFTER.storage2(el); };
};

PANES.server.remote = () => `<h1>${esc(T('sRemote'))}</h1><div data-after="remote2"></div>`;
AFTER.remote2 = async (el) => {
  await loadSP();
  el.innerHTML = `<div class="s-card s-pad rh-card"><div class="row"><b>${esc(T('remoteHost'))}</b><span class="pill-st">${esc(T('hostSoon'))}</span></div><small class="muted">${esc(T('unattended', 0))}</small><p class="muted small">${esc(T('remoteNoPw'))}</p></div>`
    + sec('', row(T('remoteWho'), '', spSel('remoteWho', [['all', T('allMembers')], ['admins', T('onlyAdmins')], ['me', T('onlyMe')], ['nobody', T('nobody')]]))
      + row(T('remoteAsk'), T('remoteAskSub'), spSw('remoteAsk')))
    + `<div data-after="remote"></div><div class="row"><button type="button" class="blue-btn" id="srv-add2">＋ ${esc(T('addServer'))}</button></div>`;
  el.querySelectorAll('[data-after="remote"]').forEach((x) => AFTER.remote?.(x));
};

const importCard = (title, sub, attr, dis) => `<button type="button" class="imp-card" ${attr} ${dis ? 'disabled' : ''}><div><b>${esc(title)}</b><small>${esc(sub)}</small></div>${dis ? `<span class="pill-st">${esc(T('soonAvail'))}</span>` : ICONS.chev}</button>`;
const previewList = (p) => `<ul class="imp-prev">${[T('nBots', p.bots.length) + (p.bots.length ? `: ${p.bots.slice(0, 8).join(', ')}` : ''), T('nMem', p.memories), T('nFiles', p.files), T('nRoutinesOff', p.routines), T('nFolders', p.folders + p.channels)].map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
async function doImport(box) {
  const r = await window.apex.dataImportPick();
  if (!r.ok) { if (!r.canceled) toast(r.error); return; }
  box.innerHTML = `<div class="s-card s-pad"><b>${esc(T('importPreview'))} · ${esc(r.name)}</b>${previewList(r.preview)}<div class="row"><button type="button" class="btn small" id="imp-go">${esc(T('importNow'))}</button></div></div>`;
  $('imp-go').onclick = async () => { const a = await window.apex.dataImportApply(); if (!a.ok) { toast(a.error); return; } toast(T('imported')); box.innerHTML = ''; loadBots?.(); };
}
PANES.server.import = () => `<h1>${esc(T('sImport'))}</h1><h3>${esc(T('whereBots'))}</h3><p class="muted">${esc(T('whereBotsSub'))}</p><div class="imp-list" data-after="import2"></div><div id="imp-box"></div>`;
AFTER.import2 = (el) => {
  el.innerHTML = importCard(T('otherApex'), T('useTransfer'), 'data-imp="transfer"') + importCard(T('zipFile'), T('zipSub'), 'data-imp="zip"') + importCard('Hermes Agent', T('otherTools'), '', true) + importCard('Grok Bot', T('otherTools'), '', true);
  el.querySelector('[data-imp="transfer"]').onclick = () => { full.cat = 'transfer'; renderFull(); };
  el.querySelector('[data-imp="zip"]').onclick = () => doImport($('imp-box'));
};
PANES.server.transfer = () => `<h1>${esc(T('sTransfer'))}</h1><p class="muted">${esc(T('moveServer'))}</p>
  <ol class="tr-steps"><li><b>1</b>${esc(T('step1'))}</li><li><b>2</b>${esc(T('step2'))}</li><li><b>3</b>${esc(T('step3'))}</li></ol>
  <div class="tr-cards"><div class="s-card s-pad"><b>${esc(T('exportHere'))}</b><p class="muted small">${esc(T('exportHereSub'))}</p><button type="button" class="btn small" id="tr-exp">${esc(T('export'))}</button></div>
  <div class="s-card s-pad"><b>${esc(T('importHere'))}</b><p class="muted small">${esc(T('importHereSub'))}</p><button type="button" class="btn ghost small" id="tr-imp">${esc(T('import'))}</button></div></div>
  <p class="muted small tr-lock">🔒 ${esc(T('noSecrets'))}</p><div id="imp-box" data-after="transfer2"></div>`;
AFTER.transfer2 = (box) => {
  $('tr-exp').onclick = async () => { const r = await window.apex.dataExport(); if (r.ok) toast(T('exported', r.path)); else if (!r.canceled) toast(r.error); };
  $('tr-imp').onclick = () => doImport(box);
};

Object.assign(SEARCH_WORDS, {
  'server:persona': 'antwortstil natürlich klassisch reply style', 'server:botdefaults': 'zeitzone threads credits standard modell zugriff timezone',
  'server:memory': 'erinnerungen lernen fähigkeiten browsen memory', 'server:websites': 'website veröffentlichen publish', 'server:perms': 'rollen rolle role mitglieder',
  'server:audit': 'protokoll änderungen log audit', 'server:storage': 'speicher messen protokolle leeren storage', 'server:remote': 'remotedesktop fernsteuerung steuern remote',
  'server:import': 'importieren zip import', 'server:transfer': 'übertragung umziehen export transfer',
});
