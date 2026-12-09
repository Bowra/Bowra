# MCP-Server für das Team verbinden

Teamverantwortliche und Teamadministratoren können externe MCP-Dienste als Team-Tools bereitstellen. Mitglieder verwenden dann die freigegebenen Tools entsprechend ihrer Berechtigungen. Für diese Funktion muss die Bereitstellung MCP-Tools unterstützen.

**Team-Verbindungen** ist eine Liste: zuerst MCP-Server und OpenAPI-Dokumente, jede Zeile mit ihrer Art, dann die integrierten Dienste. Suchen Sie nach Name oder Tool, oder zeigen Sie mit **Art** nur eine Art an.

Soll jedes Mitglied beim Dienst sein eigenes Konto statt eines geteilten verwenden, können sich Mitglieder unter **Verbindungen → Meine Verbindungen** anmelden; siehe [Persönlichen MCP-Dienst verbinden](personal-mcp.de-DE.md).

## MCP-Verbindung auf Teamebene einrichten

1. Öffnen Sie **Fähigkeitszentrum → Verbindungen → Team-Verbindungen**, wählen Sie oben rechts **Verbindung hinzufügen** und dann unter **Selbst verbinden** **MCP-Server**.
2. Fügen Sie einen MCP-Dienst mit Namen, Serveradresse und der erforderlichen Authentifizierung hinzu.
3. Wählen Sie **Tools lesen** und lassen Sie Bowra die verfügbaren Tools ermitteln und wählen Sie nur die Tools aus, die das Team benötigt.
4. Speichern Sie die Verbindung und prüfen Sie ihren Status. Schließen Sie den Assistenten, nachdem Sie eine Adresse eingegeben oder Tools gelesen haben, fragt er zuerst **Diese Änderungen verwerfen?**

Verwenden Sie nur vertrauenswürdige Dienste und Zugangsdaten mit den geringstmöglichen Rechten. Prüfen Sie bei jedem Tool, welche Informationen an den externen Dienst übertragen werden und ob dieser Änderungen ausführen kann. In einer Cloud-Bereitstellung muss der Dienst über öffentliches HTTPS erreichbar sein; interne Bereitstellungen können interne Adressen verwenden.
Wenn der Dienst OAuth verwendet, melden Sie sich mit einem Konto an, dessen zugängliche Inhalte mit dem Team geteilt werden dürfen. Agents berechtigter Mitglieder verwenden die Rechte dieses Kontos. Wählen Sie nach der Autorisierung die Tools der Quelle, speichern Sie die Auswahl und aktivieren Sie die Quelle. Filtern Sie lange Listen nach Kategorie und wählen Sie die angezeigten Ergebnisse gesammelt aus oder ab. Falls der Dienst die Rücksprungadresse ablehnt, öffnen Sie Bowra über einen verifizierten öffentlichen HTTPS-Zugang und autorisieren Sie erneut.

## Tools für Agents freigeben

Wählen Sie in der Agent-Konfiguration die benötigten Team-Tools aus und veröffentlichen Sie die aktualisierte Agent-Version nach dem vorgesehenen Prüf- und Freigabeprozess. Das Speichern einer Verbindung weist ihre Tools nicht automatisch einem Agent zu. Prüfen Sie mit einem Mitgliedskonto, dass der Agent verfügbar ist und nur die beabsichtigten Aktionen anbietet.

## Zugriff und Verbindung verwalten

Integrierte Helfer außer Lead, dem Konfigurationsassistenten und Coach können die Tools einer aktiven Verbindung in Unterhaltungen aufrufen. Ein Helfer kann zuerst einen Schritt **Team-Tools laden** zeigen: Er lädt die Tools, die die Aufgabe braucht, bevor er sie aufruft.

