// Schwebender ApeX-Avatar: Klick öffnet den Mini-Chat, rotes Quadrat stoppt die Steuerung
const avatar = document.getElementById('avatar');
const badge = document.getElementById('badge');
const stopBtn = document.getElementById('stop');
const EMOJI = { thinking: '🤔', searching: '🔍', controlling: '🖱️', done: '✅' };
let moved = false;
avatar.addEventListener('mousedown', () => { moved = false; });
avatar.addEventListener('mousemove', (e) => { if (e.buttons) moved = true; });
avatar.addEventListener('click', () => { if (!moved) window.apex.toggleChat(); });
stopBtn.addEventListener('click', () => window.apex.stop());
function paint(s) {
  avatar.classList.toggle('busy', ['thinking', 'searching'].includes(s.status));
  avatar.classList.toggle('control', !!s.controlling);
  stopBtn.hidden = !s.controlling;
  const e = EMOJI[s.status];
  badge.hidden = !e;
  badge.textContent = e || '';
  avatar.title = s.paired ? `ApeX${s.user ? ` · ${s.user}` : ''} (${s.online === 'online' ? 'verbunden' : 'nicht verbunden'})` : 'ApeX – noch nicht gekoppelt';
}
window.apex.onState(paint);
window.apex.getState().then(paint);
