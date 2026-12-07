# ApeX Bot – Verhalten (0.4)

Eigene Beschreibung, wie ApeX Bot sich verhält. Als Vorbild diente nur das öffentlich beschriebene Verhalten
anderer Bot-Apps; Code, Texte und Grafiken sind alle eigen.

## Ein Chat-Durchgang
1. Senden → Nachricht landet sofort im Chat (Bot-Farbe), der Auftrag kommt in die Warteschlange des Servers/PCs.
2. „Denkt nach…“ mit Bot-Gesicht; darunter 1–2 Zeilen Vorschau des aktuellen Schritts. Die Vorschau ist immer
   eine kurze, übersetzte Zusammenfassung (z. B. „Schaut auf den Bildschirm“) – nie Modell, Anbieter, Werkzeugname oder Prompt.
3. Jeder Werkzeugschritt (Bildschirmfoto, Klick, App, Website …) wird als Schritt-Zeile gespeichert.
4. Antwortstil „Natürlich“ (Standard): schreibt der Bot zwischen zwei Schritten Text, erscheint er sofort als kurze
   Zwischennachricht. „Klassisch“: nur eine Antwort am Ende.
5. Ende: über der Antwort „⟨Dauer⟩ nachgedacht · N Schritte ›“ (Dauer = Nachricht → Antwort); Tippen klappt die Schritte auf.
6. Stopp: der Senden-Knopf wird während der Arbeit zum Quadrat; Stopp bricht den laufenden Auftrag ab (auch Esc/Not-Aus am PC).
7. Fällt das Modell aus: Ersatzmodelle der Reihe nach („Automatisch wechseln“), oder Hinweis im Chat („Erst fragen“).

## Fragen und Freigaben mitten in der Arbeit
- PC-Aktionen im Modus „Erst fragen“ erscheinen als Karte mit Erlauben/Ablehnen; der Bot wartet.
- Credits: kostet eine Erstellung mehr als „Fragen bei mehr als N Credits“, ist „Fragen“ an oder reicht das Guthaben nicht,
  postet der Bot eine Karte (Erlauben / Überspringen / Nicht mehr fragen). Abbuchung beim Start, Erstattung bei Fehler.

## Aufgaben
Braucht dich (Frage/Freigabe/Credits offen) → Arbeitet (läuft, Live-Statuszeile) → Wartet (in der Schlange) → Erledigt (einklappbar).
Eine Aufgabe läuft im Hintergrund, ohne dass der Chat offen ist; Klick öffnet ihren Verlauf.

## Routinen
Zeitplan pro Bot; beim Fälligwerden kommt der Auftrag in die Warteschlange des Geräts, auf dem die Routine angelegt wurde.
Das Ergebnis landet im Chat des Bots; Ergebnisse eigener Bots werden zusätzlich kurz im ApeX-Chat gemeldet.
Importierte Routinen kommen ausgeschaltet an.

## Gedächtnis
- „remember“-Werkzeug: der Bot merkt sich gezielt Fakten (Grenze „Erinnerungen pro Bot“, Standard 256).
- Erinnerungsprüfung: alle N Runden liest ein Hilfsmodell den Verlauf im Hintergrund und speichert bis zu 5 neue Fakten.
- Fähigkeiten lernen / aus dem Browsen lernen: Einstellung gespeichert, Funktion folgt.

## Dock und Dynamic Island
- Island: Ruhe = kleine schwarze Pille (Logo links, 👋 rechts) → Arbeit = Bot-Gesicht + Statuszeile →
  neue Nachricht = breiter, Sprechblase + „Nachricht · Bot“, bis gelesen oder 20 s → Frage = ausgeklappt mit „Antworten“.
- Dock: höchstens 3 arbeitende Bots + „+“; Bots mit Ungelesenem mit Punkt; Ergebnis-Blase kurz neben dem Gesicht;
  Farbwelle über den Streifen, wenn ein Bot fragt.

## Server
- Server hinzufügen: einmaliger Code (15 Min.), headless Dienst meldet sich damit an.
- Wechseln: App spricht über das ApeX-Backend mit dem gewählten Gerät; offline → Hinweis, nichts geht verloren.
- Fernsteuerung: standardmäßig „Nur ich“ und „Auf diesem Computer fragen“ an (Ablehnung nach 30 s). Sitzungen selbst folgen später.
- Übertragung: Export als .zip (Bots, Anweisungen, Erinnerungen, Dateien, Tabellen, Routinen, Ordner, Kanäle) –
  nie API-Keys, Anmeldungen, Verbindungen oder App-Einstellungen. Import zeigt erst eine Vorschau.

## Websites
Ein Bot kann auf Wunsch eine einzelne, eigenständige HTML-Seite veröffentlichen (1 pro Konto, 30 Tage) unter /s/<code>.
Die Seite läuft abgeschottet (CSP sandbox, keine API-Zugriffe, keine Cookies).
