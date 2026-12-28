= Als PDF exportieren <sec-export>

Das fertige Dokument entsteht im Export: Projektmenü, „Als PDF exportieren …“ (Umschalt+Cmd+E). Der Dialog hat zwei Hälften, und beide zeigen rechts die Seiten, die sich beim Ändern aktualisieren: „Dokument“ hat alles, was dieser Export braucht, „Gestaltung“ die Elemente der Vorlage mit ihren Werten. Eine Vorlage bestimmt alles, was zum Aussehen gehört: Papier, Ränder, Schriften, Überschriften, Zitate, Tabellen, Kopf- und Fußzeilen.

#figure(
  image("assets/export.png", width: 100%),
  caption: [Export und Vorlagen: links das Dokument mit seiner Vorlage und dem, was noch offen ist, rechts die Seiten],
) <fig-export>

Die Vorschau setzt die Seiten so, wie sie im PDF stehen werden (@fig-export). Du vergrößerst sie mit der Leiste über den Seiten, mit Cmd und Plus oder Minus (Strg sonst) oder mit zwei Fingern auf dem Trackpad. Ihre Seitenleiste zeigt die Seiten klein oder die Überschriften, und ein Klick springt dorthin. Ein Dokument mit Doppelseiten liegt da wie ein aufgeschlagenes Buch; der Knopf mit dem Buch zeigt die Seiten einzeln.

Sechsundzwanzig Vorlagen sind dabei. Einige sind für wissenschaftliche Texte gemacht, etwa Monographie, Zeitschrift, Manuskript und Technischer Bericht. Andere folgen Typografen, etwa Bodoni, Tschichold und Tufte, und wieder andere sind für anderes gedacht, etwa Roman, Sachbuch, Handbuch und Gazette. Ihre Schriften bringt das Programm mit. „Andere Vorlage“ zeigt alle auf einmal: Wähle eine, schau dir deine Seiten an und wechsle. Unter „Gestaltung“ siehst du, wie eine Vorlage gemacht ist. Aus einer Vorlage kannst du eine eigene Kopie machen und Element für Element ändern, vom Fließtext bis zur Seitenzahl. Klicke auf der Seite an, was du ändern willst, oder wähle es in der Liste. Die Abstände werden neben dem Papier gemessen, und du kannst an ihnen ziehen. Überschriften können über oder neben dem Text stehen, wie in der Vorlage „Sachbuch“. Was dein Text nicht hat, zeigt die „Musterseite“. Neben dem Namen eines Elements führen zwei Pfeile von Stelle zu Stelle. Für die Schrift nimmst du eine der mitgebrachten oder jede, die auf dem Rechner installiert ist; was ihr fehlt, etwa ein fetter Schnitt oder Kapitälchen, ist grau und wird dir gesagt. Eine eigene Vorlage speicherst du mit „Als Datei speichern …“ und gibst sie weiter; „Aus Datei laden …“ nimmt sie auf einem anderen Rechner auf.

Manches stellt das Dokument selbst ein, auch mit einer mitgelieferten Vorlage: das Papier (A4, A5, Letter oder eine eigene Größe, hoch oder quer) und ob die Seiten einseitig oder als Doppelseiten gesetzt werden (der Text beginnt dann auf einer rechten Seite, und davor bleibt, wenn nötig, eine leer), die Bindekorrektur, den Zeilenabstand, die Silbentrennung, den Zitierstil und welche Teile gedruckt werden, etwa das Inhaltsverzeichnis. Das alles steht unter „Dokument“, und jedes davon auch auf der Seite des Elements, um das es geht, unter „Für dieses Dokument“. Alle Vorlagen sind für A4 gezeichnet. Ihre Ränder sind Anteile der Seite, deshalb bleibt der Text auch auf einem anderen Papier an seinem Platz.

Die Schrift bleibt dabei so groß, wie die Vorlage sie setzt: Auf einem größeren Papier werden die Zeilen länger, auf einem kleineren kürzer.

Neben den mitgelieferten Vorlagen nimmt Ezetta auch Typst-Vorlagen, die nicht für das Programm gemacht sind, etwa von Typst Universe, von deiner Hochschule oder von einer Zeitschrift. Du fügst sie bei den Vorlagen hinzu, mit „Von Typst Universe …“ oder „Aus Ordner …“. Eine solche Vorlage hat keine Elemente zum Einstellen. Du richtest sie in ihrer Hauptdatei ein, die Titel, Autoren und deinen Text an die Vorlage übergibt, und siehst daneben die Seiten. Mit ihr lässt sich das Projekt auch als Typst-Ordner speichern, der ohne Ezetta auskommt. Was eine Typst-Vorlage braucht, lädt Typst aus dem Internet.