Mitglieder können nur Tools verwenden, die für ihren Agent und ihre Rolle freigegeben wurden. Das Freigeben eines Team-Tools verleiht ihnen weder administrative Rechte für den MCP-Dienst noch persönliche Datenberechtigungen. Ändern oder deaktivieren Sie die Verbindung in den Team-Einstellungen, wenn Zugangsdaten erneuert werden müssen oder ein Dienst nicht mehr verwendet werden soll. Prüfen Sie danach betroffene Agents und deren Verfügbarkeit. Wenn Sie eine Verbindung über **Verbindung verwalten** auf der Tools-Seite oder aus den Details eines Tools öffnen, scrollt die Seite zu dieser Verbindung und hebt sie hervor; **Zurück zu Tools** im Seitenkopf führt zur ursprünglichen Liste zurück. Wurde die Verbindung aus dem Link gelöscht, weist die Seite darauf hin; suchen Sie die gewünschte Verbindung in der Liste.

## Tool-Liste aktualisieren

Wenn ein MCP-Dienst Tools hinzufügt oder entfernt, wählen Sie in den Aktionen der Quelle **Tool-Liste aktualisieren** (über das Menü **⋯** rechts auf der Karte). Bowra liest zunächst die aktuell vom Dienst angebotenen Tools ein und zeigt die Unterschiede zur gespeicherten Liste:

- **Hinzugefügte Tools**: Tools, die der Dienst jetzt anbietet. Wenn Sie beim Hinzufügen der Quelle nur bestimmte Tools ausgewählt haben, werden neue Tools nicht automatisch importiert.
- **Vom Server entfernte Tools**: Tools, die der Dienst nicht mehr anbietet und die nicht importiert wurden. Ihre Entfernung hat keine Auswirkungen auf Agents.
- **Importierte Tools, die nicht mehr funktionieren**: importierte Tools, die der Dienst nicht mehr anbietet. Nach der Aktualisierung können Agents sie nicht mehr aufrufen. Die Vorschau führt außerdem betroffene Agents, laufende Aufgaben und Zeitpläne auf. Betroffene Zeitpläne werden pausiert, bis ihre Abhängigkeiten erneut bestätigt wurden. Wenn alle importierten Tools entfernt wurden, wird die Quelle deaktiviert.
- **Geänderte Tools**: Tools, die der Dienst weiterhin anbietet, deren Beschreibung oder Parameter sich aber geändert haben. Für jedes Tool sehen Sie, was sich geändert hat und ob es importiert ist. Nach der Aktualisierung verwenden Agents beim nächsten Aufruf eines importierten Tools die neue Version.

Erst wenn Sie **Tool-Liste aktualisieren** auswählen, werden Änderungen übernommen; mit **Abbrechen** bleibt alles unverändert. Ändert sich die Tool-Liste oder ihre Verwendung während Ihrer Prüfung, liest Bowra sie erneut ein und zeigt Ihnen die neuen Änderungen zur Prüfung. Wurde nichts hinzugefügt, entfernt oder geändert, meldet die Vorschau, dass die Tool-Liste auf dem neuesten Stand ist.

Ein MCP-Dienst, der eine Autorisierung erfordert, muss autorisiert sein, bevor Sie seine Tool-Liste aktualisieren können.

## Wenn eine Autorisierung endet

Ein autorisierter Dienst funktioniert ohne Ihr Zutun weiter: Bowra erneuert den Zugriff bei Bedarf, und zwar einmal für das ganze Team, auch wenn mehrere Unterhaltungen den Dienst gleichzeitig nutzen. Akzeptiert der Dienst die Autorisierung nicht mehr (zum Beispiel weil sie nach langer Nichtnutzung abgelaufen ist, jemand den Zugriff von Bowra im Dienst entfernt hat oder der Dienst seinen Anmeldeserver gewechselt hat), zeigt die Karte der Quelle **Autorisierung erforderlich** und die Schaltfläche **Autorisieren**. Aufrufe aus Unterhaltungen werden dann nicht gesendet, und der Agent bittet die Person, sich an einen Teamadministrator zu wenden.

Wählen Sie **Autorisieren** und melden Sie sich erneut beim Dienst an; die importierten Tools bleiben unverändert. Solange die Autorisierung aussteht, können Sie die Quelle weiterhin deaktivieren. Sobald die Quelle wieder autorisiert ist, können Sie die Tool-Liste erneut aktualisieren.

## Zu importierende Tools auswählen

