// 0.4.2: Tresor-Tippen verdeckt, open_url geprüft, Bot-Browser-Start, Import aus Hermes/Text.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { validateAction, describeAction, parseServerMessage } = require('../src/protocol.js');
const browser = require('../src/browser.js');
const { parseHermes, parseText, splitMemories } = require('../src/importers.js');

test('Tresor-Wert wird getippt, aber nie beschrieben', () => {
  const v = validateAction({ kind: 'type', text: 'GeheimesPasswort123', secret: true, label: 'Amazon' });
  assert.ok(v.ok);
  assert.equal(v.action.secret, true);
  const d = describeAction(v.action);
  assert.ok(d.includes('Amazon'));
  assert.ok(!d.includes('Geheim'));
  assert.ok(describeAction(validateAction({ kind: 'type', text: 'hallo' }).action).includes('hallo'));
});

test('open_url: nur http(s), keine Zugangsdaten in der Adresse', () => {
  assert.ok(validateAction({ kind: 'open_url', url: 'https://example.com/a?b=1' }).ok);
  assert.equal(validateAction({ kind: 'open_url', url: 'https://example.com', browser: 'edge', profile: 'own' }).action.profile, 'own');
  assert.equal(validateAction({ kind: 'open_url', url: 'https://example.com', browser: 'evil' }).action.browser, 'default');
  for (const url of ['file:///C:/Windows', 'javascript:alert(1)', 'https://u:p@example.com', 'nope', `https://x.de/${'a'.repeat(2100)}`]) assert.equal(validateAction({ kind: 'open_url', url }).ok, false, url);
  const m = parseServerMessage(JSON.stringify({ type: 'action', id: 'a1', action: { kind: 'open_url', url: 'https://example.com' } }));
  assert.equal(m.type, 'action');
  assert.equal(describeAction(m.action), 'im Browser example.com öffnen');
});

test('Bot-Browser: eigenes ApeX-Profil, Argumente ohne Shell', () => {
  const env = { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\L' };
  const found = browser.detect({ platform: 'win32', env, exists: (p) => p.includes('Edge') || p.includes('Mozilla') });
  assert.deepEqual(found.map((b) => b.id), ['edge', 'firefox']);
  const p = browser.plan({ url: 'https://a.de', browser: 'default', profile: 'apex', root: '/tmp/r', found });
  assert.equal(p.browser, 'edge');
  assert.ok(p.args[0].startsWith('--user-data-dir='));
  assert.equal(p.args.at(-1), 'https://a.de');
  const f = browser.plan({ url: 'https://a.de', browser: 'firefox', profile: 'apex', root: '/tmp/r', found });
  assert.deepEqual(f.args.slice(0, 1), ['-profile']);
  assert.equal(browser.plan({ url: 'https://a.de', browser: 'default', profile: 'own', root: '/tmp/r', found }), null);
  assert.deepEqual(browser.detect({ platform: 'linux' }), []);
});

test('Import: Hermes-Ordner und eingefügter Text, ohne Geheimnisse', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-'));
  fs.writeFileSync(path.join(dir, 'SOUL.md'), 'Du bist freundlich und kurz.');
  fs.mkdirSync(path.join(dir, 'memories'));
  fs.writeFileSync(path.join(dir, 'memories', 'MEMORY.md'), 'Leeam mag Kaffee\n§\nOPENAI_API_KEY=sk-abcdefghijk\n§\nProjekt ApeX');
  fs.writeFileSync(path.join(dir, 'memories', 'USER.md'), '- wohnt in Berlin');
  fs.mkdirSync(path.join(dir, 'skills', 'web', 'recherche'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'skills', 'web', 'recherche', 'SKILL.md'), '---\nname: recherche\ndescription: Sucht im Netz\n---\n1. Suchen\n2. Zusammenfassen');
  const r = parseHermes(dir);
  assert.equal(r.bots[0].instructions, 'Du bist freundlich und kurz.');
  assert.deepEqual(r.bots[0].memories, ['Leeam mag Kaffee', 'Projekt ApeX', 'wohnt in Berlin']);
  assert.equal(r.bots[0].skills[0].title, 'recherche');
  assert.ok(r.bots[0].skills[0].steps.includes('Zusammenfassen'));
  assert.equal(parseHermes(fs.mkdtempSync(path.join(os.tmpdir(), 'leer-'))), null);
  const t = parseText({ name: 'Grok', instructions: 'Sei witzig', memories: 'Mag Pizza\nPasswort: 1234\nSpricht Deutsch' });
  assert.deepEqual(t.bots[0].memories, ['Mag Pizza', 'Spricht Deutsch']);
  assert.deepEqual(splitMemories(''), []);
});
