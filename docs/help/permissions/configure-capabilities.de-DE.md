# Agent-Capabilities konfigurieren

Nutzen Sie diese Anleitung, wenn ein Team einen integrierten Subagent aktivieren oder sein unterstütztes Verhalten konfigurieren muss. Von Mitgliedern erstellte Agents werden von den jeweiligen Autorinnen und Autoren gepflegt und veröffentlicht.

## Mit KI einen textbasierten Assistenten entwerfen

Wenn die KI-gestützte Entwurfsprüfung verfügbar ist, beschreiben Sie, dass der Assistent ausschließlich mit von Ihnen bereitgestelltem Text arbeiten soll, ohne Datenabfragen oder Webzugriff.

1. Prüfen Sie Zweck und Anweisungen.
2. Stellen Sie sicher, dass keine Tools oder Skills benötigt werden, und bestätigen Sie, dass nur bereitgestellter Text verwendet werden soll.
3. Wählen Sie **Agent erstellen**. Wenn Sie den Entwurf bearbeiten, speichern und prüfen Sie ihn und bestätigen Sie anschließend erneut.

Benötigt die Aufgabe Datenabfragen, Dateien oder Skripte und ist kein passendes Tool verfügbar, richten Sie die erforderlichen Ressourcen ein oder verwenden Sie die manuelle Konfiguration. Eine leere Toolliste ermöglicht solche Aufgaben nicht. Ist der KI-Entwurf für Textaufgaben nicht verfügbar, folgen Sie den manuellen Möglichkeiten auf Ihrer Seite.

## Assistenten erstellen, der nur bereitgestellten Text verwendet

Erlaubt Ihr Team Agents nur für Text, steht im leeren Abschnitt **Was er nutzen kann** „Noch keine Plugins, Werkzeuge oder Skills. Arbeitet er nur mit Text, den Sie ihm geben, können Sie nichts auswählen.“ Dann können Sie einen Assistenten für Zusammenfassungen, Übersetzungen oder Textbearbeitung erstellen:

1. Geben Sie Anzeigename, einzeilige Beschreibung und Anweisungen ein, die ihn auf bereitgestellte Inhalte begrenzen.
2. Wählen Sie kein Plugin, Werkzeug und keinen Skill und setzen Sie das Häkchen bei „Ich bestätige, dass dieser Agent nur von mir bereitgestellte Texte verarbeitet und keine externen Quellen liest.“
3. Wählen Sie **Privaten Agent erstellen**. Nur Sie können den neuen Agent nutzen.

Für spätere Änderungen unter **Konfigurieren** gilt dieselbe Regel: Ein Agent ohne Plugins, Werkzeuge oder Skills wird nach derselben Bestätigung gespeichert. Ein so veröffentlichter Agent gilt bereits als bestätigt, andere Änderungen wie der Name lassen sich direkt speichern; fügen Sie eine Ressource hinzu und entfernen danach wieder alles, wird erneut nach der Bestätigung gefragt.

Erlaubt Ihr Team das nicht, nennt der leere Zustand nur, dass mindestens eines gewählt werden muss, und Erstellen wie Speichern brauchen mindestens ein Plugin, Werkzeug oder einen Skill. Ohne Ressourcen kann der Assistent keine Daten abfragen, auf externe Dienste zugreifen oder Skripte ausführen; fügen Sie autorisierte Ressourcen hinzu, wenn solche Funktionen nötig sind.

## Integrierten Subagent aktivieren oder deaktivieren

Teamverantwortliche und Teamadministratoren öffnen **Agents → Meine Agenten → Integrierte Agents** (ein Tab in der Gruppe **Team**; **⋯ → Integrierte Agenten verwalten** im Kopf von Marktplatz und Ranglisten öffnet ihn ebenfalls) und verwenden den Aktivierungsschalter der gewünschten Zeile. Lesen Sie gegebenenfalls die Auswirkungen vor der Bestätigung. Warten Sie, bis die Zeile den gewünschten Status anzeigt. **Systemvorgaben** und **Angepasst** zeigen, ob Teamänderungen vorliegen. Ist der **Berater für Strategiedecks** deaktiviert, erstellt der **Daten- und Berechnungsanalyst** neue Präsentationen.

Die Liste enthält auch **Coach** und den **Konfigurationsagent**. Bei diesen beiden können Sie nur aktivieren oder deaktivieren sowie Namen und Beschreibung ändern. Die übrigen Felder blendet der Dialog aus, weil Modell, Skills und Anweisungen vom Produkt festgelegt sind. Ein deaktivierter integrierter Agent erscheint nicht mehr im Agent-Marktplatz und in der @-Liste im Chat und erhält keine neuen Aufgaben. Wenn Sie ein Feld ändern, das ein Agent nicht zulässt, schlägt das Speichern fehl und die Meldung nennt das Feld.

