# Persönlichen MCP-Dienst verbinden

Verbinden Sie einen entfernten MCP-Dienst, damit Ihr privater Agent externe Tools bei der Arbeit verwenden kann. Die Verbindung ist nur für Sie sichtbar. Teamverantwortliche und Teamadministratoren können weder die Verbindung einsehen oder konfigurieren noch Aufrufe genehmigen.

## Verbindung hinzufügen und Tools auswählen

Sind unter **Meine Agent-Tools** keine Tools verfügbar, fügen Sie eine Verbindung hinzu oder aktivieren Sie die benötigten Tools in einer bestehenden Verbindung. Klappen Sie dann den gewünschten Agenten auf.

1. Öffnen Sie **Fähigkeitszentrum → Verbindungen → Meine Verbindungen** (`/connections/`) und wählen Sie **Verbindung hinzufügen**. Es öffnet sich derselbe Assistent wie bei **Verbindung hinzufügen → MCP-Server** im Tab **Team-Verbindungen**.
2. Wählen Sie oben eine Voreinstellung (GitHub, DeepWiki, Context7; bei einer HTTPS-Adresse der Bereitstellung auch Notion, Linear, Stripe, Zapier und Composio) oder geben Sie die Adresse eines entfernten MCP-Dienstes ein. Braucht der Dienst ein Token, tragen Sie es unter **Zugriffstoken** ein und wählen Sie **Bearer** oder **API Key**; bei einem API-Schlüssel geben Sie den vom Dienst geforderten Headernamen ein.
3. Wählen Sie **Tools lesen**. Bowra liest die Tool-Liste des Dienstes; in diesem Schritt wird nichts gespeichert.
4. Markieren Sie die zu verwendenden Tools (bei höchstens 12 Tools sind alle markiert; bei Zapier sind seine Kern-Tools markiert), geben Sie einen Namen ein und wählen Sie **Verbindung hinzufügen**. Beim Speichern wird die Tool-Liste erneut gelesen; ist ein markiertes Tool inzwischen beim Dienst verschwunden, nennt der letzte Schritt, wie viele nicht ausgewählt wurden. Schließen Sie den Assistenten, nachdem Sie eine Adresse eingegeben oder Tools gelesen haben, fragt er zuerst **Diese Änderungen verwerfen?**
5. Wurde die Verbindung gespeichert, die Tool-Auswahl aber nicht, nennt der letzte Schritt den Grund. Wählen Sie dann in der Zeile der Verbindung **Tools auswählen**.

Die gewählten Tools stehen auch unter **Fähigkeitszentrum → Tools** als **Meine Verbindung · <Name>** nach den Team-Verbindungen; nur Sie sehen sie dort. Braucht die Verbindung Aufmerksamkeit, führt **Anmelden** oder **Verwalten** in dieser Gruppe zurück zu ihrer Zeile hier, und **Zurück zu Tools** kehrt zur Liste zurück.

Gespeicherte Zugangsdaten können nicht erneut angezeigt werden. Lassen Sie die Felder beim Bearbeiten leer, damit die Zugangsdaten erhalten bleiben. Der gespeicherte Header-Name eines API-Schlüssels wird angezeigt und lässt sich auch allein ändern. Geben Sie neue Zugangsdaten ein, wenn Sie die Authentifizierungsmethode ändern. Bowra unterstützt entfernte MCP-Dienste über HTTP(S), keine lokalen Befehle. Cloud-Bereitstellungen erfordern öffentliches HTTPS; bei internen Bereitstellungen sind interne Adressen zulässig. Verwenden Sie nur vertrauenswürdige Dienste und Zugangsdaten mit den geringstmöglichen Rechten.

## Mit dem eigenen Konto bei einem Dienst anmelden

Manche MCP-Dienste stellen kein Token bereit, sondern verlangen eine Anmeldung mit Ihrem eigenen Konto, zum Beispiel Notion, Linear, Sentry oder n8n. Stellt der Assistent beim Lesen der Tools fest, dass der Dienst eine Anmeldung verlangt, weist er darauf hin und nennt, wo Sie sich anmelden. Zapier funktioniert genauso: Sie melden sich mit Ihrem Zapier-Konto an, die genutzten Apps verbinden Sie in Zapier, und Aufrufe werden auf Ihren Zapier-Tarif angerechnet. Composio funktioniert genauso: Sie melden sich mit Ihrem Composio-Konto an und verbinden Ihre Apps in Composio. Die Zustimmungsseite von Composio weist darauf hin, dass sich die App selbst registriert hat und nicht verifiziert ist: Bowra registriert sich bei Ihrer Anmeldung, der angezeigte Name ist also eine Selbstangabe. Manche Composio-Tools werden aus dem Guthaben Ihres Composio-Kontos bezahlt; ist das Guthaben leer, lehnt Composio den Aufruf ab und der Agent sagt es Ihnen.

