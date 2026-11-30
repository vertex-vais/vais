// Kopplung mit ApeX: Der PC holt einen 6-stelligen Code, du gibst ihn in ApeX unter
// Einstellungen → Geräte → „PC verbinden“ ein, der PC bekommt danach einmalig seinen Geräte-Schlüssel.
const os = require('node:os');

async function api(server, path, body, token) {
  const res = await fetch(`${server}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `Fehler ${res.status}`), { status: res.status });
  return data;
}

const deviceName = (custom) => (custom || `${os.hostname()} · ${process.platform === 'darwin' ? 'Mac' : process.platform === 'win32' ? 'Windows' : 'Linux'}`).slice(0, 60);

async function start(server, name) {
  return api(server, '/api/desktop/pair/start', { name: deviceName(name) });
}

// Wartet, bis der Code in ApeX bestätigt wurde (oder abläuft). Liefert den Geräte-Schlüssel.
async function waitForToken(server, { pairId, pollSecret, expiresAt }, { signal, every = 2500 } = {}) {
  while (Date.now() < expiresAt) {
    if (signal?.aborted) throw new Error('abgebrochen');
    const r = await api(server, '/api/desktop/pair/poll', { pairId, pollSecret }).catch((err) => {
      if (err.status === 410 || err.status === 404) throw err;
      return { pending: true };
    });
    if (r.token) return r;
    await new Promise((ok) => setTimeout(ok, every));
  }
  throw new Error('Der Code ist abgelaufen. Bitte neu koppeln.');
}

const whoami = (server, token) => api(server, '/api/desktop/whoami', null, token);

module.exports = { start, waitForToken, whoami, deviceName };