## Laufzeitlimits festlegen

Beim Erstellen und Konfigurieren von Agents gelten diese Teamlimits; es gibt kein separates Schrittlimit pro Agent.

Team-Inhaber und Team-Admins legen unter **Team-Einstellungen › Laufzeitlimits** (Gruppe „KI und Daten“, nach „Modelle“) Limits für alle Agents des Teams fest, integrierte und eigene:

- **Zeitlimit pro Runde**: wie lange eine Gesprächsrunde laufen darf. Standard sind 30 Minuten; möglich sind 10 Minuten bis 10 Stunden. Agents halten 5 Minuten früher an, damit die Antwort geschrieben werden kann.
- **Zeit pro Modellaufruf**: folgt standardmäßig der verbleibenden Agent-Laufzeit. Mit **Höchstens** können Sie eine kürzere Grenze von 30–36.000 Sekunden setzen. Das verlängert die Runde nicht; das Timeout der Modellverbindung gilt weiterhin.
- **Schrittlimit pro Aufgabe**: wie viele Schritte ein Agent für eine Aufgabe machen darf. Standard ist **Unbegrenzt**. Ein Agent, der mehrere Schritte lang keine neuen Ergebnisse liefert, wird automatisch angehalten; ein Schrittlimit ist daher meist nicht nötig.
- **Tool-Aufrufe pro Runde**: Gesamtzahl der Tool-Aufrufe aller Agents in einer Runde. Standard sind 300; jedes Tool zählt gleich.
- **Modellaufrufe pro Runde**: Gesamtzahl der Modellaufrufe von Lead und allen Helfern in einer Runde, einschließlich ihrer Abstimmung und des Entwerfens von Dokumenten. Standard ist **Höchstens 200**; Sie können **Unbegrenzt** oder 1–10.000 wählen. Helfer stoppen 2 Aufrufe vor dem Limit, damit Lead die Antwort aus ihren Ergebnissen schreiben kann; bei 1 oder 2 können keine Helfer laufen. Das unterscheidet sich vom Schrittlimit pro Aufgabe, das jeden Agent einzeln begrenzt.

1. Öffnen Sie **Team-Einstellungen › Laufzeitlimits**.
2. Ändern Sie die gewünschten Werte. Liegt ein Wert außerhalb des Bereichs, steht der erlaubte Bereich unter dem Feld und Speichern ist nicht verfügbar.
3. Wählen Sie **Speichern**. Die Limits gelten ab der nächsten Runde; laufende Runden sind nicht betroffen. Mit **Standard wiederherstellen** kehren Sie zu den Standardwerten zurück.

Wird ein Limit erreicht, hält der Agent an und berichtet, was fertig ist und was noch fehlt; im Gespräch ist er als **Teilweise abgeschlossen** markiert. Antworten Sie mit „weiter“, damit er fortfährt. Höhere Limits ermöglichen mehr pro Aufgabe, bedeuten aber längere Wartezeiten und mehr Verbrauch.

## Sandbox- und HTML-Grenzen festlegen

Auf derselben Seite, **Team-Einstellungen › Laufzeitlimits**, können Team-Eigentümer und Administratoren zusätzlich Folgendes einstellen:

- **Sandbox-Berechnungen**: Standardlaufzeit (anfangs 120 Sekunden) und maximale Laufzeit (anfangs 600 Sekunden). Die Standardlaufzeit darf das Maximum nicht überschreiten. Die angezeigte Bereitstellungsgrenze kann nur die für den Betrieb zuständige Person erhöhen.
- **HTML-Berichte**: maximale Größe jeder eingebetteten HTML-Datei einschließlich eingebetteter Bilder und Daten. Anfangs 25 MiB, höchstens 50 MiB. Größere Dateien und komplexe Tabellen benötigen mehr Browserspeicher und Verarbeitungszeit. Gespeicherte Teamwerte und Bereitstellungsstandards gelten weiterhin. Erhöhen und speichern Sie dieses Feld, wenn ein älteres Limit die Vorschau verhindert. Diese Einstellung begrenzt die Datei, nicht die Token-Ausgabe des Modells.

