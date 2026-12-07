# Agent veröffentlichen

Nutzen Sie diese Anleitung, wenn Sie einen Agent erstellt haben und Kolleginnen und Kollegen ihn verwenden sollen. Eine Arbeitskopie zu speichern, eine Zielgruppe festzulegen, eine Freigabeprüfung zu bestehen und eine Version zu veröffentlichen sind getrennte Schritte.

## Bevor Sie beginnen

Prüfen Sie, ob Sie den bearbeiteten Agent besitzen, seine Anweisungen und Abhängigkeiten fertig sind und die benötigten Skills, Modelle, Tools und Datenzugriffe für die Zielgruppe verfügbar sind. Behaupten Sie nicht, ein Agent könne auf Daten zugreifen, nur weil Sie selbst dazu berechtigt sind.

## Zielgruppe festlegen und veröffentlichen

1. Öffnen Sie beim Agent **Von mir erstellt → Konfiguration verwalten**.
2. Wählen Sie die vorgesehene Zielgruppe und speichern Sie die Freigabeeinstellungen.
3. Verwenden Sie die von der Seite angebotene Veröffentlichungsaktion. Manche Abläufe zeigen **Sicherheitsprüfungen ausführen**, andere **Kandidatenversion vorbereiten**.
4. Prüfen Sie Warnungen, beheben Sie erforderliche Probleme und reichen Sie die Version ein.
5. Ist eine Freigabe erforderlich, prüft eine teamverantwortliche oder administrierende Person die Kandidatenversion im Teamablauf und genehmigt oder lehnt sie ab. Sie öffnet dazu **Meine Agenten → Offene Freigaben** (in der Gruppe **Team**; die Zahl am Tab nennt die wartenden Anfragen) und wählt bei der Anfrage **Prüfung beginnen**. **Zurück zu den offenen Freigaben** oder **‹ Offene Freigaben** oben links führt zurück zur Liste. Bei der ersten Freigabe für andere (bisher hat nur der Eigentümer den Agent genutzt) ist die gesamte Konfiguration aufgeklappt, weil die Genehmigung den ganzen Agent betrifft. Die frühere Version hat niemand geprüft, daher steht bei Arbeitsanweisungen und Wissensquellen nicht „Wie vN“; ihren Text und ihre Details zeigt die Freigabeseite nicht, fragen Sie bei Bedarf den Eigentümer. **Was sich geändert hat** nennt für jeden Punkt nur „Geändert“ oder „Wie vN“; den Text der Arbeitsanweisungen zeigt die Freigabeseite nicht. Das Ergebnis erscheint unter den Schaltflächen; mit **Link kopieren** lässt sich der Link an neue Mitglieder senden, die keine Benachrichtigung erhalten.

Auf der neuen Agent-Seite gibt es nur eine Testschaltfläche, **Diese Änderung testen** in der Veröffentlichungsleiste; **Letzter Test** oben unter **Testfälle** fasst sie zusammen. **Auf veröffentlichter vN testen** im „⋯“ der Gruppe führt Ihre Testfälle nur mit der veröffentlichten Version aus und zählt nicht als Test dieser Änderung. Bei ungespeicherten Testfällen fragt **Diese Änderung testen** zuerst, ob gespeichert und getestet oder nur mit den gespeicherten Testfällen getestet werden soll.

Einige Tools werden in Tests nicht wirklich ausgeführt (etwa Code ausführen oder Diagramme zeichnen). Ruft ein Agent eines davon auf und antwortet ohne dessen Ergebnis, wird der Versuch wie üblich bewertet, und das Testergebnis nennt die nicht ausgeführten Tools; in Chats laufen diese Tools tatsächlich, die Antworten können also abweichen. Gibt ein Tool während eines Tests einen Fehler zurück, nennt das Ergebnis das Tool und den Fehlercode. Funktioniert das Tool in Chats, liegt es möglicherweise an der Testumgebung: Senden Sie den Fehlercode an die Administration.

Nach **Kandidatenversion vorbereiten** bezieht sich die Veröffentlichungsprüfung der Testressourcen auf diese vorbereitete Version. Fehlende Tests oder ein Infrastrukturfehler bedeuten, dass die Nachweise noch nicht vollständig sind. Beheben Sie das Problem und starten Sie die Prüfung erneut. Nachdem die Kandidatenversion zurückgezogen wurde, beziehen sich Standardtests wieder auf die aktuelle Live-Version; frühere Testprotokolle bleiben verfügbar.

## Prüfen, ob Kolleginnen und Kollegen den Agent verwenden können

Die Kollegin oder der Kollege sollte den veröffentlichten Agent mit einem Konto in einem Bereich finden, der zur Zielgruppe gehört, ihn übernehmen und eine zulässige Aufgabe ausführen können. Prüfen Sie Verfügbarkeit und Ergebnis. Übernahme oder Freigabe setzt weder Teammitgliedschaft, Bereichszugriff, verfügbare Abhängigkeiten noch die Datenidentität der Person außer Kraft.

## Aktualisieren oder zurückziehen

Speichern und veröffentlichen Sie eine neue Version, wenn sich das Verhalten ändert. Bestehende Nutzerinnen und Nutzer können die bisherige veröffentlichte Version weiterverwenden, bis die neue Version genehmigt und verfügbar ist. Heben Sie die Freigabe auf oder deaktivieren Sie den Agent, wenn er nicht mehr verwendet werden soll. Prüfen Sie vorher abhängige Skills.

Nach der Bearbeitung eines Skills, den der Agent nutzt, ist keine neue Veröffentlichung nötig. Ab dem nächsten Aufruf verwendet der veröffentlichte Agent die zuletzt genehmigte Version eines Team-Skills bzw. die aktuelle Version Ihres persönlichen Skills.

Weitere Informationen: [Agent übernehmen und verwenden](use-agent.de-DE.md) · [Agent-Capabilities konfigurieren](configure-capabilities.de-DE.md)
