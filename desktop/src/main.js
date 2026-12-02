// ApeX Desktop – Hauptfenster im Aufbau von OpenBot (Icon-Leiste, Bots-Liste, Chat, Bot-Einstellungen),
// Onboarding (Sprache → Koppeln), Chat direkt in der App über die ApeX-API mit dem Geräte-Schlüssel.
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
    ...state, askEachAction: settings.permissionOf(s) === 'ask', permission: settings.permissionOf(s), previewEnabled: !!s.previewEnabled,
    onboarded: !!s.onboarded, lang: s.lang === 'en' ? 'en' : 'de', version: app.getVersion(), device: state.device || pairing.deviceName(s.deviceName),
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
  const width = Math.min(1280, workArea.width - 40);
  const height = Math.min(820, workArea.height - 40);
  win = new BrowserWindow({
    width, height, minWidth: 860, minHeight: 560, show: false, title: 'ApeX', icon: ICON, backgroundColor: '#000000',
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset' }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#000000', symbolColor: '#e6e6e9', height: 36 } }),
    webPreferences: secure,
  });
  win.setMenu(null);
  win.loadFile(R('app.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.once('ready-to-show', () => { if (show && !SMOKE) win.show(); });
  // Schließen = in den Infobereich (ApeX bleibt für Aufträge erreichbar). Beenden über das Tray-Menü.
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); win.hide(); } });
  win.on('closed', () => { win = null; });
  return win;
}
let quitting = false;
app.on('before-quit', () => { quitting = true; });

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
ipcMain.handle('lang:set', (_e, lang) => { const s = settings.load(); s.lang = lang === 'en' ? 'en' : 'de'; settings.save(s); push(); return s.lang; });
ipcMain.handle('onboard:reset', () => { const s = settings.load(); s.onboarded = false; settings.save(s); pairAbort?.abort(); state.pairing = null; push(); return true; });
ipcMain.on('open:web', () => shell.openExternal(`${settings.load().server}/#apex-bot`));
ipcMain.on('open:updates', () => shell.openExternal('https://github.com/vertex-vais/vais/releases'));

function forgetPairing() {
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
  const s = settings.load();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'ApeX öffnen', click: () => createMain() },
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
  state.permission = settings.permissionOf();
  state.previewEnabled = !!settings.load().previewEnabled;
  createPill();
  createMain({ show: !SMOKE });
  tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 18, height: 18 }));
  tray.setToolTip('ApeX');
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
    await until("!document.getElementById('ob-pair').hidden");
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
    startConnection();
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
    await js("document.getElementById('toggle-settings').click()");
    await wait(500);
    await shot('06-bot-einstellungen');
    await js("document.getElementById('side').hidden = true; document.getElementById('new-bot-btn').click()");
    await wait(500);
    await shot('07-neuer-bot');
    await js("document.getElementById('nb-name').value='Recherche'; document.getElementById('nb-create').click()");
    await until("[...document.querySelectorAll('.bot-row b')].some(e => e.textContent === 'Recherche')", 5000);
    await js("document.getElementById('rail-settings').click()");
    await wait(400);
    await shot('08-einstellungen');
    await js("document.querySelector('[data-sec=account].set-link').click()");
    await wait(300);
    await shot('09-einstellungen-konto');
    await js("document.getElementById('set-close').click(); document.getElementById('rail-account').click()");
    await wait(300);
    await shot('10-konto-menue');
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
    out.unpair = r.server && !settings.getToken() && await until("!document.getElementById('ob-pair').hidden", 4000);
    await shot('11-nach-entkoppeln');
    const ok = out.start && out.pairCode && out.qr && out.chat && out.stop && out.preview && out.ui && out.uiChat && out.unpair;
    report(ok);
  } catch (err) {
    out.error = String(err.message || err);
    report(false);
  }
}
