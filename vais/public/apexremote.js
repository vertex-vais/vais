// ApeX Bot – Fernsteuerung im Browser: Bild per WebRTC (Signale über den ApeX-Server) oder als Bilder über den Server.
// Maus, Touch, Tastatur und Zwischenablage gehen nur an eine Sitzung, die am PC bestätigt wurde.
import { t } from './i18n.js';

const $ = (sel, root = document) => root.querySelector(sel);
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
const KEYS = { Enter: 'Enter', Tab: 'Tab', Escape: 'Escape', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', CapsLock: 'CapsLock', ' ': 'Space' };

let toast;
let S = null; // aktive Sitzung
let targets = [];

async function req(method, url, body) {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || t('Das hat nicht geklappt.', 'That did not work.'));
  return data;
}

function info(text, kind = '') {
  const el = $('#ab-rinfo');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'msg' + (kind ? ` ${kind}` : '');
}

function paintButtons() {
  const on = !!S;
  $('#ab-rgo').hidden = on;
  $('#ab-rstop').hidden = !on;
  $('#ab-rbar').hidden = !(S && S.status === 'active');
  $('#ab-rstage').classList.toggle('live', !!(S && S.status === 'active'));
  $('#ab-rdev').disabled = on;
  const badge = $('#ab-rbadge');
  badge.textContent = !S ? t('Bereit', 'Ready') : S.status === 'pending' ? t('Warte auf PC…', 'Waiting for PC…') : S.mode === 'rtc' ? t('Live · direkt', 'Live · direct') : t('Live · über Server', 'Live · via server');
  badge.classList.toggle('live', !!(S && S.status === 'active'));
}

export async function loadTargets() {
  try {
    const r = await req('GET', '/api/desktop/remote-targets');
    targets = r.devices || [];
    const sel = $('#ab-rdev');
    if (!sel) return;
    const keep = sel.value;
    sel.innerHTML = targets.map((d) => `<option value="${d.id}"></option>`).join('');
    [...sel.options].forEach((o, i) => { const d = targets[i]; o.textContent = `${d.name}${d.shared ? ` · ${t('geteilt', 'shared')}` : ''}${d.online ? ' ●' : ''}`; });
    if (keep && targets.some((d) => String(d.id) === keep)) sel.value = keep;
    const d = targets.find((x) => String(x.id) === sel.value);
    const st = $('#ab-rstate');
    if (st) { st.hidden = !d; st.classList.toggle('on', !!d?.online); st.textContent = d ? (d.online ? t('PC online', 'PC online') : t('PC offline', 'PC offline')) : ''; }
    $('#ab-rgo').disabled = !d || !d.online;
    const who = $('#ab-rwho'); if (who && r.remoteWho) who.value = r.remoteWho;
    const ask = $('#ab-rask'); if (ask) ask.checked = r.remoteAsk !== false;
  } catch { /* offline */ }
}

// ── Sitzung ───────────────────────────────────────
async function start() {
  const id = Number($('#ab-rdev')?.value);
  if (!id) return;
  info('');
  try {
    const r = await req('POST', '/api/desktop/remote/start', { deviceId: id });
    S = { sid: r.sid, status: r.status, after: 0, mode: 'relay', q: [], sending: false, pc: null, dc: null, frameBusy: false, clipAt: 0, buttons: new Set() };
    info(t('Bitte am PC bestätigen. Dort erscheint eine Rückfrage.', 'Please confirm on the PC. A prompt appears there.'));
    paintButtons();
    poll();
  } catch (err) { info(err.message, 'err'); }
}

async function stop(reason) {
  const s = S;
  if (!s) return;
  S = null;
  clearTimeout(s.pollT); clearTimeout(s.frameT); clearInterval(s.flushT);
  try { s.dc?.close(); s.pc?.close(); } catch { /* egal */ }
  const v = $('#ab-rvideo'); if (v) { v.srcObject = null; v.hidden = true; }
  const img = $('#ab-rimg'); if (img) { if (img.dataset.url) URL.revokeObjectURL(img.dataset.url); img.removeAttribute('src'); img.hidden = true; }
  unlock();
  if (reason !== 'remote') req('POST', `/api/desktop/remote/${s.sid}/end`).catch(() => {});
  paintButtons();
  loadTargets();
}

