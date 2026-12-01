# ApeX Desktop (Prototyp)

Begleiter-App für deinen PC, im Stil von openbot.run:

- **Avatar rechts am Rand** – das ApeX-Logo schwebt immer im Vordergrund. Ein Klick öffnet den kleinen Chat (der normale ApeX-Webchat).
- **Status-Pille oben in der Mitte** – zeigt nur ein Emoji: 🤔 denkt · 🔍 sucht · 🖱️ steuert · ✅ fertig.
- **Blauer Rand** – solange ApeX deinen PC steuert, leuchtet um jeden Bildschirm ein pulsierender blauer Rand. Klicks gehen durch.
- **Not-Aus** – `Esc` (während der Steuerung) oder jederzeit `Strg+Shift+Esc` (Mac: `Cmd+Shift+Esc`).
- **Vor jeder Aktion fragen** – ist standardmäßig an.
- **Kopplung** – 6-stelliger Code, den du in ApeX unter *Einstellungen → Geräte → „PC verbinden“* eingibst. Trennen geht dort jederzeit.

> Stand: Prototyp. Kopplung ist auf dem Server gebaut, aber live **aus** (`DESKTOP_PAIRING` nicht gesetzt). Die eigentliche Fernsteuerung über WebSocket ist als Protokoll festgelegt (`PROTOCOL.md`); der Server-Teil kommt, sobald du einen PC hast und wir es zusammen testen.

## Voraussetzungen
- [Node.js 22 LTS](https://nodejs.org/de) (oder neuer)
- Git (oder den Ordner als ZIP von GitHub laden)

## Windows
```powershell
git clone https://github.com/vertex-vais/vais.git
cd vais\desktop
npm install
npm start
```
- Beim ersten Start fragt Windows evtl. nach der Firewall → „Zulassen“.
- Installer bauen: `npm run dist:win` → `dist\ApeX Setup.exe`.

## Mac
```bash
git clone https://github.com/vertex-vais/vais.git
cd vais/desktop
npm install
npm start
```
- **Systemeinstellungen → Datenschutz & Sicherheit**:
  - *Bildschirmaufnahme* → „ApeX“ bzw. beim Entwickeln „Electron“/„Terminal“ erlauben (für Bildschirmfotos),
  - *Bedienungshilfen* → ebenso erlauben (für Maus und Tastatur).
- App bauen: `npm run dist:mac` → `dist/ApeX.dmg` (ohne Apple-Developer-Konto unsigniert: beim ersten Öffnen Rechtsklick → „Öffnen“).

## Koppeln
1. Auf dem Server `DESKTOP_PAIRING=1` setzen (Render → Environment). Live ist das aus.
2. ApeX Desktop starten → Fenster „PC mit ApeX verbinden“ → **Code anzeigen**.
3. In ApeX (iPhone oder Browser): *Einstellungen → Geräte → PC verbinden* → Code eingeben.
4. Fertig – der Avatar zeigt „verbunden“. Trennen: in ApeX unter *Geräte* oder im Tray-Menü.

Anderer Server (z. B. lokal): `APEX_SERVER=http://localhost:3000 npm start`.

## Entwickeln
```bash
npm run lint   # ESLint + Syntax-Check
npm test       # Protokoll-Tests (ohne Electron)
```
Aufbau:
- `src/main.js` – Fenster (Avatar, Chat, Pille, Rand pro Bildschirm), Not-Aus, Rückfrage pro Aktion
- `src/protocol.js` – Nachrichten prüfen (alles Unbekannte wird verworfen)
- `src/control.js` – Bildschirmfoto (desktopCapturer), Maus/Tastatur (@nut-tree-fork/nut-js)
- `src/pairing.js`, `src/settings.js` – Kopplung, Geräte-Schlüssel sicher gespeichert (Keychain/DPAPI)
- `renderer/` – die kleinen Fenster

Der Ordner `desktop/` gehört nicht zum Render-Server (`rootDir: vais`) und läuft nicht in den Server-Tests.


Siehe [TEST-CHECKLIST.md](TEST-CHECKLIST.md) für den ersten Start unter Windows (inkl. SmartScreen).
