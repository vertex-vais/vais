// Verbindung zum ApeX-Server (WebSocket, wss://…/api/desktop/ws). Meldet sich mit dem Geräte-Schlüssel an
// (erste Nachricht „hello“) und verbindet sich bei Abbruch mit wachsender Pause neu.
// Hinweis: Der Server-Teil dieses Endpunkts ist noch nicht live (siehe PROTOCOL.md) – bis dahin wartet die App still.
const { hello, parseServerMessage } = require('./protocol.js');

function connect({ server, token, device, version, onMessage, onState }) {
  let ws = null;
  let closed = false;
  let delay = 2000;
  let timer = null;

  const url = `${server.replace(/^http/, 'ws')}/api/desktop/ws`;
  function open() {
    if (closed) return;
    onState?.('connecting');
    try { ws = new WebSocket(url); } catch { return retry(); }
    ws.addEventListener('open', () => {
      delay = 2000;
      ws.send(hello({ token, device, version, platform: process.platform }));
      onState?.('online');
    });
    ws.addEventListener('message', (e) => {
      const msg = parseServerMessage(e.data);
      if (msg) onMessage(msg);
    });
    ws.addEventListener('close', () => { onState?.('offline'); retry(); });
    ws.addEventListener('error', () => { /* close folgt */ });
  }
  function retry() {
    if (closed) return;
    clearTimeout(timer);
    timer = setTimeout(open, delay);
    delay = Math.min(delay * 2, 60_000);
  }
  open();
  return {
    send(text) { if (ws?.readyState === 1) ws.send(text); },
    close() { closed = true; clearTimeout(timer); try { ws?.close(); } catch { /* egal */ } },
  };
}

module.exports = { connect };
