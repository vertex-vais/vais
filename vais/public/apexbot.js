import { t, LANG } from './i18n.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

let postFn;
let toastFn;
let pollTimer;
let previewTimer;
let camStream;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function setMsg(el, text, kind) {
  if (!el) return;
  el.textContent = text || '';
  el.className = 'msg' + (kind ? ' ' + kind : '');
}

export function applyApexBotAccess(ok) {
  const item = $('#d-apexbot');
  if (item) item.hidden = !ok;
  if (!ok && location.hash === '#apex-bot') {
    history.replaceState(null, '', location.pathname + location.search);
  }
}

export function showApexBot() {
  openTab('info', { scroll: false });
  refreshAll();
}

export function initApexBot({ post, toast }) {
  postFn = post;
  toastFn = toast;
  $('#d-apexbot')?.addEventListener('click', () => {
    location.hash = 'apex-bot';
  });
  $$('.ab-tab').forEach((btn) => btn.addEventListener('click', () => openTab(btn.dataset.ab)));
  $('#ab-pair-form')?.addEventListener('submit', onPair);
  $('#ab-scan')?.addEventListener('click', startScan);
  $('#ab-cam-stop')?.addEventListener('click', stopScan);
  $('#ab-chat-form')?.addEventListener('submit', onChat);
  $('#ab-device')?.addEventListener('change', () => { loadChat(); startPreview(); });
  $('#ab-pcs')?.addEventListener('click', onPcsClick);
  $('#ab-approvals')?.addEventListener('click', onApprove);
  $('#apexbot')?.addEventListener('click', (e) => {
    const q = e.target.closest('[data-ab-q]');
    if (q) queueAction(q.dataset.abQ);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopPoll();
    else if (!$('#apexbot')?.hidden) startPoll();
  });
}

const TAB_TARGETS = { info: 'ab-howto', download: 'ab-download', pair: 'ab-pair', chat: 'ab-chat' };

function openTab(name, { scroll = true } = {}) {
  $$('.ab-tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.ab === name)));
  if (scroll) {
    document.getElementById(TAB_TARGETS[name] || 'ab-howto')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  if (name === 'chat') startPreview();
}

async function refreshAll() {
  await Promise.all([loadDownloads(), loadPcs(), loadChat()]);
  startPoll();
}

async function apiGet(url) {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || t('Das hat nicht geklappt.', 'That did not work.'));
  return data;
}

async function loadDownloads() {
  const box = $('#ab-downloads');
  if (!box) return;
  try {
    const data = await apiGet('/api/desktop/downloads');
    const card = ({ key, title, hint, cta, cls }) => {
      const d = data?.[key];
      if (d?.ok && d?.url) {
        return `<a class="ab-dl${cls ? ' ' + cls : ''}" href="${esc(d.url)}" rel="noopener"><b>${esc(cta || title)}</b><small>${esc(d.name || hint)}</small></a>`;
      }
      return `<div class="ab-dl soon"><b>${esc(title)}</b><small>${t('bald verfügbar', 'coming soon')} · ${esc(hint)}</small></div>`;
    };
    const win = { key: 'windows', title: 'Windows', hint: t('Empfohlen. Installer (.exe).', 'Recommended. Installer (.exe).'), cta: t('Für Windows herunterladen', 'Download for Windows'), cls: 'ab-dl-win' };
    const mac = { key: 'mac', title: 'macOS', hint: t('Apple-Chip (arm64). Installer (.dmg).', 'Apple silicon (arm64). Installer (.dmg).'), cta: 'macOS', cls: '' };
    const files = [
      ['linux', 'AppImage x64'], ['linuxArm64', 'AppImage arm64'], ['linuxDeb', '.deb x64'], ['linuxDebArm64', '.deb arm64'],
    ].filter(([k]) => data?.[k]?.ok && data[k].url)
      .map(([k, label]) => `<a href="${esc(data[k].url)}" rel="noopener">${esc(label)}</a>`).join(' · ');
    const cmd = `curl -fsSL ${location.origin}/install.sh | bash`;
    const linux = `<div class="ab-dl ab-dl-linux">
      <b>Linux</b>
      <small>${t('Ein Befehl im Terminal – Debian, Ubuntu, Raspberry Pi OS (64-bit), x64 und arm64:', 'One command in the terminal – Debian, Ubuntu, Raspberry Pi OS (64-bit), x64 and arm64:')}</small>
      <div class="ab-cmd"><code id="ab-linux-cmd">${esc(cmd)}</code><button type="button" class="btn ghost-btn small" id="ab-linux-copy">${t('Kopieren', 'Copy')}</button></div>
      ${files ? `<small class="ab-dl-files">${t('Oder Datei laden:', 'Or download a file:')} ${files}</small>` : ''}
    </div>`;
    box.innerHTML = [card(win), linux, card(mac)].join('');
    $('#ab-linux-copy', box)?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(cmd);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = cmd;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } catch { /* egal */ }
        ta.remove();
      }
      const btn = $('#ab-linux-copy');
      if (btn) {
        btn.textContent = t('Kopiert ✓', 'Copied ✓');
        setTimeout(() => { btn.textContent = t('Kopieren', 'Copy'); }, 2000);
      }
    });
  } catch {
    box.innerHTML = `<div class="ab-dl soon"><b>Windows</b><small>${t('bald verfügbar', 'coming soon')}</small></div><div class="ab-dl soon"><b>Linux</b><small>${t('bald verfügbar', 'coming soon')}</small></div><div class="ab-dl soon"><b>macOS</b><small>${t('bald verfügbar', 'coming soon')}</small></div>`;
  }
}

