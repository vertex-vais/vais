// .env laden (falls vorhanden), bevor die anderen Module ihre Einstellungen lesen
try { process.loadEnvFile(); } catch { /* keine .env – Standardwerte */ }

const express = (await import('express')).default;
const { langMiddleware, t } = await import('./src/i18n.js');
const { auth, currentUser } = await import('./src/auth.js');
const { mailConfigured } = await import('./src/mailer.js');
const { chat, share, runningCount } = await import('./src/chat.js');
const { admin } = await import('./src/admin.js');
const { groups } = await import('./src/groups.js');
const { serveSite } = await import('./src/sites.js');
await import('./src/alarm.js');
const { serveDict } = await import('./src/ui-i18n.js');
const { statusPage } = await import('./src/status.js');
const { telegramBot } = await import('./src/telegram.js');
const { demoMode, tempImage, listModels } = await import('./src/models.js');
const { OWNER, isStaff } = await import('./src/config.js');
const { canonicalRedirect, publicOrigin } = await import('./src/canonical.js');
const { readFile } = await import('node:fs/promises');

// Abstürze vermeiden: unerwartete Fehler nur protokollieren
process.on('unhandledRejection', (err) => console.error('Unbehandelter Fehler:', err));
process.on('uncaughtException', (err) => console.error('Unerwarteter Fehler:', err));

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(canonicalRedirect);

// Schneller Gesundheits-Check (für Render und die „ApeX wacht auf“-Seite)
app.get('/healthz', (req, res) => res.set('Cache-Control', 'no-store').json({ ok: true }));

app.use(langMiddleware);

// ── Sicherheits-Header ────────────────────────────────────────────
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self'",
  "frame-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "media-src 'self' blob: data:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
// Die Webseiten-Vorschau läuft in einer abgeschotteten Seite mit eigener, lockerer Regel
const SANDBOX_CSP = "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'; frame-ancestors 'self'";

app.use((req, res, next) => {
  const sandbox = ['/sandbox.html', '/sandbox.js', '/pyrunner.html', '/pyrunner.js'].includes(req.path);
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': sandbox ? SANDBOX_CSP : CSP,
    'Permissions-Policy': 'camera=(self), geolocation=(), payment=(), usb=(), microphone=(self)',
    'X-Permitted-Cross-Domain-Policies': 'none',
    ...(sandbox ? {} : { 'Cross-Origin-Opener-Policy': 'same-origin' }),
  });
  if (!sandbox) res.set('X-Frame-Options', 'DENY');
  if (process.env.COOKIE_SECURE === 'true') res.set('Strict-Transport-Security', 'max-age=15552000');
  next();
});

// Telegram-Bot „X Agent“: kommt von Telegram (ohne Origin), geschützt durch geheimen Pfad + Secret-Header
app.use('/api/telegram', telegramBot.router);

// Schutz vor Anfragen fremder Webseiten (CSRF): ändernde API-Aufrufe nur von hier
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  // ApeX Desktop (Kopplung): kommt aus der App, ohne Cookie – geschützt durch Code + geheime Abhol-ID
  if (req.path === '/desktop/pair/start' || req.path === '/desktop/pair/poll') return next();
  // App-Anmeldung (E-Mail + Passwort/Code) und Server-Befehl (--claim): ohne Cookie, geschützt durch Passwort bzw. Einmal-Code
  if (['/desktop/login', '/desktop/login/code/start', '/desktop/login/code', '/desktop/claim'].includes(req.path) && !req.headers.cookie) return next();
  // Desktop-App mit Geräte-Schlüssel im Header (kein Cookie → kein CSRF möglich)
  if (req.path.startsWith('/desktop/') && /^Bearer\s+apxd_/i.test(String(req.headers.authorization ?? '')) && !req.headers.cookie) return next();
  // Herkunft prüfen: Origin, sonst Referer. Fehlt beides, kommt die Anfrage nicht aus einem Browser auf ApeX
  // (z. B. ein Skript mit geklautem Cookie) → ablehnen. Moderne Browser schicken bei POST immer Origin.
  const source = req.headers.origin || req.headers.referer;
  let host = '';
  try { host = source ? new URL(source).host : ''; } catch { /* ungültig */ }
  if (!host || host !== req.headers.host) return res.status(403).json({ error: t('Anfrage nicht erlaubt.', 'Request not allowed.') });
  next();
});

