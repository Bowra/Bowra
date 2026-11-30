# Wissensdatenbank verwenden

Nachdem Sie Material zur Wissensdatenbank hinzugefügt haben, sucht Bowra bei Fragen im Chat nach relevanten Inhalten. Dateien, die Sie nur speichern möchten, ohne sie in Chats durchsuchen zu lassen, gehören in **Bibliothek → Dateien**. Sie können sie später zur Wissensdatenbank hinzufügen.

## Beschreibungen und Kategorien zur Quellennavigation

Öffnen Sie eine fertige Datei und wechseln Sie im Leser zum Tab **Details**. Berechtigte Dateiverantwortliche können eine manuelle Beschreibung und bis zu acht Kategorien pflegen: Geben Sie im Kategoriefeld einen Namen ein und wählen Sie eine passende Kategorie oder drücken Sie die Eingabetaste; gibt es keine Kategorie mit diesem Namen, wählen Sie **Kategorie „…“ anlegen**. Hinzufügen und Entfernen wird sofort gespeichert. Kategorien haben höchstens zwei Ebenen; Umbenennen, Aliasse und übergeordnete Kategorien finden Sie unter **Kategorien Verwalten…** am Ende der Liste. Persönliche, Bereichs- und Team-Kategorien bearbeiten Sie nur in einer Datei ihrer eigenen Wissensdatenbank; anderswo lassen sie sich nur auswählen, und **Kategorien Verwalten…** listet sie mit dem Ort auf, an dem Sie sie bearbeiten. Die manuelle Beschreibung wird gespeichert, wenn Sie das Feld verlassen. Beschreibungen helfen bei der Suche und ersetzen keine Originalbelege.

Manuelle Beschreibungen haben Vorrang. Leeren und Speichern stellt eine noch gültige automatische Beschreibung wieder her. Nach einer Quellenänderung muss eine veraltete manuelle Beschreibung geprüft und neu eingegeben werden. Statusaktualisierungen überschreiben keine ungespeicherten Entwürfe.

Automatische Beschreibungen sind standardmäßig deaktiviert. Teaminhaber oder Administratoren wählen unter **Teameinstellungen → Modelle → Zuweisungen** das Modell **Quellenbeschreibungen**. Neue durchsuchbare Versionen können dann Beschreibungen aus begrenzten Auszügen erzeugen; Speichern verarbeitet keine älteren Dateien. Dateiverantwortliche können eine Beschreibung ausdrücklich generieren; dies verbraucht Modellguthaben. Fehler beeinträchtigen die bestehende Suche nicht. Vor erneutem Versuch aktualisieren, besonders bei unbekanntem Ausgang einer Modellanfrage.

Im ursprünglichen Matrix-Spalteneditor kann der Zweck **Beschreibung** oder **Themen** gewählt werden. Nur passende vorhandene, unveränderte Ergebnisse werden im ursprünglichen Berechtigungsumfang verwendet. Dies startet keine Extraktion und veröffentlicht keine dateiweite Beschreibung. Agents erhalten ein kleines berechtigtes Quellenverzeichnis, können weitere Quellen suchen und lesen bei Bedarf Originalbelege. Fehlende Treffer beweisen keine Abwesenheit.

## Seitenaufbau

Die Seite der Wissensdatenbank hat vier Inhaltsbereiche. Wählen Sie einen aus, um zu wechseln. Sie stehen als Tabs über dem Inhalt; in schmalen Fenstern werden sie zu einer seitlich wischbaren Reihe von Schaltflächen.

- **Dateien**: alle Dateien der Wissensdatenbank. Hier können Sie Dateien hochladen, suchen, öffnen und verwalten.
- **Dokumentenmatrix**: mehrere Dateien in einer Tabelle zusammenfassen. Jede Spalte enthält eine Frage und jede Zelle eine Antwort mit Quelle.
- **Extraktionsergebnisse**: Inhalte, die mit den einzelnen Extraktionstabellen aus Ihren Dateien extrahiert wurden.
- **Vorlagen**: Hier werden integrierte, gespeicherte und teamweite Vorlagen sowie Extraktionstabellen erstellt und verwaltet.

Die Schaltfläche **Wissen hinzufügen** in der Kopfzeile funktioniert in jeder Ansicht. Sie wechselt zu „Dateien“ und öffnet das Upload-Fenster.

Wenn Wissensdatenbanken aktiviert sind, heißen die vier Tabs **Wissensdatenbanken / Dokumentenmatrix / Extraktionstabellen / Vorlagen**; siehe den nächsten Abschnitt.

## Material in Wissensdatenbanken ordnen und teilen

Der erste Tab der Wissensseite ist **Wissensdatenbanken**. Hat die Administration diese Funktion für Ihre Bereitstellung abgeschaltet, fehlt dieser Tab, und die Seite funktioniert wie in den übrigen Abschnitten dieses Artikels beschrieben.

Nach der Aktivierung wird Material in benannten Wissensdatenbanken geordnet. Jede Wissensdatenbank hat einen Namen, eine Beschreibung, einen Ort, an dem sie liegt, eine Einstellung, wer sie nutzen kann, und eine Mitgliederliste; außer den Standard-Wissensdatenbanken von Bereichen und Team hat sie auch einen Inhaber. Eine Datei gehört zu genau einer Wissensdatenbank; um sie an einen anderen Ort zu bringen, verschieben Sie sie in eine andere Wissensdatenbank.

### Wo eine Wissensdatenbank liegt

- **Meine**: Nur Sie können sie nutzen, in allen Ihren Bereichen. Jede Person hat ein **Mein Wissen** und kann weitere anlegen, um eigenes Material zu ordnen. Eigene Wissensdatenbanken lassen sich nicht teilen; um Material zu teilen, verschieben Sie die Dateien in eine Wissensdatenbank eines Bereichs oder des Teams.
- **Aktueller Bereich**: Sie wird nur in den Unterhaltungen, Agents und Dokumentenmatrizen dieses Bereichs verwendet. Jeder Bereich hat eine nach ihm benannte Wissensdatenbank.
- **Team**: Sie ist in allen Bereichen des Teams nutzbar. Jedes Team hat eine **Team-Wissensdatenbank**.

Mein Wissen, die nach dem Bereich benannte Wissensdatenbank und die Team-Wissensdatenbank sind Standard-Wissensdatenbanken. Das System legt sie an und kennzeichnet sie mit **Standard**. Sie lassen sich nicht umbenennen, nicht anders beschreiben, nicht löschen und nicht übertragen, und wer sie nutzen kann, ist festgelegt: Mitglieder des Bereichs können die Standard-Wissensdatenbank ihres Bereichs bearbeiten (Betrachter können sie nur nutzen), und alle im Team können die Team-Wissensdatenbank nutzen. Wer sie verwalten kann, kann einzelnen Personen über die Mitgliederliste dennoch mehr Rechte geben, zum Beispiel damit ein Mitglied Dateien zur Team-Wissensdatenbank hinzufügen kann.

Dokumentenmatrizen nehmen wie bisher nur Dateien aus Wissensdatenbanken von Bereichen und des Teams auf, nicht aus eigenen Wissensdatenbanken. Ihre eigenen Matrizen, die nur Sie sehen, nehmen auch Dateien aus Ihren eigenen Wissensdatenbanken auf; siehe „Matrizen, die nur Sie sehen“.

### Wer sie nutzen kann und die drei Zugriffsstufen

Sie können eine Wissensdatenbank nutzen, wenn ihre Einstellung **Wer sie nutzen kann** Sie einschließt, wenn Sie auf ihrer Mitgliederliste stehen oder wenn Sie zu ihren automatischen Verwaltern gehören. Trifft mehreres zu, gilt die höchste Stufe.

