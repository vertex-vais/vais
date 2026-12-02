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
  // ApeX-Bot-API für das Hauptfenster (Geräte-Schlüssel im Header Pflicht)
  if (url.pathname.startsWith('/api/desktop/') && !/^Bearer apxd_/.test(req.headers.authorization || '')) return json(res, 401, { error: 'kein Schlüssel' });
  if (url.pathname === '/api/desktop/bots' && req.method === 'GET') return json(res, 200, { bots });
  if (url.pathname === '/api/desktop/bots' && req.method === 'POST') {
    const bot = { id: bots.length, name: String(body.name || 'Bot'), title: '', description: String(body.description || ''), instructions: '', color: body.color || '#22c55e', main: false };
    bots.push(bot);
    return json(res, 200, { bot });
  }
  if (url.pathname.startsWith('/api/desktop/bots/') && req.method === 'PATCH') {
    const b = bots.find((x) => x.id === Number(url.pathname.split('/').pop()));
    if (!b || b.main) return json(res, 400, { error: 'nein' });
    Object.assign(b, body);
    return json(res, 200, { bot: b });
  }
  if (url.pathname === '/api/desktop/state') {
    const botId = Number(url.searchParams.get('botId')) || 0;
    return json(res, 200, { botId, messages: messages.filter((m) => m.botId === botId), working: [...working], approvals: [], queue: [] });
  }
  if (url.pathname === '/api/desktop/messages' && req.method === 'POST') {
    const botId = Number(body.botId) || 0;
    messages.push({ id: messages.length + 1, botId, role: 'user', text: String(body.text), kind: 'text', created: Date.now() });
    working.add(botId);
    setTimeout(() => {
      working.delete(botId);
      messages.push({ id: messages.length + 1, botId, role: 'assistant', text: 'Smoke-Antwort: Alles klar, ich bin bereit.', kind: 'text', created: Date.now() });
    }, 2000);
    return json(res, 200, { ok: true });
  }
  if (url.pathname === '/api/desktop/self/unpair' && req.method === 'POST') {
    for (const ws of sockets) ws.close();
    return json(res, 200, { ok: true });
  }
  return json(res, 404, { error: 'not found' });
});
const bots = [
  { id: 0, name: 'ApeX', title: 'Haupt-Bot', description: 'Dein ApeX – arbeitet auf deinem PC, wenn du es erlaubst.', instructions: '', color: '#2563eb', main: true },
  { id: 1, name: 'Schreib-Profi', title: 'Texte', description: 'Formuliert Mails und Posts.', instructions: 'Kurz und freundlich.', color: '#ec4899', main: false },
];
const messages = [
  { id: 900, botId: 1, role: 'user', text: 'Schreib eine kurze Absage für Freitag.', kind: 'text', created: Date.now() - 3600_000 },
  { id: 901, botId: 1, role: 'assistant', text: 'Klar: „Hallo Tom, Freitag klappt bei mir leider nicht. Wollen wir nächste Woche schauen?“', kind: 'text', created: Date.now() - 3590_000 },
];
const working = new Set();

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
      ws.send(JSON.stringify({ type: 'welcome', user: 'ci@example.com', device: 'CI-PC', permission: msg.permission || 'ask' }));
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