// Antworten mit Bildern brauchen mehr Platz; alles andere bleibt klein
const smallJson = express.json({ limit: '50kb' });
const bigJson = express.json({ limit: '10mb' });
const fileJson = express.json({ limit: '1mb' });
const importJson = express.json({ limit: '30mb' });
app.use((req, res, next) => (req.path === '/api/chat/stream' ? bigJson
  : req.path === '/api/desktop/import' ? importJson
    : /^\/api\/desktop\/bots\/\d+\/files$/.test(req.path) ? fileJson : smallJson)(req, res, next));
// Von Bots veröffentlichte Websites (abgeschottet, 30 Tage)
{
  const { sitesRouter } = await import('./src/desktopServer.js');
  app.use('/s', sitesRouter);
}

app.use('/api/auth', auth);
app.use('/api/share', share);
const { reports } = await import('./src/reports.js');
// Einladungslink (?ref=…): Code 30 Tage als Cookie merken, beim Registrieren gutschreiben
app.use((req, res, next) => {
  const ref = typeof req.query?.ref === 'string' && /^[\w-]{6,16}$/.test(req.query.ref) ? req.query.ref : null;
  if (ref && req.method === 'GET') res.cookie('apx_ref', ref, { maxAge: 30 * 86400_000, sameSite: 'lax', httpOnly: true, secure: process.env.COOKIE_SECURE === 'true', path: '/' });
  next();
});
app.use('/api/report', reports);
const { clientLog } = await import('./src/stability.js');
app.use('/api/log', clientLog);
app.use('/api/chat', chat);
app.use('/api/admin', admin);
// ApeX Desktop: PC koppeln (nur mit DESKTOP_PAIRING=1, live aus)
{
  const { desktop } = await import('./src/desktop.js');
  app.use('/api/desktop', desktop);
}
// Eigene API-Keys der Nutzer (Einstellungen → „Eigene API-Keys“)
{
  const { ownKeysRouter } = await import('./src/userKeys.js');
  const { HttpError, wrap, errorHandler } = await import('./src/auth.js');
  app.use('/api/own-keys', ownKeysRouter({ currentUser, HttpError, wrap, errorHandler }));
}
app.use('/api/groups', groups);

// Seiten: nicht eingeloggte Besucher landen beim Login
const page = (name) => new URL(`./public/${name}`, import.meta.url).pathname;
const noCache = (res) => res.set('Cache-Control', 'no-cache');
// Seiten mit Link-Vorschau (Open Graph): die eigene Adresse einsetzen, damit WhatsApp & Co. das Bild finden
const pageCache = new Map();
async function sendPage(req, res, name) {
  if (!pageCache.has(name)) pageCache.set(name, await readFile(page(name), 'utf8'));
  const origin = publicOrigin(req);
  res.type('html').send(pageCache.get(name).replaceAll('__ORIGIN__', origin));
}
// /app gab es nie, wurde aber in Einladungslinks benutzt: leitet auf die Startseite (der #-Teil bleibt erhalten)
app.get('/app', (_req, res) => res.redirect(302, '/'));
app.get('/', async (req, res) => {
  if (!(await currentUser(req))) return res.redirect('/login');
  noCache(res);
  await sendPage(req, res, 'app.html');
});
app.get('/admin', async (req, res) => {
  const user = await currentUser(req);
  if (!user) return res.redirect('/login');
  if (!isStaff(user)) return res.redirect('/');
  noCache(res);
  res.sendFile(page('admin.html'));
});
app.get('/admin.html', (req, res) => res.redirect('/admin'));
app.get('/login', async (req, res) => {
  if (await currentUser(req)) return res.redirect('/');
  noCache(res);
  await sendPage(req, res, 'login.html');
});

// QR-Code (nur für Links zu ApeX selbst)
const QRCode = (await import('qrcode')).default;
app.get('/qr', async (req, res) => {
  let url;
  try { url = new URL(String(req.query.url ?? '')); } catch { return res.status(400).end(); }
  if (url.host !== req.get('host') || !/^https?:$/.test(url.protocol)) return res.status(400).end();
  const svg = await QRCode.toString(url.href, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#111111', light: '#ffffff' } });
  res.set('Cache-Control', 'public, max-age=86400').type('image/svg+xml').send(svg);
});

// Übersetzungen der Oberfläche (Türkisch, Spanisch, Französisch, Ukrainisch)
app.get('/i18n/:lang.json', serveDict);

// Öffentliche Status-Seite: welche Modelle gerade frei sind
app.get('/status', statusPage);
app.get('/api/status', statusPage);

// Veröffentlichte Webseiten (abgeschottet, siehe src/sites.js)
app.get('/w/:id', serveSite);

// Vorlage für die Bildbearbeitung (nur kurz, unerratbare Adresse)
app.get('/tmpimg/:token', (req, res) => {
  const img = tempImage(req.params.token);
  if (!img) return res.status(404).end();
  res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }).type(img.type).send(img.buf);
});