- **Wer sie nutzen kann**: Eine eigene Wissensdatenbank ist nur für Sie. Eine Wissensdatenbank eines Bereichs ist entweder **Nur Mitglieder** (nur die Personen auf der Liste) oder für **alle Mitglieder des Bereichs**; im zweiten Fall legen Sie auch fest, ob die Mitglieder sie standardmäßig nutzen oder bearbeiten können. Eine Team-Wissensdatenbank ist entweder **Nur Mitglieder** oder für **alle im Team** (nur nutzen).
- **Mitgliederliste**: Sie können Personen und Gruppen hinzufügen; eine Team-Wissensdatenbank kann auch Bereiche aufnehmen, das heißt die Mitglieder dieses Bereichs. Eine Wissensdatenbank eines Bereichs nimmt nur Mitglieder dieses Bereichs auf; um Material über Bereiche hinweg zu teilen, legen Sie eine Team-Wissensdatenbank an. Verlässt jemand einen Bereich, gelten seine Einträge in den Wissensdatenbanken dieses Bereichs nicht mehr; tritt er wieder bei, gelten sie wieder.
- **Automatische Verwalter**: Bereichsadministratoren können alle Wissensdatenbanken ihres Bereichs verwalten. Teaminhaber und Teamadministratoren können alle Team-Wissensdatenbanken verwalten und, sobald sie einem Bereich beitreten, auch dessen Standard-Wissensdatenbank. Automatische Verwalter lassen sich nicht von der Liste entfernen. Teaminhaber und Teamadministratoren sehen die Wissensdatenbanken eines Bereichs mit **Nur Mitglieder** nicht allein aufgrund ihrer Teamrolle.

Die drei Zugriffsstufen:

- **Kann nutzen**: in Unterhaltungen, Agents und Dokumentenmatrizen suchen und zitieren; Dateien ansehen, als Vorschau öffnen und herunterladen; Quellen prüfen.
- **Kann bearbeiten**: außerdem Dateien hinzufügen, selbst hinzugefügte Dateien entfernen oder löschen, deren Beschreibungen und Kategorien pflegen und ihre Verarbeitung wiederholen.
- **Kann verwalten**: außerdem alle Dateien, die Mitgliederliste, wer sie nutzen kann sowie Name und Beschreibung verwalten.

Der Inhaber ist die eine verantwortliche Person unter den Verwaltern und kann nicht von der Liste entfernt werden; die Standard-Wissensdatenbanken von Bereichen und Team haben keinen Inhaber und werden von ihren automatischen Verwaltern verwaltet. Nur der Inhaber und automatische Verwalter können die Inhaberschaft übertragen oder die Wissensdatenbank löschen. Betrachter eines Bereichs können dessen Wissensdatenbanken höchstens nutzen: Sie können suchen, ansehen und herunterladen, aber keine Dateien hinzufügen oder löschen. Das gilt auch, wenn eine Gruppe, in der sie sind, oder **alle Mitglieder des Bereichs** bearbeiten dürfen. Wenn Sie einen Betrachter zu einer Bereichs-Wissensdatenbank hinzufügen, wird nur **Kann nutzen** angeboten; für mehr ändert ein Bereichsadministrator zuerst seine Rolle im Bereich auf Mitglied. Gibt die Liste einem Betrachter bereits mehr, etwa weil er erst später Betrachter wurde, zeigt seine Zeile **Kann nutzen · Betrachter**, und die eingetragene Stufe gilt wieder, sobald seine Rolle im Bereich Mitglied ist.

### Wissensdatenbanken und Dateien finden

Der Tab **Wissensdatenbanken** listet die Wissensdatenbanken, die Sie nutzen können, gruppiert nach „Meine“, dem aktuellen Bereich und „Team“. Jede Zeile zeigt Name, Beschreibung, wer sie nutzen kann, Ihre Stufe, die Anzahl der Dateien (fehlgeschlagene sind markiert) und die letzte Aktualisierung. Der Hinweis zum Team-Index erscheint weiterhin über der Liste, mit denselben Regeln.

- Suchen Sie im Suchfeld nach dem Namen einer Wissensdatenbank oder Datei. Verschiedene Wissensdatenbanken können gleich heißen; unterscheiden Sie sie anhand ihrer Gruppe und Beschreibung.
- Aktivieren Sie **Tiefensuche** und drücken Sie die Eingabetaste, um die Inhalte aller Wissensdatenbanken zu durchsuchen, die Sie nutzen können. Die Ergebnisse erscheinen als Dateitabelle mit einer zusätzlichen Spalte **Wissensdatenbank**, die zeigt, wo jede Datei liegt.
- Das Menü **⋯** am Zeilenende bietet je nach Stufe **Teilen** (ohne Verwaltungsrecht **Wer hat Zugriff**), **Einstellungen** und **Wissensdatenbank löschen**.

Die Kopfzeile enthält **Neue Wissensdatenbank** und **Dateien hinzufügen** (ohne Wissensdatenbanken heißt die Schaltfläche **Wissen hinzufügen**). Extraktionstabellen und ihre Ergebnisse stehen beide unter **Extraktionstabellen**; **Vorlagen** enthält nur noch Vorlagen für Dokumentenmatrizen.

### Eine Wissensdatenbank anlegen

1. Wählen Sie auf der Wissensseite **Neue Wissensdatenbank**.
2. Geben Sie einen Namen ein. Die Beschreibung ist optional; beschreiben Sie aber, worum es in dem Material geht, denn der Assistent entscheidet damit, wann er sucht.
3. Wählen Sie, wo sie liegt: „Meine“, der aktuelle Bereich oder „Team“. Orte, die Sie nicht wählen dürfen, werden mit dem Grund trotzdem angezeigt. Alle können unter „Meine“ anlegen; Bereichsadministratoren und Mitglieder eines Bereichs können im Bereich anlegen, Betrachter nicht; nur Teaminhaber und Teamadministratoren können im Team anlegen.
4. Wählen Sie, wer sie nutzen kann. Die Optionen hängen vom Ort ab; bei allen Mitgliedern des Bereichs ist „nutzen“ voreingestellt. Wählen Sie **Erstellen**.

Die neue, leere Wissensdatenbank öffnet sich. Sie können sofort Dateien hinzufügen oder sie aus „Dateien“ auswählen.

### Die Seite einer Wissensdatenbank

Klicken Sie irgendwo in die Zeile einer Wissensdatenbank, um ihre Seite zu öffnen; die Zurück-Schaltfläche links neben dem Namen führt zurück zur Liste. Die Kopfzeile zeigt, wo sie liegt, Name und Beschreibung, wer sie nutzen kann, Ihre Stufe und die letzte Aktualisierung. Wenn Sie sie bearbeiten können, sehen Sie **Dateien hinzufügen**; wenn Sie sie verwalten können, sehen Sie **Teilen**, alle anderen sehen **Wer hat Zugriff**.

Die Seite hat eine eigene Adresse, die Sie als Lesezeichen speichern oder an Kollegen senden können. Das Öffnen der Adresse gewährt keinen Zugriff: Personen ohne Zugriff sehen „Diese Wissensdatenbank wurde nicht gefunden“, genau wie bei einer Wissensdatenbank, die es nicht gibt.

Die Seite hat drei Tabs:

- **Dateien**: die Dateien dieser Wissensdatenbank. Sie funktionieren wie unter „Dateien finden“ und „Dateidetails“ beschrieben: Suche nach Dateinamen, Tiefensuche, Filter nach Status, Typ und Datum, Sortierung, Seiten und Sammelaktionen für mehrere ausgewählte Dateien. Es gibt keinen Filter und keine Spalte **Geltungsbereich**, dafür eine Spalte **Hinzugefügt von**.
- **Mitglieder**: Die Gruppe „Wer sie nutzen kann“ zeigt, wer sie nutzen kann, die Standardstufe der Mitglieder des Bereichs und wo sie verwendet werden kann. Die Liste darunter zeigt Stufe und Herkunft jedes Mitglieds (Inhaber, automatisch, direkt hinzugefügt, Gruppe oder Bereich). Unten werden die drei Stufen erklärt. Gelten Ressourcenfreigaben unter **Zugriff** des Teams für diese Wissensdatenbank oder ihre Dateien, nennt ein Hinweis über der Liste ihre Anzahl. Sie greifen nach der Liste und schränken den Zugriff nur weiter ein: Wen die Liste zulässt, kann trotzdem von ihnen gesperrt werden. Nur der Teaminhaber und Teamadministratoren können sie unter **Zugriff** ändern, und der Hinweis verlinkt für sie dorthin; Freigaben, die nur protokolliert und noch nicht durchgesetzt werden, werden nur ihnen angezeigt. Sperrt Sie eine Freigabe, nennt die Meldung den Teaminhaber oder einen Teamadministrator als Ansprechpartner.
- **Einstellungen**: Name, Beschreibung, Inhaber (**Inhaberschaft übertragen…**) und **Wissensdatenbank löschen…**.