async function poll() {
  const s = S;
  if (!s) return;
  try {
    const r = await req('GET', `/api/desktop/remote/${s.sid}?after=${s.after}`);
    if (S !== s) return;
    for (const sig of r.signals || []) { s.after = Math.max(s.after, sig.n); onSignal(s, sig.data); }
    if (r.status === 'active' && s.status !== 'active') begin(s);
    s.status = r.status;
    if (r.clip && r.clipAt > s.clipAt) { s.clipAt = r.clipAt; showPcClip(r.clip); }
    if (r.status === 'denied' || r.status === 'ended') {
      info(r.reason ? `${t('Beendet', 'Ended')}: ${r.reason}` : t('Beendet.', 'Ended.'), r.status === 'denied' ? 'err' : '');
      stop('remote');
      return;
    }
    paintButtons();
  } catch (err) {
    if (/nicht gefunden|not found/i.test(err.message)) { info(t('Sitzung beendet.', 'Session ended.')); stop('remote'); return; }
  }
  if (S === s) s.pollT = setTimeout(poll, s.status === 'active' ? 1000 : 700);
}

function begin(s) {
  info(t('Verbunden. Klicke ins Bild, um zu steuern. „Sperren“ fängt auch Tastenkürzel ab.', 'Connected. Click into the picture to control. “Lock” also captures shortcuts.'), 'ok');
  $('#ab-rprev').hidden = true;
  $('#ab-roff').hidden = true;
  relayFrames(s);
  s.flushT = setInterval(() => flush(s), 40);
  rtc(s).catch(() => {});
  $('#ab-rstage').focus();
}

// Ersatzweg: Bilder über den Server, solange WebRTC nicht steht
async function relayFrames(s) {
  if (S !== s || s.mode === 'rtc') return;
  const img = $('#ab-rimg');
  try {
    const res = await fetch(`/api/desktop/remote/${s.sid}/frame`, { cache: 'no-store' });
    if (res.ok && S === s && s.mode !== 'rtc') {
      const url = URL.createObjectURL(await res.blob());
      const prev = img.dataset.url;
      img.src = url; img.dataset.url = url; img.hidden = false;
      if (prev) URL.revokeObjectURL(prev);
    }
  } catch { /* weiter */ }
  if (S === s && s.mode !== 'rtc') s.frameT = setTimeout(() => relayFrames(s), 220);
}

async function rtc(s) {
  if (!window.RTCPeerConnection) return;
  const pc = new RTCPeerConnection({ iceServers: ICE });
  s.pc = pc;
  pc.addTransceiver('video', { direction: 'recvonly' });
  const dc = pc.createDataChannel('input', { ordered: true });
  s.dc = dc;
  pc.ontrack = (e) => { const v = $('#ab-rvideo'); v.srcObject = e.streams[0] || new MediaStream([e.track]); v.play?.().catch(() => {}); };
  pc.onicecandidate = (e) => { if (e.candidate && S === s) req('POST', `/api/desktop/remote/${s.sid}/signal`, { data: { type: 'ice', candidate: e.candidate.toJSON() } }).catch(() => {}); };
  const setMode = () => {
    if (S !== s) return;
    const ok = pc.connectionState === 'connected' && dc.readyState === 'open';
    const was = s.mode;
    s.mode = ok ? 'rtc' : 'relay';
    $('#ab-rvideo').hidden = !ok;
    $('#ab-rimg').hidden = ok;
    if (was === 'rtc' && !ok) relayFrames(s);
    paintButtons();
  };
  pc.onconnectionstatechange = setMode;
  dc.onopen = setMode; dc.onclose = setMode;
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await req('POST', `/api/desktop/remote/${s.sid}/signal`, { data: { type: 'offer', sdp: offer.sdp } });
}