function setHeroStatus(devices) {
  const el = $('#ab-hero-status');
  if (!el) return;
  const list = Array.isArray(devices) ? devices : [];
  const online = list.filter((d) => d.online);
  el.classList.toggle('online', online.length > 0);
  if (!list.length) {
    el.textContent = t('Noch kein PC verbunden.', 'No PC connected yet.');
    return;
  }
  if (online.length === 1) {
    el.textContent = t(`${online[0].name} ist online.`, `${online[0].name} is online.`);
  } else if (online.length > 1) {
    el.textContent = t(`${online.length} PCs online.`, `${online.length} PCs online.`);
  } else if (list.length === 1) {
    el.textContent = t(`${list[0].name} ist offline.`, `${list[0].name} is offline.`);
  } else {
    el.textContent = t('Verbundene PCs sind offline.', 'Connected PCs are offline.');
  }
}

async function loadPcs() {
  const box = $('#ab-pcs');
  if (!box) return;
  try {
    const { devices } = await apiGet('/api/desktop/devices');
    setHeroStatus(devices);
    if (!devices.length) {
      box.innerHTML = `<p class="ab-empty">${t('Noch kein PC verbunden. Installiere ApeX auf dem Computer, starte die App und gib den Code hier ein oder scanne den QR-Code.', 'No PC connected yet. Install ApeX on the computer, start the app, and enter the code here or scan the QR code.')}</p>`;
      return;
    }
    const fmt = (ts) => ts ? new Date(ts).toLocaleString(LANG === 'en' ? 'en' : 'de', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–';
    box.innerHTML = `<ul class="ab-device-list">${devices.map((d) => `<li>
      <span class="ab-dev-dot ${d.online ? 'on' : ''}" aria-hidden="true"></span>
      <span><b></b><small>${d.online ? t('online', 'online') : t('offline', 'offline')} · ${t('verbunden', 'connected')} ${fmt(d.created)}${d.lastSeen ? ` · ${t('zuletzt', 'last seen')} ${fmt(d.lastSeen)}` : ''}${d.preview ? ` · ${t('Vorschau an', 'preview on')}` : ''}</small></span>
      <button type="button" class="btn ghost-btn small" data-ab-out="${d.id}">${t('Trennen', 'Disconnect')}</button>
    </li>`).join('')}</ul>`;
    devices.forEach((d, i) => { const b = box.querySelectorAll('li b')[i]; if (b) b.textContent = d.name; });
    fillDeviceSelect(devices);
  } catch (err) {
    box.innerHTML = `<p class="msg error">${esc(err.message)}</p>`;
  }
}

function fillDeviceSelect(devices) {
  const sel = $('#ab-device');
  if (!sel) return;
  const keep = sel.value;
  sel.innerHTML = devices.map((d) => `<option value="${d.id}"></option>`).join('');
  [...sel.options].forEach((o, i) => { o.textContent = devices[i].name + (devices[i].online ? ' ●' : ''); });
  if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
}

async function onPcsClick(e) {
  const btn = e.target.closest('[data-ab-out]');
  if (!btn) return;
  if (!confirm(t('Diesen PC trennen? ApeX kann ihn dann nicht mehr erreichen.', 'Disconnect this PC? ApeX can no longer reach it.'))) return;
  try {
    await postFn('/api/desktop/devices/revoke', { id: Number(btn.dataset.abOut) });
    toastFn(t('PC getrennt.', 'PC disconnected.'));
    loadPcs();
    loadChat();
  } catch (err) { toastFn(err.message); }
}

async function onPair(e) {
  e.preventDefault();
  const code = $('#ab-code').value.replace(/\s+/g, '');
  const msg = $('#ab-pair-msg');
  try {
    const r = await postFn('/api/desktop/pair/confirm', { code });
    $('#ab-code').value = '';
    setMsg(msg, t(`${r.device} ist verbunden ✓`, `${r.device} is connected ✓`), 'ok');
    stopScan();
    await loadPcs();
    openTab('chat');
  } catch (err) {
    setMsg(msg, err.message, 'error');
  }
}

async function startScan() {
  const video = $('#ab-cam');
  const stop = $('#ab-cam-stop');
  const msg = $('#ab-pair-msg');
  if (!navigator.mediaDevices?.getUserMedia) {
    setMsg(msg, t('Diese Kamera wird hier nicht unterstützt. Tippe den Code ein.', 'Camera is not supported here. Type the code instead.'), 'error');
    return;
  }
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    video.srcObject = camStream;
    video.hidden = false;
    stop.hidden = false;
    await video.play();
    scanLoop(video);
  } catch {
    setMsg(msg, t('Kamera nicht erlaubt. Tippe den Code ein oder erlaube den Kamerazugriff in den Einstellungen.', 'Camera not allowed. Type the code, or allow camera access in Settings.'), 'error');
  }
}

