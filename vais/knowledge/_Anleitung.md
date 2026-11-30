---
title: Anleitung für dieses Grundwissen
publish: false
---
# So funktioniert das Grundwissen von ApeX

Dieser Ordner ist ein **Obsidian-Vault**. Jede `.md`-Datei ist eine Notiz.

- Oben steht ein Frontmatter-Block (zwischen `---`):
  - `title` – Name der Notiz
  - `aliases`, `tags` – weitere Suchwörter
  - `questions` – Fragen, auf die ApeX **sofort ohne KI** mit dem Abschnitt `## Kurzantwort` antwortet
  - `audience: intern` – Wissen nur für ApeX selbst (z. B. was Nutzer nicht erfahren sollen)
  - `publish: false` – wird nicht geladen (wie diese Anleitung)
- Mit `[[Notizname]]` verlinkst du andere Notizen. Passt eine Notiz zu einer Frage, gibt ApeX auch die Kurzantwort der verlinkten Notizen mit.
- Abschnitte mit `## Überschrift` werden einzeln durchsucht. Kurz und sachlich schreiben.
- **Nie Namen von KI-Modellen oder Anbietern** in die Notizen schreiben (ein Test prüft das).

Änderungen werden nach dem nächsten Deploy aktiv (beim Serverstart geladen).
