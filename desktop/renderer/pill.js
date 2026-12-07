'use strict';
// Dynamic Island: Ruhezustand = Logo + Begrüßung; aktiv = Bot + Status; Frage = „Antworten“. Klick öffnet den Chat.
const $ = (id) => document.getElementById(id);
const esc = (s) => // eslint-disable-line no-unused-vars
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const L = { de: ['Hallo! ApeX Bot ist bereit.', 'Antworten', 'Frage von', 'Nachricht'], en: ['Hi! ApeX Bot is ready.', 'Reply', 'Question from', 'Message'], es: ['¡Hola! ApeX Bot está listo.', 'Responder', 'Pregunta de', 'Mensaje'], fr: ['Salut ! ApeX Bot est prêt.', 'Répondre', 'Question de', 'Message'], it: ['Ciao! ApeX Bot è pronto.', 'Rispondi', 'Domanda da', 'Messaggio'], tr: ['Merhaba! ApeX Bot hazır.', 'Yanıtla', 'Soru:', 'Mesaj'] };
// Neue Bot-Nachricht: Insel wird breiter (Sprechblase + „Nachricht“), nach dem Lesen oder 20 s wieder Ruhezustand.
let news = null; const NEWS_MS = 20000; const shown = new Set(); let primed = false;
const seenMap = () => { try { return JSON.parse(localStorage.getItem('seen')) || {}; } catch { return {}; } };
const BUBBLE = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M5 5h14a2 2 0 012 2v8a2 2 0 01-2 2h-7l-4 3v-3H5a2 2 0 01-2-2V7a2 2 0 012-2z" fill="currentColor"/></svg>';
let lang = 'de'; let st = { status: 'idle', task: '' }; let botId = 0; let ask = null; let cfg = { w: 100, h: 100 };
document.body.innerHTML = '<div class="island" id="isl"><span class="bub" id="bub" hidden></span><img src="../assets/apex-192.png" alt="" class="logo" id="logo"><span class="face" id="face"></span><span class="txt" id="txt"></span><i class="sdot" id="sdot"></i><span class="wave" id="wave" aria-hidden="true">👋</span><button type="button" class="rend" id="rend" hidden></button></div><div class="ask" id="ask" hidden><span id="ask-t"></span><button type="button" id="ask-b"></button></div>';
const RL = { de: ['Fernsteuerung aktiv', 'Beenden'], en: ['Remote control active', 'End'], es: ['Control remoto activo', 'Finalizar'], fr: ['Contrôle à distance actif', 'Terminer'], it: ['Controllo remoto attivo', 'Termina'], tr: ['Uzaktan kontrol etkin', 'Bitir'] };
function render() {
  const t = L[lang] || L.en;
  const rem = !!st.remote;
  $('isl').classList.toggle('remote', rem); $('rend').hidden = !rem;
  if (rem) {
    const r = RL[lang] || RL.en;
    $('logo').hidden = true; $('face').hidden = true; $('bub').hidden = true; $('wave').hidden = true; $('ask').hidden = true;
    $('sdot').hidden = false; $('sdot').className = 'sdot rem';
    $('txt').textContent = `${r[0]} · ${st.remote.by || ''}`; $('rend').textContent = r[1]; $('isl').title = '';
    return;
  }
  const msg = !!news && st.status === 'idle' && !ask;
  const idle = st.status === 'idle' && !ask && !msg;
  $('logo').hidden = !idle; $('face').hidden = idle;
  $('bub').hidden = !msg; if (msg) $('bub').innerHTML = BUBBLE;
  $('isl').classList.toggle('news', msg); $('isl').classList.toggle('busy', !idle && !msg);
  $('wave').hidden = !idle; $('sdot').hidden = idle; $('isl').title = idle ? t[0] : '';
  $('txt').textContent = idle ? '' : msg ? `${t[3]} · ${news.name}` : (st.task || st.status);
  $('sdot').className = `sdot ${idle ? '' : msg ? 'msg' : st.status === 'controlling' ? 'ctl' : 'busy'}`;
  $('ask').hidden = !ask;
  if (ask) { $('ask-t').textContent = `${t[2]} ${ask.name}: ${ask.title}`; $('ask-b').textContent = t[1]; }
  document.documentElement.style.setProperty('--w', String(cfg.w / 100)); document.documentElement.style.setProperty('--h', String(cfg.h / 100));
}
async function poll() {
  try {
    const [t, b, l] = await Promise.all([window.apex.api('GET', '/api/desktop/tasks'), window.apex.api('GET', '/api/desktop/bots'), window.apex.api('GET', '/api/desktop/bots/last')]);
    const tasks = t.data?.tasks || []; const bots = b.data?.bots || [];
    const run = tasks.find((x) => x.status === 'running'); const q = tasks.find((x) => x.status === 'needs_user');
    const bot = (id) => bots.find((x) => x.id === id) || { main: true, name: 'ApeX', face: 0 };
    if (run) { botId = run.botId; const bb = bot(run.botId); $('face').innerHTML = window.Faces.face(bb.main ? 0 : bb.face, bb.main ? '#f2f2f2' : bb.color, { size: 22 }); if (run.line && st.status !== 'idle') st.task = run.line; }
    ask = q ? { id: q.botId, name: bot(q.botId).name, title: q.title } : null;
    const sm = seenMap(); const busyIds = tasks.filter((x) => x.status === 'running').map((x) => x.botId);
    if (news && (sm[news.botId] ?? 0) >= news.id) news = null; // gelesen
    if (news && Date.now() - news.at > NEWS_MS) news = null;
    if (!primed) { primed = true; for (const x of l.data?.last || []) shown.add(x.id); }
    const fresh = (l.data?.last || []).find((x) => x.role !== 'user' && x.id > (sm[x.botId] ?? 0) && !busyIds.includes(x.botId) && !shown.has(x.id));
    if (fresh && !news) { shown.add(fresh.id); news = { id: fresh.id, botId: fresh.botId, name: bot(fresh.botId).name, at: Date.now() }; }
    if (news && !run && !q) botId = news.botId;
    if (q) { botId = q.botId; const bb = bot(q.botId); $('face').innerHTML = window.Faces.face(bb.main ? 0 : bb.face, bb.main ? '#f2f2f2' : bb.color, { size: 22 }); }
    render();
  } catch { /* offline */ }
}
window.apex.onStatus?.((s) => { st = s; render(); });
window.apex.onState?.((s) => { if (s.lang) { lang = s.lang; render(); } });
window.apex.getState?.().then((s) => { lang = s.lang || 'de'; render(); });
window.apex.island?.onConfig((c) => { cfg = c; render(); });
let down = null;
document.addEventListener('mouseover', (e) => { if (e.target.closest('.island, .ask')) window.apex.island?.mouse(true); });
document.addEventListener('mouseout', (e) => { if (!e.relatedTarget || !e.relatedTarget.closest?.('.island, .ask')) window.apex.island?.mouse(false); });
document.addEventListener('mousedown', (e) => { down = e.screenX; });
document.addEventListener('mouseup', (e) => {
  if (down != null && Math.abs(e.screenX - down) > 8) { window.apex.island?.dragX(e.screenX - down); down = null; return; }
  down = null;
  if (e.target.closest('#rend')) { window.apex.endRemote?.(); return; }
  if (st.remote) return;
  if (e.target.closest('.island, .ask')) { window.apex.dock.open(botId); if (news && news.botId === botId) { news = null; render(); } }
});
render(); poll(); setInterval(poll, 3000);
