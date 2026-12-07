const $ = (id) => document.getElementById(id);
// Texte des Statusfensters in allen App-Sprachen
const L = {
  de: { on: 'verbunden', off: 'nicht verbunden', unpaired: 'Noch nicht gekoppelt', noQueue: 'Keine offenen Aufgaben', noLog: 'Noch keine Aktionen', stop: 'NOT-AUS', tasks: 'Aufgaben', pause: 'Pause', resume: 'Weiter', cancel: 'Abbrechen', doing: 'Was ApeX tut' },
  en: { on: 'connected', off: 'not connected', unpaired: 'Not paired yet', noQueue: 'No open tasks', noLog: 'No actions yet', stop: 'EMERGENCY STOP', tasks: 'Tasks', pause: 'Pause', resume: 'Continue', cancel: 'Cancel', doing: 'What ApeX is doing' },
  es: { on: 'conectado', off: 'sin conexión', unpaired: 'Aún sin vincular', noQueue: 'No hay tareas abiertas', noLog: 'Aún no hay acciones', stop: 'PARADA DE EMERGENCIA', tasks: 'Tareas', pause: 'Pausa', resume: 'Continuar', cancel: 'Cancelar', doing: 'Qué hace ApeX' },
  fr: { on: 'connecté', off: 'non connecté', unpaired: 'Pas encore associé', noQueue: 'Aucune tâche en attente', noLog: 'Aucune action pour l’instant', stop: 'ARRÊT D’URGENCE', tasks: 'Tâches', pause: 'Pause', resume: 'Reprendre', cancel: 'Annuler', doing: 'Ce que fait ApeX' },
  it: { on: 'connesso', off: 'non connesso', unpaired: 'Non ancora collegato', noQueue: 'Nessuna attività aperta', noLog: 'Ancora nessuna azione', stop: 'ARRESTO DI EMERGENZA', tasks: 'Attività', pause: 'Pausa', resume: 'Continua', cancel: 'Annulla', doing: 'Cosa fa ApeX' },
  tr: { on: 'bağlı', off: 'bağlı değil', unpaired: 'Henüz eşleştirilmedi', noQueue: 'Açık görev yok', noLog: 'Henüz işlem yok', stop: 'ACİL DURDURMA', tasks: 'Görevler', pause: 'Duraklat', resume: 'Devam', cancel: 'İptal', doing: 'ApeX ne yapıyor' },
};
function paint(s) {
  const t = L[s.lang] || L.de;
  document.documentElement.lang = s.lang || 'de';
  for (const [id, k] of [['stop', 'stop'], ['pause', 'pause'], ['resume', 'resume'], ['cancel', 'cancel']]) if ($(id)) $(id).textContent = t[k];
  const hs = document.querySelectorAll('h2'); if (hs[0]) hs[0].textContent = t.tasks; if (hs[1]) hs[1].textContent = t.doing;
  $('who').textContent = s.paired ? `${s.user || ''} · ${s.online === 'online' ? t.on : t.off}` : t.unpaired;
  $('queue').innerHTML = (s.queue || []).map((q) => `<li>${esc(q.text || q.status)} · ${esc(q.status)}</li>`).join('') || `<li class="muted">${esc(t.noQueue)}</li>`;
  $('log').innerHTML = (s.log || []).map((l) => `<li>${esc(l)}</li>`).join('') || `<li class="muted">${esc(t.noLog)}</li>`;
}
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }
$('stop').addEventListener('click', () => window.apex.stop());
$('pause').addEventListener('click', () => window.apex.queue('pause'));
$('resume').addEventListener('click', () => window.apex.queue('continue'));
$('cancel').addEventListener('click', () => window.apex.queue('cancel'));
window.apex.onState((s) => window.apex.getState().then(paint).catch(() => paint(s)));
window.apex.getState().then(paint);
