// Lokale KI-Engines auf diesem PC: offizielle CLIs (OpenCode, Gemini CLI, Claude Code, Codex, Qwen Code)
// und lokale Modellserver (Ollama, LM Studio, eigene Adressen). Nichts davon geht über den ApeX-Server,
// außer dem Chat selbst. Installiert wird nur mit dem offiziellen Paket, angemeldet mit dem eigenen Login der CLI.
'use strict';
const { spawn, execFile } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const WIN = process.platform === 'win32';
const CLIS = {
  opencode: { name: 'OpenCode', bin: 'opencode', pkg: 'opencode-ai', login: ['auth', 'login'], free: true },
  gemini: { name: 'Gemini CLI', bin: 'gemini', pkg: '@google/gemini-cli', login: [], free: true },
  claude: { name: 'Claude Code', bin: 'claude', pkg: '@anthropic-ai/claude-code', login: ['/login'] },
  codex: { name: 'Codex CLI', bin: 'codex', pkg: '@openai/codex', login: ['login'] },
  qwen: { name: 'Qwen Code', bin: 'qwen', pkg: '@qwen-code/qwen-code', login: [], free: true },
};
const STATIC_MODELS = {
  gemini: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'],
  claude: ['sonnet', 'opus', 'haiku'],
  codex: ['gpt-5-codex', 'gpt-5'],
  qwen: ['qwen3-coder-plus'],
};

function envPath(extraDirs = []) {
  const dirs = [...extraDirs.map((d) => d.replace(/^~/, os.homedir())), path.join(os.homedir(), '.opencode', 'bin'), path.join(os.homedir(), '.local', 'bin'), WIN ? path.join(process.env.APPDATA || '', 'npm') : '/usr/local/bin'];
  return { ...process.env, PATH: [...dirs, process.env.PATH || ''].join(path.delimiter) };
}
function run(cmd, args, { env, timeout = 15000, input } = {}) {
  return new Promise((resolve) => {
    const child = execFile(cmd, args, { env, timeout, windowsHide: true, shell: WIN, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ ok: !err, code: err?.code ?? 0, out: String(stdout || ''), err: String(stderr || '') }));
    if (input != null) { child.stdin?.end(input); }
  });
}
async function fetchJson(url, ms = 1500) {
  try { const r = await fetch(url, { signal: AbortSignal.timeout(ms) }); return r.ok ? await r.json() : null; } catch { return null; }
}

async function detect(settings = {}) {
  const env = envPath(settings.agentDirs || []);
  const found = {};
  if (settings.scanLocal === false) return { clis: {}, servers: [] };
  await Promise.all(Object.entries(CLIS).map(async ([id, c]) => {
    const r = await run(c.bin, ['--version'], { env, timeout: 8000 });
    found[id] = r.ok ? { installed: true, version: (r.out || r.err).trim().split('\n')[0].slice(0, 60) } : { installed: false };
  }));
  const servers = [];
  const addrs = ['http://127.0.0.1:11434', 'http://127.0.0.1:1234/v1', ...(settings.modelServers || [])];
  for (const a of addrs) {
    const base = a.replace(/\/$/, '');
    const ol = await fetchJson(`${base.replace(/\/v1$/, '')}/api/tags`);
    if (ol?.models) { servers.push({ url: base, kind: 'ollama', models: ol.models.map((m) => m.name) }); continue; }
    const oa = await fetchJson(`${base.endsWith('/v1') ? base : `${base}/v1`}/models`);
    if (oa?.data) servers.push({ url: base, kind: 'openai', models: oa.data.map((m) => m.id) });
  }
  return { clis: found, servers };
}

async function models(id, settings = {}) {
  const env = envPath(settings.agentDirs || []);
  if (id === 'opencode') {
    const r = await run('opencode', ['models'], { env, timeout: 30000 });
    return r.out.split('\n').map((l) => l.trim()).filter((l) => /^[\w.-]+\/[\w.:@-]+$/.test(l)).map((m) => ({ id: m, free: /^opencode\/.*(free|big-pickle)/.test(m) || /-free$/.test(m) }));
  }
  if (id === 'ollama') { const d = await detect(settings); return d.servers.flatMap((s) => s.models.map((m) => ({ id: `${s.url}|${m}` }))); }
  return (STATIC_MODELS[id] || []).map((m) => ({ id: m, free: !!CLIS[id]?.free }));
}