Hat eine Wissensdatenbank noch keine Dateien, sehen Personen mit Bearbeitungsrecht Möglichkeiten, Dateien hinzuzufügen oder aus „Dateien“ auszuwählen; alle anderen sehen, an wen sie sich wenden können. Wenn Sie sie nur nutzen können, werden **Dateien hinzufügen** und **Teilen** nicht angezeigt, und die Seite nennt, an wen Sie sich wenden, wenn Material hinzugefügt oder geändert werden soll.

### Teilen und Mitglieder verwalten

Wenn Sie eine Wissensdatenbank verwalten können, wählen Sie **Teilen**:

1. Wählen Sie unter „Wer sie nutzen kann“ den Personenkreis.
2. Suchen Sie unter „Mitglieder oder Bereiche hinzufügen“ nach dem Namen von Personen, Gruppen oder Bereichen (nur Team-Wissensdatenbanken nehmen Bereiche auf), wählen Sie eine Stufe und dann **Hinzufügen**.
3. Ändern Sie in der Liste die Stufe einer Person oder entfernen Sie sie. Nach dem Entfernen erscheint eine Meldung mit **Rückgängig**, die mindestens 8 Sekunden stehen bleibt.

Änderungen gelten sofort; die nächste Suche richtet sich danach. Unten im Dialog steht, wie viele Personen die Wissensdatenbank nutzen können, wie viele davon sie bearbeiten und wie viele sie verwalten können. **Link kopieren** kopiert nur die Adresse der Wissensdatenbank und gibt niemandem Zugriff.

Alle anderen können **Wer hat Zugriff** öffnen und sehen dieselben Angaben, ohne sie zu ändern. Eigene Wissensdatenbanken lassen sich nicht teilen.

### Umbenennen, übertragen und löschen

- **Umbenennen oder Beschreibung ändern**: Wer die Wissensdatenbank verwalten kann, ändert beides unter **Einstellungen** und speichert.
- **Inhaberschaft übertragen**: Der Inhaber oder ein automatischer Verwalter kann die Inhaberschaft an eine Person übertragen, die die Wissensdatenbank bereits verwalten kann. Der bisherige Inhaber verwaltet sie weiter, solange er die Voraussetzungen erfüllt. Standard- und eigene Wissensdatenbanken lassen sich nicht übertragen.
- **Wissensdatenbank löschen**: Der Inhaber oder ein automatischer Verwalter wählt **Wissensdatenbank löschen…**; die Bestätigung nennt die Anzahl der Dateien. Nach dem Löschen verlassen diese Dateien das Wissen und werden nicht mehr durchsucht; ihre Originale bleiben unter „Dateien“. Standard-Wissensdatenbanken lassen sich nicht löschen. Können einige Dateien sie nicht verlassen, bleibt die Wissensdatenbank erhalten, und die Meldung nennt den Grund.

### Dateien hinzufügen

Wenn Sie auf der Seite einer Wissensdatenbank **Dateien hinzufügen** wählen, ist im Upload-Fenster unter **Hinzufügen zu** diese Wissensdatenbank voreingestellt; aus der Liste der Wissensdatenbanken heraus ist es die Standard-Wissensdatenbank des aktuellen Bereichs. Die Auswahl ist nach „Meine“, dem aktuellen Bereich und „Team“ gruppiert. Wissensdatenbanken, zu denen Sie keine Dateien hinzufügen können, werden mit dem Grund angezeigt, lassen sich aber nicht wählen. Prüfung des Embedding-Modells, unterstützte Formate und Größen, ZIP, Google Drive, Abbrechen und Fehlererklärungen sind dieselben wie unter „Dateien hochladen“.

### Dateien in eine andere Wissensdatenbank verschieben

1. Wählen Sie im Menü **⋯** des Dateilesers **In eine andere Wissensdatenbank verschieben…** oder wählen Sie Dateien im Tab **Dateien** aus und dann **In andere Wissensdatenbank verschieben…**.
2. Wählen Sie das Ziel. Die Liste ist nach „Meine“, Bereich und „Team“ gruppiert und zeigt, wer die jeweilige Wissensdatenbank nutzen kann; Sie können nur Wissensdatenbanken wählen, die Sie bearbeiten können.
3. Das Fenster nennt dann, wie viele Personen durch das Verschieben Zugriff erhalten und wie viele ihn verlieren. Bestätigen Sie mit **Verschieben**.

Um eine selbst hinzugefügte Datei zu verschieben, müssen Sie die Wissensdatenbank, in der sie liegt, bearbeiten können; für die Datei einer anderen Person müssen Sie sie verwalten können. Original, Versionen, Zitate, Dokumentenmatrizen und Extraktionsergebnisse bleiben erhalten; der Zugriff richtet sich danach nach der neuen Wissensdatenbank. Wer den Zugriff verliert, sieht Name und Inhalt der Datei nicht mehr, und Zitate zeigen ihm eine eingeschränkte Quelle.

### Aus „Dateien“ oder einer Unterhaltung hinzufügen

Unter **Bibliothek → Dateien** fragt **Zur Wissensdatenbank hinzufügen** nach einer Wissensdatenbank statt nach einem Geltungsbereich. Voreingestellt ist Ihre eigene Wissensdatenbank, sodass nach dem Hinzufügen nur Sie die Datei durchsuchen können; sollen Mitglieder des Bereichs oder des Teams sie durchsuchen können, wählen Sie deren Wissensdatenbank. Kommen Sie aus einer Wissensdatenbank zu „Dateien“, um Dateien hinzuzufügen, ist diese Wissensdatenbank voreingestellt, sofern Sie ihr Dateien hinzufügen können. Wissensdatenbanken, denen Sie keine Dateien hinzufügen können, werden mit dem Grund angezeigt, lassen sich aber nicht wählen. **In Wissensdatenbank ansehen** öffnet die Wissensdatenbank, in der die Datei liegt, und wählt die Datei aus.

Wenn Sie den Assistenten in einer Unterhaltung bitten, eine Datei zum Wissen hinzuzufügen, nennen Sie die Wissensdatenbank. Fehlt die Angabe oder können Sie diese Wissensdatenbank nicht bearbeiten, fragt der Assistent nach, bevor er etwas hinzufügt.

### Dateidetails und Zitate

In den Dateidetails ersetzen **Wissensdatenbank** (ein Link dorthin) und **Wer hat Zugriff** (eine einzeilige Zusammenfassung mit **Mitglieder anzeigen**, das ihren Tab „Mitglieder“ öffnet) die Sichtbarkeit. **Sichtbarkeit ändern** wird zu **In eine andere Wissensdatenbank verschieben…**. Alles andere bleibt gleich.

Unterhaltungen durchsuchen alle Wissensdatenbanken, die Sie im aktuellen Bereich nutzen können: Ihre eigenen, die des aktuellen Bereichs und die des Teams. In der Unterhaltung wählen Sie keine Wissensdatenbank aus. Für Quellenkarten und Berichtsquellen gelten dieselben Regeln wie bisher; Personen ohne Zugriff sehen nur eine eingeschränkte Quelle. **In Wissensdatenbank öffnen** öffnet die Wissensdatenbank, in der die Datei liegt, und wählt die Datei aus. Auch die Gruppe „Wissen“ der globalen Suche listet nur Dateien aus Wissensdatenbanken, die Sie nutzen können.

