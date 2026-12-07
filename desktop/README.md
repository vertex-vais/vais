# ApeX Desktop

**0.3.0:** Hauptfenster im Aufbau von OpenBot (siehe `OPENBOT-SPEC.md`): Icon-Leiste, Bots-Liste mit Suche/Filter/+, Chat direkt in der App (über die ApeX-API mit dem Geräte-Schlüssel), Bot-Einstellungen rechts, Einstellungen als Vollbild, Onboarding Sprache → Koppeln, Entkoppeln in der App. Das schwebende ApeX-Logo rechts gibt es nicht mehr.

Begleiter-App für deinen PC, im ApeX-Stil:

- **Avatar rechts am Rand** – das ApeX-Logo schwebt immer im Vordergrund. Ein Klick öffnet den kleinen Chat.
- **Status-Pille oben in der Mitte** – zeigt, was ApeX gerade tut.
- **Blauer Rand** – solange ApeX deinen PC steuert, leuchtet um das Fenster ein pulsierender blauer Rand. Klicks gehen durch.
- **Not-Aus** – `Esc` (während der Steuerung) oder jederzeit `Strg+Shift+Esc` (Mac: `Cmd+Shift+Esc`).
- **Vor jeder Aktion fragen** – ist standardmäßig an.
- **Kopplung** – 6-stelliger Code oder QR-Code, den du in ApeX unter *ApeX Bot → PC verbinden* eingibst. Trennen geht dort jederzeit.

## Voraussetzungen
- [Node.js 22 LTS](https://nodejs.org/de) (oder neuer)
- Git (oder den Ordner als ZIP von GitHub laden)

Fertige Installer liegen im [GitHub-Release](https://github.com/vertex-vais/vais/releases/tag/desktop-v0.3.0) und auf der Seite **ApeX Bot → Download**.

## Windows (Priorität)
Installer: `ApeX-Setup-0.3.0.exe`. SmartScreen ist normal (unsigniert): **Weitere Informationen** → prüfen, dass es ApeX ist → **Trotzdem ausführen**. Firewall zulassen.

Zum Entwickeln:
```powershell
cd vais\desktop
npm install
npm start
```
Installer bauen: `npm run dist:win`.

## Linux
**Am einfachsten (ein Befehl, auch Raspberry Pi OS 64-bit):**

```bash
curl -fsSL https://apex-vertex.onrender.com/install.sh | bash
```

Das Skript erkennt x86_64/arm64, nimmt auf Debian/Ubuntu/Pi OS das `.deb` (`sudo apt install`), sonst das AppImage nach `~/.local/bin/apex`, und legt einen Menüeintrag an. Entfernen: `... | bash -s -- --uninstall`. 32-Bit-Systeme (armv7l) werden mit einer klaren Meldung abgelehnt.

Von Hand:

- **AppImage** (`ApeX-0.3.0-linux.AppImage`): Datei ausführbar machen und starten:
  ```bash
  chmod +x ApeX-0.3.0-linux.AppImage
  ./ApeX-0.3.0-linux.AppImage
  ```
- **.deb** (`ApeX-0.3.0-linux.deb`) für Debian/Ubuntu:
  ```bash
  sudo dpkg -i ApeX-0.3.0-linux.deb
  ```
  Falls Abhängigkeiten fehlen: `sudo apt-get install -f`.

Zum Entwickeln:
```bash
cd vais/desktop
npm install
npm start
```
Installer bauen: `npm run dist:linux`.

## Mac
Installer: `ApeX-0.3.0-arm64.dmg`. Ohne Apple-Developer-Konto unsigniert: beim ersten Öffnen Rechtsklick → **Öffnen**.

**Systemeinstellungen → Datenschutz & Sicherheit**:
- *Bildschirmaufnahme* erlauben (für Bildschirmfotos und die Vorschau),
- *Bedienungshilfen* erlauben (für Maus und Tastatur).

App bauen: `npm run dist:mac`.

## Koppeln
1. ApeX Desktop starten → kurze Erklärung inkl. großem Not-Aus → **Code und QR anzeigen**.
2. In ApeX (iPhone oder Browser, kostenlos): *ApeX Bot* → *PC verbinden* → Code eingeben oder QR scannen.
3. Fertig – der Avatar zeigt „verbunden“. Trennen: in ApeX unter *PC verbinden* oder im Tray-Menü.

Anderer Server (z. B. lokal): `APEX_SERVER=http://localhost:3000 npm start`.

## Entwickeln
```bash
npm run lint   # ESLint + Syntax-Check
npm test       # Protokoll-Tests (ohne Electron)
npm run smoke  # Start, Code+QR, Chat, Not-Aus, Vorschau (braucht unter Linux oft xvfb-run -a)
```
Aufbau:
- `src/main.js` – Fenster (Avatar, Chat, Pille, Rand pro Bildschirm), Not-Aus, Rückfrage pro Aktion
- `src/protocol.js` – Nachrichten prüfen (alles Unbekannte wird verworfen)
- `src/control.js` – Bildschirmfoto (desktopCapturer), Maus/Tastatur (@nut-tree-fork/nut-js)
- `src/pairing.js`, `src/settings.js` – Kopplung, Geräte-Schlüssel sicher gespeichert (Keychain/DPAPI/libsecret)
- `renderer/` – die kleinen Fenster

Der Ordner `desktop/` gehört nicht zum Render-Server (`rootDir: vais`).

Siehe [TEST-CHECKLIST.md](TEST-CHECKLIST.md) für den ersten Start (Windows, Linux, SmartScreen).
