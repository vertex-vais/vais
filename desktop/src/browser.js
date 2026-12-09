// Bot-Browser: öffnet Adressen im gewählten Browser – auf Wunsch in einem eigenen ApeX-Profil
// (getrennt von deinen normalen Logins). Keine Shell, nur feste Programmpfade und Argument-Listen.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const NAMES = { edge: 'Microsoft Edge', chrome: 'Google Chrome', firefox: 'Firefox', brave: 'Brave', opera: 'Opera', vivaldi: 'Vivaldi' };

function candidates(id, env = process.env) {
  const pf = env.ProgramFiles || 'C:\\Program Files';
  const pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = env.LOCALAPPDATA || '';
  const j = (...p) => path.win32.join(...p);
  switch (id) {
    case 'edge': return [j(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), j(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe')];
    case 'chrome': return [j(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'), j(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'), local && j(local, 'Google', 'Chrome', 'Application', 'chrome.exe')];
    case 'firefox': return [j(pf, 'Mozilla Firefox', 'firefox.exe'), j(pf86, 'Mozilla Firefox', 'firefox.exe')];
    case 'brave': return [j(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'), local && j(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')];
    case 'opera': return [local && j(local, 'Programs', 'Opera', 'opera.exe'), j(pf, 'Opera', 'opera.exe')];
    case 'vivaldi': return [local && j(local, 'Vivaldi', 'Application', 'vivaldi.exe'), j(pf, 'Vivaldi', 'Application', 'vivaldi.exe')];
    default: return [];
  }
}

// Installierte Browser finden (Windows). Auf anderen Systemen: leer → Standardbrowser.
function detect({ platform = process.platform, exists = fs.existsSync, env = process.env } = {}) {
  if (platform !== 'win32') return [];
  return Object.keys(NAMES).map((id) => ({ id, name: NAMES[id], exe: candidates(id, env).filter(Boolean).find((p) => exists(p)) || '' })).filter((b) => b.exe);
}

const profileDir = (root, id) => path.join(root, 'browser-profile', id === 'firefox' ? 'firefox' : id);

// Startbefehl bauen (getrennt testbar). Liefert null → Standardbrowser des Systems benutzen.
function plan({ url, browser = 'default', profile = 'apex', root, found }) {
  let b = found.find((x) => x.id === browser);
  // Eigenes Profil geht nur mit einem bekannten Browser: dann Edge/Chrome nehmen, wenn „Standard“ gewählt ist.
  if (!b && profile === 'apex') b = found.find((x) => x.id === 'edge') || found.find((x) => x.id === 'chrome') || found[0];
  if (!b) return null;
  const args = [];
  if (profile === 'apex') {
    const dir = profileDir(root, b.id);
    if (b.id === 'firefox') args.push('-profile', dir, '-no-remote');
    else args.push(`--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check');
  }
  if (url) args.push(url);
  return { exe: b.exe, args, browser: b.id, dir: profile === 'apex' ? profileDir(root, b.id) : '' };
}

function open({ url, browser, profile, root, openExternal, found = detect() }) {
  const p = plan({ url, browser, profile, root, found });
  if (!p) { if (url) openExternal(url); return { done: true, browser: 'default' }; }
  if (p.dir) fs.mkdirSync(p.dir, { recursive: true });
  const child = spawn(p.exe, p.args, { detached: true, stdio: 'ignore', windowsHide: false });
  child.on('error', () => { if (url) openExternal(url); });
  child.unref();
  return { done: true, browser: p.browser };
}

// ApeX-Profil löschen (nur innerhalb des eigenen Ordners)
function clearProfile(root) {
  const dir = path.join(root, 'browser-profile');
  if (!dir.startsWith(root)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

module.exports = { NAMES, candidates, detect, plan, open, clearProfile, profileDir };