function onSignal(s, d) {
  if (!s.pc || !d) return;
  if (d.type === 'answer' && typeof d.sdp === 'string') s.pc.setRemoteDescription({ type: 'answer', sdp: d.sdp }).catch(() => {});
  else if (d.type === 'ice' && d.candidate) s.pc.addIceCandidate(d.candidate).catch(() => {});
}

// ── Eingaben ──────────────────────────────────────
function push(ev) {
  if (!S || S.status !== 'active') return;
  const q = S.q;
  if (ev.t === 'move' && q.length && q[q.length - 1].t === 'move') q[q.length - 1] = ev; // nur letzte Position
  else q.push(ev);
  if (q.length > 200) q.splice(0, q.length - 200);
}
async function flush(s) {
  if (S !== s || !s.q.length) return;
  if (s.mode === 'rtc' && s.dc?.readyState === 'open') {
    while (s.q.length) s.dc.send(JSON.stringify({ events: s.q.splice(0, 60) }));
    return;
  }
  if (s.sending) return;
  s.sending = true;
  const events = s.q.splice(0, 60);
  try { await req('POST', `/api/desktop/remote/${s.sid}/input`, { events }); } catch { /* verworfen */ }
  s.sending = false;
}

// Position im Bild (object-fit: contain) → 0…1
function pos(e) {
  const v = $('#ab-rvideo');
  const media = !v.hidden ? v : $('#ab-rimg');
  const r = media.getBoundingClientRect();
  const nw = media.videoWidth || media.naturalWidth || r.width;
  const nh = media.videoHeight || media.naturalHeight || r.height;
  const k = Math.min(r.width / nw, r.height / nh);
  const w = nw * k; const h = nh * k;
  const x = (e.clientX - r.left - (r.width - w) / 2) / w;
  const y = (e.clientY - r.top - (r.height - h) / 2) / h;
  if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null;
  return { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 };
}
const BTN = ['left', 'middle', 'right'];

let touch = { pts: new Map(), start: 0, sx: 0, sy: 0, moved: false, lp: null, lastTap: 0, wheelY: null };
function wireStage() {
  const st = $('#ab-rstage');
  st.addEventListener('contextmenu', (e) => { if (S) e.preventDefault(); });
  st.addEventListener('pointerdown', (e) => {
    if (!S || S.status !== 'active') return;
    st.focus();
    const p = pos(e);
    if (e.pointerType === 'touch') { onTouchDown(e, p); return; }
    if (!p) return;
    e.preventDefault();
    st.setPointerCapture?.(e.pointerId);
    const b = BTN[e.button] || 'left';
    S.buttons.add(b);
    push({ t: 'down', ...p, b });
  });
  st.addEventListener('pointermove', (e) => {
    if (!S || S.status !== 'active') return;
    const p = pos(e);
    if (e.pointerType === 'touch') { onTouchMove(e, p); return; }
    if (p) push({ t: 'move', ...p });
  });
  st.addEventListener('pointerup', (e) => {
    if (!S || S.status !== 'active') return;
    const p = pos(e);
    if (e.pointerType === 'touch') { onTouchUp(e, p); return; }
    const b = BTN[e.button] || 'left';
    S.buttons.delete(b);
    if (p) push({ t: 'up', ...p, b });
  });
  st.addEventListener('pointercancel', (e) => { touch.pts.delete(e.pointerId); clearTimeout(touch.lp); });
  st.addEventListener('wheel', (e) => {
    if (!S || S.status !== 'active') return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 1 : e.deltaMode === 2 ? 10 : 1 / 100;
    const dy = Math.max(-10, Math.min(10, Math.round(e.deltaY * unit) || Math.sign(e.deltaY)));
    const dx = Math.max(-10, Math.min(10, Math.round(e.deltaX * unit) || Math.sign(e.deltaX)));
    if (dx || dy) push({ t: 'wheel', dx, dy });
  }, { passive: false });
  st.addEventListener('keydown', onKey);
  st.addEventListener('paste', (e) => {
    if (!S || S.status !== 'active') return;
    const text = e.clipboardData?.getData('text/plain');
    if (!text) return;
    e.preventDefault();
    req('POST', `/api/desktop/remote/${S.sid}/clipboard`, { text, paste: true }).catch(() => {});
  });
}