### Hinweise und Smartphone

- Wenn Sie die Wissensseite nach der Aktivierung zum ersten Mal öffnen, erscheint einmalig ein Hinweis: Ihr Material wurde nach den bisherigen Geltungsbereichen geordnet. Persönliche Dateien liegen in „Mein Wissen“, Dateien eines Bereichs in der nach ihm benannten Wissensdatenbank und Team-Dateien in der Team-Wissensdatenbank. Wer was sehen kann, hat sich nicht geändert.
- Betrachter eines Bereichs sehen zusätzlich einen Hinweis, dass sie Wissensdatenbanken des Bereichs nur noch nutzen und keine Dateien darin hinzufügen oder löschen können; bei Bedarf wenden sie sich an einen Bereichsadministrator.
- Auf dem Smartphone werden die Liste der Wissensdatenbanken und die Dateitabelle zu Zeilen, Schaltflächen in der Kopfzeile brechen um, und die Tabs lassen sich seitlich wischen. „Teilen“ und Dialoge mit mehreren Feldern öffnen sich vom unteren Bildschirmrand.

Schaltet ein Administrator die Funktion später wieder aus, lassen sich Dateien in Wissensdatenbanken, die in einem Bereich oder im Team angelegt wurden, nicht mehr durchsuchen oder öffnen, bis sie wieder eingeschaltet wird. Dateien in Standard- und eigenen Wissensdatenbanken bleiben verfügbar.

## Sichtbarkeit einer Datei festlegen

Wenn Wissensdatenbanken aktiviert sind, wählen Sie beim Hochladen stattdessen unter **Hinzufügen zu** eine Wissensdatenbank; sie bestimmt, wer die Datei sehen kann. Siehe den vorigen Abschnitt.

Wählen Sie beim Hochladen den Sichtbarkeitsbereich aus:

- **Persönlich**: Nur Sie können die Datei sehen und durchsuchen.
- **Bereich**: Mitglieder des aktuellen Bereichs können die Datei durchsuchen. Nach einem Bereichswechsel sehen Sie das Material des neuen Bereichs.
- **Team**: Alle Personen im Team können die Datei durchsuchen. Nur Teamadministratoren dürfen Dateien im Team-Bereich hochladen.

Betrachter eines Bereichs können dessen Wissen lesen und durchsuchen, aber keine Dateien hinzufügen und keine Dateien darin ändern oder löschen, auch keine, die sie früher hinzugefügt haben. Ihre persönlichen Dateien sind davon nicht betroffen. Wenn Sie Material hinzufügen möchten, bitten Sie einen Bereichsadministrator, Ihre Rolle zu ändern.

## Dateien hochladen

1. Öffnen Sie **Bibliothek → Wissensdatenbank** und wählen Sie oben rechts **Wissen hinzufügen**.
2. Wählen Sie einen Bereich und ziehen Sie jeweils eine Datei hinein oder wählen Sie eine Datei aus. Mehrere Dateien können Sie einzeln hochladen oder in einer ZIP-Datei zusammenfassen. Unterstützt werden PDF, Word, PowerPoint, Excel, CSV, Markdown, TXT, Bilder und ZIP-Dateien mit bis zu 200 MB pro Datei. Nicht unterstützte Dateien im ZIP werden übersprungen; der Grund erscheint im Importergebnis. Ordner werden nicht als Dateien importiert.
3. Eine Meldung bestätigt den Upload. Die Datei erscheint in der Liste und wird verarbeitet. Sobald ihr Status **Verfügbar** lautet, können Chats sie durchsuchen.

Wenn Sie eine leere oder mehr als 200 MB große Datei auswählen, erklärt der Upload-Dialog, wie Sie fortfahren können. Wählen Sie anschließend eine andere Datei aus.

Bei Excel- und CSV-Dateien sind nur die ersten 5.000 Zeilen jeder Datei durchsuchbar; dabei werden alle Tabellenblätter zusammengezählt. Weitere Zeilen werden nicht in die Wissensdatenbank übernommen. Antworten, die eine solche Tabelle zitieren, weisen darauf hin, dass nur die ersten 5.000 Zeilen verwendet wurden. Wenn Sie alle Daten benötigen, teilen Sie die Tabelle vor dem Upload auf mehrere Dateien auf.

## Dateien aus „Dateien“ hinzufügen

In **Bibliothek → Dateien** zeigt die Spalte **Wissensdatenbank**, welchen Status eine Datei dort hat:

- **Hinzugefügt · Status**: Die Datei ist in der Wissensdatenbank. Unter „Dateistatus“ finden Sie die Erklärung. Wählen Sie **In Wissensdatenbank ansehen**, **Fortschritt anzeigen** oder **In Wissensdatenbank erneut versuchen**, um die Datei dort zu öffnen.
- **Für Wissensdatenbank vorgeschlagen** oder **Nicht hinzugefügt**: Wählen Sie **Zur Wissensdatenbank hinzufügen**, legen Sie fest, wer die Datei durchsuchen darf (persönlich, aktueller Bereich oder Team), und bestätigen Sie. Nach dem Hinzufügen führt **Fortschritt anzeigen** in der Meldung direkt zur Datei.

Beim Hinzufügen zur Wissensdatenbank wird die Datei nicht verschoben oder kopiert. Sie bleibt unter „Dateien“.

Wenn Wissensdatenbanken aktiviert sind, fragt **Zur Wissensdatenbank hinzufügen** nach einer Wissensdatenbank, und **In Wissensdatenbank ansehen** öffnet die Wissensdatenbank, in der die Datei liegt; siehe oben „Aus „Dateien“ oder einer Unterhaltung hinzufügen“.

Das Hochladen unter Dateien oder Anhängen im Chat speichert nur die Datei. Eine Einstufung als langfristiges Material fügt sie nicht zur Wissensdatenbank hinzu. Wählen Sie **Zur Wissensdatenbank hinzufügen**, laden Sie sie auf der Wissensseite hoch oder bitten Sie den Agent ausdrücklich um das Hinzufügen einer bestimmten Datei mit gewünschter Sichtbarkeit. Der Agent prüft Ihre ursprüngliche Anfrage und aktuellen Berechtigungen; unklare Ziele müssen geklärt werden. Erst nach der Verarbeitung ist die Datei durchsuchbar. ZIP-Anhänge im Chat bleiben eine einzelne Datei und werden nicht entpackt oder indexiert. Importieren Sie enthaltene Dokumente über die Wissensseite. Das Entfernen aus der Wissensdatenbank behält die Originaldatei. Eine alte Anfrage fügt sie nach dem Entfernen nicht erneut hinzu; eine neue ausdrückliche Anfrage kann dies tun.

Wird eine Datei unter **Dateien** überarbeitet, behält die Wissensdatenbank die hinzugefügte Version und weist auf eine neuere hin. Wählen Sie unter **Dateien** die Aktion **Version N hinzufügen** und den gewünschten Bereich. Sobald die neue Version bereit ist, können Sie den alten Eintrag entfernen, wenn er nicht mehr in der Suche erscheinen soll.

## Dateistatus

| Status           | Bedeutung                                                                                                                                                                                                                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wird hochgeladen | Die Datei wird noch übertragen.                                                                                                                                                                                                                                                           |
| Warteschlange    | Die Datei wartet auf die Verarbeitung. Bei vielen Dateien kann dies dauern.                                                                                                                                                                                                               |
| In Verarbeitung  | Der Inhalt wird gelesen und geordnet. Große oder eingescannte Dateien brauchen länger.                                                                                                                                                                                                    |
| Verfügbar        | Die Verarbeitung ist abgeschlossen; Chats können die Datei durchsuchen.                                                                                                                                                                                                                   |
| Fehlgeschlagen   | Die Verarbeitung wurde nicht abgeschlossen. Halten Sie den Mauszeiger über den Status, um den Grund zu sehen. Wenn Sie die Datei verwalten dürfen, nutzen Sie die Schaltfläche zum erneuten Versuch daneben, oder öffnen Sie die Datei, um den Grund zu lesen und es erneut zu versuchen. |

