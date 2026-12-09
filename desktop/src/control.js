// Führt geprüfte Aktionen auf dem PC aus.
// - Bildschirmfoto: Electron desktopCapturer (braucht auf dem Mac die Freigabe „Bildschirmaufnahme“).
// - Maus und Tastatur: @nut-tree-fork/nut-js (auf dem Mac die Freigabe „Bedienungshilfen“).
// Koordinaten sind logische Bildschirmpunkte des Hauptbildschirms (wie im Bildschirmfoto bei Faktor 1).
const { desktopCapturer, screen } = require('electron');

let nut = null;
function nutjs() {
  // Erst laden, wenn wirklich gesteuert wird (native Bibliothek)
  if (!nut) {
    try {
      nut = require('@nut-tree-fork/nut-js');
    } catch (err) {
      // z. B. ARM-Geräte (Raspberry Pi): die Maus-/Tastatur-Bibliothek gibt es dort noch nicht
      throw new Error(`Maus und Tastatur sind auf diesem Gerät (${process.platform}/${process.arch}) noch nicht verfügbar. Bildschirm ansehen funktioniert. (${String(err?.message ?? err).slice(0, 80)})`);
    }
    nut.mouse.config.mouseSpeed = 1500;
    nut.keyboard.config.autoDelayMs = 15;
  }
  return nut;
}

const KEY_NAMES = {
  control: 'LeftControl', ctrl: 'LeftControl', shift: 'LeftShift', alt: 'LeftAlt', option: 'LeftAlt',
  meta: 'LeftSuper', cmd: 'LeftCmd', command: 'LeftCmd', super: 'LeftSuper',
  enter: 'Enter', return: 'Return', tab: 'Tab', escape: 'Escape', esc: 'Escape', backspace: 'Backspace', delete: 'Delete',
  space: 'Space', up: 'Up', down: 'Down', left: 'Left', right: 'Right', home: 'Home', end: 'End', pageup: 'PageUp', pagedown: 'PageDown',
};
function toKey(name, Key) {
  const n = name.toLowerCase();
  if (KEY_NAMES[n]) return Key[KEY_NAMES[n]] ?? Key.LeftSuper;
  if (/^f([1-9]|1[0-2])$/.test(n)) return Key[n.toUpperCase()];
  if (/^[a-z]$/.test(n)) return Key[n.toUpperCase()];
  if (/^[0-9]$/.test(n)) return Key[`Num${n}`];
  throw new Error(`Taste ${name} unbekannt`);
}

const isSmoke = () => process.env.APEX_SMOKE === '1' || process.argv.includes('--smoke');

async function screenshot({ display = 0, maxWidth = 1600 }) {
  if (isSmoke()) return { mime: 'image/jpeg', base64: 'AAAA', width: 320, height: 180, scale: 1, bounds: { x: 0, y: 0, width: 320, height: 180 } };
  const displays = screen.getAllDisplays();
  const d = displays[display] ?? screen.getPrimaryDisplay();
  const scale = Math.min(1, maxWidth / d.size.width);
  const size = { width: Math.round(d.size.width * scale), height: Math.round(d.size.height * scale) };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
  const src = sources.find((s) => String(s.display_id) === String(d.id)) ?? sources[display] ?? sources[0];
  if (!src) throw new Error('Kein Bildschirm gefunden (Freigabe für Bildschirmaufnahme fehlt?)');
  const jpeg = src.thumbnail.toJPEG(70);
  return { mime: 'image/jpeg', base64: jpeg.toString('base64'), width: size.width, height: size.height, scale, bounds: d.bounds };
}

async function run(action, { signal } = {}) {
  if (signal?.aborted) throw new Error('gestoppt');
  if (isSmoke()) return action.kind === 'screenshot' ? screenshot(action) : { done: true, smoke: true };
  if (action.kind === 'screenshot') return screenshot(action);
  if (action.kind === 'open_url') {
    const { app, shell } = require('electron');
    return require('./browser.js').open({ url: action.url, browser: action.browser, profile: action.profile, root: app.getPath('userData'), openExternal: (u) => shell.openExternal(u) });
  }
  const { mouse, keyboard, Point, Button, Key } = nutjs();
  const button = { left: Button.LEFT, right: Button.RIGHT, middle: Button.MIDDLE }[action.button ?? 'left'];
  switch (action.kind) {
    case 'move':
      await mouse.setPosition(new Point(action.x, action.y));
      return { done: true };
    case 'click':
      await mouse.setPosition(new Point(action.x, action.y));
      await mouse.click(button);
      return { done: true };
    case 'double_click':
      await mouse.setPosition(new Point(action.x, action.y));
      await mouse.doubleClick(button);
      return { done: true };
    case 'scroll':
      if (action.dy > 0) await mouse.scrollDown(action.dy);
      if (action.dy < 0) await mouse.scrollUp(-action.dy);
      if (action.dx > 0) await mouse.scrollRight(action.dx);
      if (action.dx < 0) await mouse.scrollLeft(-action.dx);
      return { done: true };
    case 'type':
      await keyboard.type(action.text);
      return { done: true };
    case 'key': {
      const keys = action.keys.split('+').map((k) => toKey(k, Key));
      await keyboard.pressKey(...keys);
      await keyboard.releaseKey(...keys.reverse());
      return { done: true };
    }
    default:
      throw new Error('unbekannte Aktion');
  }
}

module.exports = { run, screenshot };
