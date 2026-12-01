// ApeX Desktop – Aussehen wie openbot.run:
// Status-Pille mit Text + Spinner, blauer Rahmen um das aktive Fenster plus ApeX-Zeiger,
// Charakter-Avatar, Aktionslog, Aufgaben, Erklär-Start mit großem Not-Aus, QR-Kopplung,
// Bildschirm-Vorschau nur nach Einschalten auf dem PC, Berechtigungen (Standard: fragen).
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

const ICON = join(__dirname, '..', 'assets', 'apex.png');
const PRELOAD = join(__dirname, 'preload.js');
const R = (f) => join(__dirname, '..', 'renderer', f);
const SMOKE = settings.smoke();
if (SMOKE || process.env.ELECTRON_DISABLE_SANDBOX === '1') {
  app.commandLine.appendSwitch('no-sandbox');
  app.commandLine.appendSwitch('disable-gpu-sandbox');
}
if (SMOKE && process.env.APEX_SMOKE_OUT) app.setPath('userData', process.env.APEX_SMOKE_OUT);

// Im Release: keine DevTools, kein Standard-Menü mit „Entwicklertools“.
const allowDevtools = SMOKE && !app.isPackaged;
function webPrefs(extra = {}) {
  return { contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: allowDevtools, ...extra };
}

let dock = null;
let chat = null;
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
  return { ...state, askEachAction: settings.permissionOf(s) === 'ask', permission: settings.permissionOf(s), previewEnabled: !!s.previewEnabled };
}
function push() {
  const s = publicState();
  for (const w of [dock, pill, panel]) if (w && !w.isDestroyed()) w.webContents.send('state', s);
}
function addLog(line) {
  state.log = [...state.log, line].slice(-80);
  conn?.send(JSON.stringify({ type: 'log', text: line }));
  push();
}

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
    webPreferences: webPrefs({ partition: 'persist:apex' }),
  });
  chat.setAlwaysOnTop(true, 'floating');
  chat.loadURL(`${s.server}/#apex-bot`);
  chat.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  chat.webContents.on('will-navigate', (e, url) => {
    if (new URL(url).origin !== new URL(s.server).origin) { e.preventDefault(); shell.openExternal(url); }
  });
  chat.on('blur', () => { if (!chat.webContents.isDevToolsOpened()) chat.hide(); });
}

function createPill() {
  const { bounds } = screen.getPrimaryDisplay();
  pill = new BrowserWindow({
    width: 300, height: 48, x: bounds.x + Math.round(bounds.width / 2 - 150), y: bounds.y + 8,
    frame: false, transparent: true, resizable: false, skipTaskbar: true, focusable: false, show: false, hasShadow: false,
    webPreferences: secure,
  });
  pill.setAlwaysOnTop(true, 'screen-saver');
  pill.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  pill.setIgnoreMouseEvents(true);
  pill.loadFile(R('pill.html'));
}

