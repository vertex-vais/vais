const test = require('node:test');
const assert = require('node:assert/strict');
const p = require('../src/protocol.js');

test('Aktionen werden streng geprüft', () => {
  assert.equal(p.validateAction({ kind: 'click', x: 10, y: 20 }).action.button, 'left');
  assert.equal(p.validateAction({ kind: 'click', x: -1, y: 20 }).ok, false);
  assert.equal(p.validateAction({ kind: 'rm -rf', x: 1 }).ok, false);
  assert.equal(p.validateAction({ kind: 'type', text: '' }).ok, false);
  assert.equal(p.validateAction({ kind: 'type', text: 'x'.repeat(2001) }).ok, false);
  assert.equal(p.validateAction({ kind: 'key', keys: 'Control+C' }).ok, true);
  assert.equal(p.validateAction({ kind: 'key', keys: 'Control+$(whoami)' }).ok, false);
  assert.equal(p.validateAction({ kind: 'screenshot' }).action.maxWidth, 1600);
});

test('Server-Nachrichten: Unbekanntes wird verworfen', () => {
  assert.equal(p.parseServerMessage('kein json'), null);
  assert.equal(p.parseServerMessage('{"type":"eval","code":"x"}'), null);
  assert.deepEqual(p.parseServerMessage('{"type":"status","status":"thinking"}'), { type: 'status', status: 'thinking', task: '' });
  assert.equal(p.parseServerMessage('{"type":"status","status":"hacking"}'), null);
  const bad = p.parseServerMessage(JSON.stringify({ type: 'action', id: 'a1', action: { kind: 'click', x: 'x' } }));
  assert.equal(bad.type, 'invalid');
  const ok = p.parseServerMessage(JSON.stringify({ type: 'action', id: 'a1', action: { kind: 'type', text: 'Hallo' } }));
  assert.equal(ok.action.text, 'Hallo');
  assert.match(p.describeAction(ok.action), /tippen/);
});

test('hello enthält Berechtigung und Vorschau', () => {
  const h = JSON.parse(p.hello({ token: 't', device: 'PC', version: '0.1.0', platform: 'win32', permission: 'ask', previewEnabled: true }));
  assert.equal(h.type, 'hello');
  assert.equal(h.permission, 'ask');
  assert.equal(h.previewEnabled, true);
});

test('Queue- und Freigabe-Nachrichten werden erkannt', () => {
  assert.equal(p.parseServerMessage('{"type":"queue","action":"pause"}').action, 'pause');
  assert.equal(p.parseServerMessage('{"type":"approval.request","id":3,"summary":"Klick"}').type, 'approval.request');
});
