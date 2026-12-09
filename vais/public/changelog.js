// „Was ist neu?“ – die neuesten Änderungen zuerst. Neue Einträge oben anfügen (id hochzählen).
import { t } from './i18n.js';

export const CHANGES = () => [
  {
    id: 34, date: '2026-12-09',
    items: [
      ['#️⃣', t('Kanäle auch am Computer', 'Channels on the computer too'), t('In der breiten Ansicht der Website stehen Kanäle jetzt unter den Bots. Anlegen, bearbeiten und löschen geht direkt dort, mit Leitung und @Name oder @alle.', 'In the wide website view, channels now sit below the bots. Create, edit and delete them right there, with a lead and @name or @all.')],
    ],
  },
  {
    id: 33, date: '2026-12-09',
    items: [
      ['#️⃣', t('Kanäle mit mehreren Bots', 'Channels with several bots'), t('Leg auf dem Handy über „…“ → „Neuer Kanal“ einen Chat mit mehreren Bots an. Die Leitung antwortet, mit @Name ein bestimmter Bot, mit @alle alle.', 'On your phone, use “…” → “New channel” to create one chat with several bots. The lead answers, @name picks one bot, @all asks everyone.')],
      ['🔐', t('Tresor und Browser-Profile (Windows-App 0.4.2)', 'Vault and browser profiles (Windows app 0.4.2)'), t('Bots tippen Passwörter aus dem Tresor verdeckt ein – nach deinem OK, nie im Chat sichtbar. Der Bot-Browser öffnet Seiten in einem eigenen ApeX-Profil und ist standardmäßig aus. Bots lassen sich jetzt auch aus Hermes Agent oder per eingefügtem Text übernehmen.', 'Bots type vault passwords hidden – after your OK, never visible in chat. The bot browser opens pages in a separate ApeX profile and is off by default. Bots can now also be imported from Hermes Agent or pasted text.')],
      ['👥', t('Mitglieder mit eigenen Rechten', 'Members with their own rights'), t('Mitglieder ohne eigenen PC bekommen direkt die Chat-App des Servers – und dürfen nur, was ihre Rolle erlaubt.', 'Members without their own PC get the server’s chat app right away – and can only do what their role allows.')],
    ],
  },
  {
    id: 32, date: '2026-12-09',
    items: [
      ['📱', t('ApeX Bot als Handy-App', 'ApeX Bot as a phone app'), t('Sobald ein PC verbunden ist, zeigt die Website auf dem Handy nur noch die Chat-App: Bot-Liste mit Suche, Seitenleiste und „…“-Menü. Die Einrichtung bleibt über „Computer“ erreichbar.', 'As soon as a PC is connected, the website on your phone shows only the chat app: bot list with search, sidebar and “…” menu. Setup stays available under “Computers”.')],
      ['🔧', t('Nichts verschoben', 'Nothing off-screen'), t('Die Seiten laufen auf dem Handy nicht mehr seitlich über, und Einladungslinks funktionieren wieder.', 'Pages no longer overflow sideways on phones, and invite links work again.')],
    ],
  },
  {
    id: 31, date: '2026-12-07',
    items: [
      ['🖱️', t('Fernsteuerung im Browser', 'Remote control in the browser'), t('Steuere deinen PC von der Website aus mit Maus, Touch, Tastatur und Zwischenablage. Standardmäßig aus, jede Sitzung wird am PC bestätigt, der Bildschirmrand leuchtet und die Insel zeigt „Beenden“. Not-Aus: Strg+Umschalt+Esc.', 'Control your PC from the website with mouse, touch, keyboard and clipboard. Off by default, every session is confirmed on the PC, the screen edge glows and the island shows “End”. Emergency stop: Ctrl+Shift+Esc.')],
      ['🧵', t('Mehrere Threads pro Bot', 'Several threads per bot'), t('Neben dem Hauptchat kannst du neue Threads anlegen – in der App, im Schnellchat und auf der Website. Bots arbeiten parallel, Klicks am PC immer nur von einer Aufgabe.', 'Besides the main chat you can start new threads – in the app, the quick chat and on the website. Bots work in parallel; clicks on the PC only ever come from one task.')],
      ['👥', t('Mitglieder einladen', 'Invite members'), t('Lade bis zu zwei Personen per Link oder Code ein und gib ihnen eine Rolle.', 'Invite up to two people by link or code and give them a role.')],
      ['🧠', t('Bots lernen dazu', 'Bots learn'), t('Wiederkehrende Abläufe werden als Fähigkeit gespeichert, Routinen folgen deiner Zeitzone und die Nutzung zeigt, welche Fähigkeiten genutzt werden.', 'Recurring workflows are saved as skills, routines follow your time zone, and usage shows which skills are used.')],
    ],
  },
  {
    id: 30, date: '2026-12-07',
    items: [
      ['🎉', t('ApeX Bot ist kostenlos', 'ApeX Bot is free'), t('Alle Funktionen der Desktop-App sind ab sofort frei – ohne Abo.', 'All desktop app features are now free – no subscription.')],
      ['💬', t('Neuer Bot-Chat', 'New bot chat'), t('Schritte zum Aufklappen, „Denkt nach…“ mit Vorschau, Dateien, Fotos und Kamera über „+“ und Diktieren per Mikrofon.', 'Expandable steps, “Thinking…” with a preview, files, photos and camera via “+”, and dictation by microphone.')],
      ['⚙️', t('Mehr Einstellungen', 'More settings'), t('Nutzung, Persönlichkeit, Standardwerte, Gedächtnis, Websites, Rollen, Protokoll, Speicher und Übertragung als ZIP – ohne Schlüssel.', 'Usage, personality, defaults, memory, websites, roles, log, storage and transfer as ZIP – without keys.')],
    ],
  },
  {
    id: 29, date: '2026-12-07',
    items: [
      ['❤️', t('Reaktionen im Chat', 'Chat reactions'), t('Ein Herz oder Daumen erscheint an deiner Nachricht – nicht mehr als merkwürdiger Text. ApeX versteht auch Tippfehler wie „gud“.', 'A heart or thumbs-up appears on your message instead of odd text. ApeX also understands typos like “gud”.')],
    ],
  },
  {
    id: 28, date: '2026-12-02',
    items: [
      ['🤖', t('ApeX Desktop 0.3.0: neu gebaut', 'ApeX Desktop 0.3.0: rebuilt'), t('Die Desktop-App ist jetzt ein richtiges Fenster: links deine Bots, in der Mitte der Chat direkt in der App, rechts die Bot-Einstellungen. Eigene Bots anlegen (ApeX bleibt der Haupt-Bot), drei Punkte zeigen, wenn ein Bot arbeitet, und der PC lässt sich in der App und hier entkoppeln.', 'The desktop app is now a proper window: your bots on the left, chat right inside the app in the middle, bot settings on the right. Create your own bots (ApeX stays the main bot), three dots show when a bot is working, and you can unpair the PC in the app and here.')],
    ],
  },
  {
    id: 27, date: '2026-12-02',
    items: [
      ['🐧', t('Linux mit einem Befehl', 'Linux with one command'), t('ApeX Desktop installierst du auf Linux jetzt mit einem einzigen Befehl – auch auf dem Raspberry Pi (64-bit). Den Befehl mit Kopieren-Knopf findest du bei ApeX Bot → Download.', 'You can now install ApeX Desktop on Linux with a single command – Raspberry Pi (64-bit) included. The command with a copy button is under ApeX Bot → Download.')],
    ],
  },
  {
    id: 26, date: '2026-12-01',
    items: [
      ['🔒', t('ApeX Bot gehärtet', 'ApeX Bot hardened'), t('Die Desktop-App prüft ihre eigene Datei, lässt keine versteckten Entwickler-Werkzeuge zu und bekommt pro Computer einen eigenen, widerrufbaren Schlüssel. Download: Version 0.2.1.', 'The desktop app verifies its own files, blocks hidden developer tools, and each computer gets its own revocable key. Download: version 0.2.1.')],
    ],
  },
  {
    id: 25, date: '2026-12-01',
    items: [
      ['💻', t('ApeX Bot auch für Linux', 'ApeX Bot for Linux too'), t('ApeX gibt es jetzt als AppImage und .deb für Linux – neben dem Windows-Installer (empfohlen) und Mac. Auf der ApeX-Bot-Seite liegen alle Downloads bereit.', 'ApeX is now available as an AppImage and .deb for Linux – alongside the Windows installer (recommended) and Mac. All downloads are on the ApeX Bot page.')],
    ],
  },
  {
    id: 24, date: '2026-12-01',
    items: [
      ['🔑', t('Nur API oder Speicher', 'API only or cache'), t('Wenn du einen eigenen API-Key hast, kannst du wählen: „Nur API“ (Standard – gespeicherte Antworten werden nicht verwendet) oder „API + gespeicherte Antworten“. Allgemeine, gute Antworten werden trotzdem gespeichert, damit ApeX dazulernt.', 'If you have your own API key, you can choose “API only” (default – saved answers are not used) or “API + saved answers”. General, good answers are still saved so ApeX can keep learning.')],
      ['🛡️', t('Daten zum Training', 'Data for training'), t('In den Einstellungen kannst du „Daten zum Training nutzen“ ausschalten. Dann wird von dir nichts mehr im gemeinsamen Antwort-Speicher abgelegt.', 'In Settings you can turn off “Use data for training”. Then nothing from you is stored in the shared answer cache.')],
    ],
  },
  {
    id: 23, date: '2026-12-01',
    items: [
      ['💻', t('ApeX Bot übersichtlicher', 'ApeX Bot clearer'), t('Die ApeX-Bot-Seite ist jetzt in Karten aufgeteilt (Download, PC verbinden, Chat, Sicherheit) – und die Reiter sind deutlich besser lesbar.', 'The ApeX Bot page is now split into cards (Download, Connect PC, Chat, Safety) – and the tabs are much easier to read.')],
    ],
  },
  {
    id: 22, date: '2026-12-01',
    items: [
      ['🔑', t('OpenAI-Key', 'OpenAI key'), t('In den Einstellungen und im Admin kannst du jetzt einen eigenen OpenAI-Key hinterlegen – für Chat und/oder ApeX Bot, wie bei den anderen Anbietern.', 'In Settings and in Admin you can now add your own OpenAI key – for chat and/or ApeX Bot, like the other providers.')],
    ],
  },
  {
    id: 21, date: '2026-12-01',
    items: [
      ['💻', t('ApeX Bot', 'ApeX Bot'), t('Ab Plus: ApeX auf deinem Windows-PC. Du schreibst vom Handy, siehst was passiert, gibst Aktionen frei und kannst jederzeit stoppen. Bildschirm-Vorschau nur, wenn du sie auf dem PC einschaltest.', 'From Plus: ApeX on your Windows PC. You write from your phone, see what happens, approve actions and can stop at any time. Screen preview only when you turn it on on the PC.')],
      ['🔑', t('Keys für ApeX Bot', 'Keys for ApeX Bot'), t('Eigene und Admin-Keys kannst du für Chat, ApeX Bot oder beides festlegen.', 'You can set your own keys and admin keys for chat, ApeX Bot, or both.')],
    ],
  },
  {
    id: 20, date: '2026-11-30',
    items: [
      ['👎', t('👎 mit kurzer Nachricht', '👎 with a short message'), t('Wenn dir eine Antwort nicht gefällt, schreib kurz, was nicht gut war (bis 250 Zeichen) – so wird ApeX besser.', 'If you dislike an answer, write briefly what was wrong (up to 250 characters) – that helps ApeX get better.')],
    ],
  },
  {
    id: 19, date: '2026-11-30',
    items: [
      ['🧹', t('Aufgeräumt', 'Tidied up'), t('Keine Vorschläge mehr unter den Antworten – und Dateien oder Bilder hochladen geht vorerst nicht.', 'No more suggestions under answers – and uploading files or images is off for now.')],
    ],
  },
  {
    id: 18, date: '2026-11-30',
    items: [
      ['🔑', t('Eigene Keys: direkt oder spenden', 'Own keys: direct or donate'), t('Wähle „Immer direkt über meine API“ für Antworten ohne Antwort-Speicher – oder mach einen Key öffentlich und hilf allen 💙.', 'Choose “Always directly via my API” for answers without the answer cache – or make a key public and help everyone 💙.')],
      ['⭐', t('Neue Premium-Preise (Demo)', 'New Premium prices (demo)'), t('Plus 7,99 €, Pro 19,99 €, Ultra 44,99 € – jeder Plan mit festen Tagesgrenzen. Free: 2 eigene Keys plus Cursor-Key.', 'Plus €7.99, Pro €19.99, Ultra €44.99 – every plan with fixed daily limits. Free: 2 own keys plus a Cursor key.')],
    ],
  },
  {
    id: 17, date: '2026-11-30',
    items: [
      ['⭐', t('Premium (Vorschau)', 'Premium (preview)'), t('In der Seitenleiste kannst du dir jetzt die Premium-Pläne Plus, Pro und Ultra ansehen. Noch eine Demo – es wird nichts berechnet.', 'In the sidebar you can now look at the Premium plans Plus, Pro and Ultra. Still a demo – nothing is charged.')],
      ['🧮', t('Sofort-Werkzeuge', 'Instant tools'), t('Rechnen, Einheiten und Währungen umrechnen, Wetter, QR-Codes, Datum und Countdowns beantwortet ApeX jetzt sofort – ohne Credits.', 'Calculations, unit and currency conversion, weather, QR codes, dates and countdowns now answer instantly – without credits.')],
    ],
  },
  {
    id: 16, date: '2026-11-17',
    items: [
      ['✨', t('ApeX – eine KI für alles', 'ApeX – one AI for everything'), t('Kein Auswählen mehr: ApeX von VERTEX recherchiert, schreibt, malt, programmiert und baut Webseiten – ganz von selbst.', 'No more picking: ApeX by VERTEX researches, writes, draws, codes and builds websites – all on its own.')],
      ['🧭', t('Neue Tour', 'New tour'), t('Die Willkommens-Tour zeigt dir ApeX in wenigen kurzen Schritten.', 'The welcome tour shows you ApeX in a few short steps.')],
    ],
  },
  {
    id: 15, date: '2026-11-02',
    items: [
      ['📌', t('Antworten vom ApeX-Team', 'Answers from the ApeX team'), t('Häufige Fragen beantwortet das Team jetzt selbst – sofort und ohne dein Tageslimit zu verbrauchen.', 'The team now answers frequent questions itself – instantly and without using your daily limit.')],
      ['🌌', t('Neue Galaxie', 'New galaxy'), t('Der geheime Galaxie-Befehl ist jetzt ein kleiner Film … 🤫', 'The secret galaxy command is now a little movie … 🤫')],
    ],
  },
  {
    id: 14, date: '2026-11-02',
    items: [
      ['🕳️', t('Lebendiges Schwarzes Loch', 'Living black hole'), t('Das Logo atmet, dreht sich, während die KI denkt, und schluckt deine Nachricht beim Senden.', 'The logo breathes, spins while the AI thinks and swallows your message when you send.')],
      ['✍️', t('Weiches Tippen', 'Smooth typing'), t('Antworten fließen gleichmäßig herein – mit leuchtendem Cursor.', 'Answers flow in smoothly – with a glowing cursor.')],
      ['🌌', t('Himmel nach Tageszeit', 'Sky by time of day'), t('Morgens warm, abends Sonnenuntergang, nachts Sterne. Dazu 3D-Karten (Beta) in den Einstellungen.', 'Warm in the morning, sunset in the evening, stars at night. Plus 3D cards (beta) in settings.')],
      ['⚡', t('Schneller & stabiler', 'Faster & more stable'), t('Die App öffnet dort, wo du warst. Antworten werden auch bei Funkloch fertig, gleiche Fragen kommen sofort.', 'The app opens where you left off. Answers finish even if your connection drops, repeated questions answer instantly and broken models are hidden automatically.')],
      ['🤫', t('Geheime Befehle', 'Secret commands'), t('Es gibt ein paar versteckte Befehle, die mit „/“ anfangen … und das Logo mag es, oft angetippt zu werden.', 'There are a few hidden commands starting with “/” … and the logo likes being tapped a lot.')],
    ],
  },
  {
    id: 13, date: '2026-11-02',
    items: [
      ['✨', t('Auto-Modus', 'Auto mode'), t('ApeX stellt sich auf jede Frage ein: Code, Mathe, Aktuelles, Kreatives oder schnell bei kurzen Fragen.', 'ApeX adapts to every question: code, maths, current info, creative or fast for short questions.')],
      ['👆', t('Wischgesten & Vibration', 'Swipe gestures & haptics'), t('Im Chat nach rechts wischen öffnet das Menü, nach links ein neuer Chat. Kurzes Tippen beim Senden und wenn die Antwort fertig ist (iPhone ab iOS 18). Beides in den Einstellungen abschaltbar.', 'In a chat, swipe right for the menu and left for a new chat. A short tap when sending and when the answer is ready (iPhone from iOS 18). Both can be turned off in settings.')],
      ['📴', t('Offline schreiben', 'Write offline'), t('Ohne Internet geschriebene Nachrichten werden gemerkt und automatisch gesendet, sobald du wieder online bist.', 'Messages written without internet are kept and sent automatically when you are back online.')],
      ['🔐', t('Angemeldete Geräte', 'Signed-in devices'), t('In den Einstellungen siehst du alle Geräte mit deinem Konto und kannst sie abmelden. Bei einer neuen Anmeldung bekommst du eine Benachrichtigung.', 'In settings you see all devices with your account and can sign them out. You get a notification on every new sign-in.')],
      ['🚩', t('Inhalte melden', 'Report content'), t('Veröffentlichte Webseiten und geteilte Chats haben jetzt einen „Melden“-Knopf – unser Team prüft jede Meldung.', 'Published websites and shared chats now have a “Report” button – our team checks every report.')],
    ],
  },
  {
    id: 12, date: '2026-11-02',
    items: [
      ['📊', t('Tageslimit ohne Punkte', 'Daily limit without points'), t('Statt Punkten hast du jetzt pro Tag eine feste Anzahl Antworten, Websuchen, Bilder und ApeX-Aufträge – jede Art mit eigenem Balken in deiner Statistik.', 'Instead of points you now get a fixed number of answers, web searches, images and ApeX tasks per day – each with its own bar in your stats.')],
    ],
  },
  {
    id: 11, date: '2026-11-01',
    items: [
      ['🏗️', t('Webseiten wie vom Profi', 'Websites like a pro'), t('ApeX fragt erst nach, was du willst (Antworten zum Antippen), und baut die Seite dann Schritt für Schritt: Entwurf, Design-System, jeder Abschnitt einzeln, Prüfung. Größer, schöner – und ohne erfundene Fake-Inhalte.', 'ApeX first asks what you want (tap to answer), then builds the site step by step: draft, design system, each section on its own, check. Bigger, nicer – and without made-up fake content.')],
      ['✏️', t('Gezielt ändern', 'Targeted changes'), t('Sag einfach, was anders sein soll – nur die betroffenen Teile werden neu geschrieben.', 'Just say what should change – only the affected parts are rewritten.')],
    ],
  },
  {
    id: 10, date: '2026-11-01',
    items: [
      ['📽️', t('Präsentationen mit ApeX', 'Presentations with ApeX'), t('Sag „Mach mir eine Präsentation über …“ – ApeX recherchiert und baut schöne Folien. Wischen zum Blättern, 📝 für Sprechernotizen, mit 🌐 als Link teilen.', 'Say “Make me a presentation about …” – ApeX researches and builds beautiful slides. Swipe to flip, 📝 for speaker notes, share as a link with 🌐.')],
    ],
  },
  {
    id: 9, date: '2026-11-01',
    items: [
      ['🗣️', t('Bessere Spracherkennung', 'Better speech recognition'), t('Das Mikrofon erkennt Sprache jetzt genauer.', 'The microphone now recognises speech more accurately.')],
    ],
  },
  {
    id: 7, date: '2026-11-01',
    items: [
      ['🕶️', t('Inkognito-Chats', 'Incognito chats'), t('Chats, die nicht gespeichert werden.', 'Chats that are not saved.')],
      ['🆕', t('„Was ist neu?“', '“What’s new?”'), t('Nach jedem Update siehst du hier die Neuerungen.', 'After every update you see what’s new here.')],
    ],
  },
  {
    id: 6, date: '2026-11-01',
    items: [
      ['⏳', t('Nachrichten vormerken', 'Queue messages'), t('Schreib weiter, während die KI antwortet – oder bring es ApeX direkt in die Arbeit.', 'Keep writing while the AI answers – or hand it to ApeX right away.')],
      ['✨', t('Nachricht verbessern', 'Improve message'), t('Ein Tipp auf ✨ macht deine Frage klarer.', 'One tap on ✨ makes your question clearer.')],
      ['↔️', t('Wischbare Tabellen', 'Swipeable tables'), t('Breite Tabellen lassen sich auf dem Handy nach links und rechts wischen.', 'Wide tables can be swiped left and right on your phone.')],
    ],
  },
  {
    id: 5, date: '2026-11-01',
    items: [
      ['🛡️', t('Jugendschutz', 'Youth protection'), t('Gefährliche Anfragen werden freundlich abgelehnt.', 'Harmful requests are politely declined.')],
      ['🌍', t('6 Sprachen', '6 languages'), t('Neu: Türkçe, Español, Français, Українська.', 'New: Türkçe, Español, Français, Українська.')],
      ['🗺️', t('Plan zuerst', 'Plan first'), t('ApeX zeigt bei großen Aufgaben erst einen Plan.', 'ApeX shows a plan first for big tasks.')],
      ['📷', t('Kamera & QR-Codes', 'Camera & QR codes'), t('Fotos direkt aufnehmen, Links per QR-Code teilen.', 'Take photos directly, share links via QR code.')],
    ],
  },
  {
    id: 4, date: '2026-11-01',
    items: [
      ['🌐', t('Webseiten veröffentlichen', 'Publish websites'), t('Seiten von ApeX bekommen einen eigenen Link.', 'Pages by ApeX get their own link.')],
      ['🔔', t('ApeX meldet sich', 'ApeX notifies you'), t('Er arbeitet weiter, auch wenn die App zu ist.', 'He keeps working even when the app is closed.')],
    ],
  },
];
export const LATEST = () => CHANGES()[0].id;
