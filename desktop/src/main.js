// ApeX Bot – Hauptfenster (Icon-Leiste, Bots-Liste, Chat, Bot-Einstellungen), erster Start
// (Sprache → Info → Anmelden → KI wählen → PC-Steuerung), Chat direkt in der App über die ApeX-API mit dem Geräte-Schlüssel.
// Während der Steuerung: Status-Pille, blauer Rahmen, ApeX-Zeiger, Freigaben, Not-Aus, Vorschau nur nach Einschalten.
const { app, BrowserWindow, screen, globalShortcut, ipcMain, dialog, Menu, Tray, nativeImage, shell } = require('electron');
const { join } = require('node:path');
const { writeFileSync, mkdirSync } = require('node:fs');
const settings = require('./settings.js');
const pairing = require('./pairing.js');
const { connect } = require('./connection.js');
const control = require('./control.js');
const { STATUS, result, stop, describeAction } = require('./protocol.js');
const { foregroundBounds } = require('./windowBounds.js');
const preview = require('./preview.js');
const { createRemote } = require('./remote.js');
const engines = require('./engines.js');
const { clipboard } = require('electron');
const LANGS = ['de', 'en', 'es', 'fr', 'it', 'tr'];

const ICON = join(__dirname, '..', 'assets', process.platform === 'win32' ? 'icon.ico' : 'apex.png');
const TRAY_ICON = join(__dirname, '..', 'assets', 'tray-32.png');
const PRELOAD = join(__dirname, 'preload.js');
const R = (f) => join(__dirname, '..', 'renderer', f);
const SMOKE = settings.smoke();
if (SMOKE || process.env.ELECTRON_DISABLE_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}
if (SMOKE && process.env.APEX_SMOKE_OUT) app.setPath('userData', process.env.APEX_SMOKE_OUT);
// Seit 0.4 heißt die App „ApeX Bot“ – Daten bleiben im alten Ordner „ApeX“ (Kopplung und Einstellungen bleiben erhalten).
else { try { app.setPath('userData', join(app.getPath('appData'), 'ApeX')); } catch { /* Standard */ } }

// Im Release: keine DevTools, kein Standard-Menü mit „Entwicklertools“.
const allowDevtools = SMOKE && !app.isPackaged;
function webPrefs(extra = {}) {
  return { contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: allowDevtools, ...extra };
}

let win = null;
let pill = null;
let panel = null;
let cursorWin = null;
let previewBadge = null;
let overlays = [];
let tray = null;
let conn = null;
let state = {
  paired: false, user: '', online: 'offline', controlling: false, status: 'idle',
  task: '', pairing: null, permission: 'ask', previewEnabled: false,
  log: [], queue: [],
};
let actionAbort = null;
let pairAbort = null;

const secure = { ...webPrefs(), preload: PRELOAD };
function publicState() {
  const s = settings.load();
  return {
    ...state, askEachAction: settings.permissionOf(s) === 'ask', permission: settings.permissionOf(s), previewEnabled: !!s.previewEnabled, remoteAllowed: !!s.remoteAllowed, remoteUnattended: !!s.remoteUnattended, botBrowser: (s.grants || {}).browser === true,
    onboarded: !!s.onboarded, lang: LANGS.includes(s.lang) ? s.lang : 'de', version: app.getVersion(), device: state.device || pairing.deviceName(s.deviceName),
    update: updState, grants: s.grants || {}, telemetry: !!s.telemetry, server: s.server, platform: process.platform, local: s.local || {}, ui: s.ui || {},
  };
}
function push() {
  const s = publicState();
  for (const w of [win, pill, panel]) if (w && !w.isDestroyed()) w.webContents.send('state', s);
}
function addLog(line) {
  state.log = [...state.log, line].slice(-80);
  conn?.send(JSON.stringify({ type: 'log', text: line }));
  push();
}

