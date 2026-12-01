// Einstellungen und Geräte-Schlüssel (verschlüsselt über das System: Keychain / DPAPI)
const { app, safeStorage } = require('electron');
const { readFileSync, writeFileSync, mkdirSync } = require('node:fs');
const { join } = require('node:path');

const DEFAULTS = {
  server: process.env.APEX_SERVER || 'https://apex-vertex.onrender.com',
  askEachAction: true, // Standard: vor JEDER Aktion fragen
  permission: 'ask', // workspace | ask | full
  previewEnabled: false,
  onboarded: false,
  deviceName: '',
};
const file = () => join(app.getPath('userData'), 'apex-desktop.json');

function load() {
  try { return { ...DEFAULTS, ...JSON.parse(readFileSync(file(), 'utf8')) }; } catch { return { ...DEFAULTS }; }
}
function save(next) {
  mkdirSync(app.getPath('userData'), { recursive: true });
  const { token: _token, ...rest } = next;
  writeFileSync(file(), JSON.stringify(rest, null, 2));
}
function smoke() { return process.env.APEX_SMOKE === '1' || process.argv.includes('--smoke'); }
function setToken(token) {
  const s = load();
  if (!token) { delete s.tokenEnc; delete s.tokenSmoke; save(s); return; }
  if (smoke()) { s.tokenSmoke = token; save(s); return; }
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Sicherer Speicher ist auf diesem System nicht verfügbar.');
  s.tokenEnc = safeStorage.encryptString(token).toString('base64');
  save(s);
}
function getToken() {
  const s = load();
  if (s.tokenSmoke && smoke()) return s.tokenSmoke;
  if (!s.tokenEnc) return null;
  try { return safeStorage.decryptString(Buffer.from(s.tokenEnc, 'base64')); } catch { return null; }
}
function permissionOf(s = load()) {
  const p = s.permission || (s.askEachAction === false ? 'full' : 'ask');
  return ['workspace', 'ask', 'full'].includes(p) ? p : 'ask';
}

module.exports = { load, save, setToken, getToken, permissionOf, smoke };
