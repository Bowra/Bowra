# Einen Nachrichtenkanal für das Team verbinden

Team-Eigentümer und Administratoren öffnen den gewünschten Kanal unter **Team-Einstellungen → Nachrichtenkanäle** und folgen der Anleitung für ihre Installation. Benötigt der Kanal einen Rückruf, richten Sie eine extern erreichbare Adresse ein. [Öffentliche Zugangsadressen konfigurieren](public-entries.de-DE.md)

Unter **Verbunden** stehen aktive und betriebsbereite Kanäle. Unter **Verfügbare Kanäle** können Sie die Einrichtung starten, fortsetzen oder den Status eines aktiven Kanals prüfen. **Demnächst verfügbar** führt Kanäle auf, deren Einrichtung noch nicht verfügbar ist.

- **Feishu.** Richten Sie pro Team eine unternehmenseigene Feishu-App ein. Für Webhook hinterlegen Sie beide URLs unter **Einrichtung prüfen**. Die HTTPS-Adresse muss für Feishu erreichbar sein. Für die Dauerverbindung wählen Sie beide Abonnements in der Feishu-Konsole und erlauben Bowhead ausgehende Verbindungen. Beim Ändern der Zugangsdaten wird nur die Feishu-Verbindung neu aufgebaut. Webanfragen, laufende Antworten und geplante Aufgaben laufen weiter. Mitglieder können ihre Bindung im Bot bestätigen, wenn die Autorisierungsweiterleitung im Intranet nicht erreichbar ist.
- **Slack.** Richten Sie die Slack-App ein, registrieren Sie den Rückruf und installieren Sie den Bot im gewünschten Slack-Arbeitsbereich. Testen Sie eine Direktnachricht oder eine Erwähnung in einem Thread. Für persönliches Slack-MCP gibt es einen separaten Autorisierungsablauf.
- **Microsoft Teams.** Richten Sie den Azure Bot ein, registrieren Sie die vollständige externe HTTPS-Adresse einschließlich Bereitstellungspfad und veröffentlichen Sie die App für persönliche Chats im Mandanten.

Auf den Seiten für Slack und Teams erscheint nach einer Änderung unten eine Speicherleiste; wählen Sie **Speichern**, um sie zu übernehmen. Wer die Seite mit ungespeicherten Änderungen verlässt, wird vorher gefragt. Ein gespeichertes Geheimnis wird nie wieder angezeigt: Das Feld zeigt **Gespeichert**, mit **Ersetzen** geben Sie ein neues ein, mit **Gespeicherten Wert behalten** brechen Sie das ab. Fehlt zum Aktivieren noch ein Feld, nennt **Speichern** es unter diesem Feld.

Testen Sie mit einem berechtigten Mitgliedskonto und prüfen Sie den Status des jeweiligen Kanals. Nachrichten werden dem konfigurierten Bowhead-Team zugeordnet und verwenden die Berechtigungen des Mitglieds.

Prüfen Sie bei Datenfragen, ob Ihr verknüpftes Konto auf den betreffenden Datarc-Arbeitsbereich zugreifen kann. Wenn eine Rückfrage Sie zu Bowhead im Web weiterleitet, setzen Sie die ursprüngliche Unterhaltung dort fort.

## Persönliche Chats in Teams verwenden

1. Schreiben Sie dem Bot und melden Sie sich bei Aufforderung in Teams an. Öffnen Sie **Teams verbinden**, melden Sie sich mit dem passenden Geschäftskonto bei Bowhead an und bestätigen Sie. Der Link gilt zehn Minuten. Bisher per E-Mail zugeordnete Mitglieder bestätigen einmal. Senden Sie Ihre Frage anschließend in Teams.
2. Wählen Sie den Space für Ihre Frage. Mit `/space` wechseln Sie vor der nächsten Frage den Space. Jeder Space hat einen eigenen Verlauf. Wechseln Sie zurück, um ein dort wartendes Ergebnis zu erhalten.
3. Wählen Sie auf der Fragekarte die Antworten oder geben Sie Text ein. **Absenden und fortfahren** setzt die ursprüngliche Aufgabe fort. Eine bereits im Web gespeicherte Antwort bleibt gültig. Wenn die Karte auf Bowhead Web verweist, öffnen Sie dort die ursprüngliche Unterhaltung.
