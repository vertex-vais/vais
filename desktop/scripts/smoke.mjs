// Windows-erster Smoke: Start, Code+QR, Chat/WS, Not-Aus, Vorschau.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = process.env.APEX_SMOKE_OUT || mkdtempSync(join(tmpdir(), 'apex-smoke-'));

function freePort() {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

const port = await freePort();
const server = spawn(process.execPath, [join(root, 'scripts', 'smoke-server.mjs')], {
  cwd: root,
  env: { ...process.env, PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let ready = false;
server.stdout.on('data', (d) => {
  if (String(d).includes('SMOKE_PORT=')) ready = true;
});
server.stderr.on('data', (d) => process.stderr.write(d));
for (let i = 0; i < 50 && !ready; i++) await new Promise((r) => setTimeout(r, 100));
if (!ready) {
  console.error('Smoke-Server startete nicht.');
  server.kill('SIGKILL');
  process.exit(1);
}

const electronBin = process.platform === 'win32'
  ? join(root, 'node_modules', 'electron', 'cli.js')
  : join(root, 'node_modules', 'electron', 'cli.js');

const electronArgs = [electronBin, root, '--smoke'];
if (process.platform === 'linux') electronArgs.push('--no-sandbox');

const child = spawn(process.execPath, electronArgs, {
  cwd: root,
  env: {
    ...process.env,
    APEX_SMOKE: '1',
    APEX_SERVER: `http://127.0.0.1:${port}`,
    APEX_SMOKE_OUT: outDir,
    ELECTRON_ENABLE_LOGGING: '1',
  },
  stdio: 'inherit',
});

const code = await new Promise((resolve) => {
  const t = setTimeout(() => { child.kill('SIGKILL'); resolve(124); }, 90_000);
  child.on('exit', (c) => { clearTimeout(t); resolve(c ?? 1); });
});
try { server.kill('SIGKILL'); } catch { /* egal */ }

const file = join(outDir, 'result.json');
if (!existsSync(file)) {
  console.error('Kein Smoke-Ergebnis geschrieben (Exit', code, ')');
  process.exit(1);
}
const result = JSON.parse(readFileSync(file, 'utf8'));
console.log(JSON.stringify(result, null, 2));
const ok = result.ok && result.start && result.pairCode && result.qr && result.chat && result.stop && result.preview && result.ui && result.uiChat && result.unpair;
process.exit(ok && code === 0 ? 0 : 1);