**Verfügbar** bedeutet, dass die grundlegenden Inhalte durchsucht werden können. Ergebnisse einer strukturierten Tabellenextraktion können später erscheinen.

Wenn eine Datei fehlschlägt, richten Sie sich nach der Meldung:

- **Dieses Dateiformat wird nicht unterstützt**: Konvertieren Sie die Datei in eines der oben genannten Formate und laden Sie sie erneut hoch.
- **Es wurde kein durchsuchbarer Text gefunden**: Prüfen Sie, ob die Datei leer ist oder nur Bilder ohne Text enthält.
- **Verarbeitung unterbrochen** oder **Zeitüberschreitung bei der Verarbeitung**: Wählen Sie **Erneut versuchen**. Teilen Sie sehr große Dateien vor dem Upload auf.
- **Der Verarbeitungsdienst ist vorübergehend nicht verfügbar**: Versuchen Sie es später erneut. Falls das Problem bestehen bleibt, wenden Sie sich an die Teamadministration.
- **Die Originaldatei fehlt**: Diese Datei kann nicht mehr verarbeitet werden. Löschen Sie sie und laden Sie sie erneut hoch.

## Dateien finden

Wenn Wissensdatenbanken aktiviert sind, finden die folgenden Schritte im Tab **Dateien** der jeweiligen Wissensdatenbank statt, der keinen Filter **Geltungsbereich** hat. Um über mehrere Wissensdatenbanken hinweg zu suchen, verwenden Sie die Suche und die Tiefensuche in der Liste der Wissensdatenbanken.

- Wechseln Sie über der Liste zwischen „Persönlich“, „Bereich“ und „Team“. Dazu dient der Filter **Geltungsbereich** in der Werkzeugleiste (auf dem Smartphone unter **Filter**). „Bereich“ zeigt den Namen des aktuellen Bereichs; ein kurzer Hinweis erklärt, wer diesen Bereich durchsuchen darf.
- Bietet der Filter **Geltungsbereich** die Option **Alle**, sehen Sie persönliche Dateien, Dateien des aktuellen Bereichs und Team-Dateien, die Sie durchsuchen können, auf einmal; die Spalte **Geltungsbereich** zeigt, wohin jede Datei gehört. Die Seite merkt sich Ihre letzte Auswahl; beim ersten Öffnen zeigt sie den aktuellen Bereich.
- Suchen Sie im Suchfeld nach Dateinamen.
- Aktivieren Sie **Tiefensuche**, um Dateiinhalte im aktuellen Bereich zu durchsuchen. Neben dem Suchfeld steht, wie viele Dateien und in welchem Bereich gefunden wurden. Jedes Ergebnis zeigt die passende Textstelle und ihre Position (Seite, Abschnitt oder Absatz). Auf dem Smartphone ist in der Liste kein Platz für die Textstelle; dort nennt jedes Ergebnis die Position des Treffers, zum Beispiel „Seite 3 · Suchtreffer“.
- Wenn die Tiefensuche nichts findet, probieren Sie andere Begriffe, suchen Sie in einem anderen Bereich oder wählen Sie **Nach Dateiname suchen**, um die Tiefensuche zu deaktivieren.
- Filtern Sie nach Status, Dateityp und Upload-Datum. Jede Filterschaltfläche zeigt die gewählten Werte; um eine ganze Gruppe aufzuheben, öffnen Sie ihr Menü und wählen **Status zurücksetzen** oder **Typ zurücksetzen**.
- Sind zwei oder mehr Bedingungen gewählt (Suchbegriff, jeder Status, jeder Typ und das Datum zählen einzeln), erscheinen sie unter der Symbolleiste. Entfernen Sie sie einzeln mit × oder wählen Sie **Alle löschen**. Der Geltungsbereich wird dort nicht aufgeführt.
- Auf dem Smartphone öffnet **Filter** ein Fenster vom unteren Rand mit den Gruppen Geltungsbereich, Status, Typ und Datum. Eine Auswahl gilt sofort; mit **N Dateien anzeigen** kehren Sie zur Liste zurück. Sortierung und **Tiefensuche** bleiben in der Symbolleiste.
- Nach einem erfolgreichen Upload wechselt die Liste in den Geltungsbereich, in den Sie hochgeladen haben (bei **Alle** bleibt sie auf **Alle**), setzt Suche und Filter zurück und zeigt die erste Seite, sortiert nach dem neuesten Upload – Sie müssen die neue Datei nicht suchen. Wenn Dateien aus einer ZIP-Datei noch verarbeitet werden, wählen Sie **Zurück zur Dateiliste**, um ihren Status dort weiterzuverfolgen. Nach Abschluss der Verarbeitung wählen Sie **Abgeschlossen**; die Liste wird auf dieselbe Weise aktualisiert.

## Dateidetails

Wenn Wissensdatenbanken aktiviert sind, finden Sie unter „Dateidetails und Zitate“ oben, was sich in den Details ändert.

Wählen Sie eine Datei in der Liste aus, um sie in einem Leser rechts auf der Seite zu öffnen. Die Liste daneben bleibt bedienbar: Eine andere Datei wechselt den Inhalt, die geöffnete Datei ist hervorgehoben. Der Leser hat drei Tabs: **Inhalt** zeigt die Datei originalgetreu (PDF, Word, Markdown und Text; andere Formate öffnen auf **Absätze**), **Absätze** zeigt den indexierten Text, **Details** zeigt Status, Sichtbarkeit, hochladende Person, Upload-Zeit, Größe, Beschreibung und Kategorien. Mit Esc oder × schließen Sie ihn.

- Wenn eine Datei verfügbar ist, können Sie **Im Chat verwenden** wählen, um einen neuen Chat mit angehängter Datei zu starten. Diese Option wird für Dateien angeboten, die Sie im aktuellen Bereich hochgeladen haben. Andere Dateien werden in Chats weiterhin automatisch durchsucht.
- Wurde eine Datei in Chats zitiert, erscheint die Anzahl der Zitate unter ihrem Namen.
- Wenn Sie eine Datei aus den Ergebnissen der Tiefensuche öffnen, wird die passende Textstelle zuerst angezeigt und hervorgehoben.
- In einer Dokumentenmatrix zeigt **Quelle ansehen** in einer Zelle die Datei im selben Seitenbereich, die zitierte Stelle zuerst und hervorgehoben; **Zurück zur Zelle** führt zur Antwort zurück. Ein Dateiname in einer Matrixzeile öffnet die Datei ebenfalls im Seitenbereich.
- Bei einer noch verarbeiteten Datei wird der Fortschritt angezeigt. Sie können die Details schließen; die Verarbeitung wird fortgesetzt. Bei einem Fehler erklären die Details den Grund und bieten **Erneut versuchen** an.
- Wenn Sie die nötige Berechtigung haben, können Sie im Menü **⋯** oben im Leser die Sichtbarkeit ändern, die Datei in eine Tabelle extrahieren oder sie löschen. Wenn Sie die Sichtbarkeit einer Datei ändern, die jemand anderes hinzugefügt hat, geben Sie einen Grund mit mindestens 10 Zeichen an.

## Dieselben Fragen mit einer Dokumentenmatrix an viele Dateien stellen

