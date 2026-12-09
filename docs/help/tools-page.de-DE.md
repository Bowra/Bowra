# Tools ansehen und verwalten

**Fähigkeitszentrum → Tools** (`/capabilities/tools/`) listet alle Tools, die die Agents Ihres Teams aufrufen können: woher sie kommen, ob sie gerade nutzbar sind und was ein Aufruf bewirkt. Jedes Teammitglied kann die Seite öffnen; Teamverantwortliche und Teamadministratoren sehen zusätzlich, wer ein Tool nutzt, und schalten integrierte Tools für das Team ein oder aus.

## Was die Seite listet

- **Integrierte Tools**, gruppiert nach dem integrierten Plugin, das sie mitbringt (Titel wie **Datenanalyse · Integriertes Plugin**, mit **Kann als Ganzes zu einem Agent hinzugefügt werden**); Tools, die kein integriertes Plugin mitbringt, stehen unter **Sonstige**. Tools, die diese Bereitstellung nicht anbietet (etwa die Google-Schreibvorgänge, solange Google Workspace aus ist), werden nicht gelistet, und die Agent- und Plugin-Editoren bieten sie ebenfalls nicht an; Agents und Plugins, die sie bereits enthalten, behalten sie, und eine Gruppe nur aus solchen Tools wird nicht angezeigt.
- **Systemfunktionen**, immer aktiv.
- **Team-Verbindung · <Name>**: die Tools jeder aktivierten Team-Verbindung. Tools, die ein Plugin aus dieser Verbindung hinzufügt (etwa Notion-Teamwissen), stehen in einer eigenen Gruppe, die das Plugin nennt. Gelistet werden nur aktivierte Verbindungen: Nicht eingerichtete oder ausgeschaltete Verbindungen (etwa Google Workspace oder Power BI) erscheinen nicht, und die Seite nennt, wie viele Team-Verbindungen nicht eingeschaltet sind. Das Ansehen der Seite schaltet keine Verbindung ein und autorisiert kein externes Konto.
- **Meine Verbindung · <Name>**: die Tools, die Sie in Ihren eigenen Verbindungen ausgewählt haben. Nur Sie sehen sie, auch Administratoren nicht.

Die Zahl oben rechts nennt, wie viele Tools integriert, Systemfunktionen, aus Team-Verbindungen und aus Ihren eigenen Verbindungen sind.

## Was eine Zeile sagt

Jede Zeile zeigt den Namen des Tools und eine Zeile Beschreibung, danach – wo zutreffend – sein Risiko und höchstens einen Status.

Das Risiko verwendet dieselben Wörter wie der Agent-Editor:

| Risiko                         | Bedeutung                                                     | In der Zeile |
| ------------------------------ | ------------------------------------------------------------- | ------------ |
| Schreibgeschützt               | Liest nur Informationen                                       | Nein         |
| Isolierte Berechnung           | Führt Code oder Berechnungen in einer isolierten Umgebung aus | Nein         |
| Erstellt Artefakte             | Erstellt Dateien oder Inhalte in der Unterhaltung             | Nein         |
| Ändert externe Systeme         | Ändert Daten in einem anderen System                          | Ja           |
| Löscht oder überschreibt Daten | Kann Daten in einem anderen System löschen oder überschreiben | Ja           |
| Risiko ungeprüft               | Der Dienst hat nicht angegeben, ob es Daten ändert            | Ja           |

Die Details zeigen das Risiko jedes Tools.

Status:

| Status                                   | Bedeutung                                                                                                                                                                                                             |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Für das Team aus                         | Ein Teamverantwortlicher oder Administrator hat es für das Team ausgeschaltet; kein Agent kann es nutzen                                                                                                              |
| Kann nicht zu Agenten hinzugefügt werden | Die Details nennen den Grund, etwa dass diese Bereitstellung diese Art von Schreibvorgang nicht bestätigen kann                                                                                                       |
| Einrichtung nötig                        | Ein Teamdienst (etwa Websuche oder E-Mail-Dienst) oder Ihre eigene Anmeldung fehlt; Teamverantwortliche und Administratoren erhalten einen Link zur Einstellung, die eigene Anmeldung verweist auf Meine Verbindungen |
| Verbindung braucht Aufmerksamkeit        | Die Anmeldung der Verbindung ist abgelaufen, daher schlagen Aufrufe fehl, bis sich jemand erneut anmeldet; die Gruppenzeile sagt es ebenfalls                                                                         |
| Erneut bestätigen                        | Der Dienst hat das Tool geändert, nachdem ein Administrator seine Kategorie bestätigt hatte                                                                                                                           |
| Auftraggeber bestätigt jeden Aufruf      | Vor jedem Aufruf bestätigt das Mitglied, das die Aufgabe gestartet hat, ihn im Chat – wie beim Senden einer E-Mail                                                                                                    |
| Nur integrierte Helfer                   | Nur integrierte Helfer nutzen es; Agents, die Ihr Team erstellt, können es nicht hinzufügen; Teamverantwortliche und Administratoren können es trotzdem für das Team ausschalten                                      |

Eine Zeile ohne Status ist nutzbar.

## Ein Tool finden

