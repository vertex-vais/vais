// Kopplungs-Fenster: Code holen, anzeigen, auf Bestätigung in ApeX warten
const $ = (id) => document.getElementById(id);
let timer = null;
function show(s) {
  $('idle').hidden = !!(s.pairing || s.paired);
  $('code-box').hidden = !s.pairing;
  $('done').hidden = !s.paired;
  $('ask').checked = s.askEachAction !== false;
  $('who').textContent = s.user ? ` als ${s.user}` : '';
  clearInterval(timer);
  if (s.pairing) {
    $('code').textContent = `${s.pairing.code.slice(0, 3)} ${s.pairing.code.slice(3)}`;
    const tick = () => {
      const left = Math.max(0, Math.round((s.pairing.expiresAt - Date.now()) / 1000));
      $('expires').textContent = `Gültig noch ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} Min.`;
    };
    tick();
    timer = setInterval(tick, 1000);
  }
}
$('start').addEventListener('click', async () => {
  $('err').textContent = '';
  try { await window.apex.pairStart(); } catch (err) { $('err').textContent = err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
});
$('cancel').addEventListener('click', () => window.apex.pairCancel());
$('unpair').addEventListener('click', () => window.apex.unpair());
$('ask').addEventListener('change', (e) => window.apex.setAskEachAction(e.target.checked));
window.apex.onState((s) => window.apex.getState().then(show).catch(() => show(s)));
window.apex.getState().then(show);
