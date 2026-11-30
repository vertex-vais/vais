# phpMyAdmin für den ApeX-Antwort-Speicher

Kleiner Dienst, mit dem du die Tabelle `qa_cache` im Browser (auch am iPhone) ansehen, ändern und ergänzen kannst. Die Anmeldung passiert im Login-Formular – Benutzername und Passwort stehen nicht in diesem Ordner.

## In phpMyAdmin eine feste Antwort anlegen

1. Anmelden und die Datenbank `apex_cache` öffnen, Tabelle `qa_cache`, Reiter **Einfügen**.
2. Ausfüllen:
   - **question**: die Frage, so wie Nutzer sie stellen (z. B. `Was ist ein Regenbogen?`)
   - **answer**: die fertige Antwort, die ApeX zeigen soll
   - **lang**: `de` oder `en`
3. Die anderen Felder kannst du lassen, wie sie sind:
   - `pinned` bleibt 1 und `source` bleibt `manual` – dann läuft der Eintrag nie ab und ApeX überschreibt ihn nicht.
   - `qkey`, `emb`, `created_at` und `expires_at` ergänzt ApeX selbst (innerhalb einer Minute).
4. Speichern. Kurz warten oder ApeX neu laden, dann die Frage stellen.

Zum Bearbeiten einfach die Zeile öffnen und `question` oder `answer` ändern. Zum Löschen die Zeile in phpMyAdmin entfernen (oder im Admin-Bereich von ApeX auf „Entfernen“ tippen).

„Speicher leeren“ im ApeX-Admin löscht nur automatisch gespeicherte Antworten, nicht die von dir angelegten.
