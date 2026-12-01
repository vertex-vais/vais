// Lokaler Server für den CI-Smoke-Test: Kopplung (Code + QR), WebSocket, Chat, Vorschau.
import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';

const port = Number(process.env.PORT || 0);
const pending = new Map(); // pairId -> { pollSecret, code, token, userId }
let sockets = new Set();

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }); return res.end(); }
  let body = {};
  if (req.method === 'POST') {
    const raw = await new Promise((r) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => r(Buffer.concat(c).toString())); });
    try { body = JSON.parse(raw || '{}'); } catch { body = {}; }
  }
  if (url.pathname === '/healthz') return json(res, 200, { ok: true });
  if (url.pathname === '/api/desktop/pair/start' && req.method === 'POST') {
    const id = crypto.randomUUID();
    const pollSecret = crypto.randomBytes(16).toString('hex');
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const token = `apxd_${crypto.randomBytes(18).toString('hex')}`;
    pending.set(id, { pollSecret, code, token, confirmed: false });
    // Im Smoke bestätigt der Server nach kurzer Zeit selbst (wie nach QR/Code).
    setTimeout(() => { const p = pending.get(id); if (p) p.confirmed = true; }, 400);
    const qrPayload = `apex://pair/v1/${code}`;
    // Minimales PNG als data-URL, falls qrcode nicht da ist
    let qrDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    try {
      const { default: QRCode } = await import('qrcode');
      qrDataUrl = await QRCode.toDataURL(qrPayload, { margin: 1, width: 160 });
    } catch { /* Fallback-Pixel */ }
    return json(res, 200, { pairId: id, pollSecret, code, expiresAt: Date.now() + 10 * 60 * 1000, qrPayload, qrDataUrl });
  }
  if (url.pathname === '/api/desktop/pair/poll' && req.method === 'POST') {
    const p = pending.get(body.pairId);
    if (!p || p.pollSecret !== body.pollSecret) return json(res, 404, { error: 'unbekannt' });
    if (!p.confirmed) return json(res, 200, { pending: true });
    const token = p.token;
    pending.delete(body.pairId);
    return json(res, 200, { token, device: 'CI-Windows' });
  }
  return json(res, 404, { error: 'not found' });
});

const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, 'http://127.0.0.1').pathname !== '/api/desktop/ws') return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws));
});
wss.on('connection', (ws) => {
  sockets.add(ws);
  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(String(data)); } catch { return; }
    if (msg.type === 'hello') {
      ws.send(JSON.stringify({ type: 'welcome', user: 'ci@example.com', device: 'CI-Windows', permission: msg.permission || 'ask' }));
      ws.send(JSON.stringify({ type: 'status', status: 'thinking', task: 'Smoke' }));
      ws.send(JSON.stringify({ type: 'control.begin', task: 'Smoke-Chat' }));
    }
    if (msg.type === 'pong' || msg.type === 'result' || msg.type === 'control.stop' || msg.type === 'preview.frame' || msg.type === 'preview.state' || msg.type === 'log') return;
  });
  ws.on('close', () => sockets.delete(ws));
});

server.listen(port, '127.0.0.1', () => {
  const addr = server.address();
  process.stdout.write(`SMOKE_PORT=${addr.port}\n`);
});

setTimeout(() => { server.close(); process.exit(1); }, 180_000);
