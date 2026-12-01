const test = require('node:test');
const assert = require('node:assert/strict');
const { explainPairError } = require('../src/pairing.js');

test('Kopplungsfehler sind verständlich', () => {
  assert.match(explainPairError(Object.assign(new Error('fetch failed'), { name: 'TypeError' })), /Internet|Firewall/);
  assert.match(explainPairError(Object.assign(new Error('Der Code ist abgelaufen. Bitte neu koppeln.'), { status: 410 })), /abgelaufen/);
  assert.match(explainPairError({ name: 'TimeoutError', message: 'timeout' }), /Firewall|Internet/);
});
