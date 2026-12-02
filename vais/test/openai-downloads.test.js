// OpenAI als eigener Anbieter + ApeX-Bot-Download-Fallback
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'apex-oai-'));
process.env.DATABASE_URL = `file:${join(dir, 'oai.db')}`;
process.env.KEY_ENCRYPTION_SECRET = 'unit-test-secret-apex-openai';
delete process.env.OPENAI_API_KEY;
delete process.env.GROQ_API_KEY;

const pk = await import('../src/providerKeys.js');
const desktop = await import('../src/desktop.js');

test('OpenAI steht im Katalog und der Test geht an api.openai.com/v1/models', async () => {
  assert.ok(pk.CATALOG.openai);
  assert.equal(pk.CATALOG.openai.test.url, 'https://api.openai.com/v1/models');
  let seen;
  const r = await pk.testPlainKey({ provider: 'openai', key: 'sk-test-openai-key-1234567890abcd' }, async (url, opts) => {
    seen = { url, auth: opts.headers.Authorization };
    return new Response(JSON.stringify({ data: [{ id: 'gpt-4o-mini' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  assert.equal(seen.url, 'https://api.openai.com/v1/models');
  assert.match(seen.auth, /^Bearer sk-test-openai/);
  assert.equal(r.ok, true);
  const ids = pk.catalogPublic().map((p) => p.id);
  assert.ok(ids.includes('openai'));
});

test('Downloads: wenn GitHub nicht antwortet, erscheinen die desktop-v0.2.2-Links (x64 und arm64)', async () => {
  desktop.resetDownloadCache();
  const data = await desktop.listDesktopDownloads(async () => { throw new Error('offline'); });
  assert.match(data.windows.url, /desktop-v0\.2\.2\/ApeX-Setup-0\.2\.2\.exe$/);
  assert.match(data.mac.url, /desktop-v0\.1\.0\/ApeX-0\.1\.0-arm64\.dmg$/);
  assert.match(data.linux.url, /desktop-v0\.2\.2\/ApeX-0\.2\.2-linux-x64\.AppImage$/);
  assert.match(data.linuxDeb.url, /desktop-v0\.2\.2\/ApeX-0\.2\.2-linux-x64\.deb$/);
  assert.match(data.linuxArm64.url, /desktop-v0\.2\.2\/ApeX-0\.2\.2-linux-arm64\.AppImage$/);
  assert.match(data.linuxDebArm64.url, /desktop-v0\.2\.2\/ApeX-0\.2\.2-linux-arm64\.deb$/);
  assert.ok(data.source.includes('github.com/vertex-vais/vais/releases'));
});

test('Downloads: echte Release-Dateien haben Vorrang, x64 und arm64 werden getrennt', async () => {
  desktop.resetDownloadCache();
  const asset = (name) => ({ name, browser_download_url: `https://example.test/${name}`, size: 1 });
  const data = await desktop.listDesktopDownloads(async () => new Response(JSON.stringify([
    {
      tag_name: 'desktop-v0.2.2',
      assets: [
        asset('ApeX-Setup-0.2.2.exe'),
        asset('ApeX-0.2.2-linux-arm64.AppImage'), asset('ApeX-0.2.2-linux-arm64.deb'),
        asset('ApeX-0.2.2-linux-x64.AppImage'), asset('ApeX-0.2.2-linux-x64.deb'),
      ],
    },
    { tag_name: 'desktop-v0.1.0', assets: [asset('ApeX-0.1.0-arm64.dmg'), asset('ApeX.Setup.0.1.0.exe')] },
  ]), { status: 200, headers: { 'content-type': 'application/json' } }));
  assert.equal(data.windows.url, 'https://example.test/ApeX-Setup-0.2.2.exe');
  assert.equal(data.windows.version, 'desktop-v0.2.2');
  assert.equal(data.mac.url, 'https://example.test/ApeX-0.1.0-arm64.dmg');
  assert.equal(data.linux.url, 'https://example.test/ApeX-0.2.2-linux-x64.AppImage');
  assert.equal(data.linuxDeb.url, 'https://example.test/ApeX-0.2.2-linux-x64.deb');
  assert.equal(data.linuxArm64.url, 'https://example.test/ApeX-0.2.2-linux-arm64.AppImage');
  assert.equal(data.linuxDebArm64.url, 'https://example.test/ApeX-0.2.2-linux-arm64.deb');
});
