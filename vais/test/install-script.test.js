// Linux-Ein-Befehl-Installer: Skript wird von ApeX ausgeliefert, Adresse/Version eingesetzt, Syntax ok.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const desktop = await import('../src/desktop.js');

test('renderInstallScript setzt Adresse und Version ein und ist gültiges Bash', async () => {
  const s = await desktop.renderInstallScript('https://apex-vertex.onrender.com');
  assert.ok(s.startsWith('#!/usr/bin/env bash\n'));
  assert.ok(!s.includes('__ORIGIN__') && !s.includes('__TAG__') && !s.includes('__VERSION__'));
  assert.ok(s.includes('https://apex-vertex.onrender.com/install.sh'));
  assert.ok(s.includes(`PIN_TAG="${desktop.FALLBACK_RELEASE}"`));
  assert.ok(s.includes('set -euo pipefail'));
  assert.match(s, /64-Bit-System/); // klare deutsche Meldung für armv7l
  const r = spawnSync('bash', ['-n'], { input: s, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('Fremde Adressen (Host-Header) werden nicht ins Skript eingesetzt', async () => {
  const s = await desktop.renderInstallScript('http://evil.example/";rm -rf ~;"');
  assert.ok(!s.includes('evil.example'));
  assert.ok(s.includes('https://apex-vertex.onrender.com/install.sh'));
});

test('GET /install.sh liefert das Skript als Text (ohne Anmeldung)', async () => {
  const PORT = String(10000 + Math.floor(Math.random() * 20000));
  const env = { ...process.env, PORT, DATABASE_URL: `file:${join(mkdtempSync(join(tmpdir(), 'vais-inst-')), 'd.db')}`, DESKTOP_PAIRING: '1' };
  const proc = spawn(process.execPath, ['server.js'], { cwd: new URL('..', import.meta.url).pathname, env, stdio: 'ignore' });
  after(() => { try { proc.kill('SIGKILL'); } catch { /* weg */ } });
  let ok = false;
  for (let i = 0; i < 100 && !ok; i++) {
    try { ok = (await fetch(`http://127.0.0.1:${PORT}/healthz`)).ok; } catch { await new Promise((r) => setTimeout(r, 150)); }
  }
  assert.ok(ok, 'Server startet nicht');
  const res = await fetch(`http://127.0.0.1:${PORT}/install.sh`, { redirect: 'manual' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /^text\/plain/);
  const body = await res.text();
  assert.ok(body.startsWith('#!/usr/bin/env bash'));
  assert.ok(!body.includes('__ORIGIN__'));
});