// Installieren mit dem offiziellen npm-Paket; Log zeilenweise an onLog.
function install(id, onLog, settings = {}) {
  const c = CLIS[id];
  if (!c) return Promise.resolve({ ok: false, error: 'unknown' });
  return new Promise((resolve) => {
    onLog(`$ npm install -g ${c.pkg}`);
    const p = spawn(WIN ? 'npm.cmd' : 'npm', ['install', '-g', c.pkg], { env: envPath(settings.agentDirs || []), windowsHide: true, shell: WIN });
    p.stdout.on('data', (d) => onLog(String(d)));
    p.stderr.on('data', (d) => onLog(String(d)));
    p.on('error', (e) => { onLog(String(e.message)); resolve({ ok: false, error: 'npm fehlt – bitte Node.js installieren (nodejs.org).' }); });
    p.on('close', (code) => resolve({ ok: code === 0, error: code ? `npm exit ${code}` : undefined }));
  });
}
function installPackage(pkg, onLog, settings = {}) {
  if (!/^(@[\w.-]+\/)?[\w.-]+(@[\w.-]+)?$/.test(pkg)) return Promise.resolve({ ok: false, error: 'bad package' });
  return new Promise((resolve) => {
    onLog(`$ npm install -g ${pkg}`);
    const p = spawn(WIN ? 'npm.cmd' : 'npm', ['install', '-g', pkg], { env: envPath(settings.agentDirs || []), windowsHide: true, shell: WIN });
    p.stdout.on('data', (d) => onLog(String(d))); p.stderr.on('data', (d) => onLog(String(d)));
    p.on('error', (e) => { onLog(String(e.message)); resolve({ ok: false }); });
    p.on('close', (code) => resolve({ ok: code === 0 }));
  });
}

// Anmelden: öffnet ein Terminal mit dem eigenen Login der CLI (Abo/Konto des Nutzers).
function login(id, settings = {}) {
  const c = CLIS[id]; if (!c) return false;
  const cmd = [c.bin, ...c.login].join(' ');
  const env = envPath(settings.agentDirs || []);
  if (WIN) { spawn('cmd.exe', ['/c', 'start', 'cmd', '/k', cmd], { env, detached: true, shell: false }).unref(); return true; }
  if (process.platform === 'darwin') { spawn('osascript', ['-e', `tell application "Terminal" to do script "${cmd}"`], { env, detached: true }).unref(); return true; }
  for (const term of [['x-terminal-emulator', '-e'], ['gnome-terminal', '--'], ['konsole', '-e'], ['xfce4-terminal', '-x'], ['xterm', '-e']]) {
    try { const p = spawn(term[0], [term[1], 'sh', '-c', `${cmd}; exec sh`], { env, detached: true, stdio: 'ignore' }); p.on('error', () => {}); p.unref(); return true; } catch { /* nächstes */ }
  }
  return false;
}

// Eine Antwort von der lokalen Engine (nur Text)
async function complete({ engine, model, prompt }, settings = {}) {
  const env = envPath(settings.agentDirs || []);
  const text = String(prompt || '').slice(-(WIN ? 24000 : 100000));
  if (engine === 'ollama') {
    const [base, name] = String(model).split('|');
    const url = /^http:\/\/(127\.0\.0\.1|localhost|192\.168\.|10\.)/.test(base) ? base : 'http://127.0.0.1:11434';
    try {
      const r = await fetch(`${url.replace(/\/v1$/, '')}/api/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: name, prompt: text, stream: false }), signal: AbortSignal.timeout(280000) });
      const j = await r.json();
      return j.response ? { ok: true, text: j.response } : { ok: false, error: j.error || 'ollama' };
    } catch (e) { return { ok: false, error: String(e.message) }; }
  }
  if (!/^[\w.\-/:@]{1,160}$/.test(String(model))) return { ok: false, error: 'bad model' };
  // Windows braucht für npm-CLIs die Shell: dann geht der Text nur über stdin, nie als Argument.
  const viaStdin = WIN;
  const P = viaStdin ? [] : [text];
  const args = {
    opencode: ['run', '--model', model, ...P],
    gemini: ['-m', model, '-p', viaStdin ? ' ' : text],
    claude: ['-p', ...P, '--model', model],
    codex: ['exec', '--model', model, viaStdin ? '-' : text],
    qwen: ['-m', model, '-p', viaStdin ? ' ' : text],
  }[engine];
  if (!args) return { ok: false, error: 'unknown engine' };
  const r = await run(CLIS[engine].bin, args, { env, timeout: 280000, input: viaStdin ? text : '' });
  const out = r.out.replace(new RegExp(String.fromCharCode(27) + '\\[[0-9;]*m', 'g'), '').trim();
  return r.ok && out ? { ok: true, text: out } : { ok: false, error: (r.err || out || 'CLI-Fehler').slice(0, 300) };
}

async function registry(q = '') {
  const j = await fetchJson('https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json', 8000);
  if (!j?.agents) return null;
  const s = String(q).toLowerCase();
  return j.agents.filter((a) => !s || `${a.name} ${a.description} ${a.id}`.toLowerCase().includes(s)).slice(0, 40)
    .map((a) => ({ id: a.id, name: a.name, version: a.version, description: a.description, license: a.license, npx: a.distribution?.npx?.package || null }));
}

module.exports = { CLIS, detect, models, install, installPackage, login, complete, registry };
