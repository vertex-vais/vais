# OpenBot – Kurz-Spezifikation (Phase 0, Stand v0.81.3, 02.12.2026)
Quellen: openbot.run (Home, Download, Guides "OpenBot 101"), Quellcode github.com/nightly-labs/openbot,
echtes Linux-AppImage v0.81.3 headless (xvfb + CDP), live /app-preview (echte UI mit Mock-Daten) in headless Chrome,
3 YouTube-Walkthroughs (Kai Teaches, Oliur, AI Stack Engineer) als Frame-Kontaktbögen. Screens: shots/*.png, yt/*.png
(Die Website selbst hat keine Videos; der Hero ist animiertes HTML.)

## Look
- Body #1a1a1a, Flächen #212121/#2a2a2a, Text weiß, gedämpft #979797; System-/Inter-Font 13–14px.
- Primärknöpfe hell (#f0f0f0, Text fast schwarz), pill-rund (999px). Zeilen 8px Radius, Rail-Icons 36x36 mit 12px Radius.
- Nutzer-Blasen rechts in der Chat-Farbe des Agenten (Atlas orange, Forge grün); Agent links auf #2a2a2a, 12–16px Radius.
- "Arbeitet": drei Punkte, Animation 'typing-dot-pulse' (opacity .34→1, translateY −2px, versetzt) im Chat und in der Listenzeile.

## Screens / Flows
1. Onboarding: Logo + "OpenBot"; "Choose your language" als Rad (Wheel) mit Flaggen, Pfeile hoch/runter; "Continue" (heller Pill-Knopf).
2. Login: "Sign in to OpenBot", E-Mail → Einmal-Code; unten "Invite code" + Datenschutz-Hinweis; oben rechts Sprache.
3. Plan verbinden (Windows): Anbieterliste mit Status Connected/Reconnect/Download, "More providers", "Open OpenBot", Back, "Use free models instead".
4. Hauptfenster: (a) Icon-Rail 52px links: Agents, Workflows, Threads, Usage, Library, CRM, More; unten Anbieter-Ringe, Credits, Store, Help, Settings, Server-Avatar.
   (b) Liste 280px: Suche (pill) + Filter + runder weißer "+"; Tabs All/Unread; Ordner-Gruppen; Zeile = Avatar 36px, Name, Rollen-Chip, Zeit, letzte Nachricht.
   (c) Chat: Tab "Avatar Name · Rolle +"; rechts Modell-Auswahl, Pin, Seitenleiste; Datums-Trenner; Composer unten: rund, "+", "Message X", Mikro, Voice.
   (d) Rechts "Agent settings": Avatar, Name, Title, Description, Brain/Model, Backup models, Chat color, Knows (Instructions, Memories, Skills, Files, Tables), Does (Routines, Usage, Apps, Publish), Rules (Permissions, Folders), Advanced (Notify me).
   (e) Windows: schmale rechte Avatar-Leiste (Agent-Dock) mit "+"; unten links "Update ready – Restart".
5. "+" → New agent / New channel / New folder. New agent: großer Avatar, Farbpalette (2 Reihen), Formen, Name*, "What should this agent help with?", Model, "Create agent", darunter Vorschläge-Karten.
   Erster Agent schreibt zuerst und bietet A/B/C/D-Auswahl an (Questionnaire), "Needs you"-Gruppe in der Liste.
6. Filter: All chats / Agents / Channels / Unread / Working (Zähler) / Folders / Sort.
7. Server-Menü (Avatar unten): Credits + Buy, Servers-Liste mit Häkchen, Add a server, Server settings, Restart, Remove (rot), Server layout.
8. Settings: Vollbild-Overlay, links Suche + Gruppen: General, Appearance, Notifications, Voice, Keyboard | Account: Profile, Billing, Invite friends, Mobile Connect | This computer: App behavior, Dynamic Island, Agent dock, Computer Use, Updates. Rechts Karten mit Zeilen (Titel, Erklärung, Schalter/Select).

## Übertragung auf ApeX (ohne Anbieter/Modelle zu zeigen)
Onboarding = Sprache (Deutsch Standard) → Koppeln (Code + QR statt E-Mail-Login). Rail: Bots, Aktivität, Not-Aus, Einstellungen, Konto/PC-Menü.
Liste = ApeX (Haupt-Bot, fest) + eigene Bots, Suche/Filter(Alle/Arbeitet)/+. Chat mit Bot-Farbe, Punkte beim Arbeiten.
Rechts Bot-Einstellungen: Name, Titel, Beschreibung, Anweisungen, Farbe, Löschen. Einstellungen-Overlay: Allgemein, PC & Sicherheit, Konto (Entkoppeln), Info.
