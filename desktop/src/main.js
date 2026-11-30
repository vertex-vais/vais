// ApeX Desktop (Prototyp) – Aussehen wie openbot.run:
// - rechts am Rand ein schwebender ApeX-Avatar (Dock). Klick → kleiner Chat (ApeX-Webchat).
// - oben in der Mitte eine schwarze Pille, die nur ein Emoji als Status zeigt (🤔 🔍 🖱️ ✅).
// - solange ApeX den PC steuert: blau pulsierender Rand auf jedem Bildschirm (klick-durchlässig).
// - Not-Aus: Esc (während der Steuerung) oder jederzeit Strg/Cmd+Shift+Esc.
// - Standard: vor JEDER Aktion fragen.
const { app, BrowserWindow, screen, globalShortcut, ipcMain, dialog, Menu, Tray, nativeImage, shell } = require('electron');
const { join } = require('node:path');
const settings = require('./settings.js');
const pairing = require('./pairing.js');
const { connect } = require('./connection.js');
const control = require('./control.js');
const { STATUS, result, stop, describeAction } = require('./protocol.js');

const ICON = join(__dirname, '..', 'assets', 'apex.png');
const PRELOAD = join(__dirname, 'preload.js');
const R = (f) => join(__dirname, '..', 'renderer', f);

let dock = null;
let chat = null;
let pill = null;
let overlays = [];
let tray = null;
let conn = null;
let state = { paired: false, user: '', online: 'offline', controlling: false, status: 'idle', pairing: null };
let actionAbort = null;
let pairAbort = null;

const secure = { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: PRELOAD };
function push() {
  for (const w of [dock, pill]) if (w && !w.isDestroyed()) w.webContents.send('state', state);
}

// ── Fenster ───────────────────────────────────────────────────────
function createDock() {
  const { workArea } = screen.getPrimaryDisplay();
  dock = new BrowserWindow({
    width: 84, height: 84, x: workArea.x + workArea.width - 96, y: workArea.y + Math.round(workArea.height * 0.55),
    frame: false, transparent: true, resizable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false,
    webPreferences: secure,
  });
  dock.setAlwaysOnTop(true, 'floating');
  dock.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  dock.loadFile(R('dock.html'));
}

function createChat() {
  const { workArea } = screen.getPrimaryDisplay();
  const s = settings.load();
  chat = new BrowserWindow({
    width: 400, height: 620, x: workArea.x + workArea.width - 420, y: workArea.y + workArea.height - 640,
    show: false, frame: false, resizable: true, skipTaskbar: true, alwaysOnTop: true, roundedCorners: true,
    backgroundColor: '#000000', title: 'ApeX',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, partition: 'persist:apex' },
  });
  chat.setAlwaysOnTop(true, 'floating');
  chat.loadURL(`${s.server}/`);
  // Links nach außen im Browser öffnen, nicht im Mini-Chat
  chat.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  chat.webContents.on('will-navigate', (e, url) => {
    if (new URL(url).origin !== new URL(s.server).origin) { e.preventDefault(); shell.openExternal(url); }
  });
  chat.on('blur', () => { if (!chat.webContents.isDevToolsOpened()) chat.hide(); });
}

function createPill() {
  const { bounds } = screen.getPrimaryDisplay();
  pill = new BrowserWindow({
    width: 120, height: 40, x: bounds.x + Math.round(bounds.width / 2 - 60), y: bounds.y + 8,
    frame: false, transparent: true, resizable: false, skipTaskbar: true, focusable: false, show: false, hasShadow: false,
    webPreferences: secure,
  });
  pill.setAlwaysOnTop(true, 'screen-saver');
  pill.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  pill.setIgnoreMouseEvents(true);
  pill.loadFile(R('pill.html'));
}

