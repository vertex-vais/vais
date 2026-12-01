// ApeX Desktop ↔ Server: Nachrichten über WebSocket (JSON, eine Nachricht pro Frame).
// Ausführlich in PROTOCOL.md. Diese Datei prüft eingehende Nachrichten streng,
// bevor irgendetwas auf dem PC passiert.

const VERSION = 1;
const STATUS = { idle: '', thinking: '🤔', searching: '🔍', controlling: '🖱️', done: '✅' };
const ACTIONS = ['screenshot', 'move', 'click', 'double_click', 'scroll', 'type', 'key'];
const BUTTONS = ['left', 'right', 'middle'];
// Erlaubte Tasten für „key“ (Kombinationen mit +, z. B. „Control+C“)
const KEYS = /^(Control|Ctrl|Shift|Alt|Option|Meta|Cmd|Command|Super|Enter|Return|Tab|Escape|Esc|Backspace|Delete|Space|Up|Down|Left|Right|Home|End|PageUp|PageDown|F([1-9]|1[0-2])|[A-Za-z0-9])(\+(Control|Ctrl|Shift|Alt|Option|Meta|Cmd|Command|Super|Enter|Return|Tab|Escape|Esc|Backspace|Delete|Space|Up|Down|Left|Right|Home|End|PageUp|PageDown|F([1-9]|1[0-2])|[A-Za-z0-9]))*$/;

const isInt = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

// Prüft eine Aktion. Liefert { ok: true, action } oder { ok: false, error }.
function validateAction(a) {
  if (!a || typeof a !== 'object' || !ACTIONS.includes(a.kind)) return { ok: false, error: 'unbekannte Aktion' };
  const out = { kind: a.kind };
  if (['move', 'click', 'double_click'].includes(a.kind)) {
    if (!isInt(a.x, 0, 20000) || !isInt(a.y, 0, 20000)) return { ok: false, error: 'ungültige Position' };
    out.x = a.x;
    out.y = a.y;
    if (a.kind !== 'move') {
      const button = a.button ?? 'left';
      if (!BUTTONS.includes(button)) return { ok: false, error: 'ungültige Maustaste' };
      out.button = button;
    }
  }
  if (a.kind === 'scroll') {
    if (!isInt(a.dy ?? 0, -5000, 5000) || !isInt(a.dx ?? 0, -5000, 5000)) return { ok: false, error: 'ungültiges Scrollen' };
    out.dx = a.dx ?? 0;
    out.dy = a.dy ?? 0;
  }
  if (a.kind === 'type') {
    if (typeof a.text !== 'string' || !a.text.length || a.text.length > 2000) return { ok: false, error: 'ungültiger Text' };
    out.text = a.text;
  }
  if (a.kind === 'key') {
    if (typeof a.keys !== 'string' || !KEYS.test(a.keys)) return { ok: false, error: 'ungültige Taste' };
    out.keys = a.keys;
  }
  if (a.kind === 'screenshot') {
    out.display = isInt(a.display, 0, 16) ? a.display : 0;
    out.maxWidth = isInt(a.maxWidth, 320, 3840) ? a.maxWidth : 1600;
  }
  return { ok: true, action: out };
}

// Eingehende Server-Nachricht prüfen. Unbekanntes wird verworfen.
function parseServerMessage(raw) {
  let msg;
  try { msg = JSON.parse(String(raw)); } catch { return null; }
  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return null;
  switch (msg.type) {
    case 'welcome': return { type: 'welcome', user: String(msg.user ?? ''), device: String(msg.device ?? '') };
    case 'ping': return { type: 'ping' };
    case 'status': return msg.status in STATUS ? { type: 'status', status: msg.status, task: String(msg.task ?? '').slice(0, 200) } : null;
    case 'control.begin': return { type: 'control.begin', task: String(msg.task ?? '').slice(0, 200) };
    case 'queue': return { type: 'queue', action: String(msg.action ?? ''), id: msg.id };
    case 'approval': return { type: 'approval', id: Number(msg.id) || msg.id, decision: String(msg.decision ?? '') };
    case 'approval.request': return { type: 'approval.request', id: msg.id, summary: String(msg.summary ?? '').slice(0, 400), reason: String(msg.reason ?? '').slice(0, 300) };
    case 'control.end': return { type: 'control.end' };
    case 'action': {
      if (typeof msg.id !== 'string' || !/^[\w-]{1,64}$/.test(msg.id)) return null;
      const v = validateAction(msg.action);
      return v.ok ? { type: 'action', id: msg.id, action: v.action, reason: String(msg.reason ?? '').slice(0, 300) } : { type: 'invalid', id: msg.id, error: v.error };
    }
    case 'revoked': return { type: 'revoked' };
    default: return null;
  }
}

const hello = ({ token, device, version, platform, permission, previewEnabled }) => JSON.stringify({ type: 'hello', protocol: VERSION, token, device, version, platform, permission: permission || 'ask', previewEnabled: !!previewEnabled, capabilities: ACTIONS });
const result = (id, ok, data) => JSON.stringify(ok ? { type: 'result', id, ok: true, data } : { type: 'result', id, ok: false, error: String(data ?? 'Fehler') });
const stop = (reason) => JSON.stringify({ type: 'control.stop', reason });

// Kurzer deutscher Text für die Rückfrage „Darf ApeX …?“
function describeAction(a) {
  switch (a.kind) {
    case 'screenshot': return 'ein Bildschirmfoto machen';
    case 'move': return `die Maus nach (${a.x}, ${a.y}) bewegen`;
    case 'click': return `bei (${a.x}, ${a.y}) ${a.button === 'right' ? 'rechts' : ''}klicken`.replace('  ', ' ');
    case 'double_click': return `bei (${a.x}, ${a.y}) doppelklicken`;
    case 'scroll': return `scrollen (${a.dy > 0 ? 'nach unten' : a.dy < 0 ? 'nach oben' : 'seitlich'})`;
    case 'type': return `tippen: „${a.text.length > 60 ? `${a.text.slice(0, 60)}…` : a.text}“`;
    case 'key': return `die Tasten ${a.keys} drücken`;
    default: return a.kind;
  }
}

module.exports = { VERSION, STATUS, ACTIONS, validateAction, parseServerMessage, hello, result, stop, describeAction };