== Titelseite und Titelei <sec-titelseite>

Die Titelseite druckt, was in der Titelei steht: Titel, Untertitel, Autoren mit ihrer Einrichtung, Datum und Version. Die Widmung, das Abstract und das Vorwort stehen vor dem Inhaltsverzeichnis. Fehlt ein Autor, sagt dir der Export es vorher. Für die Titelseite allein kannst du in der Titelei noch ein paar Zeilen über dem Titel und am Fuß der Seite eintragen, etwa die Universität und die Art der Arbeit, und ein Bild wählen. Ohne Titelseite stehen Titel, Autoren und Abstract über dem Text. Wie die Titelseite aussieht, sagt die Vorlage. Zum Anfangen hat sie unter „Aufbau“ zehn fertige Anordnungen, etwa mit einem Rahmen, mit einer Farbfläche auf der rechten Hälfte oder mit allem unten links. Ein Klick setzt eine davon, und du änderst sie weiter wie jeden anderen Wert.

== Was noch offen ist <sec-offene>

Vor dem Speichern nennt der Dialog, was noch offen ist: Kommentare, fehlende und zu prüfende Belege, Verweise ins Leere und Bilder, die noch fehlen. Jede Zeile führt zur Stelle. So kommt nichts davon unbemerkt in eine Abgabe.

== Nur einige Blätter <sec-auswahl>

Manchmal soll nur ein Teil hinaus, etwa ein Kapitel für die Betreuung. Wähle die Blätter in der Seitenleiste aus, mit Cmd oder Umschalt mehrere, und dann im Menü der rechten Maustaste „Auswahl exportieren“, als PDF oder als Word-Datei zum Kommentieren. Der Export druckt nur diese Blätter, mit den Nummern des ganzen Dokuments: Kapitel 3 bleibt Kapitel 3, und die Fußnoten zählen weiter (nur in Word beginnen sie bei 1). Ein Verweis auf ein Blatt, das nicht dabei ist, steht als Text da. Titelseite und Verzeichnisse lässt die Auswahl weg, bis du „Titelei und Verzeichnisse“ ankreuzt.

== Word, LaTeX und andere Formate <sec-formate>

Für alles, was kein PDF ist, gibt es einen zweiten Export: Projektmenü, „Als Word, LaTeX, HTML … exportieren“. Er schreibt das Projekt als Word-Datei, als LaTeX, Markdown, HTML oder EPUB. Die Arbeit macht Pandoc, ein freies Programm, das Texte in andere Formate umwandelt. Es kommt mit Ezetta mit, du musst nichts installieren. Ein paar Zeilen oben im Dialog zeigen, was in der Datei stehen wird, und darunter steht, was noch offen ist.

Den umgekehrten Weg geht „Dokument importieren …“ im Projektmenü: Eine Markdown-, LaTeX- oder Word-Datei kommt als neue Gruppe ins Projekt, an ihren Überschriften in Blätter geteilt, bis zu der Ebene, die du wählst. Bilder, Formeln, Fußnoten, Kommentare und Belege kommen mit, und die Bibliografiedatei, die sie nennt, gilt danach auch für das Projekt: Ezetta liest sie dort, wo sie liegt. Was sich nicht übernehmen ließ, wie es war, zählt der Dialog danach mit seiner Stelle auf. Auch das macht Pandoc, und die Datei selbst bleibt, wie sie ist. Braucht das Dokument Dateien außerhalb seines Ordners, fragt Ezetta, bevor es sie liest.

Dieser Export nimmt den Text und seinen Aufbau mit, nicht das Aussehen der Vorlage: Überschriften, Listen, Zitate, Fußnoten, Bilder, Tabellen, Formeln, Verweise und die Belege mit ihrem Literaturverzeichnis. Für das Aussehen kannst du eine eigene Datei angeben, etwa eine Word-Datei mit deinen Formatvorlagen. Die Belege stehen in Word, HTML und EPUB im Zitierstil des Dokuments, so wie im PDF. LaTeX und Markdown sind zum Weiterarbeiten gedacht: Dort bleiben die Belege als Schlüssel stehen, und die Nummern von Überschriften, Abbildungen und Formeln zählt das Format selbst.