- Suchen Sie nach Name oder Beschreibung und filtern Sie nach Quelle, Risiko und Status. Der Statusfilter beginnt mit **Braucht Aufmerksamkeit**, den Status, bei denen jemand handeln muss, danach folgen die Status, die so vorgesehen sind, und die einsatzbereiten; jede Auswahl nennt, wie viele Tools sie zeigt, und **Alle Status anzeigen** hebt den Filter auf. Mit **Braucht Aufmerksamkeit** nennt die Zahl, wie viele Tools Aufmerksamkeit brauchen.
- Die Adresse der Seite behält Suche, Filter und geöffnete Details, sodass ein kopierter Link genau Ihre Ansicht teilt; Zurück schließt die Details und behält die Filter.
- Nennt ein Link ein Tool, das nicht in der Liste steht, sagt die Seite, warum es fehlen kann: entfernt, von dieser Bereitstellung nicht angeboten oder in einer ausgeschalteten Verbindung.

## Details

Klicken Sie auf eine Zeile oder ihren Pfeil, um die Details zu öffnen:

- **Was es tut**: die Beschreibung des integrierten Tools; bei einem Tool einer Team-Verbindung die Beschreibung des Dienstes oder die Umformulierung des Teams – das, was Agents lesen – und der Name, den der Dienst ihm gibt.
- **Woher es kommt**: sein integriertes Plugin und die anderen Tools der Gruppe, oder seine Verbindung und welches Konto die Aufrufe verwenden.
- **Kann es genutzt werden**: der Grund und der nächste Schritt, etwa **Toolkategorien bestätigen**, das die Verbindung öffnet.
- **Was ein Aufruf bewirkt**: seine Kategorie, was sie bedeutet und wer sie festgelegt hat.

## Für Teamverantwortliche und Administratoren

- **In Verwendung** nennt, wie viele aktivierte Team-Agents das Tool nutzen, darunter integrierte Helfer, geplante Aufgaben und deaktivierte Agents. Nutzen es nur deaktivierte Agents, steht in der Zelle **Kein aktivierter Agent** mit der Zahl der deaktivierten; nutzt es nichts, bleibt die Zelle leer. Die Gruppenzeile einer Team-Verbindung nennt die Nutzung aller ihrer Tools zusammen und ob integrierte Helfer sie direkt nutzen können. Die Zahlen stimmen mit **Wer es nutzt** in den Details und mit der Liste vor dem Ausschalten überein. **Wer es nutzt** nennt, wie jeder Agent das Tool erhalten hat (selbst ausgewählt, über seine Verbindung oder aus einem Plugin); die, auf die Sie Zugriff haben, können Sie öffnen.
- Der **Team-Schalter** gilt für integrierte Tools: in der Zeile oder für die ganze Gruppe eines integrierten Plugins in dessen Gruppenzeile (als aus angezeigt mit **n von N an**, wenn nur einige an sind, und ausgeblendet, während Sie suchen oder filtern); die Details zeigen oben **Für das Team aktiv**, mit wer zuletzt geschaltet hat und wann. Ein ausgeschaltetes Tool steht keinem Agent zur Verfügung, und die Editoren bieten es nicht mehr an; Agents und Plugins, die es bereits enthalten, behalten es, ohne es zu nutzen; die Editoren nennen daneben den Grund, damit es entfernt werden kann, und es funktioniert wieder, sobald es eingeschaltet wird.
- Tools von Team-Verbindungen haben keinen eigenen Schalter: **Tools auswählen** in der Verbindung legt fest, welche sie anbietet. **Verbindung verwalten** in der Gruppe jeder Team-Verbindung öffnet diese Verbindung unter Verbindungen › Team-Verbindungen, und **Zurück zu Tools** im Seitenkopf führt zur vorherigen Liste zurück.
- Lässt sich ein Schalter nicht speichern, nennt die Seite das Tool, den Grund und den nächsten Schritt, etwa **Aktualisieren**, wenn gerade jemand anderes die Schalter geändert hat.

Integrierte Plugins stehen auch unter **Fähigkeitszentrum → Plugins**, wo der Team-Schalter dasselbe bewirkt wie der Gruppenschalter hier. Zum Verbinden von Diensten siehe [Integrierte Dienste](builtin-tools.de-DE.md) und [MCP-Server für das Team verbinden](team-mcp-tools.de-DE.md).

## Ihre eigenen Verbindungen

Die Tools, die Sie unter Verbindungen › Meine Verbindungen ausgewählt haben, folgen als **Meine Verbindung · <Name>**. Sie haben kein **In Verwendung** und keinen Schalter, und vor jedem Aufruf werden Sie im Chat um Bestätigung gebeten, außer das Tool liest nur. Ist die Anmeldung einer solchen Verbindung abgelaufen, sagt ihre Gruppe **Verbindung braucht Aufmerksamkeit** mit **Anmelden**, das sie unter Meine Verbindungen mit **Zurück zu Tools** öffnet; der Quellenfilter hat **Meine Verbindungen**. Können Ihre Verbindungen nicht gelesen werden, funktioniert der Rest der Seite weiter und bietet **Erneut versuchen** an. Mitglieder, die eigene Verbindungen hinzufügen können, finden **Meine Verbindungen** im Seitenkopf, auch bevor sie eine hinzugefügt haben. Siehe [Persönlichen MCP-Dienst verbinden](personal-mcp.de-DE.md).
