'use strict';
// Agenten-Dock: bis zu 3 arbeitende Bots (+ Bots mit Neuem), Klick = Schnell-Chat neben dem Dock, „+“ = neuer Bot.
const MAIN = '#f2f2f2';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let cfg = { edge: 'right', size: 100, autohide: false, strip: false, showDone: true, showUnread: true, open: false };
let bots = []; let quickBot = null; let lastDone = new Set(JSON.parse(localStorage.getItem('dockDone') || '[]')); let asking = false; let hideTimer = null;
const seen = () => { try { return JSON.parse(localStorage.getItem('seen')) || {}; } catch { return {}; } };
document.body.innerHTML = '<div class="wrap" id="wrap"><div class="dock" id="dock"></div><div class="bubbles" id="bubbles"></div><div class="quick" id="quick" hidden></div></div><i class="strip" id="strip"></i>';
const face = (b, size) => window.Faces.face(b.main ? 0 : b.face || 0, b.main ? MAIN : b.color, { size });
function applyCfg() {
  document.body.className = `edge-${cfg.edge}${cfg.strip ? ' with-strip' : ''}`;
  document.documentElement.style.setProperty('--k', String((cfg.size || 100) / 100));
  $('quick').hidden = !cfg.open; $('bubbles').hidden = !!cfg.open;
  arm();
}
function arm() { clearTimeout(hideTimer); document.body.classList.remove('hidden'); if (cfg.autohide && !cfg.open) hideTimer = setTimeout(() => document.body.classList.add('hidden'), 2500); }
document.addEventListener('mousemove', arm);
async function refresh() {
  try {
    const [t, b, l] = await Promise.all([window.apex.api('GET', '/api/desktop/tasks'), window.apex.api('GET', '/api/desktop/bots'), window.apex.api('GET', '/api/desktop/bots/last')]);
    bots = b.data?.bots || [];
    const tasks = t.data?.tasks || [];
    asking = tasks.some((x) => x.status === 'needs_user');
    const busy = [...new Set(tasks.filter((x) => x.status === 'running' || x.status === 'needs_user').map((x) => x.botId))].slice(0, 3);
    const s = seen();
    const unread = cfg.showUnread ? (l.data?.last || []).filter((x) => x.role !== 'user' && x.id > (s[x.botId] ?? 0) && !busy.includes(x.botId)).map((x) => x.botId).slice(0, 3) : [];
    const ids = [...busy, ...unread].slice(0, 4);
    $('dock').innerHTML = ids.map((id) => { const bot = bots.find((x) => x.id === id) || { main: true, name: 'ApeX' }; return `<button type="button" data-bot="${id}" title="${esc(bot.name)}">${face(bot, 30 * cfg.size / 100)}${busy.includes(id) ? '<i class="spin"></i>' : '<i class="dot"></i>'}</button>`; }).join('') + '<button type="button" class="plus" data-new="1">+</button>';
    $('strip').classList.toggle('wave', asking);
    if (cfg.showDone) {
      const done = tasks.filter((x) => x.status === 'done' && x.finished && Date.now() - x.finished < 60_000 && !lastDone.has(x.id));
      for (const d of done.slice(0, 2)) {
        lastDone.add(d.id);
        const bot = bots.find((x) => x.id === d.botId) || { name: 'ApeX' };
        const el = document.createElement('div'); el.className = 'bubble'; el.dataset.bot = d.botId; el.textContent = `${bot.name}: ✓ ${d.title}`;
        $('bubbles').append(el); setTimeout(() => el.remove(), 8000);
      }
      localStorage.setItem('dockDone', JSON.stringify([...lastDone].slice(-100)));
    }
    if (quickBot != null) renderQuick();
  } catch { /* offline */ }
}
async function renderQuick() {
  const bot = bots.find((x) => x.id === quickBot) || { main: true, name: 'ApeX', id: 0 };
  let msgs = [];
  try { msgs = ((await window.apex.api('GET', `/api/desktop/state?botId=${quickBot}`)).data?.messages || []).filter((m) => m.kind === 'text' || m.kind === 'update').slice(-12); } catch { /* offline */ }
  const q = $('quick');
  const typing = q.querySelector('input')?.value || '';
  q.innerHTML = `<div class="q-head">${face(bot, 22)}<b>${esc(bot.name)}</b><button type="button" data-full="1" title="⤢">⤢</button><button type="button" data-close="1">×</button></div><div class="q-msgs">${msgs.map((m) => `<div class="m ${m.role === 'user' ? 'u' : ''}">${esc(m.text)}</div>`).join('')}</div><form class="q-form"><input maxlength="4000" autocomplete="off"><button type="submit">↑</button></form>`;
  const inp = q.querySelector('input'); inp.value = typing; inp.focus();
  q.querySelector('.q-msgs').scrollTop = 1e6;
}
document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const inp = e.target.querySelector('input'); const text = inp.value.trim(); if (!text) return;
  inp.value = '';
  await window.apex.api('POST', '/api/desktop/messages', { text, botId: quickBot }).catch(() => {});
  renderQuick();
});
let drag = null;
$('dock').addEventListener('mousedown', (e) => { drag = { y: e.screenY, moved: false }; });
document.addEventListener('mouseup', (e) => {
  if (drag && Math.abs(e.screenY - drag.y) > 6) { window.apex.dock.moveY(e.screenY - drag.y); drag = null; return; }
  drag = null;
  const b = e.target.closest('[data-bot]');
  if (b) { quickBot = Number(b.dataset.bot); window.apex.dock.quick(true); renderQuick(); return; }
  if (e.target.closest('[data-new]')) window.apex.dock.newBot();
  if (e.target.closest('[data-close]')) { quickBot = null; window.apex.dock.quick(false); }
  if (e.target.closest('[data-full]')) { window.apex.dock.open(quickBot); quickBot = null; window.apex.dock.quick(false); }
});
window.apex.dock.onConfig((c) => { cfg = { ...cfg, ...c }; applyCfg(); });
window.apex.dock.config().then((c) => { cfg = { ...cfg, ...c }; applyCfg(); refresh(); });
setInterval(refresh, 4000);
