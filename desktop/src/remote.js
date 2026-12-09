// Fernsteuerung vom Browser (Hauptprozess). Aus, bis man sie am PC erlaubt. Jede Sitzung wird am PC bestätigt
// (wenn „Vor jeder Sitzung fragen“ an ist oder ein Mitglied steuert). Während der Sitzung: Leuchtrahmen,
// Island „Fernsteuerung aktiv – Beenden“, Not-Aus beendet sofort. Bild per WebRTC, sonst JPEGs über den Server.
const { BrowserWindow, desktopCapturer, screen, clipboard, ipcMain, dialog } = require('electron');
const { join } = require('node:path');
const { cleanRemoteInput } = require('./protocol.js');

function createRemote({ send, settings, onActive, onEnded, log, icon, smoke, webPrefs }) {
  let cur = null; // { sid, by, started, rtc: BrowserWindow|null, mode, frameTimer, clipTimer, lastClip, queue: Promise }
  let pendingSid = null;
  let nut = null;

  const allowedHere = () => !!settings.load().remoteAllowed;
  const answer = (sid, accept, reason) => send({ type: 'remote.answer', sid, accept, reason });

  async function onRequest(msg) {
    if (!allowedHere()) { answer(msg.sid, false, 'Am PC ist Fernsteuerung aus'); log('Fernsteuerung abgelehnt (am PC aus)'); return; }
    if ((settings.load().grants || {}).input === false) { answer(msg.sid, false, 'Klicken und Tippen ist am PC nicht erlaubt'); return; }
    if (cur || pendingSid) { answer(msg.sid, false, 'Am PC läuft schon eine Sitzung'); return; }
    pendingSid = msg.sid;
    let ok = true;
    // Unbeaufsichtigt nur, wenn es hier am PC ausdrücklich eingeschaltet ist und der Besitzer selbst steuert.
    const unattended = !msg.ask && msg.owner && !!settings.load().remoteUnattended;
    if (!unattended && !smoke) {
      const r = await dialog.showMessageBox({
        type: 'question', title: 'Fernsteuerung', icon,
        message: msg.owner ? 'Du möchtest diesen PC vom Browser aus steuern.' : `${msg.by} möchte diesen PC steuern.`,
        detail: `Angefragt von ${msg.by}. Maus, Tastatur und Zwischenablage werden übertragen. Beenden jederzeit über die Insel oben oder den Not-Aus (Strg+Umschalt+Esc).`,
        buttons: ['Erlauben', 'Ablehnen'], defaultId: 1, cancelId: 1, noLink: true,
      });
      ok = r.response === 0;
    }
    if (pendingSid !== msg.sid) return; // inzwischen abgelaufen oder beendet
    pendingSid = null;
    if (!ok) { answer(msg.sid, false, 'Am PC abgelehnt'); log('Fernsteuerung abgelehnt'); return; }
    cur = { sid: msg.sid, by: msg.by, started: Date.now(), rtc: null, mode: 'relay', lastClip: null, queue: Promise.resolve(), learn: !!msg.learn, titles: new Set() };
    answer(msg.sid, true);
    try { cur.lastClip = clipboard.readText(); } catch { cur.lastClip = ''; }
    startFrames();
    cur.clipTimer = setInterval(watchClip, 1500);
    // „Aus meinem Browsen lernen“ (Server-Einstellung): nur Fenstertitel sammeln, der Server behält nur Seiten-/App-Namen.
    if (cur.learn && !smoke) cur.titleTimer = setInterval(sampleTitle, 5000);
    log(`Fernsteuerung aktiv (${msg.by})${unattended ? ' – unbeaufsichtigt' : ''}`);
    onActive(msg.by);
  }

  // ── Bild (Ersatzweg) ─────────────────────────────
  function display() { return screen.getPrimaryDisplay(); }
  async function grab() {
    const d = display();
    const scale = Math.min(1, 1280 / Math.max(1, d.size.width));
    const size = { width: Math.round(d.size.width * scale), height: Math.round(d.size.height * scale) };
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    const src = sources.find((s) => String(s.display_id) === String(d.id)) ?? sources[0];
    if (!src || src.thumbnail.isEmpty()) return null;
    return { b64: src.thumbnail.toJPEG(55).toString('base64'), w: d.size.width, h: d.size.height };
  }
  function startFrames() {
    if (!cur || cur.frameTimer) return;
    let busy = false;
    cur.frameTimer = setInterval(async () => {
      if (!cur || cur.mode === 'rtc' || busy) return;
      busy = true;
      try { const f = smoke ? { b64: '/9j/', w: 320, h: 180 } : await grab(); if (f && cur) send({ type: 'remote.frame', sid: cur.sid, base64: f.b64, w: f.w, h: f.h }); } catch { /* nächster */ }
      busy = false;
    }, 350);
  }
  function watchClip() {
    if (!cur) return;
    let txt = '';
    try { txt = clipboard.readText(); } catch { return; }
    if (txt && txt !== cur.lastClip && txt.length <= 20000) send({ type: 'remote.clip', sid: cur.sid, text: txt });
    cur.lastClip = txt;
  }

  // ── WebRTC (verstecktes Fenster, eigenes Preload) ───────
  function rtcWin() {
    if (cur.rtc && !cur.rtc.isDestroyed()) return cur.rtc;
    const w = new BrowserWindow({ show: false, width: 200, height: 120, webPreferences: { ...webPrefs(), preload: join(__dirname, 'rtc-preload.js'), backgroundThrottling: false } });
    w.webContents.session.setPermissionRequestHandler((wc, perm, cb) => cb(wc === w.webContents && perm === 'media'));
    w.loadFile(join(__dirname, '..', 'renderer', 'rtc.html'));
    cur.rtc = w;
    cur.rtcReady = new Promise((r) => w.webContents.once('did-finish-load', r));
    return w;
  }
  async function onSignal(msg) {
    if (!cur || msg.sid !== cur.sid) return;
    const w = rtcWin();
    await cur.rtcReady;
    if (!w.isDestroyed()) w.webContents.send('rtc:signal', msg.data);
  }
  const fromRtc = (e) => cur?.rtc && !cur.rtc.isDestroyed() && e.sender === cur.rtc.webContents;
  ipcMain.handle('rtc:source', async (e) => {
    if (!fromRtc(e)) return null;
    const d = display();
    const s = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } });
    return (s.find((x) => String(x.display_id) === String(d.id)) ?? s[0])?.id ?? null;
  });
  ipcMain.on('rtc:signal', (e, data) => { if (fromRtc(e) && data && typeof data === 'object') send({ type: 'remote.signal', sid: cur.sid, data }); });
  ipcMain.on('rtc:mode', (e, mode) => {
    if (!fromRtc(e)) return;
    cur.mode = mode === 'rtc' ? 'rtc' : 'relay';
    send({ type: 'remote.mode', sid: cur.sid, mode: cur.mode });
  });
  ipcMain.on('rtc:input', (e, events) => { if (fromRtc(e) && Array.isArray(events)) onInput({ sid: cur.sid, events: events.slice(0, 60).map(cleanRemoteInput).filter(Boolean) }); });
  ipcMain.on('remote:end', () => end('Am PC beendet'));

  // ── Eingaben ausführen ───────────────────────────
  function lib() {
    if (!nut) {
      nut = require('@nut-tree-fork/nut-js');
      nut.keyboard.config.autoDelayMs = 4;
    }
    return nut;
  }
  function pt(x, y) {
    const d = display();
    const f = process.platform === 'darwin' ? 1 : d.scaleFactor || 1;
    return new (lib().Point)(Math.round((d.bounds.x + x * d.bounds.width) * f), Math.round((d.bounds.y + y * d.bounds.height) * f));
  }
  const KEYMAP = { control: 'LeftControl', ctrl: 'LeftControl', shift: 'LeftShift', alt: 'LeftAlt', meta: 'LeftSuper', cmd: 'LeftCmd', super: 'LeftSuper', enter: 'Enter', tab: 'Tab', escape: 'Escape', backspace: 'Backspace', delete: 'Delete', insert: 'Insert', space: 'Space', up: 'Up', down: 'Down', left: 'Left', right: 'Right', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown', capslock: 'CapsLock' };
  function key(name, Key) {
    const n = name.toLowerCase();
    if (KEYMAP[n]) return Key[KEYMAP[n]];
    if (/^f([1-9]|1[0-2])$/.test(n)) return Key[n.toUpperCase()];
    if (/^[a-z]$/.test(n)) return Key[n.toUpperCase()];
    if (/^[0-9]$/.test(n)) return Key[`Num${n}`];
    return null;
  }
  async function exec(ev) {
    if (smoke) return;
    const { mouse, keyboard, Button, Key } = lib();
    const btn = { left: Button.LEFT, right: Button.RIGHT, middle: Button.MIDDLE }[ev.b || 'left'];
    switch (ev.t) {
      case 'move': await mouse.setPosition(pt(ev.x, ev.y)); break;
      case 'down': await mouse.setPosition(pt(ev.x, ev.y)); await mouse.pressButton(btn); break;
      case 'up': await mouse.setPosition(pt(ev.x, ev.y)); await mouse.releaseButton(btn); break;
      case 'click': await mouse.setPosition(pt(ev.x, ev.y)); if (ev.n === 2) await mouse.doubleClick(btn); else await mouse.click(btn); break;
      case 'wheel': {
        // ev.dy/dx = Rasten. Windows will Wheel-Delta (120 je Raste), macOS Pixel, Linux Klicks.
        const f = process.platform === 'win32' ? 120 : process.platform === 'darwin' ? 40 : 1;
        if (ev.dy > 0) await mouse.scrollDown(ev.dy * f); else if (ev.dy < 0) await mouse.scrollUp(-ev.dy * f);
        if (ev.dx > 0) await mouse.scrollRight(ev.dx * f); else if (ev.dx < 0) await mouse.scrollLeft(-ev.dx * f);
        break;
      }
      case 'key': {
        const keys = ev.k.split('+').map((k) => key(k, Key)).filter((k) => k != null);
        if (!keys.length) break;
        await keyboard.pressKey(...keys);
        await keyboard.releaseKey(...keys.reverse());
        break;
      }
      case 'text': await keyboard.type(ev.s); break;
      default:
    }
  }
  function onInput(msg) {
    if (!cur || msg.sid !== cur.sid || !allowedHere()) return;
    const s = cur;
    for (const ev of msg.events) s.queue = s.queue.then(() => (cur === s ? exec(ev) : null)).catch(() => {});
  }
  function onClipboard(msg) {
    if (!cur || msg.sid !== cur.sid) return;
    clipboard.writeText(msg.text);
    cur.lastClip = msg.text;
    if (msg.paste) onInput({ sid: cur.sid, events: [{ t: 'key', k: process.platform === 'darwin' ? 'Cmd+V' : 'Control+V' }] });
  }

  async function sampleTitle() {
    if (!cur || cur.titles.size >= 40) return;
    try {
      const w = await lib().getActiveWindow();
      const title = String(await w.title || '').trim();
      if (title && cur) cur.titles.add(title.slice(0, 200));
    } catch { /* egal */ }
  }

  function end(reason = 'beendet', { tellServer = true } = {}) {
    if (pendingSid && !cur) { if (tellServer) answer(pendingSid, false, reason); pendingSid = null; return; }
    if (!cur) return;
    const s = cur;
    cur = null;
    clearInterval(s.frameTimer); clearInterval(s.clipTimer); clearInterval(s.titleTimer);
    if (s.learn && s.titles?.size) send({ type: 'remote.visits', sid: s.sid, titles: [...s.titles] });
    if (s.rtc && !s.rtc.isDestroyed()) s.rtc.destroy();
    // gedrückte Tasten/Maustasten lösen
    if (!smoke && nut) { const { mouse, Button } = nut; mouse.releaseButton(Button.LEFT).catch(() => {}); }
    if (tellServer) send({ type: 'remote.end', sid: s.sid, reason });
    log(`Fernsteuerung beendet (${reason})`);
    onEnded();
  }

  function onServer(msg) {
    switch (msg.type) {
      case 'remote.request': onRequest(msg).catch(() => answer(msg.sid, false, 'Fehler am PC')); return true;
      case 'remote.input': onInput(msg); return true;
      case 'remote.signal': onSignal(msg).catch(() => {}); return true;
      case 'remote.clipboard': onClipboard(msg); return true;
      case 'remote.end': if (cur?.sid === msg.sid || pendingSid === msg.sid) { if (pendingSid === msg.sid) pendingSid = null; end(msg.reason || 'beendet', { tellServer: false }); } return true;
      default: return false;
    }
  }

  return { onServer, end, active: () => !!cur, info: () => (cur ? { by: cur.by, started: cur.started, mode: cur.mode } : null) };
}

module.exports = { createRemote };