1. Wählen Sie **Dokumentenmatrix** und dann **Neue Matrix**. Wählen Sie die Dateien aus. Alternativ können Sie unter „Dateien“ mehrere Dateien auswählen und **Als Matrix öffnen** wählen.
2. Fügen Sie eine Fragespalte hinzu (zum Beispiel „Wie hoch ist der Vertragswert?“), wählen Sie den Antworttyp und starten Sie den Durchlauf. Die Frage allein genügt, um die Spalte zu erstellen: Der Name wird aus der Frage übernommen und der Typ ist eine Fragespalte; beides können Sie ändern oder mit **KI um Vorschlag bitten** vorschlagen lassen. Solange die Schaltflächen nicht verfügbar sind, steht der Grund darunter. Jede Zeile steht für eine Datei, jede Zelle enthält die Antwort auf die Frage für diese Datei.
3. Wählen Sie eine Zelle aus, um Antwort und Quelle anzusehen. Sie können die Antwort bearbeiten oder als geprüft markieren. **Quelle ansehen** zeigt die Datei im selben Seitenbereich und die betreffende Textstelle zuerst. Bei der Quelle steht auch, wo die Textstelle liegt: bei PDFs und Präsentationen die Seite, bei Word, Excel, Markdown und anderen Dateien ohne feste Seiten der Absatz. Wird der zitierte Text in der Datei nicht gefunden, steht dort keine Angabe. Während die Quellpassage geladen wird, zeigt der Bereich das an; lässt sie sich nicht laden, sagt er das ebenfalls und bietet **Erneut versuchen** an. Zellen aus früheren Durchläufen können noch eine von der KI geschätzte Seite zeigen; führen Sie sie erneut aus, damit die Seite anhand der Quelle bestimmt wird.
4. Die Durchläufe verbrauchen abhängig von der Dokumentlänge Kontingent. Vor dem Start sehen Sie eine Schätzung.

Eine Matrix kann standardmäßig höchstens 20 Spalten und 500 Dateien enthalten. Wird das Limit überschritten, nennt die Meldung das tatsächliche Limit und die aktuelle Anzahl. Spaltennamen dürfen nicht leer sein und keinen anderen Spaltennamen derselben Matrix wiederholen. Namen, die sich nur durch Leerzeichen am Anfang oder Ende oder durch Voll- und Halbbreitzeichen unterscheiden, gelten als gleich.

Die Liste **Dokumentenmatrix** zeigt jede Matrix in einer Zeile mit der Herkunft der Zeilen, Dateien × Spalten, der letzten Ausführung und der erstellenden Person. Wählen Sie einen Matrixnamen, um die Matrix zu öffnen.

### Eine Matrix nach dem Erstellen ändern

Dies geht am Computer; auf dem Telefon können Sie eine Matrix nur ansehen.

- **Dateien hinzufügen**: Wählen Sie unter der Tabelle **Dateien hinzufügen** und suchen Sie nach dem Dateinamen. Die Dateien sind nach „Dieser Space“ und „Team“ gruppiert. Dateien, die bereits in der Matrix sind, persönliche Dateien und Dateien, die noch verarbeitet werden, erscheinen mit dem Grund, warum sie nicht hinzugefügt werden können; persönliche Dateien können nur in Matrizen aufgenommen werden, die nur Sie sehen (siehe unten „Matrizen, die nur Sie sehen“); dort wählen Sie sie wie jede andere Datei aus. Sie können höchstens 100 Dateien auf einmal hinzufügen. Neue Dateien erscheinen am Ende der Tabelle als „Nicht ausgeführt“; **Ausführen** verarbeitet dann nur Zellen, die noch nicht ausgeführt wurden oder fehlgeschlagen sind, und vorhandene Ergebnisse bleiben erhalten.
- **Dateien entfernen**: Zeigen Sie auf die Zeile einer Datei und wählen Sie **⋯** → **Aus Matrix entfernen…**, oder wählen Sie mehrere Zeilen aus und dann **Aus Matrix entfernen**, höchstens 100 auf einmal. Die Bestätigung nennt, wie viele Zellen gelöscht werden und wie viele davon manuell bearbeitet oder verifiziert wurden. Die Dateien bleiben in der Wissensdatenbank und können später erneut hinzugefügt werden; laufende Ausführungen überspringen entfernte Dateien.
- **Umbenennen**: Wählen Sie oben den Matrixnamen oder **⋯** → **Umbenennen**. Geben Sie den neuen Namen ein und drücken Sie die Eingabetaste zum Speichern oder Esc, um den bisherigen Namen zu behalten. Der Name darf nicht leer sein.
- **Matrix löschen**: Wählen Sie **⋯** → **Matrix löschen…**. Die Bestätigung nennt, wie viele Zellergebnisse gelöscht werden; laufende Ausführungen werden beendet, und bereits verbrauchte Credits werden nicht erstattet. Die Dateien selbst bleiben unverändert.

Mitglieder des Space können Dateien hinzufügen, die Matrix umbenennen und Dateien ohne bearbeitete oder verifizierte Zellen entfernen. Um Dateien mit bearbeiteten oder verifizierten Zellen zu entfernen oder die Matrix zu löschen, ist die Person nötig, die die Matrix erstellt hat, oder eine Space- bzw. Team-Administration. Sie können diese Änderungen und Verifizierungen auch zuerst in den Zellen rückgängig machen und die Dateien dann entfernen.

### Matrizen, die nur Sie sehen

Der Schritt, in dem Sie eine neue Matrix mit **Erstellen** anlegen, fragt **Wer sie sehen kann**:

- **Space-Mitglieder** (Standard): wie bisher sehen Mitglieder des aktuellen Space die Matrix in der Liste und auf der Startseite und können sie öffnen; jede Zeile richtet sich weiter nach ihrem eigenen Zugriff auf die Datei.
- **Nur ich**: nur Sie können die Matrix sehen und nutzen, auch keine Space- oder Team-Administration. Ihre persönlichen Dateien stehen zusätzlich zur Auswahl, und die Liste und der Kopf der Matrixseite zeigen **Nur ich**.

Wählen Sie Dateien aus, unter denen persönliche Dateien sind (zum Beispiel in Ihrer eigenen Wissensdatenbank), und dann **Als Matrix öffnen**, ist **Wer sie sehen kann** auf **Nur ich** voreingestellt, mit dem Grund: Persönliche Dateien gehören nur in Matrizen, die nur Sie sehen. Wählen Sie **Space-Mitglieder**, erscheint ein Hinweis; so angelegt schlägt das Erstellen fehl, und die Meldung bittet Sie, wieder **Nur ich** zu wählen oder diese Dateien zuerst in den aktuellen Space zu verschieben.

Bei einer bestehenden Matrix wählt die Person, die sie erstellt hat, am Computer **⋯** → **Nur für mich sichtbar machen** oder **Für Space-Mitglieder sichtbar machen** und bestätigt.

- Wenn Sie die Matrix nur für sich sichtbar machen, nennt die Bestätigung die Mitglieder, die Zellen bearbeitet, geprüft oder die Matrix ausgeführt haben: ihre Änderungen und Prüfungen bleiben erhalten, aber sie können die Matrix nicht mehr öffnen. Solange Ausführungen anderer Mitglieder laufen, lässt sich das nicht ändern; warten Sie, bis sie beendet sind. Hat eine Spalte einen Zweck für die Quellennavigation, stellen Sie ihn zuerst auf „Keiner“.
- Um die Matrix für Space-Mitglieder sichtbar zu machen, darf sie keine persönlichen Dateien enthalten. Die Meldung nennt diese Dateien; entfernen Sie sie aus der Matrix und versuchen Sie es erneut.
- Matrizen, die nur Sie sehen, können keinen Zweck für die Quellennavigation haben, und beim Speichern als Vorlage dürfen keine persönlichen Dateien enthalten sein; die Meldung nennt die Dateien, die Sie zuerst entfernen. Ihre Ausführungen zählen zur Grenze gleichzeitiger Ausführungen im Space.
- Wenn Sie Ihr Konto löschen, werden Ihre Matrizen, die nur Sie sehen, mit ihren Zellen, Ausführungen und ihrem Verlauf gelöscht; Matrizen für Space-Mitglieder bleiben erhalten.
- Schaltet die Administration die Funktion später wieder ab, bleiben bestehende Matrizen, die nur Sie sehen, weiterhin nur für Sie sichtbar und behalten ihre persönlichen Dateien; neue lassen sich aber nicht mehr anlegen, und wer eine Matrix sehen kann, lässt sich nicht mehr ändern.

