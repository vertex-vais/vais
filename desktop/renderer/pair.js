const $ = (id) => document.getElementById(id);
let timer = null;
function show(s) {
  $('idle').hidden = !!(s.pairing || s.paired);
  $('code-box').hidden = !s.pairing;
  $('done').hidden = !s.paired;
  if ($('perm') && s.permission) $('perm').value = s.permission;
  $('preview').checked = !!s.previewEnabled;
  $('who').textContent = s.user ? ` als ${s.user}` : '';
  clearInterval(timer);
  if (s.pairing) {
    $('code').textContent = `${s.pairing.code.slice(0, 3)} ${s.pairing.code.slice(3)}`;
    const qr = $('qr');
    if (s.pairing.qrDataUrl) { qr.src = s.pairing.qrDataUrl; qr.hidden = false; }
    else qr.hidden = true;
    const tick = () => {
      const left = Math.max(0, Math.round((s.pairing.expiresAt - Date.now()) / 1000));
      $('expires').textContent = left
        ? `Gültig noch ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} Min. – Code in der App eingeben oder QR scannen.`
        : 'Abgelaufen. Bitte einen neuen Code holen.';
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
$('preview').addEventListener('change', (e) => window.apex.setPreview(e.target.checked));
$('perm').addEventListener('change', (e) => window.apex.setPermission(e.target.value));
window.apex.onState((s) => window.apex.getState().then(show).catch(() => show(s)));
window.apex.getState().then(show);