1. Geben Sie die Remote-MCP-Adresse ein, wählen Sie **Tools lesen** und dann **Fortfahren**. Prüfen Sie den Namen und wählen Sie **Speichern und anmelden**.
2. Melden Sie sich beim Dienst an und genehmigen Sie den angeforderten Zugriff. Manche Dienste erlauben es, die Rechte von Bowra einzuschränken (zum Beispiel nur Lesen); die später verfügbaren Tools richten sich nach dieser Wahl.
3. Wählen Sie zurück unter **Meine Verbindungen** in der Zeile der Verbindung **Tools auswählen** und speichern Sie. Bei Zapier sind die Tools, mit denen Aktionen in Ihren Apps gefunden, hinzugefügt und ausgeführt werden, bereits markiert; Zapiers Workflow-, Skill- und Trigger-Tools nicht. Bei Composio ist nichts markiert: Der Agent braucht mindestens `COMPOSIO_SEARCH_TOOLS`, `COMPOSIO_GET_TOOL_SCHEMAS` und `COMPOSIO_MULTI_EXECUTE_TOOL` sowie `COMPOSIO_MANAGE_CONNECTIONS`, um eine weitere App zu verbinden. Die Verbindung zeigt, wo Sie angemeldet sind.

Bowra speichert Ihre Anmeldung nur für diese Verbindung und erneuert sie bei Bedarf; sie bleibt nach Neustarts erhalten und wird niemandem angezeigt. Beendet der Dienst die Anmeldung (zum Beispiel nach langer Nichtnutzung oder weil der Zugriff von Bowra dort entfernt wurde), zeigt die Verbindung an, dass Ihre Anmeldung abgelaufen ist: Wählen Sie **Erneut anmelden**. Ihre Tool-Auswahl und Agent-Bindungen bleiben erhalten; Tools mit geänderter Definition müssen erneut ausgewählt werden. Bis dahin laufen Ihre Agents mit ihren anderen Tools weiter, und ein Aufruf der Tools dieser Verbindung wird nicht gesendet: Der Agent bittet Sie, sich erneut anzumelden.

Eine abgebrochene oder nicht abgeschlossene Anmeldung zeigt **Anmeldung nicht abgeschlossen** mit **Anmeldung fortsetzen**. Bei einer angemeldeten Verbindung lässt sich nur der Name ändern; für eine andere Adresse fügen Sie eine neue Verbindung hinzu. Beim Löschen vergisst Bowra Ihre Anmeldung; um auch beim Dienst den Zugriff von Bowra zu entfernen, entfernen Sie Bowra dort aus den verbundenen Apps.

Manche Dienste akzeptieren nur Apps, die ihre Administration registriert hat (zum Beispiel GitHub, Google und Microsoft). Bei diesen kann sich Bowra noch nicht anmelden; verwenden Sie ein persönliches Token oder einen API-Schlüssel, falls der Dienst diese anbietet.

| Situation                                                                       | Wo verbinden                                         | Wessen Konto der Dienst sieht                      |
| ------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------- |
| Das Team teilt ein Dienstkonto, das eine Administration verwaltet               | Fähigkeitszentrum → Verbindungen → Team-Verbindungen | Die Anmeldung der Administration, vom Team geteilt |
| Jede Person soll in eigenem Namen handeln, und der Dienst bietet eine Anmeldung | Meine Verbindungen → Beim Dienst anmelden            | Ihr eigenes                                        |
| Der Dienst gibt Ihnen ein persönliches Token oder einen API-Schlüssel           | Meine Verbindungen → Bearer Token / API Key          | Ihr eigenes                                        |
| Slack                                                                           | Meine Verbindungen → Eigenes Slack-Konto verbinden   | Ihr eigenes, über die Slack-App des Teams          |

## Eigenes Slack-Konto verbinden

Wenn die Teamadministration Slack aktiviert und die Bereitstellung diese Funktion freigeschaltet hat, erscheint **Mein Slack verbinden** unter **Meine Verbindungen**. Schließen Sie die Autorisierung mit Ihrem eigenen Slack-Konto ab. Verbindung und Token gehören nur Ihnen; Teamverantwortliche und Teamadministratoren können sie weder einsehen noch verwenden.

Nach der Rückkehr zu **Meine Verbindungen** erklärt die Seite, ob die Verbindung erfolgreich war und was Sie bei einem Fehler prüfen oder erneut versuchen können. Falls es weiterhin nicht funktioniert, bitten Sie eine teamadministrierende Person, den letzten Schritt **Persönliches Slack-MCP aktivieren** unter **Team-Einstellungen → Integrationen → Slack** auszuführen. Dazu müssen die persönliche OAuth-Callback-URL und die erforderlichen User Token Scopes gehören. Slack kann eine erneute Installation der App verlangen, nachdem Scopes ergänzt wurden.