// Touch: Tippen = Klick, doppelt tippen = Doppelklick, lange drücken = Rechtsklick, ein Finger ziehen = Zeiger, zwei Finger = scrollen
function onTouchDown(e, p) {
  e.preventDefault();
  touch.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touch.pts.size === 2) { clearTimeout(touch.lp); touch.wheelY = avgY(); return; }
  touch.start = Date.now(); touch.sx = e.clientX; touch.sy = e.clientY; touch.moved = false; touch.p = p;
  clearTimeout(touch.lp);
  touch.lp = setTimeout(() => { if (!touch.moved && touch.p) { push({ t: 'click', ...touch.p, b: 'right' }); touch.used = true; } }, 550);
  touch.used = false;
  if (p) push({ t: 'move', ...p });
}
const avgY = () => [...touch.pts.values()].reduce((a, b) => a + b.y, 0) / touch.pts.size;
function onTouchMove(e, p) {
  if (!touch.pts.has(e.pointerId)) return;
  touch.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touch.pts.size >= 2) {
    const y = avgY();
    const d = (touch.wheelY - y) / 30;
    if (Math.abs(d) >= 1) { push({ t: 'wheel', dx: 0, dy: Math.trunc(d) }); touch.wheelY = y; }
    touch.moved = true;
    return;
  }
  if (Math.hypot(e.clientX - touch.sx, e.clientY - touch.sy) > 10) { touch.moved = true; clearTimeout(touch.lp); }
  if (p) { push({ t: 'move', ...p }); touch.p = p; }
}
function onTouchUp(e, p) {
  const multi = touch.pts.size > 1;
  touch.pts.delete(e.pointerId);
  clearTimeout(touch.lp);
  if (multi || touch.used || touch.moved) return;
  const at = p || touch.p;
  if (!at) return;
  const now = Date.now();
  if (now - touch.lastTap < 350) { push({ t: 'click', ...at, b: 'left', n: 2 }); touch.lastTap = 0; return; }
  touch.lastTap = now;
  push({ t: 'click', ...at, b: 'left' });
}

function onKey(e) {
  if (!S || S.status !== 'active') return;
  if (e.isComposing) return;
  const alt = e.getModifierState?.('AltGraph');
  if (e.key.length === 1 && (!(e.ctrlKey || e.metaKey || e.altKey) || alt)) {
    e.preventDefault();
    push({ t: 'text', s: e.key });
    return;
  }
  let main = KEYS[e.key] || (/^F([1-9]|1[0-2])$/.test(e.key) ? e.key : null);
  if (!main && (e.ctrlKey || e.metaKey || e.altKey)) {
    const m = /^(Key([A-Z])|Digit([0-9]))$/.exec(e.code);
    if (m) main = m[2] || m[3];
  }
  if (!main) return;
  e.preventDefault();
  const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Meta'].filter(Boolean);
  push({ t: 'key', k: [...mods, main].join('+') });
}

// ── Sperren (Vollbild + Tastatur abfangen) ────────
async function lock() {
  const st = $('#ab-rstage');
  try { await st.requestFullscreen?.({ navigationUI: 'hide' }); } catch { /* Browser erlaubt es nicht */ }
  try { await navigator.keyboard?.lock?.(); } catch { /* nicht überall verfügbar */ }
  document.body.classList.add('ab-rlocked');
  $('#ab-rlock').setAttribute('aria-pressed', 'true');
  st.focus();
  toast?.(t('Gesperrt: Tastenkürzel gehen an den PC. Esc gedrückt halten zum Entsperren.', 'Locked: shortcuts go to the PC. Hold Esc to unlock.'));
}
function unlock() {
  try { navigator.keyboard?.unlock?.(); } catch { /* egal */ }
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  document.body.classList.remove('ab-rlocked');
  $('#ab-rlock')?.setAttribute('aria-pressed', 'false');
}