Um Tools zu importieren, die Sie beim Hinzufügen der Quelle nicht ausgewählt haben, oder Tools, die eine Aktualisierung gerade hinzugefügt hat, wählen Sie in den Aktionen der Quelle **Tools auswählen** (über das Menü **⋯** rechts auf der Karte). Importiert eine Quelle nur bestimmte Tools und fügt eine Aktualisierung neue hinzu, bietet auch die Bestätigungsmeldung **Tools auswählen** an; neue Tools sind dort mit **Neu** markiert.

Die Liste zeigt alle Tools der zuletzt gespeicherten Tool-Liste; importierte Tools sind angehakt. Haken Sie die Tools an, die Agents verwenden sollen, und wählen Sie **Speichern**. Mindestens ein Tool muss ausgewählt bleiben; wenn kein Tool mehr verwendet werden soll, deaktivieren Sie stattdessen die Quelle.

Wenn Sie derzeit importierte Tools abwählen, zeigt Bowra zuerst die Auswirkungen: die Tools, die entfernt werden, sowie die Agents, laufenden Aufgaben und Zeitpläne, die diese Quelle verwenden. Erst mit **Bestätigen und speichern** wird die Änderung übernommen; **Zurück** führt zur Liste zurück. Nach dem Speichern können Agents die entfernten Tools nicht mehr aufrufen, und betroffene Zeitpläne werden pausiert, bis ihre Abhängigkeiten erneut bestätigt wurden.

## Jeden Aufruf bestätigen, der Daten ändern kann

Wenn Ihre Bereitstellung die Aufrufbestätigung aktiviert, fragt Bowra das Mitglied, das eine Aufgabe gestartet hat, bevor ein MCP-Tool aufgerufen wird, das Daten ändern kann. Die Bestätigung erscheint in der Unterhaltung unter dem wartenden Schritt und zeigt die Team-Verbindung, das Tool, seine Beschreibung, ob das Tool externe Systeme ändert, Daten löschen oder überschreiben kann oder sein Risiko ungeprüft ist, und die vollständigen Argumente, die gesendet werden:

- **Diesen Aufruf erlauben** führt diesen Aufruf einmal mit den angezeigten Argumenten aus.
- **In dieser Sitzung immer erlauben** erlaubt auch spätere Aufrufe desselben Tools in der aktuellen Sitzung. Die Freigabe endet mit der Sitzung oder wenn sich die Tooldefinition ändert.
- **Ablehnen und überspringen** führt den Aufruf nicht aus.
- Entscheidet niemand innerhalb von drei Minuten, wird der Aufruf übersprungen.

Nach Ihrer Entscheidung bleibt die Anfrage als einzeiliger Vermerk Ihrer Entscheidung in der Unterhaltung stehen. Sind Sie auf einer anderen Seite, führt ein Hinweis zur Unterhaltung, und der Titel des Browser-Tabs zeigt, wie viele Aktionen warten.

Tools, die der Dienst als nur lesend kennzeichnet, laufen ohne Rückfrage. Ein Tool, das zugleich als nur lesend und als löschend gekennzeichnet ist, gilt als nicht gekennzeichnet. Tools, die der Dienst als schreibend oder löschend kennzeichnet, können dann für Agents ausgewählt werden und werden bei jedem Aufruf bestätigt. Tools ohne Kennzeichnung können erst für Agents ausgewählt werden, wenn ein Inhaber oder Administrator ihre Kategorie bestätigt; verwendet der Assistent sie, wird jeder Aufruf bestätigt. Jeder Aufruf verwendet das Konto, mit dem die Quelle verbunden wurde, und handelt daher für jedes Mitglied als dieses Konto. Geplante Aufgaben haben niemanden, der bestätigen kann; ihre Aufrufe dieser Tools werden übersprungen.

### Kategorie eines Tools bestätigen

Inhaber und Administratoren können festhalten, was jedes Tool einer MCP-Quelle tut, wenn der Dienst es falsch oder gar nicht kennzeichnet:

