// Syntax aller Dateien prüfen (ohne Electron zu starten)
const { execFileSync } = require('node:child_process');
const { readdirSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
for (const dir of ['src', 'renderer', 'scripts', 'test']) {
  for (const f of readdirSync(join(root, dir)).filter((x) => x.endsWith('.js'))) {
    execFileSync(process.execPath, ['--check', join(root, dir, f)], { stdio: 'inherit' });
  }
}
console.log('Syntax ok');