Die Seite zeigt Standardwerte und zulässige Bereiche. Wählen Sie nach der Bearbeitung **Sandbox- und HTML-Grenzen speichern**. Mit **Bereitstellungsstandard verwenden** übernehmen Sie die Standardwerte zunächst in den Entwurf; prüfen und speichern Sie sie anschließend. Aufgabenlaufzeit und Sandbox/HTML werden separat gespeichert. Bei gleichzeitigen Änderungen bleiben Ihre Eingaben erhalten; verwerfen und laden Sie die aktuellen Einstellungen vor der erneuten Bearbeitung.

Sandbox-Änderungen gelten für neue Aufgaben. Laufende Aufgaben behalten ihre anfänglichen Grenzen. HTML-Vorschauen verwenden beim nächsten Laden die Einstellung des Teams des Berichts. Mehr Zeit hilft langsamen Berechnungen, behebt aber keinen ausgefallenen Dienst. Prüfen Sie unbekannte Ausführungsergebnisse vor einem erneuten Versuch.

Im Ausführungsverlauf erstellt **Neue Präsentation erstellen** eine neue bearbeitbare PPTX aus bereitgestellten Inhalten. **Vorlagendokument bearbeiten** bereitet einen privaten Entwurf aus einer unterstützten hochgeladenen PPTX- oder DOCX-Vorlage vor; Word erfordert die aktivierte Funktion. Prüfen Sie den Entwurf im Canvas und bestätigen Sie die Veröffentlichung. Bei Word ohne PDF wird nur die Word-Datei veröffentlicht; eine optional angeforderte PDF stammt aus derselben geprüften Quelldatei. Der Export eines vorhandenen Canvas-Berichts bleibt eine separate Aktion.

## Zuständigkeit und automatisch verwendete Skills konfigurieren

1. Wählen Sie beim integrierten Subagent **Konfigurieren**. Die Einstellungen sind in **Name und Zweck**, **Ausführung** und **Teamvorgaben** gegliedert; die Aktionen bleiben beim Scrollen sichtbar.
2. Ändern Sie Anzeigenamen, Routing-Beschreibung oder Teamhinweise, sofern unterstützt.
3. Wählen Sie eine verfügbare Hauptzuständigkeit und die Skills, die der Agent automatisch berücksichtigen soll. Schritte, Zeit und Tool-Aufrufe legen Sie für alle Agents unter **Team-Einstellungen › Laufzeitlimits** fest; siehe „Laufzeitlimits festlegen“.
4. Speichern Sie, öffnen Sie die Konfiguration erneut und prüfen Sie die Werte.
5. Testen Sie eine passende Aufgabe mit einem Konto, das Zugriff auf den Zielbereich und die Daten hat.

Zuständigkeit und Skills helfen dem System bei der Auswahl eines Agents. Sie gewähren Mitgliedern keine Datenberechtigungen und stellen nicht sicher, dass ein externes Tool konfiguriert ist. Produktdefinierte Tools, Ausgabeformate und Aufrufe anderer Agents können in dieser Konfiguration nicht beliebig ersetzt werden.

### Auf der eigenen Seite des Agents konfigurieren

Wenn sich beim Auswählen einer Zeile in der Liste die eigene Seite des Agents öffnet statt eines Konfigurationsfensters, gehen Sie so vor:

1. Wählen Sie unter **Meine Agenten → Integrierte Agents** die Zeile des Agents, um seine eigene Seite zu öffnen; **‹ Integrierte Agents** oben links führt zur Liste zurück. Der Seitenkopf zeigt seinen Namen; darunter steht **Angepasst** oder **Deaktiviert**, wenn Ihr Team ihn geändert oder deaktiviert hat.
2. Ändern Sie unter **Name und Zweck** den **Anzeigenamen** und **Wann er gefragt wird**. Der Hauptassistent entscheidet anhand dieses Textes, ob er den Agent um Hilfe bittet; er darf bis zu 200 Zeichen lang sein.
3. Unter **Was er nutzen kann** sehen Sie seine Tools, gruppiert nach dem Plugin, aus dem sie stammen. Sie lassen sich nicht ändern; wenn Sie andere Tools brauchen, erstellen Sie unter **Meine Agenten** einen neuen Agent.
4. Wählen Sie neben **Skills** die Option **Skills hinzufügen**, suchen oder filtern Sie nach **Integrierter Skill** oder **Team-Skill**, markieren Sie die Skills und wählen Sie **Fertig**. Es werden nur Skills angezeigt, die für das ganze Team verfügbar sind; **Abbrechen** ändert die Auswahl nicht. Mit **Entfernen** nehmen Sie einen Skill heraus, den der Agent nicht mehr braucht.
5. Passen Sie bei Bedarf unter **Ausführung** die **Hauptverantwortung** und die **Modellstufe** an und unter **Teamvorgaben** die **Ergänzung des Teams** (sie wird an die ursprünglichen Anweisungen angehängt und ersetzt sie nicht).
6. Wenn unten die Speicherleiste erscheint, wählen Sie **Speichern**; **Verwerfen** stellt die zuletzt gespeicherten Werte wieder her. Wenn Sie die Seite mit ungespeicherten Änderungen verlassen, werden Sie zuerst gefragt, ob Sie sie verwerfen möchten.
7. **Deaktivieren**, **Aktivieren** und **Auf Standard zurücksetzen** finden Sie im **⋯**-Menü im Seitenkopf. Speichern oder verwerfen Sie ungespeicherte Änderungen, bevor Sie zurücksetzen.