// Melden-Seite für Webseiten und geteilte Chats (auch ohne Konto)
app.get('/melden', (req, res) => {
  noCache(res);
  res.set('Referrer-Policy', 'no-referrer');
  res.sendFile(page('melden.html'));
});

// Geteilte Chats: für alle lesbar (die Seite lädt die Daten selbst)
app.get('/s/:id', async (req, res) => {
  noCache(res);
  res.set('Referrer-Policy', 'no-referrer');
  await sendPage(req, res, 'share.html');
});

// Datenschutz & Impressum (mit Betreiber-Angaben aus der Konfiguration)
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function legalPage(res, file) {
  const html = (await readFile(page(`legal/${file}`), 'utf8'))
    .replaceAll('{{NAME}}', esc(OWNER.name))
    .replaceAll('{{EMAIL}}', esc(OWNER.email))
    .replaceAll('{{ADDRESS_HTML}}', OWNER.address ? `${esc(OWNER.address).replace(/\s*[,;|]\s*/g, '<br>')}<br>` : '')
    .replaceAll('{{DATE}}', '30.11.2026');
  res.type('html').send(html);
}
app.get('/datenschutz', (req, res) => legalPage(res, 'datenschutz.html'));
app.get('/impressum', (req, res) => legalPage(res, 'impressum.html'));
app.use('/legal', (req, res) => res.status(404).end());

// Webseiten-Symbole für Quellen über unseren Server holen (der Browser spricht nicht mit Google)
const icons = new Map();
app.get('/favicon/:host', async (req, res) => {
  const host = String(req.params.host).toLowerCase();
  if (!/^[a-z0-9.-]{1,253}$/.test(host) || !host.includes('.')) return res.status(400).end();
  let hit = icons.get(host);
  if (!hit) {
    try {
      const r = await fetch(`https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(host)}`, { signal: AbortSignal.timeout(6000) });
      const type = r.headers.get('content-type') || '';
      if (!r.ok || !type.startsWith('image/')) return res.status(404).end();
      hit = { type, body: Buffer.from(await r.arrayBuffer()) };
      if (hit.body.length > 50_000) return res.status(404).end();
      if (icons.size > 1000) icons.delete(icons.keys().next().value);
      icons.set(host, hit);
    } catch {
      return res.status(404).end();
    }
  }
  res.set({ 'Content-Type': hit.type, 'Cache-Control': 'public, max-age=604800' }).send(hit.body);
});

