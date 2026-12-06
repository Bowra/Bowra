# Datarc-Datenquelle verbinden und verwenden

## Verbindung einrichten

Team-Eigentümer und Administratoren verwalten die Team-Datenquelle unter **Fähigkeitszentrum → Verbindungen → Team-Verbindungen**, im Block **Datarc** der Gruppe **Integrierte Dienste**. Der Block hat zwei Teile: **Team-Datenquelle** ist die Datenverbindung, über die Unterhaltungen und geplante Aufgaben Daten abfragen, eine pro Team; **Datarc-Tool-Verbindungen** sind die Verbindungen, die Sie in Agents auswählen, beliebig viele (siehe [Integrierte Dienste](builtin-tools.de-DE.md#datarc)). Die frühere Seite **Team-Einstellungen → Datenquellen** ist hierher umgezogen; ihre alte Adresse öffnet diese Stelle.

Um eine Team-Datenquelle hinzuzufügen, wählen Sie oben rechts **Verbindung hinzufügen** und unter **Integrierte Dienste** den Eintrag **Datarc-Team-Datenquelle**. Geben Sie Name, Adresse, Zugriffsschlüssel und gegebenenfalls Konto-UID ein. Wählen Sie vor dem Speichern **Verbindung testen**; das Ergebnis erscheint oben im Dialog. Ändern Sie danach Adresse, Schlüssel oder Konto, testen Sie erneut. Ist schon eine Quelle aktiv, entscheiden Sie, ob Sie die neue Quelle archivieren oder die bisherige ersetzen.

Pro Team ist eine Datarc-Quelle aktiv. Über ihr Zeilenmenü können Sie den Schlüssel ersetzen oder die Quelle archivieren. Zum Ersetzen öffnet sich derselbe Dialog: Name, Adresse und Konto sind schreibgeschützt, Sie geben nur den neuen Schlüssel ein; bis zum Speichern gilt der bisherige Schlüssel. Für eine andere Adresse fügen Sie eine neue Datenquelle hinzu und archivieren die alte. Über die archivierten Quellen finden Sie gespeicherte Verbindungen zur erneuten Aktivierung. Prüfen Sie nach einem Wechsel eine Abfrage und die betroffenen geplanten Aufgaben.

## Daten für eine Unterhaltung auswählen

Wenn der Chat nach einem Datarc-Arbeitsbereich fragt, wählen Sie aus den für Sie verfügbaren Bereichen. Speichern Sie die Wahl, wenn sie künftig als Standard dienen soll. Der Bowhead-Bereich regelt die Zusammenarbeit. Der Datarc-Arbeitsbereich bestimmt im Rahmen Ihrer Berechtigungen den Datenumfang. Fehlt eine Quelle, prüfen Sie Team, aktive Verbindung und Datarc-Zugriff. [Eine Analyse starten](getting-started.de-DE.md)

## Daten aus mehreren Arbeitsbereichen verwenden

Eine Frage kann mehrere Datarc-Arbeitsbereiche verwenden, auf die Sie Zugriff haben, zum Beispiel „Vergleiche den Umsatz des letzten Monats in Retail und Online“. Der Assistent liest jeden Arbeitsbereich einzeln und nennt, aus welchem Arbeitsbereich jede Zahl stammt. Enthält der ausgewählte Arbeitsbereich keine passenden Daten, kann der Assistent auch in einem anderen für Sie zugänglichen Arbeitsbereich nachsehen und nennt diese Quelle in der Antwort.

Das Lesen eines anderen Arbeitsbereichs ändert den für die Unterhaltung ausgewählten Arbeitsbereich nicht. Soll ein anderer Arbeitsbereich für Ihre nächsten Fragen gelten, bitten Sie um den Wechsel; sagen Sie, dass er gespeichert werden soll, wenn er Ihr Standard werden soll. Das gilt im Chat, in geplanten Aufgaben und in Messaging-Kanälen gleichermaßen.

Jeder Arbeitsbereich wird für sich abgefragt, die Ergebnisse werden danach zusammengeführt. Gleichnamige Kennzahlen können in verschiedenen Arbeitsbereichen unterschiedlich definiert sein; prüfen Sie die Definitionen vor einem Vergleich.