function showPcClip(text) {
  const box = $('#ab-rpcclip');
  if (!box) return;
  box.hidden = false;
  $('#ab-rpcclip-t').textContent = text.length > 300 ? `${text.slice(0, 300)}…` : text;
  box.dataset.text = text;
}

function quick(k) {
  if (!S) return;
  if (k === 'hold') {
    const on = !S.buttons.has('hold');
    const b = $('#ab-rhold');
    const p = S.lastPos || { x: 0.5, y: 0.5 };
    if (on) { S.buttons.add('hold'); push({ t: 'down', ...p, b: 'left' }); } else { S.buttons.delete('hold'); push({ t: 'up', ...p, b: 'left' }); }
    b.setAttribute('aria-pressed', String(on));
    return;
  }
  push({ t: 'key', k });
}

export function initRemote(opts = {}) {
  toast = opts.toast;
  if (!$('#ab-rstage')) return;
  wireStage();
  $('#ab-rgo').addEventListener('click', start);
  $('#ab-rstop').addEventListener('click', () => { stop(); info(t('Beendet.', 'Ended.')); });
  $('#ab-rdev').addEventListener('change', () => loadTargets());
  $('#ab-rlock').addEventListener('click', () => (document.body.classList.contains('ab-rlocked') ? unlock() : lock()));
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('ab-rlocked')) unlock(); });
  $('#ab-rfull').addEventListener('click', () => { const st = $('#ab-rstage'); if (document.fullscreenElement) document.exitFullscreen(); else st.requestFullscreen?.().catch(() => {}); });
  $('#ab-rkbd').addEventListener('click', () => { const i = $('#ab-rkbdin'); i.value = ''; i.focus(); });
  $('#ab-rkbdin').addEventListener('input', (e) => {
    const v = e.target.value;
    if (v) push({ t: 'text', s: v.slice(0, 500) });
    e.target.value = '';
  });
  $('#ab-rkbdin').addEventListener('keydown', (e) => { if (['Enter', 'Backspace', 'Tab', 'Escape'].includes(e.key)) { e.preventDefault(); push({ t: 'key', k: KEYS[e.key] }); } });
  $('#ab-rclipbtn').addEventListener('click', () => { const c = $('#ab-rclip'); c.hidden = !c.hidden; });
  $('#ab-rclipsend').addEventListener('click', async () => {
    if (!S) return;
    const text = $('#ab-rcliptext').value;
    if (!text) return;
    await req('POST', `/api/desktop/remote/${S.sid}/clipboard`, { text, paste: false }).then(() => toast?.(t('In die Zwischenablage des PCs gelegt.', 'Put on the PC’s clipboard.'))).catch((e) => info(e.message, 'err'));
  });
  $('#ab-rclippaste').addEventListener('click', async () => {
    if (!S) return;
    const text = $('#ab-rcliptext').value;
    if (!text) return;
    await req('POST', `/api/desktop/remote/${S.sid}/clipboard`, { text, paste: true }).catch((e) => info(e.message, 'err'));
  });
  $('#ab-rpcclip-copy').addEventListener('click', async () => {
    const text = $('#ab-rpcclip').dataset.text || '';
    try { await navigator.clipboard.writeText(text); toast?.(t('Kopiert.', 'Copied.')); } catch { info(t('Kopieren nicht erlaubt.', 'Copy not allowed.'), 'err'); }
  });
  document.querySelectorAll('[data-rkey]').forEach((b) => b.addEventListener('click', () => quick(b.dataset.rkey)));
  $('#ab-rstage').addEventListener('pointermove', (e) => { if (S) { const p = pos(e); if (p) S.lastPos = p; } });
  window.addEventListener('pagehide', () => { if (S) navigator.sendBeacon?.(`/api/desktop/remote/${S.sid}/end`); });
}

export function remoteActive() { return !!S; }
export function endRemote() { if (S) stop(); }