function createMain({ show = true } = {}) {
  if (win && !win.isDestroyed()) { if (show) { win.show(); win.focus(); } return win; }
  const { workArea } = screen.getPrimaryDisplay();
  const saved = (settings.load().ui || {}).restore !== false ? settings.load().bounds : null;
  const width = saved?.width || Math.min(1280, workArea.width - 40);
  const height = saved?.height || Math.min(820, workArea.height - 40);
  win = new BrowserWindow({
    width, height, ...(saved ? { x: saved.x, y: saved.y } : {}), minWidth: 860, minHeight: 560, show: false, title: 'ApeX Bot', icon: ICON, backgroundColor: '#1a1a1a',
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#1a1a1a', symbolColor: '#e6e6e9', height: 32 } }),
    webPreferences: secure,
  });
  win.setMenu(null);
  win.loadFile(R('app.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.once('ready-to-show', () => { if (show && !SMOKE) win.show(); });
  // Schließen = in den Infobereich (ApeX bleibt für Aufträge erreichbar). Beenden über das Tray-Menü.
  win.on('close', (e) => {
    if (quitting) return;
    const bg = (settings.load().ui || {}).background === true;
    if (bg || process.platform === 'darwin') { e.preventDefault(); win.hide(); return; }
    // Ohne „im Hintergrund“: App beenden (Verbindung bleibt bei „Schnelle Verbindung“ nicht offen – kein Dienst in 0.4)
    quitting = true; app.quit();
  });
  win.on('resize', saveWorkspaceSoon); win.on('move', saveWorkspaceSoon);
  win.on('closed', () => { win = null; });
  for (const ev of ['show', 'hide', 'minimize', 'restore']) win.on(ev, () => { if (!dockUi().over) updateDock(); });
  win.on('moved', () => { if (dockUi().display === 'window') placeDock(); });
  return win;
}
let quitting = false;
let wsTimer = null;
function saveWorkspaceSoon() {
  clearTimeout(wsTimer);
  wsTimer = setTimeout(() => { if (!win || win.isDestroyed() || win.isMinimized()) return; const s = settings.load(); s.bounds = win.getBounds(); settings.save(s); }, 800);
}
// Computer wach halten (nur am Strom, außer „Auch im Akkubetrieb“)
let awakeId = null;
function applyKeepAwake() {
  const { powerSaveBlocker, powerMonitor } = require('electron');
  const u = settings.load().ui || {};
  const want = !!u.keepAwake && (!!u.keepAwakeBattery || !powerMonitor.isOnBatteryPower?.());
  if (want && awakeId == null) awakeId = powerSaveBlocker.start('prevent-app-suspension');
  if (!want && awakeId != null) { powerSaveBlocker.stop(awakeId); awakeId = null; }
  if (!applyKeepAwake.hooked) { applyKeepAwake.hooked = true; powerMonitor.on('on-battery', applyKeepAwake); powerMonitor.on('on-ac', applyKeepAwake); }
}
app.on('before-quit', () => { quitting = true; });

// Agenten-Dock: schmale Leiste am Bildschirmrand (max. 3 arbeitende Bots + „+“). Einstellungen live (ui.dock*).
let dock = null;
let dockOpen = false;
function dockUi() {
  const u = settings.load().ui || {};
  return { on: u.dock !== false, over: u.dockOver !== false, display: u.dockDisplay || 'window', edge: u.dockEdge === 'left' ? 'left' : 'right', size: Math.max(60, Math.min(160, Number(u.dockSize) || 100)), autohide: !!u.dockAutohide, strip: !!u.dockStrip, showDone: u.dockDone !== false, showUnread: u.dockUnread !== false, y: Number.isFinite(u.dockY) ? u.dockY : null };
}
function dockDisplay(d) {
  const all = screen.getAllDisplays();
  if (d.display === 'primary') return screen.getPrimaryDisplay();
  const hit = all.find((x) => String(x.id) === String(d.display));
  if (hit) return hit;
  if (win && !win.isDestroyed()) return screen.getDisplayMatching(win.getBounds());
  return screen.getPrimaryDisplay();
}
function placeDock() {
  if (!dock || dock.isDestroyed()) return;
  const d = dockUi(); const { workArea } = dockDisplay(d);
  const k = d.size / 100;
  const w = dockOpen ? 380 : Math.round(60 * k) + 150; // Platz für Ergebnis-Blasen
  const h = dockOpen ? 420 : Math.round(260 * k);
  const y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - h, d.y ?? workArea.y + Math.round(workArea.height / 2 - h / 2)));
  const x = d.edge === 'left' ? workArea.x : workArea.x + workArea.width - w;
  dock.setBounds({ x, y, width: w, height: h });
  dock.webContents.send('dock:config', { ...d, open: dockOpen });
}
function setAutostart(on) {
  try {
    if (process.platform === 'linux') {
      const dir = join(app.getPath('home'), '.config', 'autostart'); const f = join(dir, 'apex-bot.desktop');
      if (on) { mkdirSync(dir, { recursive: true }); writeFileSync(f, `[Desktop Entry]\nType=Application\nName=ApeX Bot\nExec="${process.env.APPIMAGE || process.execPath}" --hidden\nX-GNOME-Autostart-enabled=true\n`); }
      else require('node:fs').rmSync(f, { force: true });
    } else app.setLoginItemSettings({ openAtLogin: on, args: ['--hidden'] });
  } catch { /* egal */ }
}
function updateDock() {
  const d = dockUi();
  const on = d.on && !!settings.getToken() && !SMOKE && (d.over || (win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()));
  if (!on) { if (dock && !dock.isDestroyed()) dock.destroy(); dock = null; return; }
  if (dock && !dock.isDestroyed()) { dock.setAlwaysOnTop(true, d.over ? 'floating' : 'normal'); placeDock(); return; }
  dock = new BrowserWindow({
    width: 210, height: 260, frame: false, transparent: true, resizable: false, skipTaskbar: true, focusable: true, hasShadow: false, show: false,
    webPreferences: secure,
  });
  dock.setAlwaysOnTop(true, d.over ? 'floating' : 'normal');
  dock.setVisibleOnAllWorkspaces(true);
  dock.loadFile(R('dock.html'));
  dock.once('ready-to-show', () => { placeDock(); dock?.showInactive(); });
  dock.webContents.on('did-finish-load', () => placeDock());
  dock.on('closed', () => { dock = null; });
}
ipcMain.on('dock:quick', (_e, open) => { dockOpen = !!open; placeDock(); if (open) dock?.focus(); });
ipcMain.on('dock:moveY', (_e, dy) => {
  if (!dock || dock.isDestroyed()) return;
  const s = settings.load(); const b = dock.getBounds();
  s.ui = { ...(s.ui || {}), dockY: b.y + Math.round(Number(dy) || 0) }; settings.save(s); placeDock();
});
ipcMain.handle('dock:config', () => ({ ...dockUi(), open: dockOpen }));
ipcMain.on('dock:open', (_e, botId) => { createMain(); win?.webContents.send('navigate', { bot: Number(botId) || 0 }); });
ipcMain.on('dock:new', () => { createMain(); win?.webContents.send('navigate', { view: 'new' }); });

// Dynamic Island: Pille oben auf jedem Display (Ruhezustand: Logo + Begrüßung; aktiv: Bot + Status; Fragen: „Antworten“).
let islands = [];
function islandUi() {
  const u = settings.load().ui || {};
  return { on: u.island !== false, idle: u.islandIdle !== false, extra: u.islandExtra !== false, w: Math.max(60, Math.min(160, Number(u.islandW) || 100)), h: Math.max(70, Math.min(150, Number(u.islandH) || 100)), pos: ['left', 'right'].includes(u.islandPos) ? u.islandPos : 'center', dx: Number(u.islandX) || 0, gap: Math.max(0, Math.min(80, Number.isFinite(u.islandGap) ? u.islandGap : 8)), servers: u.islandServers || null, newServers: u.islandNewServers !== false };
}
function placeIsland(w, d) {
  const c = islandUi(); const { bounds } = d;
  const width = Math.round(320 * c.w / 100); const height = Math.round(44 * c.h / 100) + 60; // + Platz für Fragen
  const x = c.pos === 'left' ? bounds.x + 16 + c.dx : c.pos === 'right' ? bounds.x + bounds.width - width - 16 + c.dx : bounds.x + Math.round(bounds.width / 2 - width / 2) + c.dx;
  w.setBounds({ x: Math.max(bounds.x, Math.min(bounds.x + bounds.width - width, x)), y: bounds.y + c.gap, width, height });
  w.webContents.send('island:config', { ...c, status: state.status, task: state.task });
}
function createPill() {
  for (const w of islands) if (!w.isDestroyed()) w.destroy();
  islands = [];
  const c = islandUi();
  const displays = c.extra ? screen.getAllDisplays() : [screen.getPrimaryDisplay()];
  for (const d of displays) {
    const w = new BrowserWindow({
      width: 320, height: 104, frame: false, transparent: true, resizable: false, skipTaskbar: true, focusable: false, show: false, hasShadow: false,
      webPreferences: secure,
    });
    w.setAlwaysOnTop(true, 'screen-saver');
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    w.setIgnoreMouseEvents(true, { forward: true });
    w.loadFile(R('pill.html'));
    w.webContents.on('did-finish-load', () => { placeIsland(w, d); showIslands(); });
    islands.push(w);
  }
  pill = islands[0] || null;
}
function showIslands() {
  const c = islandUi();
  const visible = (c.on && !!settings.getToken() && (state.status !== 'idle' || c.idle)) || !!state.remote;
  for (const w of islands) {
    if (w.isDestroyed()) continue;
    w.webContents.send('status', { status: state.status, emoji: STATUS[state.status] ?? '', task: state.task, remote: state.remote || null });
    if (visible && !SMOKE) w.showInactive(); else if (!SMOKE) w.hide();
  }
}
ipcMain.on('island:mouse', (e, inside) => { const w = BrowserWindow.fromWebContents(e.sender); w?.setIgnoreMouseEvents(!inside, { forward: true }); });
ipcMain.on('island:dragX', (_e, dx) => { const s = settings.load(); s.ui = { ...(s.ui || {}), islandX: (Number(s.ui?.islandX) || 0) + Math.round(Number(dx) || 0) }; settings.save(s); createPill(); });
ipcMain.handle('island:config', () => islandUi());

