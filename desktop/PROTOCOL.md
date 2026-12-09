# ApeX Desktop – Protokoll (Version 1)

Verbindung: `wss://<server>/api/desktop/ws`, JSON, eine Nachricht pro Frame.
**Stand:** Kopplung (HTTP) ist gebaut (nur mit `DESKTOP_PAIRING=1`). Der WebSocket-Endpunkt auf dem Server folgt im nächsten Schritt; die App versucht sich bis dahin still im Hintergrund zu verbinden.

## Kopplung (HTTP)

| Schritt | Wer | Aufruf | Antwort |
|---|---|---|---|
| 1 | App | `POST /api/desktop/pair/start` `{ name }` | `{ pairId, pollSecret, code, expiresAt }` – Code 6-stellig, 10 Minuten gültig |
| 2 | Du in ApeX (angemeldet) | `POST /api/desktop/pair/confirm` `{ code }` | `{ ok, device }` |
| 3 | App (alle 2,5 s) | `POST /api/desktop/pair/poll` `{ pairId, pollSecret }` | `{ pending: true }` oder einmalig `{ token, user, device }`, danach `410` |
| – | App | `GET /api/desktop/whoami` mit `Authorization: Bearer <token>` | `{ user, device, id }` oder `401` |
| – | Du in ApeX | `GET /api/desktop/devices`, `POST /api/desktop/devices/revoke` `{ id }` | Liste / Trennen |

Der Server speichert nur den SHA-256-Hash des Geräte-Schlüssels. In der App liegt er über `safeStorage` (Keychain bzw. Windows DPAPI) verschlüsselt.

## WebSocket

### App → Server
```json
{ "type": "hello", "protocol": 1, "token": "apxd_…", "device": "Leeams PC · Windows", "version": "0.1.0", "platform": "win32", "capabilities": ["screenshot","move","click","double_click","scroll","type","key"] }
{ "type": "result", "id": "a1", "ok": true, "data": { "done": true } }
{ "type": "result", "id": "a2", "ok": false, "error": "abgelehnt" }
{ "type": "control.stop", "reason": "Esc" }
{ "type": "pong" }
```

### Server → App
```json
{ "type": "welcome", "user": "leeam@…", "device": "Leeams PC · Windows" }
{ "type": "status", "status": "thinking" }        // idle | thinking 🤔 | searching 🔍 | controlling 🖱️ | done ✅
{ "type": "control.begin", "task": "Formular ausfüllen" }   // blauer Rand an, Esc = Stopp
{ "type": "action", "id": "a1", "reason": "Ich öffne das Menü", "action": { "kind": "click", "x": 640, "y": 360, "button": "left" } }
{ "type": "control.end" }
{ "type": "revoked" }                             // Gerät wurde in ApeX getrennt
{ "type": "ping" }
```

### Aktionen
| kind | Felder | Hinweis |
|---|---|---|
| `screenshot` | `display?`, `maxWidth?` (320–3840, Standard 1600) | Antwort: `{ mime, base64, width, height, scale, bounds }` (JPEG) |
| `move` | `x`, `y` | logische Bildschirmpunkte des Hauptbildschirms |
| `click` / `double_click` | `x`, `y`, `button?` (left/right/middle) | |
| `scroll` | `dx?`, `dy?` (−5000…5000) | |
| `type` | `text` (1–2000 Zeichen), `secret?`, `label?` | ab 0.4.2: mit `secret: true` (Tresor) wird nur „label“ angezeigt und protokolliert, nie der Text |
| `key` | `keys`, z. B. `Control+C`, `Enter` | nur bekannte Tasten |
| `open_url` | `url` (http/https, ≤ 2000, keine Zugangsdaten), `browser?`, `profile?` (apex/own) | ab 0.4.2; nur wenn „Bot-Browser“ auf dem Server **und** am PC eingeschaltet ist (beides standardmäßig aus) |

## Sicherheit
- Aktionen nur zwischen `control.begin` und `control.end`; sonst `ok: false`.
- **Standard: vor jeder Aktion fragen** (Erlauben / Ablehnen / Stopp). Abschaltbar im Tray-Menü.
- Not-Aus: `Esc` während der Steuerung, jederzeit `Strg/Cmd+Shift+Esc`, roter Knopf am Avatar oder Tray-Menü → `control.stop`.
- Unbekannte Nachrichten und ungültige Aktionen werden verworfen (siehe `src/protocol.js`).
- Der blaue Rand ist klick-durchlässig und vom Bildschirmfoto ausgenommen (`setContentProtection`).
