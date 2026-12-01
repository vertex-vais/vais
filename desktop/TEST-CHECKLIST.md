# Test-Checkliste für ApeX auf dem PC

Kurz, damit der erste Test klappt. Nimm dir etwa 15–20 Minuten. **Windows hat Vorrang**; Linux und Mac folgen demselben Ablauf.

## Vorher

1. In ApeX (Handy oder Browser) angemeldet sein, mit dem Konto, das du koppeln willst.
2. ApeX Bot siehst du in der Seitenleiste nur ab dem **Plus-Plan** (Admins immer). Wenn der Menüpunkt fehlt, im Admin-Bereich deinen Plan auf **plus** setzen lassen oder als Admin testen.
3. Den Installer aus dem GitHub-Release bzw. von der Seite **ApeX Bot → Download** holen: Windows (`.exe`, empfohlen), Linux (AppImage oder `.deb`) oder Mac (`.dmg`). Steht dort „bald verfügbar“, ist der Build noch nicht fertig – dann kurz warten, bis die GitHub-Action durch ist.

## SmartScreen (wichtig, normal)

Die App ist noch nicht mit einem gekauften Zertifikat signiert. Windows warnt oft:

> Windows hat den PC geschützt / Unbekannte Veröffentlichung

1. Auf **Weitere Informationen** klicken (nicht auf „Nicht ausführen“).
2. Prüfen, dass der Dateiname zu **ApeX** gehört.
3. **Trotzdem ausführen** wählen.
4. Nach der Installation: Wenn Windows die **Firewall** fragt, **Zugriff zulassen** (sonst findet die App den Server nicht).

Falls Windows die Datei in Quarantäne schiebt: in den Einstellungen unter „Viren- und Bedrohungsschutz“ die Datei wiederherstellen und ApeX erlauben.

## Linux (kurz)

1. AppImage: `chmod +x ApeX-0.2.1-linux.AppImage` und dann die Datei starten. `.deb`: `sudo dpkg -i ApeX-0.2.1-linux.deb` (bei fehlenden Paketen `sudo apt-get install -f`).
2. Danach derselbe Ablauf wie unten: Erklärung, Code/QR, in ApeX koppeln, Chat, Not-Aus, optional Vorschau.
3. Not-Aus: rote Taste, `Esc` während der Steuerung, oder `Strg+Umschalt+Esc`.

## Kopplung

1. ApeX starten. Beim ersten Mal kommt eine kurze Erklärung und ein großer roter **NOT-AUS**. Lies das und tippe auf **Verstanden**.
2. Es erscheint ein **6-stelliger Code** und ein **QR-Code**.
3. Auf dem Handy: ApeX → Seitenleiste → **ApeX Bot** → **PC verbinden**.
   - Code eintippen **oder** QR-Code scannen (Kamera erlauben).
4. Am PC sollte „Verbunden“ stehen. In der App den PC in der Liste sehen (grün, wenn online).

Wenn der Code abläuft: auf dem PC einen neuen Code holen (nicht den alten nochmal versuchen).  
Wenn „keine Verbindung“: Internet, Firewall, und dass der PC wach ist (kein Energiesparmodus).

## Chat, Freigabe, Not-Aus

1. Im Tab **Chat** eine einfache Aufgabe schicken, z. B. „Öffne den Editor nicht, sag nur hallo und mach ein Bildschirmfoto.“
2. Standard: ApeX **fragt nach**, bevor es etwas tut (Handy und/oder PC). Einmal erlauben, einmal ablehnen testen.
3. Oben auf dem PC: schwarze **Status-Pille** mit Emoji, kurzem Text und Spinner.
4. Während der Steuerung: **blauer Rahmen** um das Fenster und ein sichtbarer **ApeX-Zeiger**.
5. **Not-Aus** testen: große rote Taste, oder `Esc` während der Steuerung, oder `Strg+Umschalt+Esc`. Die Steuerung muss sofort enden.

## Bildschirm-Vorschau (optional)

1. Auf dem **PC** die Vorschau einschalten (Kopplungsfenster oder Tray-Menü).
2. Am PC muss ein klarer Hinweis erscheinen: „Bildschirm-Vorschau an“.
3. Auf dem Handy im Chat erscheint die Ansicht (nur ansehen, nicht klicken).
4. Auf dem PC wieder ausschalten – Hinweis und Vorschau verschwinden.

## Aufräumen

- PC in der App unter ApeX Bot **Trennen**, oder in der Desktop-App „Trennen“.
- ApeX auf dem PC beenden über das Symbol in der Taskleiste (Tray) → Beenden.

## Wenn etwas schiefgeht

- App startet nicht: SmartScreen / Antivirus, siehe oben.
- Kein Menü „ApeX Bot“: Plan (Plus) bzw. als Admin anmelden, Seite neu laden.
- Code wird nicht angenommen: neuer Code, gleiche ApeX-Adresse (`https://apex-vertex.onrender.com`), angemeldetes Konto.
- PC bleibt „offline“: App offen lassen, Firewall zulassen, ein paar Sekunden warten.
- Keine Antwort im Chat: Der PC muss online sein. Ohne eigene API-Keys für ApeX Bot kann die Antwort im Demo-Betrieb knapp ausfallen – das ist dann kein Fehler der Kopplung.