// Ein klick-durchlässiges Fenster pro Bildschirm mit dem blauen Rand
function showOverlays(on) {
  for (const o of overlays) if (!o.isDestroyed()) o.destroy();
  overlays = [];
  if (!on) return;
  for (const d of screen.getAllDisplays()) {
    const o = new BrowserWindow({
      ...d.bounds, frame: false, transparent: true, resizable: false, movable: false, focusable: false,
      skipTaskbar: true, hasShadow: false, fullscreenable: false, enableLargerThanScreen: true,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    o.setAlwaysOnTop(true, 'screen-saver');
    o.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    o.setIgnoreMouseEvents(true, { forward: true });
    o.setContentProtection(true); // der Rand selbst taucht nicht im Bildschirmfoto auf
    o.loadFile(R('overlay.html'));
    overlays.push(o);
  }
}

function setStatus(status) {
  state.status = status;
  if (pill && !pill.isDestroyed()) {
    pill.webContents.send('status', { status, emoji: STATUS[status] ?? '' });
    if (status === 'idle') pill.hide(); else pill.showInactive();
    if (status === 'done') setTimeout(() => { if (state.status === 'done') setStatus('idle'); }, 2500);
  }
  push();
}

// ── Steuerung ────────────────────────────────────────────────────
function beginControl() {
  state.controlling = true;
  showOverlays(true);
  setStatus('controlling');
  globalShortcut.register('Escape', () => emergencyStop('Esc'));
}
function endControl() {
  state.controlling = false;
  showOverlays(false);
  globalShortcut.unregister('Escape');
  if (state.status === 'controlling') setStatus('done');
  push();
}
function emergencyStop(reason = 'Not-Aus') {
  actionAbort?.abort();
  actionAbort = null;
  conn?.send(stop(reason));
  endControl();
  setStatus('idle');
}

async function ask(action, why) {
  if (!settings.load().askEachAction) return 'allow';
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

async function onServer(msg) {
  if (msg.type === 'welcome') { state.user = msg.user; push(); return; }
  if (msg.type === 'ping') { conn?.send(JSON.stringify({ type: 'pong' })); return; }
  if (msg.type === 'status') { if (!state.controlling || msg.status === 'controlling') setStatus(msg.status); return; }
  if (msg.type === 'control.begin') { beginControl(); return; }
  if (msg.type === 'control.end') { endControl(); return; }
  if (msg.type === 'revoked') { settings.setToken(null); state.paired = false; conn?.close(); conn = null; push(); return; }
  if (msg.type === 'invalid') { conn?.send(result(msg.id, false, msg.error)); return; }
  if (msg.type === 'action') {
    if (!state.controlling) { conn?.send(result(msg.id, false, 'Steuerung ist nicht aktiv')); return; }
    const answer = await ask(msg.action, msg.reason);
    if (answer === 'stop') { emergencyStop('vom Nutzer gestoppt'); conn?.send(result(msg.id, false, 'gestoppt')); return; }
    if (answer === 'deny') { conn?.send(result(msg.id, false, 'abgelehnt')); return; }
    actionAbort = new AbortController();
    try {
      const data = await control.run(msg.action, { signal: actionAbort.signal });
      conn?.send(result(msg.id, true, data));
    } catch (err) {
      conn?.send(result(msg.id, false, err.message));
    } finally { actionAbort = null; }
  }
}

function startConnection() {
  const token = settings.getToken();
  if (!token) { state.paired = false; push(); return; }
  state.paired = true;
  conn?.close();
  const s = settings.load();
  conn = connect({
    server: s.server, token, device: pairing.deviceName(s.deviceName), version: app.getVersion(),
    onMessage: (m) => { onServer(m).catch((err) => console.error(err)); },
    onState: (online) => { state.online = online; push(); },
  });
  push();
}

// ── IPC aus den Fenstern ─────────────────────────────────────────
ipcMain.on('chat:toggle', () => {
  if (!chat || chat.isDestroyed()) createChat();
  if (chat.isVisible()) chat.hide(); else { chat.show(); chat.focus(); }
});
ipcMain.on('control:stop', () => emergencyStop('Stopp-Knopf'));
ipcMain.handle('state:get', () => ({ ...state, askEachAction: settings.load().askEachAction }));
ipcMain.handle('settings:ask', (_e, on) => { const s = settings.load(); s.askEachAction = on; settings.save(s); return on; });
ipcMain.handle('pair:start', async () => {
  const s = settings.load();
  const p = await pairing.start(s.server, s.deviceName);
  state.pairing = { code: p.code, expiresAt: p.expiresAt };
  push();
  pairAbort?.abort();
  pairAbort = new AbortController();
  pairing.waitForToken(s.server, p, { signal: pairAbort.signal })
    .then((r) => { settings.setToken(r.token); state.pairing = null; startConnection(); })
    .catch(() => { state.pairing = null; push(); });
  return state.pairing;
});
ipcMain.on('pair:cancel', () => { pairAbort?.abort(); state.pairing = null; push(); });
ipcMain.handle('pair:remove', () => { settings.setToken(null); conn?.close(); conn = null; state.paired = false; push(); return true; });

function openPairWindow() {
  const w = new BrowserWindow({ width: 380, height: 420, resizable: false, title: 'ApeX koppeln', webPreferences: secure, icon: ICON });
  w.setMenu(null);
  w.loadFile(R('pair.html'));
}

app.whenReady().then(() => {
  if (process.platform === 'darwin') app.dock?.hide(); // nur der schwebende Avatar, kein Dock-Symbol
  createDock();
  createPill();
  createChat();
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 18, height: 18 }));
  tray.setToolTip('ApeX');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Chat öffnen', click: () => ipcMain.emit('chat:toggle') },
    { label: 'Mit ApeX koppeln …', click: openPairWindow },
    { label: 'Vor jeder Aktion fragen', type: 'checkbox', checked: settings.load().askEachAction, click: (item) => { const s = settings.load(); s.askEachAction = item.checked; settings.save(s); } },
    { type: 'separator' },
    { label: 'Not-Aus (Strg/Cmd+Shift+Esc)', click: () => emergencyStop('Menü') },
    { label: 'Beenden', role: 'quit' },
  ]));
  globalShortcut.register('CommandOrControl+Shift+Escape', () => emergencyStop('Tastenkürzel'));
  screen.on('display-added', () => state.controlling && showOverlays(true));
  screen.on('display-removed', () => state.controlling && showOverlays(true));
  if (settings.getToken()) startConnection(); else openPairWindow();
});

app.on('will-quit', () => { globalShortcut.unregisterAll(); conn?.close(); });
app.on('window-all-closed', (e) => e.preventDefault());

// Nur eine Instanz
if (!app.requestSingleInstanceLock()) app.quit();