### Ausführen und erneut ausführen

**Ausführen** verarbeitet alle unfertigen Zellen, also Zellen, die noch nicht ausgeführt wurden oder fehlgeschlagen sind; vorhandene Ergebnisse werden nicht erneut ausgeführt. Wählen Sie **▾** neben **Ausführen**, um den Umfang zu wählen; die ersten drei Einträge zeigen, wie viele Zellen sie umfassen:

- **Nur unfertige ausführen**: wie **Ausführen**.
- **Nur veraltete erneut ausführen**: Zellen, deren Ergebnis veraltet ist, weil die Frage der Spalte geändert wurde oder die Datei eine neue Version hat.
- **Nur fehlgeschlagene erneut ausführen**: nur die fehlgeschlagenen Zellen.
- **Zuerst mit 3 Dateien testen…**: nur die ersten 3 Dateien, die noch unfertige Zellen haben. Prüfen Sie die Ergebnisse und passen Sie die Fragen bei Bedarf an, bevor Sie die übrigen Dateien ausführen. Die Aufgabenübersicht kennzeichnet diese Ausführung als Test. Haben höchstens 3 Dateien unfertige Zellen, würde ein Test dasselbe tun wie **Nur unfertige ausführen**; der Eintrag ist dann nicht verfügbar und nennt den Grund. Das gilt auch, solange Zellen laufen oder wenn alle Zellen fertig sind.
- **Alle erneut ausführen…**: extrahiert alle Zellen neu, behält aber verifizierte und manuell bearbeitete Zellen; das Menü nennt, wie viele es behält. Um eine verifizierte Zelle erneut auszuführen, heben Sie zuerst die Verifizierung auf, oder öffnen Sie die Zelle und wählen Sie **Zelle erneut ausführen**.

**Diese Spalte ausführen** und **Ganze Spalte erneut ausführen…** im Menü eines Spaltenkopfs funktionieren für diese Spalte genauso.

Vor dem Start zeigt die Bestätigung:

- Wie viele Zellen jede Spalte ausführt und ihre geschätzten Credits. Das Lesen der Dokumente teilen sich die Spalten; es steht in einer eigenen Zeile. Eine gegengeprüfte Spalte liest jede Datei ein weiteres Mal und ist daher oft der größte Kostenanteil; die Bestätigung weist darauf hin.
- Die Summe, Ihr Guthaben, die geschätzte Dauer (Sie können die Seite während der Ausführung verlassen) und den Anteil der längsten Datei an der Schätzung.
- **Zuerst mit N Dateien testen**: Wenn aktiviert, werden nur die ersten Dateien ausgeführt, und die angezeigten Kosten sind die des Tests.

In einer geöffneten Zelle zeigen **Zelle erneut ausführen** und **Zelle erneut versuchen**, wie viele Credits sie etwa verbrauchen. Eine einzelne Zelle wird ohne Bestätigung sofort neu ausgeführt und ersetzt einen manuell bearbeiteten oder verifizierten Wert.

Zellen, die wegen einer Zeitüberschreitung, eines vorübergehenden Fehlers des Modelldienstes oder einer Unterbrechung fehlschlagen, werden vor dem Ende der Ausführung einmal automatisch wiederholt, nach einer Wartezeit von einer halben bis einer Minute. Fehlgeschlagene Versuche verbrauchen keine Credits; eine erfolgreiche Wiederholung wird wie üblich berechnet. Schlagen die meisten Aufrufe fehl, was auf einen vorübergehenden Ausfall des Modelldienstes hindeutet, wird nichts automatisch wiederholt, und die Aufgabenübersicht nennt den Grund; versuchen Sie es später mit **Nur fehlgeschlagene erneut ausführen**. Zellen, deren Modellausgabe nicht gelesen werden konnte, haben bereits Credits verbraucht und werden nicht automatisch wiederholt; führen Sie sie selbst erneut aus.

### Ergebnisse prüfen

Die Werkzeugleiste über der Tabelle hilft Ihnen, die Antworten der KI Zelle für Zelle zu prüfen:

- **Verifiziert x / y** rechts in der Werkzeugleiste zeigt, wie viele der Zellen, die Sie sehen können, verifiziert sind.
- **In der Tabelle suchen** findet Zeilen nach Dateiname oder Antwort.
- **Status** zeigt nur Zeilen mit Zellen, die nicht verifiziert, bearbeitet, mit geringer Konfidenz, mit abweichender Gegenprüfung, fehlgeschlagen oder veraltet sind. Geringe Konfidenz bedeutet eine Konfidenz unter 70 % oder eine Antwort, deren zitierter Quelltext in der Datei nicht gefunden wird; eine abweichende Gegenprüfung bedeutet, dass die beiden Extraktionen einer gegengeprüften Spalte verschieden sind.
- **Filter hinzufügen** filtert nach den Werten einer Spalte. Text- und Optionsspalten bieten „ist“ und „enthält“; Zahlenspalten bieten „ist“, „größer als“ und „kleiner als“, Datumsspalten „ist“, „nach“ und „vor“; jede Spalte bietet „ist leer“. Wählen Sie einen Filter, um ihn zu ändern oder zu entfernen.
- **Sortieren** ordnet die Zeilen nach Dateiname oder nach einer beliebigen Spalte; Zeilen ohne Wert stehen am Ende.
- Suche, Filter und Sortierung werden in die Seitenadresse geschrieben. Zurückgehen oder Neuladen behält sie bei, und wer den Link öffnet, sieht dieselbe Ansicht. Wählen Sie **Filter löschen** oder drücken Sie Esc, um wieder alle Zeilen zu sehen. Zeilen von Dateien, die Sie nicht sehen dürfen, werden beim Filtern ausgeblendet.

**Ganze Spalte als verifiziert markieren…** im Menü eines Spaltenkopfs markiert alle fertigen, aktuellen Zellen dieser Spalte auf einmal als verifiziert, auch manuell bearbeitete; unfertige, fehlgeschlagene und veraltete Zellen werden nicht markiert. Die Bestätigung nennt, wie viele Zellen markiert werden; durch Filter ausgeblendete Zeilen gehören dazu. Danach nennt die Meldung, welche Zellen nicht markiert wurden und warum.

Wenn Sie eine Zelle öffnen, zeigt die Seitenleiste oben die vollständige Frage der Spalte. Darunter listet **Verlauf** die letzten 50 Einträge: wer den Wert wann bearbeitet, als Text übernommen, verifiziert oder die Verifizierung aufgehoben hat, und wann die KI ihn extrahiert, neu ausgeführt oder automatisch wiederholt hat. Der Verlauf hält fest, was getan wurde, nicht die früheren Werte der Zelle; Änderungen, bevor es diese Funktion gab, haben keinen Verlauf. Wenn Sie eine Datei aus der Matrix entfernen, wird auch der Verlauf ihrer Zellen entfernt.

Eine Spalte als verifiziert zu markieren erfordert ein Mitglied des Space; Lesende können Fortschritt, Filter, Sortierung und Verlauf sehen. Auf dem Telefon wird nur der Fortschritt angezeigt.

Spaltenköpfe zeigen den vollständigen Spaltennamen in zwei Zeilen. Zeigen Sie auf einen Spaltenkopf, wählen Sie ihn aus oder fokussieren Sie ihn mit der Tastatur, um die vollständige Frage zu lesen.

Eine häufig verwendete Gruppe von Fragespalten können Sie oben in der Matrix mit **Als Vorlage speichern** sichern. Unter „Vorlagen“ können Sie dann **Als Matrix verwenden** wählen, um alle Spalten auf einmal hinzuzufügen. Eigene Vorlagen lassen sich mit **In Team-Bibliothek veröffentlichen** für das Team freigeben. Mitglieder anderer Bereiche können sie mit **In meinen Bereich kopieren** übernehmen. Veröffentlicht werden nur die Fragespalten; Dateien und Antworten verlassen Ihren Bereich nicht.