function createPanel() {
  if (panel && !panel.isDestroyed()) return panel;
  panel = new BrowserWindow({
    width: 360, height: 520, show: false, title: 'ApeX Bot', webPreferences: secure, icon: ICON,
  });
  panel.setMenu(null);
  panel.loadFile(R('panel.html'));
  panel.on('closed', () => { panel = null; });
  return panel;
}

function showCursorAt(x, y) {
  const pos = { x: Math.round(x) - 11, y: Math.round(y) - 11 };
  if (!cursorWin || cursorWin.isDestroyed()) {
    cursorWin = new BrowserWindow({
      width: 28, height: 28, ...pos, frame: false, transparent: true, resizable: false, movable: false,
      focusable: false, skipTaskbar: true, hasShadow: false, webPreferences: webPrefs(),
    });
    cursorWin.setAlwaysOnTop(true, 'screen-saver');
    cursorWin.setIgnoreMouseEvents(true, { forward: true });
    cursorWin.loadFile(R('cursor.html'));
  } else {
    cursorWin.setPosition(pos.x, pos.y);
  }
  if (state.controlling) cursorWin.showInactive();
}

function hideCursor() {
  if (cursorWin && !cursorWin.isDestroyed()) cursorWin.hide();
}

async function showOverlays(on, { full = false } = {}) {
  for (const o of overlays) if (!o.isDestroyed()) o.destroy();
  overlays = [];
  if (!on) { hideCursor(); return; }
  let boundsList = screen.getAllDisplays().map((d) => d.bounds);
  // Fernsteuerung: ganzer Hauptbildschirm leuchtet; Bot-Steuerung: nur das Fenster im Vordergrund
  const fg = full ? null : SMOKE ? { x: 80, y: 80, width: 640, height: 400 } : await foregroundBounds();
  if (full) boundsList = [screen.getPrimaryDisplay().bounds];
  if (fg) boundsList = [fg];
  // Nie über dem ApeX-Bot-Fenster oder seinem Chat leuchten
  if (!full && win && !win.isDestroyed() && win.isVisible()) {
    const wb = win.getBounds();
    const same = (b) => Math.abs(b.x - wb.x) < 24 && Math.abs(b.y - wb.y) < 24 && Math.abs(b.width - wb.width) < 48;
    if (win.isFocused() || (fg && same(fg))) boundsList = [];
  }
  for (const b of boundsList) {
    const o = new BrowserWindow({
      x: b.x, y: b.y, width: b.width, height: b.height,
      frame: false, transparent: true, resizable: false, movable: false, focusable: false,
      skipTaskbar: true, hasShadow: false, fullscreenable: false, enableLargerThanScreen: true,
      webPreferences: webPrefs(),
    });
    o.setAlwaysOnTop(true, 'screen-saver');
    o.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    o.setIgnoreMouseEvents(true, { forward: true });
    o.setContentProtection(true);
    o.loadFile(R('overlay.html'));
    overlays.push(o);
  }
}

function showPreviewBadge(on) {
  if (!on) {
    if (previewBadge && !previewBadge.isDestroyed()) previewBadge.hide();
    return;
  }
  if (!previewBadge || previewBadge.isDestroyed()) {
    const { workArea } = screen.getPrimaryDisplay();
    previewBadge = new BrowserWindow({
      width: 340, height: 48, x: workArea.x + 16, y: workArea.y + workArea.height - 70,
      frame: false, transparent: true, resizable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
      webPreferences: secure,
    });
    previewBadge.setAlwaysOnTop(true, 'status');
    previewBadge.loadFile(R('preview-badge.html'));
  }
  previewBadge.showInactive();
}

function setStatus(status, task) {
  state.status = status;
  if (task != null) state.task = task;
  if (islands.length) {
    showIslands();
    if (status === 'done') setTimeout(() => { if (state.status === 'done') setStatus('idle', ''); }, 2500);
  }
  push();
}

function beginControl(task) {
  state.controlling = true;
  showOverlays(true);
  setStatus('controlling', task || state.task || 'Steuert den PC');
  try { globalShortcut.register('Escape', () => emergencyStop('Esc')); } catch { /* schon registriert */ }
}

function endControl() {
  state.controlling = false;
  showOverlays(false);
  try { globalShortcut.unregister('Escape'); } catch { /* egal */ }
  if (state.status === 'controlling') setStatus('done');
  push();
}

let lastStop = 0;
function emergencyStop(reason = 'Not-Aus') {
  const now = Date.now();
  const dup = now - lastStop < 1500;
  lastStop = now;
  if (dup) { actionAbort?.abort(); return; }
  actionAbort?.abort();
  actionAbort = null;
  remote?.end(`Not-Aus: ${reason}`);
  conn?.send(stop(reason));
  endControl();
  setStatus('idle', '');
  addLog(`Not-Aus (${reason})`);
}

