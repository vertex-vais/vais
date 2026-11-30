// MYSQL_URL-Parser und Auswahl des Speichers (ohne echte MySQL-Verbindung)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), 'vais-cdb-')), 'c.db')}`;
delete process.env.MYSQL_URL;

const { parseMysqlUrl, mysqlConfigured, mysqlState } = await import('../src/cacheDb.js');

test('MYSQL_URL wird zerlegt, Passwort und SSL bleiben erhalten', () => {
  const ssl = { minVersion: 'TLSv1.2', rejectUnauthorized: true };
  const url = `mysql://3kEfpi4noCRSJVm.apex:${encodeURIComponent('p@ss/word+')}@gateway01.us-west-2.prod.aws.tidbcloud.com:4000/apex_cache?ssl=${encodeURIComponent(JSON.stringify(ssl))}`;
  const cfg = parseMysqlUrl(url);
  assert.equal(cfg.hostname, 'gateway01.us-west-2.prod.aws.tidbcloud.com');
  assert.equal(cfg.port, 4000);
  assert.equal(cfg.user, '3kEfpi4noCRSJVm.apex');
  assert.equal(cfg.password, 'p@ss/word+');
  assert.equal(cfg.database, 'apex_cache');
  assert.equal(cfg.ssl.minVersion, 'TLSv1.2');
  assert.equal(cfg.ssl.rejectUnauthorized, true);
  assert.equal(mysqlConfigured(), false);
  assert.equal(mysqlState(), 'off');
});

test('Ungültige MYSQL_URL wird abgelehnt', () => {
  assert.throws(() => parseMysqlUrl(''), /fehlt/);
  assert.throws(() => parseMysqlUrl('postgres://x/y'), /mysql:\/\//);
});
