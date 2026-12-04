# Einen Nachrichtenkanal für das Team verbinden

Team-Eigentümer und Administratoren öffnen den gewünschten Kanal unter **Team-Einstellungen → Nachrichtenkanäle** und folgen der Anleitung für ihre Installation. Benötigt der Kanal einen Rückruf, richten Sie eine extern erreichbare Adresse ein. [Öffentliche Zugangsadressen konfigurieren](public-entries.de-DE.md)

Unter **Verbunden** stehen aktive und betriebsbereite Kanäle. Unter **Verfügbare Kanäle** können Sie die Einrichtung starten, fortsetzen oder den Status eines aktiven Kanals prüfen. **Demnächst verfügbar** führt Kanäle auf, deren Einrichtung noch nicht verfügbar ist.

- **Feishu.** Richten Sie pro Team eine unternehmenseigene Feishu-App ein. Für Webhook kopieren Sie die URLs aus **Einrichtung prüfen** in die Feishu-Konsole. Wählen Sie in der Ereigniskonfiguration und der Rückrufkonfiguration den Versand an den Entwicklerserver und fügen Sie die passende URL unter **Anfrage-URL** ein. Die HTTPS-Adresse muss für Feishu erreichbar sein. Für die Dauerverbindung wählen Sie in der Feishu-Konsole bei beiden Abonnements die Dauerverbindung, überspringen die Anfrage-URLs und erlauben Bowhead ausgehende Verbindungen. Beim Ändern der Zugangsdaten wird nur die Feishu-Verbindung neu aufgebaut. Webanfragen, laufende Antworten und geplante Aufgaben laufen weiter. Mitglieder können ihre Bindung im Bot bestätigen, wenn die Autorisierungsweiterleitung im Intranet nicht erreichbar ist.
- **Slack.** Richten Sie die Slack-App ein, registrieren Sie den Rückruf und installieren Sie den Bot im gewünschten Slack-Arbeitsbereich. Testen Sie eine Direktnachricht oder eine Erwähnung in einem Thread. Für persönliches Slack-MCP gibt es einen separaten Autorisierungsablauf.
- **Microsoft Teams.** Richten Sie den Azure Bot ein, registrieren Sie die vollständige externe HTTPS-Adresse einschließlich Bereitstellungspfad und veröffentlichen Sie die App für persönliche Chats im Mandanten.

Der Bot prüft zuerst die Feishu-Unternehmensadresse, dann bei Bedarf die andere Verzeichnisadresse. Beim ersten Treffer mit der bestätigten E-Mail-Adresse eines aktiven Bowhead-Kontos in diesem Team verknüpft er das Konto. Falls die automatische Zuordnung fehlschlägt, listet die private Karte die geprüften Adressen auf. Wenn eine bestehende Verknüpfung den ersten Treffer blockiert, bestätigen Sie die Zuordnung manuell.

Feishu verwendet den in diesem Chat ausgewählten Space, solange Sie darauf zugreifen können. Andernfalls öffnet Feishu den zuletzt in Bowhead Web gespeicherten Space, sofern er in diesem Team verfügbar ist, oder den ersten zugänglichen Space in der Liste. Mit `/space` können Sie wechseln. Der Bot bestätigt den Namen des Space, in den Sie gewechselt sind.

Nach der ersten Verknüpfung Ihres Kontos nennt der Bot den Space, bevor er Ihre erste Frage bearbeitet.

Auf den Seiten für Slack und Teams erscheint nach einer Änderung unten eine Speicherleiste; wählen Sie **Speichern**, um sie zu übernehmen. Wer die Seite mit ungespeicherten Änderungen verlässt, wird vorher gefragt. Ein gespeichertes Geheimnis wird nie wieder angezeigt: Das Feld zeigt **Gespeichert**, mit **Ersetzen** geben Sie ein neues ein, mit **Gespeicherten Wert behalten** brechen Sie das ab. Fehlt zum Aktivieren noch ein Feld, nennt **Speichern** es unter diesem Feld.

Testen Sie mit einem berechtigten Mitgliedskonto und prüfen Sie den Status des jeweiligen Kanals. Nachrichten werden dem konfigurierten Bowhead-Team zugeordnet und verwenden die Berechtigungen des Mitglieds.

Prüfen Sie bei Datenfragen, ob Ihr verknüpftes Konto auf den betreffenden Datarc-Arbeitsbereich zugreifen kann. Im Feishu-Einzelchat aktualisiert Bowhead nach Möglichkeit die Aufgabenkarte, wenn eine Eingabe erforderlich ist. Unterstützte Einzelfragen beantworten Sie über Schaltflächen oder eine Auswahlliste. Bei anderen Fragen oder Genehmigungen öffnet der Kartenlink die ursprüngliche Unterhaltung in Bowhead. In Gruppen sieht nur die fragende Person die Aufforderung.

Wenn Sie eine Slack-Unterhaltung in Bowhead löschen, startet die nächste Nachricht an den Bot im selben Slack-Thread eine neue Unterhaltung in Bowhead.

Senden Sie `/clear`, um Ihre aktuelle Bowhead-Unterhaltung zu löschen. Der Bot nennt Ihnen den aktuellen Space. Ihre nächste normale Nachricht startet dort eine neue Unterhaltung. Warten Sie bei einer laufenden Aufgabe, bis sie abgeschlossen ist, und senden Sie dann `/clear` erneut. Erwähnen Sie den Bot beim Befehl in Feishu-Gruppen, in denen er antworten darf. Die Bestätigung erhalten Sie privat.

Wenn eine Aufgabe eine PDF-, Word-, Excel-, PowerPoint- oder CSV-Datei liefert, antwortet der Bot im ursprünglichen Feishu-Chat mit einem Anhang. Das gilt auch für Gruppen, in denen das Team öffentliche Antworten aktiviert hat. Ist die Datei größer als 30 MB oder schlägt der Versand in Feishu fehl, wählen Sie **In Bowhead herunterladen**, sofern die Schaltfläche angezeigt wird. Andernfalls öffnen Sie die ursprüngliche Bowhead-Unterhaltung und laden Sie die genannte Datei unter **Ergebnisse** herunter. Erteilen Sie der Feishu-App zum Versand von Anhängen die Berechtigung zum Hochladen von Dateien (`im:resource` oder `im:resource:upload`) und veröffentlichen Sie die App erneut.

## Persönliche Chats in Teams verwenden

1. Schreiben Sie dem Bot und melden Sie sich bei Aufforderung in Teams an. Öffnen Sie **Teams verbinden**, melden Sie sich mit dem passenden Geschäftskonto bei Bowhead an und bestätigen Sie. Der Link gilt zehn Minuten. Bisher per E-Mail zugeordnete Mitglieder bestätigen einmal. Senden Sie Ihre Frage anschließend in Teams.
2. Wählen Sie den Space für Ihre Frage. Mit `/space` wechseln Sie vor der nächsten Frage den Space. Jeder Space hat einen eigenen Verlauf. Wechseln Sie zurück, um ein dort wartendes Ergebnis zu erhalten.
3. Wählen Sie auf der Fragekarte die Antworten oder geben Sie Text ein. **Absenden und fortfahren** setzt die ursprüngliche Aufgabe fort. Eine bereits im Web gespeicherte Antwort bleibt gültig. Wenn die Karte auf Bowhead Web verweist, öffnen Sie dort die ursprüngliche Unterhaltung.