async function ask(action, why) {
  const perm = settings.permissionOf();
  if (perm === 'full') return 'allow';
  if (perm === 'workspace' && action.kind !== 'screenshot') return 'deny';
  if (perm !== 'ask') return 'allow';
  if (SMOKE) return 'allow';
  const r = await dialog.showMessageBox({
    type: 'question',
    title: 'ApeX möchte etwas tun',
    message: `ApeX möchte ${describeAction(action)}.`,
    detail: why ? `Warum: ${why}` : undefined,
    buttons: ['Erlauben', 'Ablehnen', 'Stopp'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    icon: nativeImage.createFromPath(ICON),
  });
  return ['allow', 'deny', 'stop'][r.response];
}

function applyPreview(on, { announce = true } = {}) {
  const s = settings.load();
  s.previewEnabled = !!on;
  settings.save(s);
  state.previewEnabled = !!on;
  showPreviewBadge(!!on);
  if (on) preview.startPreview((frame) => conn?.send(JSON.stringify(frame)), { smoke: SMOKE });
  else preview.stopPreview();
  if (announce) conn?.send(JSON.stringify({ type: 'preview.state', enabled: !!on }));
  push();
}

// Fernsteuerung vom Browser (aus, bis sie am PC erlaubt wird)
let remote = null;
function initRemote() {
  if (remote) return;
  remote = createRemote({
    send: (o) => conn?.send(JSON.stringify(o)), settings, log: addLog, icon: nativeImage.createFromPath(ICON), smoke: SMOKE, webPrefs,
    onActive: (by) => { state.remote = { by, since: Date.now() }; showOverlays(true, { full: true }); setStatus('controlling', 'Fernsteuerung aktiv'); rebuildTray(); },
    onEnded: () => { state.remote = null; if (!state.controlling) showOverlays(false); setStatus('idle', ''); rebuildTray(); },
  });
}
ipcMain.handle('settings:remoteUnattended', (_e, on) => { const s = settings.load(); s.remoteUnattended = !!on; settings.save(s); addLog(on ? 'Unbeaufsichtigte Fernsteuerung eingeschaltet' : 'Unbeaufsichtigte Fernsteuerung ausgeschaltet'); push(); return s.remoteUnattended; });
ipcMain.handle('settings:remoteAllowed', (_e, on) => {
  const s = settings.load(); s.remoteAllowed = !!on; settings.save(s);
  if (!on) remote?.end('Am PC ausgeschaltet');
  addLog(on ? 'Fernsteuerung vom Browser erlaubt' : 'Fernsteuerung vom Browser aus');
  push();
  return !!on;
});

function startConnection() {
  initRemote();
  const token = settings.getToken();
  if (!token) { state.paired = false; push(); return; }
  state.paired = true;
  conn?.close();
  const s = settings.load();
  conn = connect({
    server: s.server, token, device: pairing.deviceName(s.deviceName), version: app.getVersion(),
    permission: settings.permissionOf(s), previewEnabled: !!s.previewEnabled,
    onMessage: (m) => { onServer(m).catch((err) => console.error(err)); },
    onState: (online) => { state.online = online; push(); },
  });
  if (s.previewEnabled) applyPreview(true, { announce: false });
  updateDock();
  push();
}

async function onServer(msg) {
  if (msg.type.startsWith('remote.') && remote?.onServer(msg)) return;
  if (msg.type === 'welcome') { state.user = msg.user; if (msg.device) state.device = msg.device; push(); return; }
  if (msg.type === 'ping') { conn?.send(JSON.stringify({ type: 'pong' })); return; }
  if (msg.type === 'status') { if (!state.controlling || msg.status === 'controlling') setStatus(msg.status, msg.task); return; }
  if (msg.type === 'control.begin') { beginControl(msg.task); return; }
  if (msg.type === 'control.end') { endControl(); return; }
  if (msg.type === 'revoked') { forgetPairing(); createMain(); return; }
  if (msg.type === 'invalid') { conn?.send(result(msg.id, false, msg.error)); return; }
  if (msg.type === 'queue') {
    if (msg.action === 'cancel' || msg.action === 'pause') { if (state.controlling && msg.action === 'cancel') emergencyStop('Warteschlange'); }
    push();
    return;
  }
  if (msg.type === 'approval' && msg.decision === 'deny') return;
  if (msg.type === 'approval.request' && !SMOKE) {
    const r = await dialog.showMessageBox({
      type: 'question', title: 'Freigabe', message: msg.summary || 'ApeX möchte etwas auf dem PC tun.',
      detail: msg.reason || undefined, buttons: ['Erlauben', 'Ablehnen', 'Stopp'], defaultId: 1, cancelId: 1, noLink: true,
      icon: nativeImage.createFromPath(ICON),
    });
    const decision = ['allow', 'deny', 'stop'][r.response];
    if (decision === 'stop') emergencyStop('vom Nutzer gestoppt');
    conn?.send(JSON.stringify({ type: 'approval', id: msg.id, decision: decision === 'allow' ? 'allow' : 'deny' }));
    return;
  }
  if (msg.type === 'action' && msg.action?.kind === 'llm') {
    const r = await engines.complete(msg.action, settings.load().local || {}).catch((e) => ({ ok: false, error: e.message }));
    conn?.send(result(msg.id, r.ok, r.ok ? { text: r.text } : r.error));
    return;
  }
  if (msg.type === 'action') {
    const g = settings.load().grants || {};
    const kind = msg.action?.kind;
    if (kind === 'screenshot' && g.screen === false) { conn?.send(result(msg.id, false, 'Bildschirm sehen ist in ApeX Bot nicht erlaubt')); return; }
    if (kind !== 'screenshot' && g.input === false) { conn?.send(result(msg.id, false, 'Klicken und Tippen ist in ApeX Bot nicht erlaubt')); return; }
    if (kind === 'open_url' && g.browser !== true) { conn?.send(result(msg.id, false, 'Der Bot-Browser ist auf diesem PC aus (Einstellungen → Browser-Profile).')); addLog('Abgelehnt: Bot-Browser ist aus'); return; }
    if (kind !== 'screenshot' && !state.controlling) { conn?.send(result(msg.id, false, 'Steuerung ist nicht aktiv')); return; }
    const answer = await ask(msg.action, msg.reason);
    if (answer === 'stop') { emergencyStop('vom Nutzer gestoppt'); conn?.send(result(msg.id, false, 'gestoppt')); return; }
    if (answer === 'deny') { conn?.send(result(msg.id, false, 'abgelehnt')); addLog(`Abgelehnt: ${describeAction(msg.action)}`); return; }
    addLog(describeAction(msg.action));
    if (typeof msg.action.x === 'number') showCursorAt(msg.action.x, msg.action.y);
    actionAbort = new AbortController();
    try {
      const data = await control.run(msg.action, { signal: actionAbort.signal });
      conn?.send(result(msg.id, true, data));
    } catch (err) {
      conn?.send(result(msg.id, false, err.message));
    } finally { actionAbort = null; }
  }
}

ipcMain.on('chat:toggle', () => createMain());
// Brücke zur ApeX-API: nur /api/desktop/…, Schlüssel bleibt im Hauptprozess.
async function callApi(method, path, body) {
  const m = String(method || 'GET').toUpperCase();
  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(m)) throw new Error('Methode nicht erlaubt');
  if (typeof path !== 'string' || !/^\/api\/desktop\/[\w/?=&.-]*$/.test(path) || path.includes('..')) throw new Error('Pfad nicht erlaubt');
  const token = settings.getToken();
  if (!token) return { status: 401, data: { error: 'Nicht gekoppelt.' } };
  const s = settings.load();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const res = await fetch(new URL(path, s.server), {
      method: m, signal: ctrl.signal,
      headers: { Authorization: `Bearer ${token}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined && m !== 'GET' ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && /\/api\/desktop\/(bots|state)/.test(path)) forgetPairing();
    return { status: res.status, data };
  } catch {
    return { status: 503, data: { error: s.lang === 'en' ? 'ApeX cannot be reached right now.' : 'ApeX ist gerade nicht erreichbar.' } };
  } finally { clearTimeout(timer); }
}
ipcMain.handle('api:call', (_e, method, path, body) => callApi(method, path, body));
ipcMain.handle('lang:set', (_e, lang) => { const s = settings.load(); s.lang = LANGS.includes(lang) ? lang : 'de'; settings.save(s); push(); rebuildTray(); return s.lang; });
// Anmelden in der App: Gerät wird automatisch verbunden (Schlüssel bleibt im Hauptprozess)
async function loginPost(path, body) {
  const s = settings.load();
  let res;
  try {
    res = await fetch(new URL(path, s.server), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, name: pairing.deviceName(s.deviceName) }) });
  } catch { throw new Error(s.lang === 'de' ? 'ApeX ist gerade nicht erreichbar.' : 'ApeX cannot be reached right now.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Fehler ${res.status}`);
  return data;
}
ipcMain.handle('login:password', async (_e, email, password) => {
  const d = await loginPost('/api/desktop/login', { email: String(email || ''), password: String(password || '') });
  if (!d.token) throw new Error('Anmelden ging nicht.');
  settings.setToken(d.token); state.user = d.user; startConnection(); return true;
});
ipcMain.handle('login:codeStart', async (_e, email) => { await loginPost('/api/desktop/login/code/start', { email: String(email || '') }); return true; });
ipcMain.handle('login:code', async (_e, email, code) => {
  const d = await loginPost('/api/desktop/login/code', { email: String(email || ''), code: String(code || '') });
  if (!d.token) throw new Error('Anmelden ging nicht.');
  settings.setToken(d.token); state.user = d.user; startConnection(); return true;
});
ipcMain.handle('clip:copy', (_e, text) => { clipboard.writeText(String(text ?? '').slice(0, 20000)); return true; });
ipcMain.handle('open:url', (_e, p) => {
  const s = settings.load();
  const u = String(p || '');
  if (/^\/[\w\-/?=&#.%]*$/.test(u)) shell.openExternal(new URL(u, s.server).toString());
  else if (/^https:\/\/[\w.-]+(\/[\w\-/?=&#.%~]*)?$/.test(u)) shell.openExternal(u);
  return true;
});
ipcMain.handle('grant:set', (_e, k, on) => { const s = settings.load(); if (['screen', 'input', 'files', 'browser'].includes(k)) { s.grants = { ...(s.grants || {}), [k]: !!on }; settings.save(s); } push(); return s.grants; });
ipcMain.handle('telemetry:set', (_e, on) => { const s = settings.load(); s.telemetry = !!on; settings.save(s); push(); return s.telemetry; });
ipcMain.handle('ui:set', (_e, patch) => {
  const s = settings.load();
  const ok = ['theme', 'notify', 'notifySound', 'island', 'dock', 'dockOver', 'dockDisplay', 'dockEdge', 'dockSize', 'dockAutohide', 'dockStrip', 'dockDone', 'dockUnread', 'islandIdle', 'islandExtra', 'islandW', 'islandH', 'islandPos', 'islandX', 'islandGap', 'islandServers', 'islandNewServers', 'autostart', 'trayOnClose', 'updateChannel', 'autoDownload', 'autoInstall', 'memberUpdates', 'enterSends', 'dictLang', 'fontSize', 'mute', 'mentionsOnly', 'restore', 'fastConnect', 'background', 'keepAwake', 'keepAwakeBattery'];
  s.ui = { ...(s.ui || {}) };
  for (const k of ok) if (patch && patch[k] !== undefined) s.ui[k] = patch[k];
  settings.save(s);
  if (patch?.autostart !== undefined && !SMOKE) setAutostart(!!patch.autostart);
  if (patch?.keepAwake !== undefined || patch?.keepAwakeBattery !== undefined) applyKeepAwake();
  if (Object.keys(patch || {}).some((k) => k.startsWith('dock'))) updateDock();
  if (Object.keys(patch || {}).some((k) => k.startsWith('island'))) createPill();
  if (updater && (patch?.updateChannel !== undefined || patch?.autoDownload !== undefined)) {
    const ch = s.ui.updateChannel === 'beta' ? 'beta' : 'stable';
    updater.setFeedURL({ provider: 'generic', url: `${s.server}/api/desktop/update/${ch}` });
    updater.allowPrerelease = ch === 'beta'; updater.autoDownload = s.ui.autoDownload !== false;
  }
  push();
  return s.ui;
});
ipcMain.handle('local:set', (_e, patch) => {
  const s = settings.load();
  const l = { ...(s.local || {}) };
  if (patch?.scanLocal !== undefined) l.scanLocal = !!patch.scanLocal;
  if (Array.isArray(patch?.modelServers)) l.modelServers = patch.modelServers.map(String).filter((u) => /^https?:\/\/[\w.:-]+(\/[\w/-]*)?$/.test(u)).slice(0, 10);
  if (Array.isArray(patch?.agentDirs)) l.agentDirs = patch.agentDirs.map((d) => String(d).slice(0, 300)).filter(Boolean).slice(0, 10);
  if (Array.isArray(patch?.agents)) l.agents = patch.agents.slice(0, 20).map((a) => ({ name: String(a.name || '').slice(0, 40), command: String(a.command || '').slice(0, 300), args: String(a.args || '').slice(0, 300), env: String(a.env || '').slice(0, 1000) })).filter((a) => a.name && a.command);
  s.local = l; settings.save(s); push(); return l;
});
// Auto-Update (electron-updater, über den ApeX-Server zu GitHub-Releases). Nur im gepackten Build.
let updater = null; let updState = { status: 'idle', version: null, progress: 0 };
function getUpdater() {
  if (updater || !app.isPackaged || SMOKE) return updater;
  try {
    ({ autoUpdater: updater } = require('electron-updater'));
    const u = settings.load().ui || {};
    const channel = u.updateChannel === 'beta' ? 'beta' : 'stable';
    updater.setFeedURL({ provider: 'generic', url: `${settings.load().server}/api/desktop/update/${channel}` });
    updater.allowPrerelease = channel === 'beta';
    updater.autoDownload = u.autoDownload !== false;
    updater.autoInstallOnAppQuit = true;
    updater.on('update-available', (i) => { updState = { status: 'available', version: i.version, progress: 0 }; push(); });
    updater.on('update-not-available', () => { updState = { status: 'latest', version: app.getVersion(), progress: 0 }; push(); });
    updater.on('download-progress', (p) => { updState = { ...updState, status: 'downloading', progress: Math.round(p.percent || 0) }; push(); });
    updater.on('update-downloaded', (i) => { updState = { status: 'ready', version: i.version, progress: 100 }; push(); if ((settings.load().ui || {}).autoInstall) installWhenIdle(); });
    updater.on('error', () => { updState = { ...updState, status: 'error' }; push(); });
  } catch { updater = null; }
  return updater;
}
function installWhenIdle() {
  const t = setInterval(() => {
    if (state.controlling || state.status === 'thinking') return;
    clearInterval(t); quitting = true; try { getUpdater()?.quitAndInstall(true, true); } catch { app.relaunch(); app.exit(0); }
  }, 5000);
}
ipcMain.handle('update:state', () => ({ ...updState, current: app.getVersion(), packaged: app.isPackaged }));
ipcMain.handle('update:run', async () => {
  const u = getUpdater();
  if (!u) return { ...updState, status: 'unsupported', current: app.getVersion() };
  updState = { ...updState, status: 'checking' };
  try { await u.checkForUpdates(); } catch { updState = { ...updState, status: 'error' }; }
  return { ...updState, current: app.getVersion() };
});
ipcMain.handle('update:install', () => { if (updState.status === 'ready') installWhenIdle(); else getUpdater()?.downloadUpdate().catch(() => {}); return true; });
ipcMain.handle('app:restartIdle', () => {
  const t = setInterval(() => { if (state.controlling || state.status === 'thinking') return; clearInterval(t); app.relaunch(); quitting = true; app.exit(0); }, 3000);
  return true;
});
ipcMain.handle('app:displays', () => screen.getAllDisplays().map((d, i) => ({ id: String(d.id), label: `${d.label || `Display ${i + 1}`} (${d.size.width}×${d.size.height})`, primary: d.id === screen.getPrimaryDisplay().id })));
// Status der PC-Steuerung je System
ipcMain.handle('pc:status', async () => {
  const { systemPreferences } = require('electron');
  if (process.platform === 'win32') return { level: 'ok', os: 'win32' };
  if (process.platform === 'darwin') {
    const ax = systemPreferences.isTrustedAccessibilityClient(false);
    const scr = systemPreferences.getMediaAccessStatus('screen');
    return { level: ax && scr === 'granted' ? 'ok' : 'warn', os: 'darwin', accessibility: ax, screen: scr };
  }
  const session = String(process.env.XDG_SESSION_TYPE || (process.env.WAYLAND_DISPLAY ? 'wayland' : process.env.DISPLAY ? 'x11' : '')).toLowerCase();
  if (!session && !process.env.DISPLAY) return { level: 'none', os: 'linux', session: 'none' };
  return { level: session === 'wayland' ? 'warn' : 'ok', os: 'linux', session };
});
ipcMain.handle('pc:openMacPrefs', (_e, which) => {
  if (process.platform !== 'darwin') return false;
  if (which === 'accessibility') { require('electron').systemPreferences.isTrustedAccessibilityClient(true); }
  shell.openExternal(`x-apple.systempreferences:com.apple.preference.security?Privacy_${which === 'screen' ? 'ScreenCapture' : 'Accessibility'}`);
  return true;
});
ipcMain.handle('engines:detect', () => engines.detect(settings.load().local || {}));
ipcMain.handle('engines:models', (_e, id) => engines.models(String(id), settings.load().local || {}));
ipcMain.handle('engines:login', (_e, id) => engines.login(String(id), settings.load().local || {}));
ipcMain.handle('engines:install', (e, id) => engines.install(String(id), (line) => { if (!e.sender.isDestroyed()) e.sender.send('engines:log', String(line).slice(0, 2000)); }, settings.load().local || {}));
ipcMain.handle('engines:installPkg', (e, pkg) => engines.installPackage(String(pkg), (line) => { if (!e.sender.isDestroyed()) e.sender.send('engines:log', String(line).slice(0, 2000)); }, settings.load().local || {}));
ipcMain.handle('engines:registry', (_e, q) => engines.registry(String(q || '')));
ipcMain.handle('update:check', async () => {
  try {
    const r = await callApi('GET', '/api/desktop/downloads');
    const item = process.platform === 'win32' ? r.data?.windows : process.platform === 'darwin' ? r.data?.mac : r.data?.linux;
    const latest = String(item?.version || '').replace(/^desktop-v|^v/, '');
    const cur = app.getVersion();
    const n = (v) => v.split('.').map((x) => Number(x) || 0);
    const [a, b] = [n(latest), n(cur)];
    const newer = latest && (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
    return { current: cur, latest, newer: !!newer };
  } catch { return { newer: false }; }
});
ipcMain.handle('onboard:reset', () => { const s = settings.load(); s.onboarded = false; settings.save(s); pairAbort?.abort(); state.pairing = null; push(); return true; });
ipcMain.on('open:web', () => shell.openExternal(`${settings.load().server}/#apex-bot`));
ipcMain.on('open:updates', () => shell.openExternal(`${settings.load().server}/#apex-bot`));

function forgetPairing() {
  if (dock && !dock.isDestroyed()) dock.destroy();
  remote?.end('PC entkoppelt');
  settings.setToken(null); conn?.close(); conn = null; state.paired = false; state.online = 'offline';
  applyPreview(false, { announce: false });
  push();
}
async function unpairNow() {
  // Serverseitig widerrufen (Schlüssel wird ungültig), dann lokal vergessen – auch wenn der Server nicht erreichbar ist.
  const r = await callApi('POST', '/api/desktop/self/unpair', {}).catch(() => null);
  forgetPairing();
  return { ok: true, server: r?.status === 200 };
}
ipcMain.on('panel:toggle', () => {
  const w = createPanel();
  if (w.isVisible()) w.hide(); else { w.show(); w.focus(); push(); }
});
ipcMain.on('control:stop', () => emergencyStop('Stopp-Knopf'));
ipcMain.handle('state:get', () => publicState());
ipcMain.handle('settings:ask', (_e, on) => {
  const s = settings.load();
  s.askEachAction = on;
  s.permission = on ? 'ask' : (s.permission === 'ask' ? 'full' : s.permission);
  settings.save(s);
  state.permission = settings.permissionOf(s);
  startConnection();
  return on;
});
ipcMain.handle('settings:permission', (_e, value) => {
  const s = settings.load();
  const permission = ['workspace', 'ask', 'full'].includes(value) ? value : 'ask';
  s.permission = permission;
  s.askEachAction = permission === 'ask';
  settings.save(s);
  state.permission = permission;
  startConnection();
  return permission;
});
ipcMain.handle('settings:preview', (_e, on) => { applyPreview(!!on); return !!on; });
ipcMain.handle('onboard:done', () => {
  const s = settings.load();
  s.onboarded = true;
  settings.save(s);
  push();
  return true;
});
ipcMain.handle('queue:local', (_e, action) => {
  conn?.send(JSON.stringify({ type: 'queue', action }));
  if (action === 'cancel') emergencyStop('Abbrechen');
  return true;
});
ipcMain.handle('pair:start', async () => {
  const s = settings.load();
  try {
    const p = await pairing.start(s.server, s.deviceName);
    state.pairing = { code: p.code, expiresAt: p.expiresAt, qrDataUrl: p.qrDataUrl, qrPayload: p.qrPayload };
    push();
    pairAbort?.abort();
    pairAbort = new AbortController();
    pairing.waitForToken(s.server, p, { signal: pairAbort.signal })
      .then((r) => { settings.setToken(r.token); state.pairing = null; startConnection(); })
      .catch((err) => { state.pairing = null; if (err.message !== 'abgebrochen') console.error(pairing.explainPairError(err)); push(); });
    return state.pairing;
  } catch (err) {
    throw new Error(pairing.explainPairError(err));
  }
});
ipcMain.on('pair:cancel', () => { pairAbort?.abort(); state.pairing = null; push(); });
ipcMain.handle('pair:remove', () => unpairNow());


function setPerm(value) {
  const s = settings.load();
  s.permission = ['workspace', 'ask', 'full'].includes(value) ? value : 'ask';
  s.askEachAction = s.permission === 'ask';
  settings.save(s);
  state.permission = s.permission;
  startConnection();
  rebuildTray();
}
function rebuildTray() {
  if (!tray) return;
  const s = settings.load();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'ApeX Bot öffnen', click: () => createMain() },
    { type: 'separator' },
    { label: 'Nur Arbeitsordner', type: 'radio', checked: settings.permissionOf(s) === 'workspace', click: () => setPerm('workspace') },
    { label: 'Vor jeder Aktion fragen', type: 'radio', checked: settings.permissionOf(s) === 'ask', click: () => setPerm('ask') },
    { label: 'Voller Zugriff (Not-Aus bleibt)', type: 'radio', checked: settings.permissionOf(s) === 'full', click: () => setPerm('full') },
    { label: 'Bildschirm-Vorschau', type: 'checkbox', checked: !!s.previewEnabled, click: (item) => applyPreview(item.checked) },
    { label: 'Fernsteuerung vom Browser erlauben', type: 'checkbox', checked: !!s.remoteAllowed, click: (item) => { s.remoteAllowed = item.checked; settings.save(s); if (!item.checked) remote?.end('Am PC ausgeschaltet'); push(); } },
    ...(state.remote ? [{ label: `Fernsteuerung beenden (${state.remote.by})`, click: () => remote?.end('Am PC beendet') }] : []),
    { type: 'separator' },
    { label: 'Not-Aus (Strg+Umschalt+Esc)', click: () => emergencyStop('Menü') },
    { label: 'Beenden', role: 'quit' },
  ]));
}

if (SMOKE) {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('disable-gpu');
}


app.on('web-contents-created', (_e, wc) => {
  if (allowDevtools) return;
  wc.on('devtools-opened', () => { try { wc.closeDevTools(); } catch { /* zu */ } });
  wc.on('before-input-event', (event, input) => {
    const k = String(input.key || '').toLowerCase();
    if (k === 'f12') event.preventDefault();
    if (input.control && input.shift && (k === 'i' || k === 'j' || k === 'c')) event.preventDefault();
    if (input.meta && input.alt && k === 'i') event.preventDefault();
  });
});

app.whenReady().then(async () => {
  if (!allowDevtools) {
    Menu.setApplicationMenu(process.platform === 'darwin'
      ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }])
      : null);
  }
  state.permission = settings.permissionOf();
  state.previewEnabled = !!settings.load().previewEnabled;
  createPill();
  screen.on('display-added', () => { createPill(); updateDock(); });
  screen.on('display-removed', () => { createPill(); updateDock(); });
  applyKeepAwake();
  { const s0 = settings.load(); if (!SMOKE && app.isPackaged && !s0.autostartSet) { setAutostart((s0.ui || {}).autostart !== false); s0.autostartSet = true; settings.save(s0); } }
  createMain({ show: !SMOKE && !process.argv.includes('--hidden') });
  tray = new Tray(nativeImage.createFromPath(TRAY_ICON).resize({ width: 18, height: 18 }));
  tray.setToolTip('ApeX Bot');
  updateDock();
  setTimeout(() => { if ((settings.load().ui || {}).autoDownload !== false) getUpdater()?.checkForUpdates().catch(() => {}); }, 15000);
  tray.on('click', () => createMain());
  rebuildTray();
  ipcMain.on('perm', (_e, value) => {
    const s = settings.load();
    s.permission = ['workspace', 'ask', 'full'].includes(value) ? value : 'ask';
    s.askEachAction = s.permission === 'ask';
    settings.save(s);
    state.permission = s.permission;
    startConnection();
    rebuildTray();
  });
  globalShortcut.register('CommandOrControl+Shift+Escape', () => emergencyStop('Tastenkürzel'));
  screen.on('display-added', () => state.controlling && showOverlays(true));
  screen.on('display-removed', () => state.controlling && showOverlays(true));
  if (SMOKE) return runSmoke();
  if (settings.getToken()) startConnection();
});

app.on('will-quit', () => { globalShortcut.unregisterAll(); preview.stopPreview(); conn?.close(); });
app.on('window-all-closed', (e) => e.preventDefault());
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => createMain());