### Nach Excel exportieren

Wählen Sie oben in der Matrix **Nach Excel exportieren**, um sie als Excel-Arbeitsmappe mit dem Namen der Matrix herunterzuladen; Blattnamen und Überschriften erscheinen in Ihrer Oberflächensprache. **Antworten** enthält eine Zeile pro Datei und eine Spalte pro Frage; Zahlen, Datumsangaben und Ja/Nein-Antworten sind echte Zellwerte, die Sie sortieren, filtern und summieren können, verifizierte Antworten sind grün und manuell bearbeitete, noch nicht verifizierte gelb. **Quellen** enthält eine Zeile pro Zelle mit Datei, Spalte und Frage, Antwort, Status, Konfidenz der KI, Seite oder Absatz (falls bekannt) und zitiertem Quelltext. **Info** nennt den Namen der Matrix, wann und von wem sie exportiert wurde, wie viele Zellen ausgeblendet sind und was jeder Status bedeutet. Die Datei enthält nur, was Sie in der Matrix sehen können: Dateien, die Sie nicht sehen dürfen, erscheinen als „(Kein Zugriff)“ ohne Werte. Text wird immer als Text gespeichert, sodass Inhalte, die wie eine Formel aussehen, nicht ausgeführt werden; Inhalte über 32.000 Zeichen werden gekürzt und mit „(gekürzt)“ markiert. Alle Space-Rollen, auch Lesende, können exportieren; das geht am Computer, auf dem Telefon wird die Schaltfläche nicht angezeigt. Die Datei zeigt die Matrix zum Zeitpunkt des Exports und wird danach nicht aktualisiert.

## Felder aus Dateien in Tabellen extrahieren

Bei mehreren ähnlichen Dateien, etwa monatlichen Gewinn- und Verlustrechnungen oder Verträgen, können Sie eine **Extraktionstabelle** mit den auszulesenden Feldern erstellen, zum Beispiel Umsatz und Nettogewinn. Jede zur Tabelle hinzugefügte Datei wird mit diesen Feldern als Zeile extrahiert. Sie können die Ergebnisse in der Wissensdatenbank ansehen und direkt im Chat abfragen.

1. Wählen Sie in der Wissensdatenbank **Vorlagen**, dann **Neue Vorlage** und **Extraktionstabelle (bei Upload extrahieren)**. Beschreiben Sie die Felder in einem Satz, prüfen Sie sie und speichern Sie.
2. Wählen Sie in den Dateidetails oder im Menü „Weitere Optionen“ der Liste **In Tabelle extrahieren** und beantworten Sie die Frage „In welche Tabelle soll diese Datei extrahiert werden?“. Sie können auch mehrere Dateien auswählen und gemeinsam extrahieren. Beim Upload einer Excel-Datei können Sie die Tabelle direkt unter **Extraktionstabelle** auswählen.
3. Öffnen Sie nach Abschluss der Extraktion **Extraktionsergebnisse**. Jede Zelle verweist zurück auf den Quelltext; die Fundstelle wird wie in einer Dokumentmatrix angegeben.
4. Um eine Datei nicht weiter zu extrahieren, wählen Sie unter **In Tabelle extrahieren** die Option **Nicht extrahieren**. Die Datei bleibt für die Volltextsuche verfügbar.

Sie sehen nur Extraktionsergebnisse von Dateien, die Sie lesen dürfen; Ergebnisse aus persönlichen Dateien anderer Mitglieder erscheinen weder in der Wissensdatenbank noch im Chat.

Die Extraktion wird innerhalb eines Tageskontingents in eine Warteschlange gestellt. Bei vielen Dateien kann die Verarbeitung dauern. Die Ansicht **Vorlagen** enthält zwei Arten von Einträgen: Vorlagen sind wiederverwendbare Gruppen von Fragespalten für eine Matrix (speichern Sie eine Matrix als Vorlage und wenden Sie sie auf eine neue Matrix an); Extraktionstabellen sind Gruppen von Feldern, die beim Upload automatisch extrahiert werden, mit Ergebnissen unter **Extraktionsergebnisse**. Wenn Wissensdatenbanken aktiviert sind, stehen Extraktionstabellen und ihre Ergebnisse beide unter **Extraktionstabellen**, wo **Neue Extraktionstabelle** eine neue anlegt, und **Vorlagen** enthält nur noch Matrixvorlagen.

## Quellen in Antworten ansehen

Wenn eine Chatantwort Inhalte aus der Wissensdatenbank verwendet, steht neben dem betreffenden Satz eine Quellenmarkierung mit einem kleinen Dokumentsymbol. Ihre Nummer setzt die gemeinsame Zählung der Datenquellen fort.

- Wählen Sie die Markierung, um unter dem Satz eine Quellenkarte mit Dateiname, Position (Seite, Abschnitt oder Absatz) und Textstelle zu öffnen. Der für die Antwort relevante Teil ist hervorgehoben. Wählen Sie die Markierung oder erneut **×**, um die Karte zu schließen. Bei einer Markierung in einer Tabelle erscheint die Karte unter der Tabelle. Quellenkarten lassen sich öffnen, sobald die Antwort abgeschlossen ist.
- Wählen Sie **In Wissensdatenbank öffnen**, um die Dateidetails mit der zitierten Textstelle zuerst zu öffnen. Wurde die Datei gelöscht oder fehlt Ihnen der Zugriff auf ihren Bereich, weist die Wissensdatenbank darauf hin, dass die Datei nicht geöffnet werden konnte.
- Wurde die Datei erneut verarbeitet und die zitierte Textstelle existiert nicht mehr, meldet die Karte, dass die Quelle aktualisiert wurde. Öffnen Sie die Wissensdatenbank, um den aktuellen Inhalt zu sehen.
- Haben Sie keinen Zugriff auf die Datei, ist die Markierung abgeblendet und weist nur auf eine eingeschränkte Quelle hin, ohne Dateiname oder Inhalt anzuzeigen. Bei einer gelöschten Datei wird angegeben, dass die Quelle nicht mehr verfügbar ist.

## Dateien löschen

Das Löschen über das Menü **⋯** des Dateilesers wird sofort wirksam und kann nicht rückgängig gemacht werden. Wenn Sie mehrere Dateien aus der Liste löschen, können Sie dies innerhalb von fünf Sekunden rückgängig machen. Gelöschtes Material wird nicht mehr in Chats durchsucht.

## Probleme beim Hochladen

Im Upload-Dialog steht, warum eine Datei nicht hochgeladen wurde. Der Dialog bleibt geöffnet und behält den ausgewählten Bereich bei.

- **„Kann nicht zur Wissensdatenbank hinzugefügt werden“**: Das Dateiformat wird nicht unterstützt. Der Dialog listet die unterstützten Formate auf. Sie können die Datei als PDF exportieren und erneut hochladen.
- **„Upload wurde während der Übertragung abgebrochen“**: Die Verbindung wurde während der Übertragung unterbrochen, meist weil das Netzwerkgateway Ihres Unternehmens die Upload-Größe begrenzt. Wenn kleine Dateien funktionieren, große aber wiederholt fehlschlagen, bitten Sie die für die Bereitstellung zuständige Administration, das Limit zu erhöhen. Trat der Fehler nur einmal auf, wählen Sie **Erneut versuchen**, um dieselbe Datei noch einmal hochzuladen.
- **„Netzwerkverbindung fehlgeschlagen“**: Der Upload scheiterte, bevor Daten übertragen wurden. Prüfen Sie Ihre Netzwerkverbindung und wählen Sie **Erneut versuchen**.

Mit **Upload abbrechen** können Sie eine laufende Übertragung stoppen. Nach dem Aktualisieren oder Wiedergeben des Chats wird derselbe Status der Quellenänderung angezeigt.