function stopScan() {
  camStream?.getTracks().forEach((tr) => tr.stop());
  camStream = null;
  const video = $('#ab-cam');
  if (video) { video.srcObject = null; video.hidden = true; }
  const stop = $('#ab-cam-stop');
  if (stop) stop.hidden = true;
}

async function scanLoop(video) {
  if (!camStream) return;
  const Detector = window.BarcodeDetector;
  if (Detector) {
    const det = new Detector({ formats: ['qr_code'] });
    try {
      const codes = await det.detect(video);
      const raw = codes[0]?.rawValue || '';
      const m = raw.match(/apex:\/\/pair\/v1\/(\d{6})/i) || raw.match(/\b(\d{6})\b/);
      if (m) {
        $('#ab-code').value = m[1];
        stopScan();
        $('#ab-pair-form')?.requestSubmit();
        return;
      }
    } catch { /* keep scanning */ }
  }
  if (camStream) requestAnimationFrame(() => scanLoop(video));
}

async function loadChat() {
  const empty = $('#ab-chat-empty');
  const box = $('#ab-chat-box');
  if (!empty || !box) return;
  try {
    const { devices } = await apiGet('/api/desktop/devices');
    fillDeviceSelect(devices);
    if (!devices.length) {
      empty.hidden = false;
      box.hidden = true;
      return;
    }
    empty.hidden = true;
    box.hidden = false;
    const id = Number($('#ab-device').value || devices[0].id);
    const dev = devices.find((d) => d.id === id) || devices[0];
    const online = $('#ab-online');
    if (online) {
      online.hidden = false;
      online.classList.toggle('on', !!dev.online);
      online.textContent = dev.online ? t('PC online', 'PC online') : t('PC offline', 'PC offline');
    }
    const state = await apiGet(`/api/desktop/state?deviceId=${id}`);
    paintLog(state.messages || []);
    paintApprovals(state.approvals || []);
    const wrap = $('#ab-preview-wrap');
    if (wrap) wrap.hidden = !dev.preview;
  } catch (err) {
    empty.hidden = false;
    box.hidden = true;
    empty.textContent = err.message;
  }
}