async function runSmoke() {
  const out = { start: false, pairCode: false, qr: false, chat: false, stop: false, preview: false, ui: false, uiChat: false, unpair: false };
  const shotDir = process.env.APEX_SMOKE_OUT || join(app.getPath('temp'), 'apex-smoke');
  mkdirSync(shotDir, { recursive: true });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const js = (code) => win.webContents.executeJavaScript(code, true);
  const shot = async (name) => {
    if (!process.env.APEX_SMOKE_SHOTS) return;
    try { const img = await Promise.race([win.webContents.capturePage(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000))]); writeFileSync(join(shotDir, `ui-${name}.png`), img.toPNG()); } catch (err) { console.error('Screenshot', name, err.message); }
  };
  const until = async (code, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await js(code).catch(() => false)) return true; await wait(150); } return false; };
  const report = (ok) => {
    const dir = process.env.APEX_SMOKE_OUT || join(app.getPath('temp'), 'apex-smoke');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'result.json'), JSON.stringify({ ok, ...out, platform: process.platform }, null, 2));
    app.exit(ok ? 0 : 1);
  };
  try {
    out.start = !!(win && pill);
    win.setSize(1280, 800);
    win.showInactive?.();
    await until("!!document.getElementById('ob-lang') && !document.getElementById('ob-lang').hidden");
    await wait(1500);
    await shot('01-onboarding-sprache');
    await js("document.getElementById('ob-lang-next').click()");
    await until("!document.getElementById('ob-info').hidden");
    await js("document.getElementById('ob-info-next').click()");
    await until("!document.getElementById('ob-login').hidden");
    const s = settings.load();
    const p = await pairing.start(s.server, `CI-${process.platform}`);
    out.pairCode = /^\d{6}$/.test(p.code);
    out.qr = typeof p.qrDataUrl === 'string' && p.qrDataUrl.startsWith('data:image');
    state.pairing = { code: p.code, expiresAt: p.expiresAt, qrDataUrl: p.qrDataUrl };
    push();
    await wait(500);
    await shot('02-onboarding-koppeln');
    const tok = await pairing.waitForToken(s.server, p, { every: 200 });
    settings.setToken(tok.token);
    { const s2 = settings.load(); s2.onboarded = true; settings.save(s2); }
    startConnection();
    push();
    await new Promise((r) => setTimeout(r, 800));
    out.chat = state.online === 'online' || state.paired;
    out.ui = await until("!document.getElementById('shell').hidden && document.querySelectorAll('.bot-row').length >= 2", 10000);
    await wait(600);
    await shot('03-hauptfenster');
    await js("document.getElementById('input').value='Hallo ApeX, kurzer Test aus dem Smoke'; document.getElementById('composer').requestSubmit()");
    await until("!!document.querySelector('#msgs .dots')", 5000);
    await shot('04-bot-arbeitet');
    out.uiChat = await until("[...document.querySelectorAll('#msgs .msg.bot')].some(e => /Smoke-Antwort/.test(e.textContent))", 10000);
    await shot('05-chat-antwort');
    await js("document.getElementById('top-agent').click()");
    await wait(500);
    await shot('06-bot-einstellungen');
    await js("document.getElementById('side').hidden = true; document.getElementById('new-bot-btn').click()");
    await wait(400);
    await js("document.querySelector('[data-plus=bot], [data-new=bot]')?.click()");
    await wait(400);
    await shot('07-neuer-bot');
    await js("document.getElementById('nb-name').value='Recherche'; document.getElementById('nb-create').click()");
    await until("[...document.querySelectorAll('.bot-row b')].some(e => e.textContent === 'Recherche')", 5000);
    await js("document.getElementById('rail-settings').click()");
    await wait(500);
    await shot('08-einstellungen');
    await js("document.getElementById('rail-more').click()");
    await wait(500);
    await shot('09-servereinstellungen');
    await js("document.getElementById('rail-usage-view').click()");
    await wait(600);
    await shot('10-nutzung');
    await js("document.getElementById('rail-chats').click()");
    await js("document.body.click()");
    beginControl('Smoke-Test');
    addLog('Smoke: Steuerung gestartet');
    emergencyStop('Smoke');
    out.stop = !state.controlling;
    applyPreview(true);
    await new Promise((r) => setTimeout(r, 600));
    out.preview = !!settings.load().previewEnabled;
    applyPreview(false);
    const r = await unpairNow();
    out.unpair = r.server && !settings.getToken() && await until("!document.getElementById('ob-lang').hidden || !document.getElementById('ob-login').hidden", 4000);
    await shot('11-nach-entkoppeln');
    const ok = out.start && out.pairCode && out.qr && out.chat && out.stop && out.preview && out.ui && out.uiChat && out.unpair;
    report(ok);
  } catch (err) {
    out.error = String(err.message || err);
    report(false);
  }
}