Die Seite des **Konfigurationsagenten** hat unter **Was er nutzen kann** einen weiteren Abschnitt: **Einstellungen, die er ändern kann** listet die Arten von Einstellungen, die er für Mitglieder ändern kann, etwa Darstellung, Antwortsprache und Bereichseinstellungen. Mit dem Schalter einer Zeile schalten Sie eine Art für das Team ein oder aus. Bowra fragt vorher nach und zeigt die betroffenen Agents und geplanten Aufgaben; die Änderung wird gespeichert, sobald Sie bestätigen, ohne die Speicherleiste unten auf der Seite. Ist eine Art aus, ändert der Konfigurationsagent sie für niemanden mehr.

Leere Felder folgen dem Systemstandard, auch bei künftigen Updates. Wenn das Speichern fehlschlägt, nennt die Speicherleiste den Grund; muss ein einzelnes Feld geändert werden, steht die Erklärung darunter, etwa wenn **Wann er gefragt wird** Wörter wie „bevorzugt“ oder „muss“ enthält, die den Hauptassistenten zu diesem Agent lenken.

## Zuständige Stelle für weitere Freigaben finden

| Bedarf                                                                 | Zuständige Stelle                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Teammodell, Such- oder Bilddienst                                      | Teamverantwortliche oder Teamadministration unter **Team-Einstellungen → Modelle**                                                                                                                                                       |
| Team-Verbindung                                                        | Teamverantwortliche oder Teamadministration unter **Fähigkeitszentrum → Verbindungen → Team-Verbindungen**                                                                                                                               |
| Datarc-Datenquelle (Datarc-Arbeitsbereich im Chat wählen und abfragen) | Teamverantwortliche oder Teamadministration unter **Fähigkeitszentrum → Verbindungen → Team-Verbindungen → Integrierte Dienste**, **Team-Datenquelle** im Block **Datarc**; Mitglieder benötigen weiterhin eine eigene Datenberechtigung |
| Datarc-Tool-Verbindung für einen Agent                                 | Teamverantwortliche oder Teamadministration unter **Fähigkeitszentrum → Verbindungen → Team-Verbindungen → Integrierte Dienste**; danach im Agent unter **Was er nutzen kann** auswählen                                                 |
| Anweisungen oder Skills eines von einem Mitglied erstellten Agents     | Erstellende Person dieses Agents                                                                                                                                                                                                         |
| Eine vom Produkt nicht angebotene Plattformfunktion                    | Zuständige Produktpflege                                                                                                                                                                                                                 |

Die Detailseite eines Agents zeigt zuerst, was er für Sie tun kann, welche Fragen Sie ihm stellen können, wer ihn bereitstellt, mit wessen Berechtigungen er arbeitet und was er ändern kann. Prüfstand, Implementierungsnachweise und Verfügbarkeit jeder Verantwortung (Outcome) stehen unten auf der Seite unter **Technische Details**, standardmäßig eingeklappt, für Administratoren und Erstellende. Ein Team-Plugin bündelt Tools und Skills für die Auswahl durch Agent-Autoren. Weder eine Verantwortung noch ein Plugin ersetzt die Berechtigung für Funktionen, Tools oder Daten.

## Team-Skills verwalten

Teamverantwortliche und Administratoren öffnen **Fähigkeitszentrum → Skills** und wählen unter der Kopfzeile den Tab **Team-Skills** (auch **Team-Skills verwalten** auf der Skills-Karte der Übersicht öffnet ihn). Prüfen Sie offene Freigaben und die veröffentlichte Liste. Verwenden Sie die verfügbaren Aktionen zum Teilen, Aktivieren, Deaktivieren oder Löschen. Prüfen Sie vorher die angezeigten Auswirkungen auf laufende oder geplante Arbeit. Eigene Skills finden Sie weiterhin im Tab **Alle Skills** unter **Meine**.