1. Wählen Sie in den Aktionen der Quelle (im Menü **⋯** rechts auf der Karte) **Toolkategorien bestätigen**.
2. Jedes Tool zeigt, wie der Dienst es gekennzeichnet hat und was das bedeutet. Wählen Sie **Schreibgeschützt**, **Ändert externe Systeme** oder **Löscht oder überschreibt Daten**; **Wie vom Dienst gekennzeichnet** behält die Kennzeichnung des Dienstes, und ein Tool ohne Kennzeichnung zeigt **Nicht bestätigt**, bis Sie wählen. Kategorien unterhalb der Kennzeichnung des Dienstes werden nicht angeboten.
3. Wählen Sie **Speichern**. Die Änderung gilt ab der nächsten Aufgabe.

Ein als nur lesend bestätigtes Tool läuft ohne Rückfrage, und ein nicht gekennzeichnetes Tool mit bestätigter Kategorie kann für Agents ausgewählt werden. Ändert der Dienst später die Definition eines Tools, gilt dessen Bestätigung nicht mehr und die Liste fordert eine erneute Bestätigung an. Bestätigen Sie **Nur lesend** nur für Tools, die keine Daten ändern können.

## n8n-Workflows ausführen

Wenn Ihre Bereitstellung n8n-Workflow-Tools aktiviert, kann eine MCP-Quelle, die mit dem instanzweiten MCP-Server von n8n verbunden ist (eine Adresse, die auf `/mcp-server/http` endet), einzelne n8n-Workflows als Tools anbieten. Jeder freigegebene Workflow führt seine veröffentlichte Version in n8n aus und wartet auf das Ergebnis, sodass er jedes Mal gleich läuft.

1. Veröffentlichen Sie den Workflow in n8n und aktivieren Sie **Available in MCP**. Freigegeben werden können Workflows, die per Webhook oder Zeitplan gestartet werden.
2. Wählen Sie in Bowra in den Aktionen der Quelle (im **⋯**-Menü rechts auf der Karte) **n8n-Workflows**. Nicht veröffentlichte oder nicht für MCP verfügbare Workflows werden gezählt, aber nicht aufgeführt.
3. Wählen Sie neben einem Workflow **Prüfen**. Wählen Sie die Kategorie danach, was der Workflow mit Daten tut, schreiben Sie die Beschreibung, die das Modell liest, und prüfen Sie das Eingabeschema: die Felder des Webhook-Request-Bodys. Der Entwurf listet die Felder, die die veröffentlichte Version liest; ergänzen Sie Typen und kennzeichnen Sie Pflichtfelder.
4. Wählen Sie **Freigeben**. Ab der nächsten Aufgabe ist der Workflow ein Tool.

Der Assistent kann freigegebene Workflows in jeder Aufgabe verwenden. Um einem eigenen Agent die Workflows einer Quelle zu geben, erstellen Sie unter **Fähigkeitszentrum → Plugins → Team-Plugins** ein Plugin aus der Vorlage **n8n-Workflows** und wählen dieses Plugin im Agent aus.

Gut zu wissen:

- Eine Ausführung wartet bis zu 5 Minuten, in einer geplanten Aufgabe bis zu 15 Minuten. Eine längere Ausführung wird als noch laufend gemeldet, mit einem Link zur Ausführung in n8n.
- Wird der Workflow in n8n erneut veröffentlicht, stoppen Ausführungen mit „Version geändert“, bis Sie die neue Version prüfen und freigeben.
- Nur lesende Workflows laufen ohne Rückfrage, auch in geplanten Aufgaben. Workflows, die Daten schreiben oder löschen, fragen bei jeder Ausführung das Mitglied, das die Aufgabe gestartet hat, und setzen voraus, dass die Aufrufbestätigung aktiviert ist.
- Workflows laufen mit dem n8n-Konto, mit dem die Quelle autorisiert wurde. Gewähren Sie auf Nachfrage von n8n nur das Lesen von Workflows, das Ausführen von Workflows und das Lesen von Ausführungen.
- Für freigegebene Workflows müssen Sie keine eigenen n8n-Tools importieren. Wenn Sie `execute_workflow` importieren, kann der Assistent jeden für MCP verfügbaren Workflow ohne Ihre Freigabe ausführen; lassen Sie es daher abgewählt.
- n8n begrenzt MCP-Anfragen von einer Adresse (standardmäßig 100 pro 5 Minuten). Bowra bleibt unter diesem Limit; ein n8n-Administrator kann es mit `N8N_MCP_SERVER_RATE_LIMIT` erhöhen.