// ── 0.4: Nutzung (CPU/RAM), Speicher messen, Protokolle leeren, Export/Import ──
{
  const os = require('node:os');
  const fsp = require('node:fs/promises');
  let lastCpu = os.cpus().map((c) => c.times);
  ipcMain.handle('sys:stats', () => {
    const now = os.cpus().map((c) => c.times); let idle = 0; let total = 0;
    now.forEach((t, i) => { const p = lastCpu[i] || t; const d = (k) => t[k] - p[k]; const tt = d('user') + d('nice') + d('sys') + d('idle') + d('irq'); total += tt; idle += d('idle'); });
    lastCpu = now;
    return { cpu: total ? Math.round((1 - idle / total) * 100) : 0, ram: Math.round((1 - os.freemem() / os.totalmem()) * 100) };
  });
  async function dirSize(p, depth = 0) {
    let n = 0;
    try {
      for (const e of await fsp.readdir(p, { withFileTypes: true })) {
        const f = join(p, e.name);
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) { if (depth < 12) n += await dirSize(f, depth + 1); } else { try { n += (await fsp.stat(f)).size; } catch { /* weg */ } }
      }
    } catch { /* gibt es nicht */ }
    return n;
  }
  const LOG_DIRS = () => [join(app.getPath('userData'), 'logs'), join(app.getPath('userData'), 'Crashpad'), join(app.getPath('userData'), 'crashpad')];
  const RUNTIME_DIRS = () => { const h = os.homedir(); return [join(h, '.opencode'), join(h, '.local', 'share', 'opencode'), join(h, '.gemini'), join(h, '.claude'), join(h, '.codex'), join(h, '.qwen')]; };
  ipcMain.handle('storage:measure', async () => {
    const ud = app.getPath('userData');
    const appData = await dirSize(ud);
    let logs = 0; for (const d of LOG_DIRS()) logs += await dirSize(d);
    let runtimes = 0; for (const d of RUNTIME_DIRS()) runtimes += await dirSize(d);
    let free = null;
    try { const s = await fsp.statfs(ud); free = Number(s.bavail) * Number(s.bsize); } catch { /* alt */ }
    return { appData: Math.max(0, appData - logs), logs, runtimes, free, at: Date.now() };
  });
  ipcMain.handle('storage:clearLogs', async () => {
    for (const d of LOG_DIRS()) { try { await fsp.rm(d, { recursive: true, force: true }); } catch { /* egal */ } }
    return { ok: true };
  });
  async function rawApi(method, path, body, timeout = 120_000) {
    const token = settings.getToken(); if (!token) throw new Error('Nicht gekoppelt.');
    const s = settings.load(); const ctrl = new AbortController(); const tm = setTimeout(() => ctrl.abort(), timeout);
    try {
      return await fetch(new URL(path, s.server), { method, signal: ctrl.signal, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    } finally { clearTimeout(tm); }
  }
  ipcMain.handle('data:export', async () => {
    const res = await rawApi('GET', '/api/desktop/export');
    if (!res.ok) { const j = await res.json().catch(() => ({})); return { ok: false, error: j.error || `HTTP ${res.status}` }; }
    const buf = Buffer.from(await res.arrayBuffer());
    const { canceled, filePath } = await dialog.showSaveDialog(win, { defaultPath: join(app.getPath('downloads'), `apex-bot-export-${new Date().toISOString().slice(0, 10)}.zip`), filters: [{ name: 'ZIP', extensions: ['zip'] }] });
    if (canceled || !filePath) return { ok: false, canceled: true };
    await fsp.writeFile(filePath, buf);
    return { ok: true, path: filePath, size: buf.length };
  });
  // Browser-Profile
  ipcMain.handle('browsers:detect', () => require('./browser.js').detect().map((b) => ({ id: b.id, name: b.name })));
  ipcMain.handle('browser:openProfile', (_e, id) => {
    const br = require('./browser.js');
    const r = br.open({ url: '', browser: br.NAMES[id] ? id : 'default', profile: 'apex', root: app.getPath('userData'), openExternal: () => {} });
    addLog(`Browser-Profil geöffnet (${r.browser})`);
    return r;
  });
  ipcMain.handle('browser:clearProfile', () => { const ok = require('./browser.js').clearProfile(app.getPath('userData')); addLog('ApeX-Browser-Profil gelöscht'); return ok; });
  // Import aus Hermes Agent / Text
  let pendingSimple = null;
  ipcMain.handle('import:hermesPick', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { title: 'Hermes-Ordner wählen (meist .hermes im Benutzerordner)', defaultPath: join(app.getPath('home'), '.hermes'), properties: ['openDirectory', 'showHiddenFiles'] });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    const data = require('./importers.js').parseHermes(filePaths[0]);
    if (!data) return { ok: false, error: 'In diesem Ordner wurde nichts von Hermes gefunden (SOUL.md, memories, skills).' };
    pendingSimple = data;
    const res = await rawApi('POST', '/api/desktop/import/simple', { ...data, apply: false });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { pendingSimple = null; return { ok: false, error: j.error || `HTTP ${res.status}` }; }
    return { ok: true, preview: j.preview };
  });
  ipcMain.handle('import:text', async (_e, input, apply) => {
    const data = require('./importers.js').parseText(input || {});
    const res = await rawApi('POST', '/api/desktop/import/simple', { ...data, apply: !!apply });
    const j = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, ...j } : { ok: false, error: j.error || `HTTP ${res.status}` };
  });
  ipcMain.handle('import:simpleApply', async () => {
    if (!pendingSimple) return { ok: false, error: 'Nichts gewählt.' };
    const res = await rawApi('POST', '/api/desktop/import/simple', { ...pendingSimple, apply: true });
    const j = await res.json().catch(() => ({}));
    pendingSimple = null;
    return res.ok ? { ok: true, ...j } : { ok: false, error: j.error || `HTTP ${res.status}` };
  });
  let pendingImport = null;
  ipcMain.handle('data:importPick', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'ZIP', extensions: ['zip'] }] });
    if (canceled || !filePaths?.[0]) return { ok: false, canceled: true };
    const buf = await fsp.readFile(filePaths[0]);
    if (buf.length > 20_000_000) return { ok: false, error: 'Datei zu groß (höchstens 20 MB).' };
    pendingImport = buf.toString('base64');
    const res = await rawApi('POST', '/api/desktop/import', { zip: pendingImport, apply: false });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { pendingImport = null; return { ok: false, error: j.error || `HTTP ${res.status}` }; }
    return { ok: true, preview: j.preview, name: require('node:path').basename(filePaths[0]) };
  });
  ipcMain.handle('data:importApply', async () => {
    if (!pendingImport) return { ok: false, error: 'Keine Datei gewählt.' };
    const res = await rawApi('POST', '/api/desktop/import', { zip: pendingImport, apply: true });
    const j = await res.json().catch(() => ({})); pendingImport = null;
    return res.ok ? { ok: true, preview: j.preview } : { ok: false, error: j.error || `HTTP ${res.status}` };
  });
}