Wählen Sie nach dem Verbinden die benötigten Slack-Tools aus und binden Sie sie an Ihren privaten Agent. Diese Verbindung ist schreibgeschützt: Sie kann Nachrichten, Kanäle, Dateien und Benutzerinformationen suchen und lesen, aber keine Nachrichten senden, Kanäle erstellen oder Canvases bearbeiten.

## Tools an einen privaten Agent binden

Wählen Sie die Tools unter **Meine Verbindungen → Tools für private Agents** oder im Toolbereich des Agents aus und speichern Sie die Bindung. Der Agent muss Ihre veröffentlichte private Version im aktuellen Team sein. Veröffentlichen Sie eine Agent-Version erneut, bevor Sie ihre persönlichen Tools wieder auswählen. Team-Agents, der Hauptassistent und Agents anderer Personen erhalten niemals Zugriff auf Ihre persönliche Verbindung.

## Jeden Aufruf genehmigen

Entfernte Aufrufe müssen standardmäßig bestätigt werden. Die Anfrage erscheint in der Unterhaltung unter dem wartenden Schritt. Prüfen Sie den Agent, die Verbindung, das Tool, die Zusammenfassung des Vorgangs und alle Parameter genau, insbesondere Daten, die Bowra verlassen.

- **Diesen Aufruf zulassen** führt den Aufruf einmal mit den aktuellen Parametern aus.
- **In dieser Sitzung immer zulassen** erlaubt weitere Aufrufe desselben Tools nur in dieser Sitzung. Die Freigabe endet, wenn die Sitzung beendet oder aktualisiert oder die Verbindung deaktiviert wird.
- **Ablehnen und überspringen** führt den Aufruf nicht aus.
- Aufrufe laufen ab, wenn innerhalb von drei Minuten keine Entscheidung getroffen wird.

Bowra weiß, was Zapiers Kern-Tools tun. Tools, die nur lesen, laufen ohne Rückfrage: hinzugefügte Aktionen nachschlagen, Zapiers App-Katalog durchsuchen, eine Leseaktion ausführen, verbundene Konten auflisten und den Link zur Einstellungsseite Ihres Zapier-Servers liefern. Tools, die etwas ändern, fragen zuerst, und die Anfrage nennt, dass das Tool Daten im externen Dienst ändert: die Aktionen einer App zu Ihrem Zapier-Server hinzufügen, eine Schreibaktion ausführen und ein Konto verbinden oder wechseln. Zapiers übrige Tools fragen bei jedem Aufruf. Jeder Zapier-Aufruf kann Tasks Ihres Zapier-Tarifs verbrauchen.

Nach Ihrer Entscheidung bleibt die Anfrage als einzeiliger Vermerk Ihrer Entscheidung in der Unterhaltung stehen. Sind Sie auf einer anderen Seite, führt ein Hinweis zur Unterhaltung, und der Titel des Browser-Tabs zeigt, wie viele Aktionen warten.

Externe Dienste können nicht rückgängig zu machende Änderungen vornehmen. Dass die Verbindung Ihnen gehört, erlaubt nicht, vertrauliche Teamdaten entgegen den Teamrichtlinien nach außen zu senden.

## Verbindung reparieren, deaktivieren oder löschen

Verwenden Sie **Verbindung bearbeiten / Tools aktualisieren**, um die Authentifizierung zu reparieren oder Tools erneut zu ermitteln. Lehnt der Dienst die Zugangsdaten einer Verbindung ab, zeigt die Verbindung an, dass die Authentifizierung abgelaufen ist; Ihre Agents laufen mit ihren anderen Tools weiter, und ein Aufruf der Tools dieser Verbindung wird nicht gesendet: Der Agent bittet Sie, zuerst die Zugangsdaten zu aktualisieren. Beim Aktualisieren werden die ausgewählten Tools zurückgesetzt; betroffene Bindungen müssen erneut bestätigt werden. Deaktivieren oder löschen Sie eine Verbindung, um künftige Aufrufe zu verhindern. Ein bereits gestarteter Aufruf kann noch abgeschlossen werden. Beim Löschen werden Zugangsdaten entfernt, während minimale Aufrufprotokolle erhalten bleiben. Vor der Bestätigung zeigt die Seite private Agents an, die noch an Tools dieser Verbindung gebunden sind. Prüfen Sie ein unbekanntes externes Ergebnis beim jeweiligen Dienst, bevor Sie dieselbe Aktion erneut genehmigen. Antwortet der Dienst auf einen Aufruf mit einem Fehler, zeigt das Aufrufprotokoll **Fehlgeschlagen**, und der Agent erhält die Meldung des Dienstes (ohne Ihre Zugangsdaten), um das Problem zu erklären oder seine Anfrage zu korrigieren.