// Linux: ein Befehl – curl -fsSL <ApeX>/install.sh | bash (vor dem statischen Ordner, damit Adresse/Version eingesetzt werden)
app.get('/install.sh', async (req, res) => {
  const { renderInstallScript } = await import('./src/desktop.js');
  res.set({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
  res.send(await renderInstallScript(publicOrigin(req)));
});

// Service Worker und Manifest immer frisch laden
app.get('/sw.js', (req, res) => {
  res.set({ 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' });
  res.sendFile(page('sw.js'));
});
app.get('/manifest.webmanifest', (req, res) => {
  res.type('application/manifest+json');
  noCache(res);
  res.sendFile(page('manifest.webmanifest'));
});

// Admin-Oberfläche nur an Admins und Mods ausliefern (die Admin-API prüft zusätzlich jede Anfrage)
app.get(['/admin.js', '/admin.css'], async (req, res, next) => {
  if (isStaff(await currentUser(req))) { res.set('Cache-Control', 'no-store'); return next(); }
  res.status(404).type('text').send('Not found');
});
app.use(express.static(new URL('./public', import.meta.url).pathname, { index: false }));

// Bibliotheken für die Darstellung der Antworten (Markdown)
const vendor = (file) => new URL(`./node_modules/${file}`, import.meta.url).pathname;
app.get('/vendor/marked.js', (req, res) => res.sendFile(vendor('marked/lib/marked.umd.js')));
app.get('/vendor/purify.js', (req, res) => res.sendFile(vendor('dompurify/dist/purify.min.js')));
// Code-Farben (highlight.js), Formeln (KaTeX) und Schriften
app.get('/vendor/hljs.js', (req, res) => res.sendFile(vendor('@highlightjs/cdn-assets/highlight.min.js')));
app.get('/vendor/hljs-light.css', (req, res) => res.sendFile(vendor('@highlightjs/cdn-assets/styles/github.min.css')));
app.get('/vendor/hljs-dark.css', (req, res) => res.sendFile(vendor('@highlightjs/cdn-assets/styles/github-dark.min.css')));
app.get('/vendor/katex.js', (req, res) => res.sendFile(vendor('katex/dist/katex.min.js')));
app.get('/vendor/katex.css', (req, res) => res.sendFile(vendor('katex/dist/katex.min.css')));
app.use('/vendor/fonts', express.static(vendor('katex/dist/fonts'), { maxAge: '30d', immutable: true }));
const FONT_FILES = {
  'inter-latin-400-normal.woff2': '@fontsource/inter/files/inter-latin-400-normal.woff2',
  'inter-latin-500-normal.woff2': '@fontsource/inter/files/inter-latin-500-normal.woff2',
  'inter-latin-600-normal.woff2': '@fontsource/inter/files/inter-latin-600-normal.woff2',
  'instrument-serif-latin-400-normal.woff2': '@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2',
  'jetbrains-mono-latin-400-normal.woff2': '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2',
  'jetbrains-mono-latin-500-normal.woff2': '@fontsource/jetbrains-mono/files/jetbrains-mono-latin-500-normal.woff2',
};
app.get('/fonts/:file', (req, res) => {
  const file = FONT_FILES[req.params.file];
  if (!file) return res.status(404).end();
  res.set('Cache-Control', 'public, max-age=2592000, immutable');
  res.sendFile(vendor(file));
});
// PDF-Text im Browser auslesen (wird nur geladen, wenn jemand ein PDF anhängt)
app.get('/vendor/pdf.mjs', (req, res) => res.type('text/javascript').sendFile(vendor('pdfjs-dist/build/pdf.min.mjs')));
app.get('/vendor/pdf.worker.mjs', (req, res) => res.type('text/javascript').sendFile(vendor('pdfjs-dist/build/pdf.worker.min.mjs')));

// Fehler (z. B. zu große oder kaputte Anfragen) immer als JSON beantworten
app.use((err, req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error(err);
  const message = status === 413
    ? t('Die Anfrage ist zu groß (z. B. zu viele oder zu große Bilder).', 'The request is too large (e.g. too many or too big images).')
    : status === 400 ? t('Ungültige Anfrage.', 'Invalid request.') : t('Etwas ist schiefgelaufen.', 'Something went wrong.');
  res.status(status).json({ error: message });
});

const port = Number(process.env.PORT) || 3000;
// Update/Neustart (Render schickt SIGTERM): keine neuen Anfragen mehr, laufende Antworten aber fertig schreiben
let stopping = false;
process.on('SIGTERM', () => {
  if (stopping) return;
  stopping = true;
  console.log(`SIGTERM – warte auf ${runningCount()} laufende Antwort(en) …`);
  server.close();
  const started = Date.now();
  const tick = setInterval(() => {
    if (runningCount() === 0 || Date.now() - started > 28_000) { clearInterval(tick); process.exit(0); }
  }, 500);
});
const { attachDesktopWs } = await import('./src/desktop.js');
const server = app.listen(port, () => {
  console.log(`\n  ApeX läuft auf http://localhost:${port}`);
  // Telegram: Webhook + Befehle automatisch setzen (nur mit Token; Fehler blockieren nichts)
  if (telegramBot.state.on && process.env.NODE_ENV !== 'test') telegramBot.start().catch(() => {});
  if (demoMode) console.log('  (Demo-Modus: kein API-Schlüssel – Platzhalter-Modelle antworten)');
  else listModels().catch(() => {}); // Modellliste schon warm, damit die erste Antwort nicht darauf wartet
  if (!mailConfigured) console.log('  (Entwicklungsmodus: Codes werden hier in der Konsole angezeigt, kein E-Mail-Versand eingerichtet)');
});
attachDesktopWs(server);
