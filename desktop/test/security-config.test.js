// Stellt sicher, dass Release-Builds die Sicherheits-Schalter behalten.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const main = readFileSync(join(root, 'src/main.js'), 'utf8');
const preload = readFileSync(join(root, 'src/preload.js'), 'utf8');

test('Electron-Fuses für den Release sind gesetzt', () => {
  const f = pkg.build.electronFuses;
  assert.equal(f.runAsNode, false);
  assert.equal(f.enableNodeOptionsEnvironmentVariable, false);
  assert.equal(f.enableNodeCliInspectArguments, false);
  assert.equal(f.enableEmbeddedAsarIntegrityValidation, true);
  assert.equal(f.onlyLoadAppFromAsar, true);
});

test('Fenster: Isolation, Sandbox, DevTools nur im Smoke, Preload ohne Node', () => {
  assert.match(main, /contextIsolation:\s*true/);
  assert.match(main, /nodeIntegration:\s*false/);
  assert.match(main, /sandbox:\s*true/);
  assert.match(main, /devTools:\s*allowDevtools/);
  assert.match(main, /allowDevtools = SMOKE && !app\.isPackaged/);
  assert.match(main, /web-contents-created/);
  assert.match(main, /closeDevTools/);
  assert.match(preload, /contextBridge\.exposeInMainWorld/);
  assert.ok(!/require\(.node:/.test(preload));
});

test('Pack-Skript minifiziert und lädt die Builder-Config', () => {
  for (const s of ['dist:win', 'dist:mac', 'dist:linux']) {
    assert.match(pkg.scripts[s], /minify-app\.mjs/);
    assert.match(pkg.scripts[s], /electron-builder\.config\.cjs/);
  }
});
