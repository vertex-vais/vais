const $ = (id) => document.getElementById(id);
function paint(s) {
  $('who').textContent = s.paired ? `${s.user || ''} · ${s.online === 'online' ? 'verbunden' : 'nicht verbunden'}` : 'Noch nicht gekoppelt';
  $('queue').innerHTML = (s.queue || []).map((q) => `<li>${esc(q.text || q.status)} · ${esc(q.status)}</li>`).join('') || '<li class="muted">Keine offenen Aufgaben</li>';
  $('log').innerHTML = (s.log || []).map((l) => `<li>${esc(l)}</li>`).join('') || '<li class="muted">Noch keine Aktionen</li>';
}
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }
$('stop').addEventListener('click', () => window.apex.stop());
$('pause').addEventListener('click', () => window.apex.queue('pause'));
$('resume').addEventListener('click', () => window.apex.queue('continue'));
$('cancel').addEventListener('click', () => window.apex.queue('cancel'));
window.apex.onState((s) => window.apex.getState().then(paint).catch(() => paint(s)));
window.apex.getState().then(paint);