function createPanel() {
  if (panel && !panel.isDestroyed()) return panel;
  panel = new BrowserWindow({
    width: 360, height: 520, show: false, title: 'ApeX', webPreferences: secure, icon: ICON,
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

async function showOverlays(on) {
  for (const o of overlays) if (!o.isDestroyed()) o.destroy();
  overlays = [];
  if (!on) { hideCursor(); return; }
  let boundsList = screen.getAllDisplays().map((d) => d.bounds);
  const fg = SMOKE ? { x: 80, y: 80, width: 640, height: 400 } : await foregroundBounds();
  if (fg) boundsList = [fg];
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
  if (pill && !pill.isDestroyed()) {
    pill.webContents.send('status', { status, emoji: STATUS[status] ?? '', task: state.task });
    if (status === 'idle') pill.hide(); else pill.showInactive();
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

function emergencyStop(reason = 'Not-Aus') {
  actionAbort?.abort();
  actionAbort = null;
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

function startConnection() {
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
  push();
}

async function onServer(msg) {
  if (msg.type === 'welcome') { state.user = msg.user; push(); return; }
  if (msg.type === 'ping') { conn?.send(JSON.stringify({ type: 'pong' })); return; }
  if (msg.type === 'status') { if (!state.controlling || msg.status === 'controlling') setStatus(msg.status, msg.task); return; }
  if (msg.type === 'control.begin') { beginControl(msg.task); return; }
  if (msg.type === 'control.end') { endControl(); return; }
  if (msg.type === 'revoked') { settings.setToken(null); state.paired = false; conn?.close(); conn = null; applyPreview(false, { announce: false }); push(); return; }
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
  if (msg.type === 'action') {
    if (!state.controlling) { conn?.send(result(msg.id, false, 'Steuerung ist nicht aktiv')); return; }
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

ipcMain.on('chat:toggle', () => {
  if (!chat || chat.isDestroyed()) createChat();
  if (chat.isVisible()) chat.hide(); else { chat.show(); chat.focus(); }
});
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
  openPairWindow();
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
ipcMain.handle('pair:remove', () => { settings.setToken(null); conn?.close(); conn = null; state.paired = false; applyPreview(false, { announce: false }); push(); return true; });

function openPairWindow() {
  const w = new BrowserWindow({ width: 420, height: 640, resizable: false, title: 'ApeX koppeln', webPreferences: secure, icon: ICON });
  w.setMenu(null);
  w.loadFile(R('pair.html'));
}

function openOnboard() {
  const w = new BrowserWindow({ width: 520, height: 720, resizable: false, title: 'Willkommen bei ApeX', webPreferences: secure, icon: ICON });
  w.setMenu(null);
  w.loadFile(R('onboard.html'));
}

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
  const s = settings.load();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Chat öffnen', click: () => ipcMain.emit('chat:toggle') },
    { label: 'Aktivitäten', click: () => ipcMain.emit('panel:toggle') },
    { label: 'Mit ApeX koppeln …', click: openPairWindow },
    { type: 'separator' },
    { label: 'Nur Arbeitsordner', type: 'radio', checked: settings.permissionOf(s) === 'workspace', click: () => setPerm('workspace') },
    { label: 'Vor jeder Aktion fragen', type: 'radio', checked: settings.permissionOf(s) === 'ask', click: () => setPerm('ask') },
    { label: 'Voller Zugriff (Not-Aus bleibt)', type: 'radio', checked: settings.permissionOf(s) === 'full', click: () => setPerm('full') },
    { label: 'Bildschirm-Vorschau', type: 'checkbox', checked: !!s.previewEnabled, click: (item) => applyPreview(item.checked) },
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
  if (process.platform === 'darwin') app.dock?.hide();
  state.permission = settings.permissionOf();
  state.previewEnabled = !!settings.load().previewEnabled;
  createDock();
  createPill();
  if (!SMOKE) createChat();
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 18, height: 18 }));
  tray.setToolTip('ApeX');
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
  if (!settings.load().onboarded) openOnboard();
  else if (settings.getToken()) startConnection();
  else openPairWindow();
});

app.on('will-quit', () => { globalShortcut.unregisterAll(); preview.stopPreview(); conn?.close(); });
app.on('window-all-closed', (e) => e.preventDefault());
if (!app.requestSingleInstanceLock()) app.quit();

async function runSmoke() {
  const out = { start: false, pairCode: false, qr: false, chat: false, stop: false, preview: false };
  const report = (ok) => {
    const dir = process.env.APEX_SMOKE_OUT || join(app.getPath('temp'), 'apex-smoke');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'result.json'), JSON.stringify({ ok, ...out, platform: process.platform }, null, 2));
    app.exit(ok ? 0 : 1);
  };
  try {
    out.start = !!(dock && pill);
    const s = settings.load();
    const p = await pairing.start(s.server, `CI-${process.platform}`);
    out.pairCode = /^\d{6}$/.test(p.code);
    out.qr = typeof p.qrDataUrl === 'string' && p.qrDataUrl.startsWith('data:image');
    state.pairing = { code: p.code, expiresAt: p.expiresAt, qrDataUrl: p.qrDataUrl };
    push();
    const tok = await pairing.waitForToken(s.server, p, { every: 200 });
    settings.setToken(tok.token);
    startConnection();
    await new Promise((r) => setTimeout(r, 800));
    out.chat = state.online === 'online' || state.paired;
    beginControl('Smoke-Test');
    addLog('Smoke: Steuerung gestartet');
    emergencyStop('Smoke');
    out.stop = !state.controlling;
    applyPreview(true);
    await new Promise((r) => setTimeout(r, 600));
    out.preview = !!settings.load().previewEnabled;
    applyPreview(false);
    const ok = out.start && out.pairCode && out.qr && out.chat && out.stop && out.preview;
    report(ok);
  } catch (err) {
    out.error = String(err.message || err);
    report(false);
  }
}