function paintLog(messages) {
  const log = $('#ab-log');
  if (!log) return;
  log.innerHTML = (messages || []).map((m) => {
    const kind = m.role === 'user' ? 'user' : (m.role === 'action' || m.kind === 'log' || m.role === 'system') ? 'action' : 'bot';
    return `<li class="ab-msg ${kind}"><span class="ab-role">${kind === 'user' ? t('Du', 'You') : kind === 'action' ? t('Aktion', 'Action') : 'ApeX'}</span><div class="ab-body"></div></li>`;
  }).join('');
  [...log.querySelectorAll('.ab-body')].forEach((el, i) => { el.textContent = messages[i].text || messages[i].content || ''; });
  log.scrollTop = log.scrollHeight;
}

function paintApprovals(rows) {
  const box = $('#ab-approvals');
  if (!box) return;
  const pending = (rows || []).filter((a) => a.status === 'pending' || !a.status);
  if (!pending.length) { box.innerHTML = ''; return; }
  box.innerHTML = pending.map((a) => `<div class="ab-card" data-ap="${a.id}">
    <p></p>
    <div class="ab-card-actions">
      <button type="button" class="btn" data-ab-ok="${a.id}">${t('Erlauben', 'Allow')}</button>
      <button type="button" class="btn ghost-btn" data-ab-no="${a.id}">${t('Ablehnen', 'Deny')}</button>
    </div>
  </div>`).join('');
  pending.forEach((a, i) => { const p = box.querySelectorAll('p')[i]; if (p) p.textContent = a.summary || a.action || t('ApeX möchte etwas auf dem PC tun.', 'ApeX wants to do something on the PC.'); });
}

async function onApprove(e) {
  const ok = e.target.closest('[data-ab-ok]');
  const no = e.target.closest('[data-ab-no]');
  const id = Number((ok || no)?.dataset.abOk || (ok || no)?.dataset.abNo);
  if (!id) return;
  try {
    await postFn('/api/desktop/approvals', { deviceId: Number($('#ab-device').value), id, allow: !!ok });
    loadChat();
  } catch (err) { toastFn(err.message); }
}

async function onChat(e) {
  e.preventDefault();
  const text = $('#ab-text').value.trim();
  if (!text) return;
  const deviceId = Number($('#ab-device').value);
  try {
    await postFn('/api/desktop/messages', { deviceId, text });
    $('#ab-text').value = '';
    await loadChat();
  } catch (err) { toastFn(err.message); }
}

async function queueAction(action) {
  const deviceId = Number($('#ab-device').value);
  if (!deviceId) return;
  try {
    await postFn('/api/desktop/queue', { deviceId, action });
    toastFn(action === 'pause' ? t('Pause.', 'Paused.') : action === 'continue' ? t('Weiter.', 'Continued.') : t('Abgebrochen.', 'Cancelled.'));
    loadChat();
  } catch (err) { toastFn(err.message); }
}

function startPoll() {
  stopPoll();
  pollTimer = setInterval(() => {
    if ($('#apexbot')?.hidden) return;
    loadPcs();
    loadChat();
  }, 2500);
  startPreview();
}

function stopPoll() {
  clearInterval(pollTimer);
  pollTimer = null;
  stopPreview();
}

function startPreview() {
  stopPreview(false);
  const img = $('#ab-preview');
  const wrap = $('#ab-preview-wrap');
  if (!img || !wrap) return;
  const tick = async () => {
    if ($('#apexbot')?.hidden) return;
    const id = $('#ab-device')?.value;
    if (!id) return;
    try {
      const res = await fetch(`/api/desktop/preview?deviceId=${id}`, { cache: 'no-store' });
      if (!res.ok) { wrap.hidden = true; return; }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const prev = img.dataset.url;
      img.src = url;
      img.dataset.url = url;
      if (prev) URL.revokeObjectURL(prev);
      wrap.hidden = false;
      img.alt = t('Aktuelle Ansicht des PCs, nur zum Ansehen.', 'Current view of the PC, for viewing only.');
    } catch { /* preview off or stale */ }
  };
  tick();
  previewTimer = setInterval(tick, 1500);
}

function stopPreview(hide) {
  clearInterval(previewTimer);
  previewTimer = null;
  if (hide !== false) { /* keep last frame visible while chatting */ }
}

document.addEventListener('vais:view', (e) => {
  if (e.detail !== 'apexbot') { stopPoll(); stopScan(); }
});
