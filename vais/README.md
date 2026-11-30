# ApeX

KI-Modelle kostenlos nutzen und vergleichen. Aktueller Stand:
- **Login** mit E-Mail-Bestätigung
- **Agent X**: arbeitet selbstständig in mehreren Schritten mit dem stärksten verfügbaren Modell – mehrere Websuchen gleichzeitig (Quellen werden entdoppelt, seriöse zuerst), Wikipedia, Webseiten lesen, Rechnen, Datum/Uhrzeit; baut Webseiten und **prüft sie selbst** (`validate_html`: Aufbau, offene Tags, JavaScript-Fehler) und **sieht angehängte Bilder** (ein Bildmodell beschreibt sie); braucht `GROQ_API_KEY`
- **Chat** in drei Modi: **Battle** (2 anonyme Modelle, Namen erst nach der Abstimmung), **Side by Side** (2 Modelle deiner Wahl), **Direkt** (1 Modell)
- Antworten nebeneinander (PC) bzw. zum Wischen (Handy), Abstimmen mit „A ist besser“, Unentschieden, Beide schlecht, „B ist besser“
- **Art der Anfrage** (zweites Menü): Auto, Text, Code (mit Vorschau für erstellte Webseiten), Websuche, **Bild** (Bilder aus Text, kostenlos über Pollinations – ohne Schlüssel; mit `POLLINATIONS_API_KEY` mehr Modelle und Bild-Battles); Video folgt
- **Anhänge (+)**: Bilder (werden verkleinert, für Modelle mit 👁), **PDFs** (Text wird im Browser ausgelesen, bis ca. 60.000 Zeichen) und Textdateien/Code bis 200 KB; auch per Einfügen oder Drag & Drop
- **Chats teilen**: Link erstellen, den jeder ohne Konto lesen kann (`/s/…`); Teilen jederzeit beendbar, Dateiinhalte werden nicht mitgeteilt
- **Meine Statistik**: Chats, Fragen, Stimmen, 👍, genutzte Modi, Lieblings- und meistgenutzte Modelle
- **Seitenleiste** mit gespeichertem Chat-Verlauf (suchen, öffnen, umbenennen, löschen)
- **Nachrichten bearbeiten** (✏️ unter der eigenen Nachricht – ab dort wird neu geantwortet)
- **Spracheingabe** (🎙️ neben Senden) und **Vorlesen** (🔊 an jeder Antwort), direkt über den Browser
- **Einstellungen**: Hell/Dunkel/System, Deutsch/English, Passwort ändern, alle Chats löschen, Konto löschen
- **Als App installierbar** (PWA) mit eigenem Symbol; schläft der kostenlose Server, erscheint „ApeX wacht auf …“ statt einer leeren Seite
- **Antworten**: farbiger Code mit Kopier-Knopf, Mathe-Formeln (KaTeX), 3 **Vorschläge für die nächste Frage** unter jeder Antwort, **automatische Chat-Titel**
- **Offline lesen**: die letzten 25 Chats liegen auf dem Gerät und lassen sich ohne Internet öffnen (beim Abmelden gelöscht)
- **Willkommens-Tour** beim ersten Besuch (in den Einstellungen wiederholbar), sanfte Animationen und kurzes Vibrieren beim Senden/Abstimmen (Android)
- **Tageslimit pro Nutzer**: jeder hat Punkte pro Tag (Standard 100), jede Antwort kostet Punkte (Antwort 1, Websuche 2, Bild 3, Agent X 4, Premium 5); Verbrauch in „Meine Statistik“ als 0–100 %; keine Antwort → Punkte zurück
- **Agent X in der Modell-Liste** ganz oben (auch für „Direkt“ und „Nebeneinander“, z. B. Agent X gegen ein anderes Modell); **reagiert mit Emojis** auf deine Nachricht (👀 beim Arbeiten, z. B. 😂 🎉 ✅ danach), kurze Antworten wie „ok“ oder „danke“ bekommen nur ein Emoji und kosten keine Punkte
- **Notfall-Modelle**: ist das gewählte Modell oder sein Anbieter voll, antwortet automatisch ein starkes freies Modell (bevorzugt Groq), markiert mit „⚡ Notfall“
- **Mehrere Schlüssel pro Anbieter**: `GROQ_API_KEY` (auch mehrere mit Komma), `GROQ_API_KEY_2` … `_9` oder im Admin-Bereich; ist einer voll, springt der nächste ein
- **Persönlich**: eigene Anweisungen („So soll die KI antworten“) und **Gedächtnis** für Agent X (in den Einstellungen sichtbar und löschbar)
- **Python ausführen** (▶ an Python-Code, läuft abgeschirmt im Browser über Pyodide) und **Diagramme** in Antworten (```chart)
- **YouTube-Videos** zusammenfassen (Titel über die offizielle Schnittstelle + Websuche), **Stimme, Tempo, Tonhöhe** fürs Vorlesen
- **Erinnerungen** per Push-Benachrichtigung („Erinnere mich morgen um 8 …“) und **Anmelden mit Google** (mit `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`)
- **Chats anheften und in Ordner sortieren** (⋯ an jedem Chat), **alle eigenen Daten herunterladen** (Einstellungen → Daten)
- **Bilder bearbeiten** („Bearbeiten“ an erstellten Bildern oder eigenes Bild anhängen) und **Sprach-Modus** (wie ein Telefonat: zuhören → antworten → vorlesen)
- **Webseiten veröffentlichen** (🌐 in der Vorschau → eigener Link `/w/…`, läuft abgeschottet mit `CSP sandbox`, im Admin-Bereich moderierbar)
- **Agent X im Hintergrund**: Verbindung weg oder App zu → er arbeitet weiter und meldet sich per Benachrichtigung; „Stopp“ hält ihn wirklich an
- **Live-Übersetzer** (Einstellungen → Werkzeuge → Live-Übersetzer): zwei Sprachen, sprechen oder tippen, Übersetzung wird vorgelesen
- **Lange Chats** werden automatisch zusammengefasst statt abzubrechen
- **Jugendschutz** (Llama Guard, kostenlos bei Groq): blockt Gewalt, Hass, sexuelle Inhalte, Waffen; bei Selbstverletzung Hilfe-Nummern; im Admin-Bereich abschaltbar
- **👎 mit Gründen** (Auswertung pro Modell im Admin-Bereich), **Status-Seite** (`/status`), **Warnungen für Admins** per Push
- **Plan zuerst** (Agent X bei großen Aufgaben), **Kamera-Knopf** (+ → Foto aufnehmen), **QR-Codes** zum Teilen
- **6 Sprachen**: Deutsch, Englisch und Türkisch, Spanisch, Französisch, Ukrainisch (von ApeX selbst übersetzt; nach neuen Texten `npm run strings`)
- **Nachrichten vormerken**: Schreiben, während die KI antwortet → grau vorgemerkt, wird danach automatisch gesendet; „↑ Jetzt einbringen“ gibt sie Agent X direkt in die laufende Arbeit
- **✨ Nachricht verbessern**, **wischbare Tabellen** auf dem Handy
- **Rollen**: Admins machen Nutzer zu **Mods** (sperren, Webseiten entfernen, Übersicht – keine Schlüssel/Limits/Einstellungen)
- **Mitteilungen** vom Admin an alle oder bestimmte Personen (Push + Hinweis in der App, mit „gelesen“-Zähler)
- **Team-Chat** (nur Admins und Mods): Gruppen, live, die KI antwortet auf **@KI**, Benachrichtigungen bei neuen Nachrichten
- **Inkognito-Chats** (werden nicht gespeichert, verschwinden beim Verlassen) und **„Was ist neu?“** nach Updates (`public/changelog.js`)
- **Admin-Seite** (`/admin`, nur für `ADMIN_EMAILS`): Limits und Kosten einstellen, eigenes Limit pro Nutzer, Verbrauch zurücksetzen, **API-Keys** für alle Anbieter (Cursor, NVIDIA, Groq, Gemini, OpenRouter, Cerebras, Mistral, Together, Pollinations, Tavily, Exa, Jina, GitHub Models und ein eigener OpenAI-kompatibler Endpunkt) verschlüsselt verwalten, Nutzerzahlen, Fragen pro Tag, beliebte Modelle, Fehlerprotokoll, Nutzer sperren/entsperren, Bestenliste zurücksetzen (rückgängig machbar). Gespeicherte Schlüssel haben Vorrang, Umgebungsvariablen sind der Ersatz. NVIDIA (kostenloses Kontingent) bleibt für normale Anfragen admin-only. Der Schalter „NVIDIA als Ersatz“ (Standard an) erlaubt ApeX den Schlüssel nur, wenn andere Anbieter voll sind.
- **Datenschutz** (`/datenschutz`) und **Impressum** (`/impressum`) mit Betreiber-Angaben aus `OWNER_NAME`, `OWNER_EMAIL`, `IMPRESSUM_ADDRESS`
- **Bestenliste**: Elo-Wertung aus allen Battle-Stimmen, getrennt nach Alle/Text/Code/Websuche, mit Siegquote (Unentschieden und „beide schlecht“ zählen halb)

Ohne OpenRouter-Schlüssel läuft der Chat im **Demo-Modus** mit Platzhalter-Modellen.

## Antwort-Speicher und Grundwissen (spart API-Anfragen)

**Antwort-Speicher** (`src/answerCache.js`, Tabelle `qa_cache`):
- Allgemeine Wissensfragen ohne persönlichen Bezug („Was ist ein Regenbogen?“) beantwortet ApeX einmal mit der KI, danach kommt die Antwort sofort aus der Datenbank („⚡ Sofort-Antwort“) – **0 Credits, keine API-Anfrage**.
- Erkannt wird: genau gleich, fast gleich (Groß/klein, Satzzeichen, Füllwörter, Reihenfolge, kleine Tippfehler egal – aber gleiche wichtige Wörter, Zahlen und Verneinung) und – nur wenn unter „API-Keys“ ein **Gemini-Key** hinterlegt ist – gleiche Bedeutung (Embeddings, Schwelle 0,95 plus Wort-Absicherung).
- **Nie gespeichert:** Folgefragen zum Verlauf, Anhänge/Bilder, Persönliches (ich/mein …, Namen über das Gedächtnis), E-Mail/Telefon/Links, eigene Anweisungen, Inkognito, Zeitabhängiges (Nachrichten, Wetter, Preise, Sport, „heute/aktuell/neueste“, Jahreszahlen), Kreatives (Witze, Gedichte, Bilder, Webseiten), Fehler, Rückfragen und Notfall-Antworten.
- Lebensdauer: 14 Tage, mit Websuche 6 Stunden, Fragen nach Amtsinhabern 1 Tag. Nur gleiche Sprache. ↻ (neu generieren) fragt wieder die KI und ersetzt den Eintrag, **👎 löscht** ihn.
- Begrenzt auf `ANSWER_CACHE_MAX_ROWS` Einträge (Standard 1500, am längsten unbenutzte fliegen zuerst raus). Von Hand angelegte Einträge (`pinned` / `source=manual`) laufen nie ab und werden nicht verdrängt.
- Ist `MYSQL_URL` gesetzt, liegt der Speicher in MySQL (z. B. TiDB Cloud) und kann per phpMyAdmin bearbeitet werden. Fehlt die Variable oder ist MySQL nicht erreichbar, bleibt alles in der Turso-/libSQL-Datenbank – der Chat läuft weiter.
- Bestehende Einträge von Turso nach MySQL kopieren: `DATABASE_URL=… DATABASE_TOKEN=… MYSQL_URL=… node scripts/migrate-qa-cache.mjs`
- **Smalltalk** („hi“, „wie geht’s“, „danke“, „ok“) beantwortet ApeX lokal ohne KI.
- Admin-Bereich → „Antwort-Speicher“: gesparte Anfragen, Treffer, Einträge, meistgenutzte Antworten, einzelne entfernen, **Speicher leeren** (löscht nur automatisch gespeicherte Antworten, 📌 bleibt).
- Schalter: `ANSWER_CACHE=0` (ganz aus), `ANSWER_CACHE_EMBEDDINGS=0` (Bedeutungs-Vergleich aus).

**Grundwissen** (`vais/knowledge/`, `src/knowledge.js`): Markdown-Notizen im Obsidian-Format (Frontmatter, `[[Wikilinks]]`) über ApeX: was ApeX ist, Funktionen, Credits, Installation auf dem iPhone, Datenschutz, FAQ. Beim Start geladen und mit BM25 durchsucht:
- Notizen mit `questions:` im Frontmatter beantworten diese Fragen **direkt ohne KI** (Abschnitt `## Kurzantwort`, Marke „📌 Antwort vom ApeX-Team“).
- Bei anderen Fragen über ApeX bekommt das Modell die passendsten Abschnitte als Kontext. Allgemeine Fragen bekommen nichts dazu.
- `audience: intern` für Wissen, das Nutzer nicht im Detail bekommen (z. B. Testmodus), `publish: false` zum Ausblenden. Keine Modell- oder Anbieter-Namen in Notizen (ein Test prüft das). Anleitung: `knowledge/_Anleitung.md`.

**Grundwissen am iPhone mit Obsidian bearbeiten** (optional):
1. [Obsidian](https://obsidian.md/) aus dem App Store laden. Für Git am iPhone z. B. die App **Working Copy** (oder das Community-Plugin „Git“ in Obsidian).
2. In Working Copy das Repo `vertex-vais/vais` klonen und unter „Setup Folder Sync“ den Ordner `vais/knowledge` mit einem neuen Obsidian-Vault verknüpfen.
3. In Obsidian Notizen schreiben oder ändern, dann in Working Copy **Commit** → **Push** (am besten auf einen Branch und als Pull Request).
4. Nach dem Merge deployt Render automatisch, beim Start lädt ApeX die Notizen neu.

**phpMyAdmin** (optional, Ordner `pma/`): eigene Oberfläche für die MySQL-Tabelle `qa_cache`. Anleitung zum Anlegen fester Antworten steht in `pma/README.md`. Die Nutzer-Datenbank (Konten, Chats) bleibt bei Turso.

## Online stellen – nur mit dem Handy (kostenlos)

Du brauchst 4 kostenlose Konten. Alles geht im Handy-Browser.

### 1. Datenbank: Turso
1. turso.tech öffnen → **Sign up** → mit GitHub anmelden.
2. **Create Database** → Name `vais` → erstellen.
3. In der Datenbank: die **URL** kopieren (beginnt mit `libsql://`) → das ist `DATABASE_URL`.
4. **Create Token** / „Generate Token“ → kopieren → das ist `DATABASE_TOKEN`.

### 2. E-Mails: Brevo
1. brevo.com → kostenlos registrieren (300 Mails/Tag gratis).
2. **Senders, Domains & Dedicated IPs → Senders → Add a sender** → deine Gmail-Adresse eintragen und den Link in der Bestätigungs-Mail antippen.
3. **SMTP & API → API-Schlüssel** → „API-Schlüssel generieren“ → kopieren (beginnt mit `xkeysib-`) → das ist `BREVO_API_KEY`.
   (Alternativ geht SMTP mit `SMTP_USER` + `SMTP_PASS`; ist `BREVO_API_KEY` gesetzt, wird SMTP ignoriert.)
4. `MAIL_FROM` = `ApeX <deine-adresse@gmail.com>` (genau die bestätigte Adresse). Ein alter Anzeigename `VAIs` wird beim Versand automatisch zu ApeX.
5. `KEY_ENCRYPTION_SECRET` = langer Zufallswert (`openssl rand -base64 32`). Damit verschlüsselt der Admin-Bereich die Cursor-API-Keys (AES-256-GCM). Setzen, bevor der erste Key gespeichert wird. Fehlt die Variable, leitet der Server den Schlüssel aus `DATABASE_TOKEN` (sonst `SMTP_PASS`, `BREVO_API_KEY`, `GOOGLE_CLIENT_SECRET`) ab und warnt im Log. `CURSOR_API_KEY` ist nur der Ersatz, wenn im Admin kein aktiver Key frei ist.

#### Agent-Modus und Programmier-Agent (optional)
Große Bau-Aufträge („Bau die CHECK24-App in Rot nach“) laufen automatisch im Agent-Modus: planen → Vorlage recherchieren → bauen → gegen den Auftrag und auf dem Handy prüfen → überarbeiten. Ist im Admin-Bereich unter „API-Keys“ ein Cursor-Key hinterlegt, baut ein Cursor Cloud Agent die Seite – **immer ohne Repository** (kein Zugriff auf GitHub-Repos), Name im Cursor-Dashboard „username – Thema“. Klappt das nicht, baut ApeX mit dem eigenen Baukasten.
- `CURSOR_AGENT_BUILDS` – `0` = aus, `staff` = nur Admins/Mods, sonst für alle (mit Limits)
- `CURSOR_USER_DAILY_LIMIT` (Standard 2), `CURSOR_ADMIN_DAILY_LIMIT` (Admins im Testmodus, Standard 10), `CURSOR_GLOBAL_DAILY_LIMIT` (alle zusammen, Standard 30)
- `CURSOR_AGENT_MODEL` (optional, Modell-ID aus `GET /v1/models`), `CURSOR_AGENT_TIMEOUT_MS` (Standard 12 Minuten)

### 3. KI-Modelle: OpenRouter
1. openrouter.ai → **Sign in** (mit Google oder GitHub).
2. Menü → **Keys** → **Create Key** → kopieren → das ist `OPENROUTER_API_KEY`.

Weitere kostenlose Modelle (optional, je ein Schlüssel in Render unter **Environment** eintragen):
- **Google Gemini/Gemma:** aistudio.google.com/apikey → `GEMINI_API_KEY`
- **Groq** (gpt-oss von OpenAI, Llama, Qwen, Kimi und Websuche über `compound`): console.groq.com/keys → `GROQ_API_KEY`
- **Cerebras** (gpt-oss, Llama, Qwen, GLM; verlangt inzwischen eine Zahlungsmethode): cloud.cerebras.ai → `CEREBRAS_API_KEY`
- **Mistral** (API nur mit bezahltem Plan): console.mistral.ai → `MISTRAL_API_KEY`
- Kostenpflichtige Modelle wie **Grok**, Claude oder GPT: Guthaben bei OpenRouter aufladen und die IDs in `OPENROUTER_EXTRA_MODELS` eintragen (durch Komma getrennt, z. B. `x-ai/grok-4.7,x-ai/grok-4.3`). Sie erscheinen als **Premium**; jeder Nutzer darf sie höchstens `PAID_DAILY_LIMIT` Mal pro Tag nutzen (Standard 20).

Fällt ein Modell aus (z. B. Tageslimit), merkt sich ApeX das und überspringt es; im Battle springt automatisch ein anderes Modell ein.

Kostenlose Modelle haben ein Tageslimit (ca. 50 Anfragen pro Tag; mit einmalig 10 $ Guthaben bei OpenRouter ca. 1.000 pro Tag).

### 4. Webseite: Render
1. render.com → mit GitHub anmelden → Zugriff auf das Repo `Vertex` erlauben.
2. **New → Blueprint** → Repo `Vertex` wählen, Branch `claude/vais-login`.
3. Render fragt die 6 Werte ab: `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`, `OPENROUTER_API_KEY`, `DATABASE_URL`, `DATABASE_TOKEN` → einfügen → **Apply**.
4. Nach ein paar Minuten ist ApeX unter `https://vais-xxxx.onrender.com` online.

Hinweis: Im Gratis-Tarif schläft die Seite nach 15 Minuten ohne Besucher ein; der erste Aufruf danach dauert ca. 1 Minute. Die Konten bleiben dank Turso trotzdem erhalten.

## Lokal starten (am Computer)

Voraussetzung: [Node.js](https://nodejs.org) ab Version 20.12. Werte aus `.env.example` in eine `.env` kopieren.

```bash
cd vais
npm install
npm start
```

Dann im Browser http://localhost:3000 öffnen.

Ohne E-Mail-Einstellungen läuft ApeX im **Entwicklungsmodus**: Der 6-stellige Code wird nicht verschickt, sondern im Terminal angezeigt, in dem `npm start` läuft.

## So funktioniert der Login

1. E-Mail eingeben → ApeX erkennt, ob es schon ein Konto gibt.
2. **Neu:** Passwort wählen → Code per E-Mail → Code eingeben → Konto ist aktiv.
   **Bestehend:** Passwort eingeben → angemeldet.
3. *Passwort vergessen?* schickt einen Code, mit dem ein neues Passwort gesetzt wird (alle anderen Geräte werden dabei abgemeldet).

Sicherheit: Content-Security-Policy, Schutz vor fremden Webseiten (CSRF), Sperre nach 8 falschen Passwörtern in 15 Minuten, Tageslimit pro Nutzer (`USER_DAILY_LIMIT`, Standard 500 Antworten), Webseiten-Vorschau in abgeschirmter Seite, Passwörter mit scrypt gehasht, Codes nur als Hash gespeichert, 10 Minuten gültig, max. 5 Fehlversuche, 45 s Wartezeit zwischen Codes, Rate-Limit pro IP, Session als HttpOnly-Cookie (30 Tage).

## Tests

`npm test` startet schnelle Einzeltests und einen echten Server im Demo-Modus (Registrieren, Chatten, Limits, Admin-Rechte, Sperren, Gedächtnis, Konto löschen). GitHub führt die Tests bei jedem Update automatisch aus (`.github/workflows/test.yml`).

## Dateien

| Datei | Inhalt |
| --- | --- |
| `server.js` | Webserver (Express) |
| `src/auth.js` | Registrieren, Anmelden, Codes, Sessions |
| `src/agent.js` | Agent X: Werkzeuge und Ablauf |
| `src/admin.js`, `public/admin.*` | Admin-Seite |
| `src/config.js` | Betreiber-Angaben und Admin-Konten |
| `src/limits.js` | Tageslimit und Punkte pro Nutzer |
| `public/render.js` | Markdown, Formeln, Code-Farben |
| `public/tour.js` | Willkommens-Tour |
| `public/legal/` | Datenschutz und Impressum |
| `src/chat.js` | Chats starten, Antworten streamen, Abstimmen |
| `src/models.js` | Modelle von OpenRouter, Google, Groq, Cerebras und Mistral, Logos, Kategorien (+ Demo-Modus) |
| `public/icons/` | Hersteller-Logos (MIT, LobeHub) |
| `src/mailer.js` | E-Mail-Versand und Mail-Vorlage |
| `src/db.js` | Datenbank (Turso online, lokal `data/vais.db`) |
| `public/login.html`, `login.js` | Login-Fenster |
| `public/app.html`, `app.js`, `app.css` | Chat-Oberfläche |
| `public/styles.css` | Gemeinsames Design (hell/dunkel) |
| `public/i18n.js`, `src/i18n.js` | Deutsch/Englisch (Oberfläche und Server) |
| `public/boot.js` | Sprache, Design und Service Worker beim Start |
| `public/sw.js`, `waking.html` | App-Installation und „ApeX wacht auf“-Seite |
| `public/sandbox.html` | Abgeschirmte Vorschau für erstellte Webseiten |
