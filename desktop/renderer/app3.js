// ApeX Bot 0.4 – weitere Seiten: Nutzung, Persönlichkeit, Standardwerte, Gedächtnis, Websites, Berechtigungen,
// Protokoll, Speicher, Fernsteuerung, Importieren, Übertragung. Nutzt die Bausteine aus app.js (row, sec, sel, sw …).
/* global $, esc, T, api, toast, PANES, AFTER, SEARCH_WORDS, sec, row, sel, sw, ICONS, bots, lang, face, COLORS, modelCatalog, loadCredits, cleanErr, full, renderFull, loadBots, botById, app */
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
    ['uNone', 'Noch keine Nutzung in diesem Zeitraum.', 'No usage in this period yet.'], ['uNoSkills', 'In diesem Zeitraum wurden noch keine Fähigkeiten genutzt.', 'No skills used in this period yet.'], ['uUses', 'Nutzungen', 'Uses'], ['uEst', 'Kosten eigener Schlüssel sind Schätzungen nach Listenpreisen. ApeX selbst ist kostenlos.', 'Own-key costs are estimates from list prices. ApeX itself is free.'],
    ['cap_chat', 'Chat', 'Chat'], ['cap_screen', 'Bildschirm ansehen', 'Viewing the screen'], ['cap_pc', 'PC steuern', 'Controlling the PC'], ['cap_sites', 'Websites', 'Websites'], ['cap_images', 'Bilder', 'Images'], ['cap_videos', 'Videos', 'Videos'], ['cap_memory', 'Gedächtnis', 'Memory'], ['cap_tables', 'Tabellen', 'Tables'], ['cap_apps', 'Apps', 'Apps'], ['cap_routines', 'Routinen', 'Routines'], ['cap_other', 'Sonstiges', 'Other'], ['ownKey', 'Eigener Schlüssel', 'Own key'],
    ['replyStyle', 'Antwortstil', 'Reply style'], ['replyStyleSub', 'Natürlich: kurze Zwischenstände, während der Bot arbeitet. Klassisch: eine Antwort, wenn er fertig ist.', 'Natural: short updates while the bot works. Classic: one answer when it is done.'],
    ['natural', 'Natürlich', 'Natural'], ['classic', 'Klassisch', 'Classic'], ['personaText', 'Grundhaltung aller Bots', 'Base personality of all bots'],
    ['threadsTz', 'Threads und Zeitzone', 'Threads and time zone'], ['tz', 'Zeitzone', 'Time zone'], ['tzSub', 'Für Routinen und Zeitangaben der Bots.', 'For routines and times the bots use.'], ['auto', 'Automatisch', 'Automatic'],
    ['threadsMax', 'Threads gleichzeitig', 'Threads at once'], ['threadsMaxSub', 'Wie viele Aufgaben dieser Server parallel bearbeitet.', 'How many tasks this server works on in parallel.'],
    ['threadsPerBot', 'Parallele Threads pro Bot', 'Parallel threads per bot'], ['threadsPerBotSub', 'Aufgaben im selben Thread laufen nacheinander; Klicks am PC immer nur von einer Aufgabe zur Zeit.', 'Tasks in the same thread run one after another; clicks on the PC only ever come from one task at a time.'], ['standardN', (n) => `Standard (${n})`, (n) => `Default (${n})`],
    ['botsMax', 'Bots auf diesem Server', 'Bots on this server'], ['botsNow', (n) => `Dieser Server hat jetzt ${n} Bots.`, (n) => `This server has ${n} bots now.`],
    ['creditsMay', 'Bots dürfen Credits verwenden', 'Bots may use credits'], ['creditsMaySub', 'Für Bilder und Videos. Chatten kostet nie Credits.', 'For images and videos. Chatting never costs credits.'],
    ['askAbove', 'Fragen bei mehr als', 'Ask above'], ['askAboveSub', 'Credits pro Erstellung – darüber fragt der Bot immer.', 'credits per generation – above this the bot always asks.'],
    ['askNeeded', 'Fragen, wenn Credits nötig sind', 'Ask when credits are needed'], ['defaults', 'Standardwerte', 'Defaults'], ['defaultsSub', 'Bots folgen diesen Standardwerten, außer du änderst sie für einen Bot.', 'Bots follow these defaults unless you change them for a bot.'],
    ['defModel', 'Modell', 'Model'], ['defFallbacks', 'Ersatzmodelle', 'Fallback models'], ['noneSel', 'Keine', 'None'], ['defAccess', 'Zugriff', 'Access'],
    ['accFull', 'Voller Zugriff', 'Full access'], ['accAsk', 'Erst fragen', 'Ask first'], ['accRead', 'Nur lesen', 'Read only'], ['accNone', 'Kein PC-Zugriff', 'No PC access'],
    ['memories', 'Erinnerungen', 'Memories'], ['memPerBot', 'Erinnerungen pro Bot', 'Memories per bot'], ['memPerBotSub', 'Ältere bleiben, neue kommen nicht mehr dazu, wenn das Limit erreicht ist.', 'When the limit is reached, no new ones are added.'],
    ['memCheck', 'Erinnerungsprüfung', 'Memory check'], ['memCheckSub', 'Der Bot liest den Verlauf im Hintergrund und merkt sich wichtige Fakten.', 'The bot reads the history in the background and keeps important facts.'], ['everyN', (n) => `Alle ${n} Runden`, (n) => `Every ${n} turns`],
    ['learning', 'Lernen', 'Learning'], ['learnSkills', 'Fähigkeiten lernen', 'Learn skills'], ['learnSkillsSub', 'Wiederkehrende Abläufe als Fähigkeit speichern.', 'Save recurring workflows as a skill.'], ['ask', 'Fragen', 'Ask'],
    ['learnBrowse', 'Aus meinem Browsen lernen', 'Learn from my browsing'], ['learnBrowseSub', 'Wenn du deinen PC vom Browser aus fernsteuerst, merkt sich ApeX, welche Seiten und Apps du nutzt (nur die Namen). Getippter Text und Bildschirminhalte werden nie gespeichert.', 'When you control your PC from the browser, ApeX remembers which sites and apps you use (names only). Typed text and screen content are never stored.'],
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
    ['remoteHost', 'ApeX Remote-Host', 'ApeX remote host'], ['hostSoon', 'Remote-Sitzungen kommen bald', 'Remote sessions coming soon'], ['unattended', (n) => `Unbeaufsichtigt: nicht verfügbar · Aktive Sitzungen: ${n}/1`, (n) => `Unattended: not available · Active sessions: ${n}/1`],
    ['mainChat', 'Hauptchat', 'Main chat'], ['newThread', 'Neuer Thread', 'New thread'], ['renameThread', 'Thread umbenennen', 'Rename thread'], ['deleteThread', 'Thread löschen', 'Delete thread'], ['confirmDeleteThread', 'Diesen Thread mit allen Nachrichten löschen?', 'Delete this thread with all messages?'],
    ['nOfMembers', (n, m) => `${n} von ${m} Mitgliedern`, (n, m) => `${n} of ${m} members`], ['invite', 'Einladen', 'Invite'], ['membersFull', 'Alle Plätze belegt', 'All seats taken'], ['memberDefault', 'Mitglied (nur Chat)', 'Member (chat only)'],
    ['since', 'Seit', 'Since'], ['remove', 'Entfernen', 'Remove'], ['openInvites', 'Offene Einladungen', 'Open invites'], ['copyLink', 'Link kopieren', 'Copy link'], ['days7', '7 Tage gültig', 'Valid 7 days'], ['days1', '1 Tag gültig', 'Valid 1 day'],
    ['createInvite', 'Einladung erstellen', 'Create invite'], ['inviteCopied', (c) => `Einladungslink kopiert (Code ${c})`, (c) => `Invite link copied (code ${c})`], ['confirmRemoveMember', 'Dieses Mitglied entfernen?', 'Remove this member?'],
    ['membersHow', 'Mitglieder öffnen den Link oder geben den Code auf der Website unter ApeX Bot → Mitglied werden ein. Was sie dürfen, bestimmt die Rolle (Berechtigungen). Jeder Code gilt einmal.', 'Members open the link or enter the code on the website under ApeX Bot → Join. Their role (permissions) decides what they may do. Each code works once.'],
    ['remoteAllow', 'Fernsteuerung vom Browser erlauben', 'Allow remote control from the browser'], ['remoteAllowSub', 'Aus = niemand kann diesen PC vom Browser aus steuern. Ansehen per Vorschau ist davon getrennt.', 'Off = nobody can control this PC from the browser. Viewing via preview is separate.'],
    ['remoteActive', (b) => `Fernsteuerung aktiv · ${b}`, (b) => `Remote control active · ${b}`], ['remoteEnd', 'Beenden', 'End'], ['remoteOff', 'Aus', 'Off'], ['remoteReady', 'Bereit', 'Ready'],
    ['remoteHow', 'So geht’s: Website → ApeX Bot → Fernsteuerung → PC wählen → „Steuern“. Am PC erscheint eine Rückfrage, der Bildschirmrand leuchtet und die Insel zeigt „Beenden“. Not-Aus: Strg+Umschalt+Esc.', 'How: website → ApeX Bot → Remote control → pick PC → “Control”. The PC asks first, the screen edge glows and the island shows “End”. Emergency stop: Ctrl+Shift+Esc.'],
    ['remoteNoPw', 'Es gibt kein separates Passwort. Wer zugreifen darf, bestimmst du hier – angemeldet mit seinem ApeX-Konto.', 'There is no separate password. You decide here who may connect – signed in with their ApeX account.'],
    ['remoteWho', 'Wer diesen Computer steuern darf', 'Who may control this computer'], ['onlyAdmins', 'Nur Admins', 'Admins only'], ['onlyMe', 'Nur ich', 'Only me'], ['nobody', 'Niemand', 'Nobody'],
    ['remoteAsk', 'Auf diesem Computer fragen', 'Ask on this computer'], ['remoteAskSub', 'Jede Sitzung wartet, bis du sie hier erlaubst. Ohne Antwort wird nach gut einer Minute abgelehnt. Mitglieder werden immer gefragt.', 'Each session waits until you allow it here. Without an answer it is declined after about a minute. Members are always asked.'],
    ['whereBots', 'Wo sind deine Bots gerade?', 'Where are your bots right now?'], ['whereBotsSub', 'ApeX Bot kopiert sie auf diesen Computer. Du siehst jedes Element, bevor sich etwas ändert.', 'ApeX Bot copies them to this computer. You see every item before anything changes.'],
    ['otherApex', 'Anderer ApeX-Computer', 'Another ApeX computer'], ['useTransfer', 'Nutze die Übertragung', 'Use the transfer'], ['zipFile', 'ZIP-Datei', 'ZIP file'], ['zipSub', 'Eine ApeX-Exportdatei', 'An ApeX export file'],
    ['otherTools', 'Andere Bot-Apps', 'Other bot apps'], ['importPreview', 'Das wird übernommen', 'This will be imported'], ['importNow', 'Jetzt importieren', 'Import now'], ['imported', 'Import abgeschlossen.', 'Import finished.'],
    ['nBots', (n) => `${n} Bots`, (n) => `${n} bots`], ['nMem', (n) => `${n} Erinnerungen`, (n) => `${n} memories`], ['nFiles', (n) => `${n} Dateien`, (n) => `${n} files`], ['nRoutinesOff', (n) => `${n} Routinen (kommen ausgeschaltet an)`, (n) => `${n} routines (arrive switched off)`], ['nFolders', (n) => `${n} Ordner/Kanäle`, (n) => `${n} folders/channels`],
    ['moveServer', 'Diesen Server auf einen anderen Computer umziehen', 'Move this server to another computer'], ['step1', 'Vom alten Server exportieren', 'Export from the old server'], ['step2', 'Die .zip-Datei kopieren', 'Copy the .zip file'], ['step3', 'In den neuen Server importieren', 'Import into the new server'],
    ['exportHere', 'Von diesem Server exportieren', 'Export from this server'], ['exportHereSub', 'Bots, Anweisungen, Erinnerungen, Dateien, Tabellen, Routinen, Ordner und Kanäle als .zip.', 'Bots, instructions, memories, files, tables, routines, folders and channels as .zip.'],
    ['importHere', 'In diesen Server importieren', 'Import into this server'], ['importHereSub', 'Eine .zip von einem anderen ApeX-Server einlesen.', 'Read a .zip from another ApeX server.'], ['export', 'Exportieren', 'Export'], ['import', 'Importieren', 'Import'],
    ['noSecrets', 'API-Keys, Anmeldungen, Verbindungen und App-Einstellungen werden nicht übertragen.', 'API keys, sign-ins, connections and app settings are not transferred.'], ['exported', (p) => `Gespeichert: ${p}`, (p) => `Saved: ${p}`], ['now', 'gerade eben', 'just now'],

    ['cancel', 'Abbrechen', 'Cancel'], ['delete', 'Löschen', 'Delete'], ['save', 'Speichern', 'Save'], ['thinking', 'denkt nach …', 'thinking …'],
    ['editChannel', 'Kanal bearbeiten', 'Edit channel'], ['chLead', 'Leitung', 'Lead'], ['chLeadSub', 'Ohne @Name antwortet die Leitung. Mit @Name antwortet der genannte Bot, mit @alle alle.', 'Without @name the lead answers. With @name that bot answers, with @all everyone.'],
    ['confirmDelChannel', 'Kanal löschen? Die Bots und ihre anderen Chats bleiben.', 'Delete channel? The bots and their other chats stay.'],
    ['vaultSub', 'Passwörter, Logins und API-Schlüssel, die deine Bots auf diesem PC eintippen dürfen. Verschlüsselt auf dem Server gespeichert, nie im Klartext angezeigt und nie Teil eines Exports.', 'Passwords, logins and API keys your bots may type on this PC. Stored encrypted on the server, never shown in plain text and never part of an export.'],
    ['vaultEntries', (n, m) => `Einträge – ${n} von ${m}`, (n, m) => `Entries – ${n} of ${m}`], ['vaultAdd', 'Eintrag hinzufügen', 'Add entry'], ['vaultEmpty', 'Noch keine Einträge.', 'No entries yet.'],
    ['vaultName', 'Name (so nennt ihn der Bot)', 'Name (what the bot calls it)'], ['vaultKind', 'Art', 'Type'], ['vk_login', 'Login', 'Login'], ['vk_password', 'Passwort', 'Password'], ['vk_key', 'API-Schlüssel', 'API key'], ['vk_note', 'Geheime Notiz', 'Secret note'],
    ['vaultLogin', 'Benutzername oder E-Mail', 'Username or email'], ['vaultSite', 'Website oder App', 'Website or app'], ['vaultSecret', 'Geheimnis', 'Secret'], ['vaultSecretKeep', 'Leer lassen = unverändert', 'Leave empty = unchanged'],
    ['vaultBots', 'Welche Bots dürfen ihn nutzen?', 'Which bots may use it?'], ['vaultAllBots', 'Alle Bots', 'All bots'], ['vaultAsk', 'Vor jeder Nutzung fragen', 'Ask before every use'], ['vaultAskSub', 'Empfohlen. Der Bot tippt den Wert erst nach deinem OK – du siehst nur den Namen, nie den Wert.', 'Recommended. The bot types the value only after your OK – you only see the name, never the value.'],
    ['vaultUsed', (n, d) => `${n}× genutzt${d ? ` · zuletzt ${d}` : ''}`, (n, d) => `Used ${n}×${d ? ` · last ${d}` : ''}`], ['vaultNever', 'Noch nie genutzt', 'Never used'], ['confirmDelVault', 'Eintrag löschen? Das kann nicht rückgängig gemacht werden.', 'Delete entry? This cannot be undone.'],
    ['vaultInsecure', 'Auf diesem Server ist keine eigene Verschlüsselung eingerichtet – der Tresor ist deshalb gesperrt.', 'No dedicated encryption is set up on this server – the vault is locked.'],
    ['vaultHow', 'So nutzt ein Bot den Tresor: Er kennt nur die Namen. Wenn er sich anmelden muss, bittet er darum, „Name“ einzutippen – der Wert geht direkt an die Tastatur dieses PCs und taucht in keinem Chat und keinem Protokoll auf.', 'How a bot uses the vault: it only knows the names. When it needs to sign in, it asks to type “name” – the value goes straight to this PC’s keyboard and never appears in any chat or log.'],
    ['brSub', 'In welchem Browser deine Bots Websites öffnen – und ob sie dafür ein eigenes ApeX-Profil getrennt von deinen Logins nutzen.', 'Which browser your bots open websites in – and whether they use a separate ApeX profile, apart from your own sign-ins.'],
    ['brFound', 'Gefundene Browser', 'Browsers found'], ['brNone', 'Keine bekannten Browser gefunden – es wird der Standardbrowser genutzt.', 'No known browsers found – the default browser is used.'], ['brDefault', 'Standardbrowser', 'Default browser'],
    ['brUse', 'Browser für Bots', 'Browser for bots'], ['brProfile', 'Profil', 'Profile'], ['brApex', 'Eigenes ApeX-Profil (empfohlen)', 'Separate ApeX profile (recommended)'], ['brOwn', 'Mein normales Profil', 'My normal profile'],
    ['brProfileSub', 'Im ApeX-Profil ist der Bot nur dort angemeldet, wo du dich dort selbst anmeldest. Deine normalen Logins und Verläufe bleiben getrennt.', 'In the ApeX profile the bot is only signed in where you sign in yourself. Your normal sign-ins and history stay separate.'],
    ['brOpen', 'ApeX-Profil öffnen', 'Open ApeX profile'], ['brOpenSub', 'Zum Anmelden bei Seiten, die der Bot nutzen soll.', 'To sign in to sites the bot should use.'], ['brClear', 'Profil leeren', 'Clear profile'], ['confirmBrClear', 'ApeX-Browser-Profil löschen? Alle Anmeldungen darin gehen verloren. Schließe den Browser vorher.', 'Delete the ApeX browser profile? All sign-ins in it are lost. Close the browser first.'],
    ['botBrowser', 'Bot-Browser', 'Bot browser'], ['botBrowserSub', 'Bots dürfen Websites direkt öffnen. Standardmäßig aus.', 'Bots may open websites directly. Off by default.'], ['botBrowserPc', 'Auf diesem PC erlauben', 'Allow on this PC'], ['botBrowserPcSub', 'Zusätzlich zur Server-Einstellung muss es hier am PC eingeschaltet sein. Jeder Aufruf steht im Protokoll und folgt deinen Rückfragen.', 'In addition to the server setting it must be turned on here on the PC. Every call is logged and follows your confirmations.'],
    ['impHermesSub', 'Persönlichkeit, Erinnerungen und Fähigkeiten aus dem .hermes-Ordner', 'Personality, memories and skills from the .hermes folder'], ['impText', 'Text einfügen', 'Paste text'], ['impTextSub', 'Anweisungen und Erinnerungen aus Grok, ChatGPT oder einer anderen App', 'Instructions and memories from Grok, ChatGPT or another app'],
    ['impTextName', 'Name des neuen Bots', 'Name of the new bot'], ['impTextInstr', 'Anweisungen / Persönlichkeit', 'Instructions / personality'], ['impTextMem', 'Erinnerungen (eine pro Zeile)', 'Memories (one per line)'], ['impTextNote', 'Zeilen, die nach Passwörtern oder Schlüsseln aussehen, werden übersprungen.', 'Lines that look like passwords or keys are skipped.'],
    ['impSkills', (n) => `${n} Fähigkeiten`, (n) => `${n} skills`], ['impCheck', 'Vorschau', 'Preview'],
    ['unattendedOn', (n) => `Unbeaufsichtigt: an · Aktive Sitzungen: ${n}/1`, (n) => `Unattended: on · Active sessions: ${n}/1`], ['unattendedOff', (n) => `Unbeaufsichtigt: aus · Aktive Sitzungen: ${n}/1`, (n) => `Unattended: off · Active sessions: ${n}/1`],
    ['unattended2', 'Unbeaufsichtigter Zugriff', 'Unattended access'], ['unattended2Sub', 'Nur für dich selbst: Sitzungen starten ohne Klick hier am PC, wenn „Auf diesem Computer fragen“ aus ist. Mitglieder werden immer gefragt. Die Insel zeigt jede Sitzung, Not-Aus mit Strg+Umschalt+Esc, alles steht im Protokoll.', 'Only for yourself: sessions start without a click here when “Ask on this computer” is off. Members are always asked. The island shows every session, emergency stop with Ctrl+Shift+Esc, everything is logged.'],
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
  const caps = d?.byCap || []; const capTot = Math.max(1, caps.reduce((a, c) => a + c.n, 0));
  const skillTable = caps.length ? `<table class="u-table"><thead><tr><th>${esc(T('uSkill'))}</th><th>${esc(T('uUses'))}</th><th>${esc(T('uShareCol'))}</th></tr></thead><tbody>${caps.map((c) => `<tr><td><span>${esc(T(`cap_${c.key}`))}</span></td><td>${esc(nf(c.n))}</td><td>${esc(nf((c.n / capTot) * 100, 1))} %</td></tr>`).join('')}</tbody></table>` : `<p class="muted">${esc(T('uNoSkills'))}</p>`;
  const table = U.by === 'skill' ? skillTable : groups.length ? `<table class="u-table"><thead><tr><th>${esc(T({ model: 'uModel', bot: 'uBot', day: 'uDay' }[U.by]))}</th><th>${esc(T('uCost'))}</th><th>${esc(T('uShareCol'))}</th><th>${esc(T('uTokens'))}</th></tr></thead><tbody>${groups.map((g) => `<tr><td>${g.face ? face(g.face, 18) : ''}<span>${esc(g.name)}</span></td><td>${esc(money(g.cost))}</td><td>${esc(nf(((g.input + g.output) / gTok) * 100, 1))} %</td><td>${esc(nf(g.input + g.output))}</td></tr>`).join('')}</tbody></table>` : `<p class="muted">${esc(T('uNone'))}</p>`;
  const since = d?.trackedSince ? new Date(d.trackedSince).toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' }) : '–';
  el.innerHTML = `<div class="u-head"><h1>${esc(T('usage'))}</h1><div class="u-tools">${ring(U.sys.cpu, 'CPU')}${ring(U.sys.ram, 'RAM')}
    ${sel('id="u-bot"', [['all', T('uAllBots')], ...bots.map((b) => [String(b.id), b.name])], U.bot)}
    ${sel('id="u-metric"', [['cost', T('uCost')], ['tokens', T('uTokens')]], U.metric)}
    ${sel('id="u-days"', [7, 30, 90].map((n) => [String(n), T('uDays', n)]), String(U.days))}
    <button type="button" class="icon-btn" id="u-refresh" title="${esc(T('refresh'))}">${ICONS.refresh || '↻'}</button></div></div>
    <div class="u-provs">${labelRows || `<p class="muted">${esc(T('uNone'))}</p>`}</div>${chart}
    <h3>${esc(T('uTotals'))}</h3><div class="u-grid">${cells}</div>
    <div class="u-bd-h"><h3>${esc(T('uBreakdown'))}</h3><div class="seg">${['model', 'bot', 'day', 'skill'].map((k) => `<button type="button" data-uby="${k}" class="${U.by === k ? 'on' : ''}">${esc(T({ model: 'uModel', bot: 'uBot', day: 'uDay', skill: 'uSkill' }[k]))}</button>`).join('')}</div></div>${table}
    ${d?.ownKeys ? `<p class="muted small">${esc(T('uEst'))}</p>` : ''}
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
      + row(T('threadsPerBot'), T('threadsPerBotSub'), spSel('threadsPerBot', [1, 2, 3, 4, 6, 8].map((n) => [String(n), n === 4 ? T('standardN', 4) : String(n)])))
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

PANES.server.members = () => `<h1>${esc(T('sMembers'))}</h1><div data-after="members2"></div>`;
AFTER.members2 = async (el) => {
  const [r, roles] = await Promise.all([api('GET', '/api/desktop/members'), api('GET', '/api/desktop/roles')]);
  const roleOpts = [['', T('memberDefault')], ...roles.roles.map((x) => [String(x.id), x.name])];
  const origin = (app.server || '').replace(/\/$/, '');
  el.innerHTML = `<div class="s-sec-h"><h3>${esc(T('nOfMembers', r.used, r.limit))}</h3>${r.used < r.limit ? `<button type="button" class="blue-btn" id="mem-inv">＋ ${esc(T('invite'))}</button>` : `<small class="muted">${esc(T('membersFull'))}</small>`}</div>
    <div id="mem-new"></div>
    <div class="s-card">${row(r.owner.email, T('owner'), `<span class="pill-st on">${esc(T('owner'))}</span>`)}${r.members.map((m) => row(m.email, `${T('since')} ${new Date(m.since).toLocaleDateString(lang)}`, `${sel(`data-mem-role="${m.id}"`, roleOpts, m.roleId == null ? '' : String(m.roleId))}<button type="button" class="icon-btn" data-mem-del="${m.id}" title="${esc(T('remove'))}">${ICONS.trash}</button>`)).join('')}</div>
    ${r.invites.length ? sec(T('openInvites'), r.invites.map((i) => row(i.code, `${T('expires')} ${new Date(i.expires).toLocaleDateString(lang)} · ${esc(roleOpts.find((o) => o[0] === String(i.roleId ?? ''))?.[1] || '')}`, `<button type="button" class="btn ghost small" data-inv-copy="${esc(i.code)}">${esc(T('copyLink'))}</button><button type="button" class="icon-btn" data-inv-del="${i.id}">${ICONS.trash}</button>`)).join('')) : ''}
    <p class="muted small">${esc(T('membersHow'))}</p>`;
  const link = (code) => `${origin}/app#join=${code}`;
  if ($('mem-inv')) $('mem-inv').onclick = () => {
    $('mem-new').innerHTML = `<form class="s-card s-pad" id="inv-form"><div class="row">${sel('id="inv-role"', roleOpts, '')}${sel('id="inv-days"', [['7', T('days7')], ['1', T('days1')]], '7')}<button type="submit" class="btn small">${esc(T('createInvite'))}</button></div></form>`;
    $('inv-form').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const x = await api('POST', '/api/desktop/members/invite', { roleId: $('inv-role').value ? Number($('inv-role').value) : null, days: Number($('inv-days').value) });
        await window.apex.copy?.(link(x.code));
        toast(T('inviteCopied', x.code));
        AFTER.members2(el);
      } catch (err) { toast(cleanErr(err)); }
    };
  };
  el.querySelectorAll('[data-inv-copy]').forEach((b) => { b.onclick = async () => { await window.apex.copy?.(link(b.dataset.invCopy)); toast(T('inviteCopied', b.dataset.invCopy)); }; });
  el.querySelectorAll('[data-inv-del]').forEach((b) => { b.onclick = async () => { await api('DELETE', `/api/desktop/members/invites/${b.dataset.invDel}`); AFTER.members2(el); }; });
  el.querySelectorAll('[data-mem-role]').forEach((s2) => { s2.onchange = async () => { await api('PATCH', `/api/desktop/members/${s2.dataset.memRole}`, { roleId: s2.value ? Number(s2.value) : null }); toast(T('saved')); }; });
  el.querySelectorAll('[data-mem-del]').forEach((b) => { b.onclick = async () => { if (!confirm(T('confirmRemoveMember'))) return; await api('DELETE', `/api/desktop/members/${b.dataset.memDel}`); AFTER.members2(el); }; });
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
  if (kind === 'member') return `${T('sMembers')}: ${String(s).slice(7)}`;
  if (kind === 'remote') return `${T('sRemote')}: ${String(s).slice(7)}`;
  return s;
};
PANES.server.audit = () => `<h1>${esc(T('sAudit'))}</h1><div data-after="audit2"></div>`;
AFTER.audit2 = async (el, kind = '', q = '') => {
  const r = await api('GET', `/api/desktop/audit${kind ? `?kind=${kind}` : ''}`);
  const list = r.entries.map((e) => ({ ...e, label: AUDIT_TEXT(e.text) })).filter((e) => !q || e.label.toLowerCase().includes(q.toLowerCase()));
  el.innerHTML = `<div class="s-sec-h"><h3>${esc(T('changes'))}</h3><div class="row">${sel('id="au-kind"', [['', T('allChanges')], ['settings', T('fSettings')], ['role', T('fRoles')], ['site', T('fSites')], ['import', T('fImport')], ['member', T('sMembers')], ['remote', T('sRemote')]], kind)}<label class="search"><input id="au-q" placeholder="${esc(T('kSearch'))}" value="${esc(q)}"></label></div></div>`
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
  const on = !!app.remoteAllowed; const act = app.remote;
  el.innerHTML = `<div class="s-card s-pad rh-card"><div class="row"><b>${esc(T('remoteHost'))}</b><span class="pill-st ${act ? 'live' : ''}">${esc(act ? T('remoteActive', act.by) : on ? T('remoteReady') : T('remoteOff'))}</span>${act ? `<button type="button" class="btn small danger" id="rh-end">${esc(T('remoteEnd'))}</button>` : ''}</div><small class="muted">${esc(T(app.remoteUnattended ? 'unattendedOn' : 'unattendedOff', act ? 1 : 0))}</small><p class="muted small">${esc(T('remoteNoPw'))}</p><p class="muted small">${esc(T('remoteHow'))}</p></div>`
    + sec('', row(T('remoteAllow'), T('remoteAllowSub'), `<label class="switch"><input type="checkbox" id="rh-allow" ${on ? 'checked' : ''}><i></i></label>`))
    + sec('', row(T('remoteWho'), '', spSel('remoteWho', [['all', T('allMembers')], ['admins', T('onlyAdmins')], ['me', T('onlyMe')], ['nobody', T('nobody')]]))
      + row(T('remoteAsk'), T('remoteAskSub'), spSw('remoteAsk'))
      + row(T('unattended2'), T('unattended2Sub'), `<label class="switch"><input type="checkbox" id="rh-unatt" ${app.remoteUnattended ? 'checked' : ''} ${on ? '' : 'disabled'}><i></i></label>`))
    + `<div data-after="remote"></div><div class="row"><button type="button" class="blue-btn" id="srv-add2">＋ ${esc(T('addServer'))}</button></div>`;
  el.querySelectorAll('[data-after="remote"]').forEach((x) => AFTER.remote?.(x));
  $('rh-unatt').onchange = async (e) => { app.remoteUnattended = await window.apex.setRemoteUnattended(e.target.checked); AFTER.remote2(el); };
  $('rh-allow').onchange = async (e) => { await window.apex.setRemoteAllowed(e.target.checked); app.remoteAllowed = e.target.checked; AFTER.remote2(el); };
  if ($('rh-end')) $('rh-end').onclick = () => { window.apex.endRemote(); setTimeout(() => AFTER.remote2(el), 400); };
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
  el.innerHTML = importCard(T('otherApex'), T('useTransfer'), 'data-imp="transfer"') + importCard(T('zipFile'), T('zipSub'), 'data-imp="zip"') + importCard('Hermes Agent', T('impHermesSub'), 'data-imp="hermes"') + importCard(T('impText'), T('impTextSub'), 'data-imp="text"');
  el.querySelector('[data-imp="hermes"]').onclick = () => doHermes($('imp-box'));
  el.querySelector('[data-imp="text"]').onclick = () => doText($('imp-box'));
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

const simplePreview = (p) => `<ul class="imp-prev">${[T('nBots', p.bots.length) + (p.bots.length ? `: ${p.bots.join(', ')}` : ''), T('nMem', p.memories), T('impSkills', p.skills)].map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
async function doHermes(box) {
  const r = await window.apex.importHermes();
  if (!r.ok) { if (!r.canceled) toast(r.error); return; }
  box.innerHTML = `<div class="s-card s-pad"><b>${esc(T('importPreview'))} · Hermes Agent</b>${simplePreview(r.preview)}<div class="row"><button type="button" class="btn small" id="imp-go">${esc(T('importNow'))}</button></div></div>`;
  $('imp-go').onclick = async () => { const a = await window.apex.importSimpleApply(); if (!a.ok) { toast(a.error); return; } toast(T('imported')); box.innerHTML = ''; loadBots?.(); };
}
function doText(box) {
  box.innerHTML = `<div class="s-card s-pad imp-text"><b>${esc(T('impText'))}</b>
    <label class="s-label">${esc(T('impTextName'))}</label><input id="it-name" maxlength="60" placeholder="Grok">
    <label class="s-label">${esc(T('impTextInstr'))}</label><textarea id="it-instr" rows="5" maxlength="8000"></textarea>
    <label class="s-label">${esc(T('impTextMem'))}</label><textarea id="it-mem" rows="5" maxlength="30000"></textarea>
    <p class="muted small">🔒 ${esc(T('impTextNote'))}</p><div id="it-prev"></div>
    <div class="row"><button type="button" class="btn ghost small" id="it-check">${esc(T('impCheck'))}</button><button type="button" class="btn small" id="it-go">${esc(T('importNow'))}</button></div></div>`;
  const input = () => ({ name: $('it-name').value, instructions: $('it-instr').value, memories: $('it-mem').value });
  $('it-check').onclick = async () => { const r = await window.apex.importText(input(), false); if (!r.ok) { toast(r.error); return; } $('it-prev').innerHTML = simplePreview(r.preview); };
  $('it-go').onclick = async () => { const r = await window.apex.importText(input(), true); if (!r.ok) { toast(r.error); return; } toast(T('imported')); box.innerHTML = ''; loadBots?.(); };
}

// Tresor: nur Namen und verdeckte Hinweise – der Wert verlässt den Server nur zum Eintippen auf diesem PC.
PANES.server.vault = () => `<h1>${esc(T('sVault'))}</h1><p class="muted">${esc(T('vaultSub'))}</p><div data-after="vault2"></div>`;
AFTER.vault2 = async (el, edit) => {
  let r;
  try { r = await api('GET', '/api/desktop/vault'); } catch (err) { el.innerHTML = `<p class="err">${esc(cleanErr(err))}</p>`; return; }
  const date = (ms) => new Date(ms).toLocaleDateString(lang === 'de' ? 'de-DE' : lang);
  const kinds = r.kinds.map((k) => [k, T(`vk_${k}`)]);
  const e = edit === 'new' ? { kind: 'login', bots: null, ask: true } : r.entries.find((x) => x.id === edit);
  const form = e ? `<form class="s-card s-pad vault-form" id="v-form" autocomplete="off">
      <label class="s-label">${esc(T('vaultName'))}</label><input id="v-name" maxlength="80" value="${esc(e.name || '')}" placeholder="Amazon">
      <label class="s-label">${esc(T('vaultKind'))}</label>${sel('id="v-kind"', kinds, e.kind)}
      <label class="s-label">${esc(T('vaultLogin'))}</label><input id="v-login" maxlength="200" value="${esc(e.login || '')}">
      <label class="s-label">${esc(T('vaultSite'))}</label><input id="v-site" maxlength="200" value="${esc(e.site || '')}" placeholder="amazon.de">
      <label class="s-label">${esc(T('vaultSecret'))}</label><input id="v-secret" type="password" maxlength="4000" autocomplete="new-password" spellcheck="false" placeholder="${esc(e.id ? T('vaultSecretKeep') : '')}">
      <label class="s-label">${esc(T('vaultBots'))}</label><div class="ch-bots"><label class="ch-bot"><input type="checkbox" id="v-all" ${e.bots == null ? 'checked' : ''}><span>${esc(T('vaultAllBots'))}</span></label>${bots.map((b) => `<label class="ch-bot"><input type="checkbox" name="v-bot" value="${b.id}" ${e.bots && e.bots.includes(b.id) ? 'checked' : ''}>${face(b, 20, false)}<span>${esc(b.name)}</span></label>`).join('')}</div>
      ${row(T('vaultAsk'), T('vaultAskSub'), sw('id="v-ask"', e.ask !== false))}
      <div class="row"><button type="button" class="btn ghost small" id="v-cancel">${esc(T('cancel'))}</button><button type="submit" class="btn small">${esc(T('save'))}</button></div></form>` : '';
  el.innerHTML = (r.secure ? '' : `<p class="err">${esc(T('vaultInsecure'))}</p>`)
    + `<div class="s-sec-h"><h3>${esc(T('vaultEntries', r.entries.length, r.limit))}</h3><button type="button" class="blue-btn" id="v-new" ${r.secure ? '' : 'disabled'}>＋ ${esc(T('vaultAdd'))}</button></div>${form}`
    + `<div class="s-card">${r.entries.length ? r.entries.map((x) => row(`${x.name}`, [T(`vk_${x.kind}`), x.login, x.site, x.hint, x.uses ? T('vaultUsed', x.uses, x.usedAt ? date(x.usedAt) : '') : T('vaultNever')].filter(Boolean).join(' · '),
      `<button type="button" class="btn ghost small" data-v-edit="${x.id}">${esc(T('edit'))}</button><button type="button" class="btn ghost small danger" data-v-del="${x.id}">${esc(T('delete'))}</button>`)).join('') : `<div class="s-pad muted">${esc(T('vaultEmpty'))}</div>`}</div>
      <p class="muted small">🔒 ${esc(T('vaultHow'))}</p>`;
  $('v-new').onclick = () => AFTER.vault2(el, 'new');
  el.querySelectorAll('[data-v-edit]').forEach((b) => { b.onclick = () => AFTER.vault2(el, Number(b.dataset.vEdit)); });
  el.querySelectorAll('[data-v-del]').forEach((b) => { b.onclick = async () => { if (!confirm(T('confirmDelVault'))) return; try { await api('DELETE', `/api/desktop/vault/${b.dataset.vDel}`); AFTER.vault2(el); } catch (err) { toast(cleanErr(err)); } }; });
  const f = $('v-form');
  if (f) {
    $('v-cancel').onclick = () => AFTER.vault2(el);
    $('v-all').onchange = (ev) => { if (ev.target.checked) f.querySelectorAll('[name="v-bot"]').forEach((c) => { c.checked = false; }); };
    f.querySelectorAll('[name="v-bot"]').forEach((c) => { c.onchange = () => { if (c.checked) $('v-all').checked = false; }; });
    f.onsubmit = async (ev) => {
      ev.preventDefault();
      const picked = [...f.querySelectorAll('[name="v-bot"]:checked')].map((c) => Number(c.value));
      const body = { name: $('v-name').value, kind: $('v-kind').value, login: $('v-login').value, site: $('v-site').value, bots: $('v-all').checked || !picked.length ? null : picked, ask: $('v-ask').checked };
      const secret = $('v-secret').value; if (secret) body.secret = secret;
      $('v-secret').value = '';
      try { if (e.id) await api('PATCH', `/api/desktop/vault/${e.id}`, body); else await api('POST', '/api/desktop/vault', body); toast(T('saved')); AFTER.vault2(el); } catch (err) { toast(cleanErr(err)); }
    };
  }
};

// Browser-Profile
PANES.server.browsers = () => `<h1>${esc(T('sBrowsers'))}</h1><p class="muted">${esc(T('brSub'))}</p><div data-after="browsers2"></div>`;
AFTER.browsers2 = async (el) => {
  await loadSP();
  const found = await window.apex.browsers.detect().catch(() => []);
  const opts = [['default', T('brDefault')], ...found.map((b) => [b.id, b.name])];
  if (SP.browser !== 'default' && !found.some((b) => b.id === SP.browser)) opts.push([SP.browser, SP.browser]);
  el.innerHTML = sec(T('brFound'), found.length ? found.map((b) => row(b.name, '', '<span class="pill-st on">✓</span>')).join('') : `<div class="s-pad muted">${esc(T('brNone'))}</div>`)
    + sec('', row(T('brUse'), '', spSel('browser', opts)) + row(T('brProfile'), T('brProfileSub'), spSel('browserProfile', [['apex', T('brApex')], ['own', T('brOwn')]]))
      + row(T('brOpen'), T('brOpenSub'), `<button type="button" class="btn ghost small" id="br-open">${esc(T('brOpen'))}</button><button type="button" class="btn ghost small danger" id="br-clear">${esc(T('brClear'))}</button>`))
    + sec(T('botBrowser'), row(T('botBrowser'), T('botBrowserSub'), spSw('botBrowser')) + row(T('botBrowserPc'), T('botBrowserPcSub'), `<label class="switch"><input type="checkbox" id="br-pc" ${app.botBrowser ? 'checked' : ''}><i></i></label>`));
  $('br-open').onclick = () => window.apex.browsers.openProfile(SP.browser);
  $('br-clear').onclick = async () => { if (!confirm(T('confirmBrClear'))) return; await window.apex.browsers.clearProfile(); toast(T('saved')); };
  $('br-pc').onchange = async (ev) => { await window.apex.setGrant('browser', ev.target.checked); app.botBrowser = ev.target.checked; };
};

Object.assign(SEARCH_WORDS, {
  'server:persona': 'antwortstil natürlich klassisch reply style', 'server:botdefaults': 'zeitzone threads credits standard modell zugriff timezone',
  'server:memory': 'erinnerungen lernen fähigkeiten browsen memory', 'server:websites': 'website veröffentlichen publish', 'server:perms': 'rollen rolle role mitglieder',
  'server:audit': 'protokoll änderungen log audit', 'server:storage': 'speicher messen protokolle leeren storage', 'server:remote': 'remotedesktop fernsteuerung steuern remote',
  'server:vault': 'tresor passwort passwörter login schlüssel api key vault', 'server:browsers': 'browser profil edge chrome firefox bot-browser',
  'server:import': 'importieren zip import hermes grok text', 'server:transfer': 'übertragung umziehen export transfer',
});
