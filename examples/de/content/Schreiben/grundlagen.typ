= Schreiben <sec-schreiben>

Beim Schreiben bleibt der Text, was er ist: Absätze mit Überschriften. Das Gestalten ist auf das Nötige begrenzt, und die Werkzeuge stehen in der Leiste oben. Du kannst _betonen_, *hervorheben* und Formatierungen wie #smallcaps[Kapitälchen], H#sub[2]O oder E = mc#super[2] setzen. Links zeigen sich als Text mit Verweis, zum Beispiel auf #link("https://typst.app")[die Seite von Typst].

Die Eingabetaste beginnt einen neuen Absatz. Eine neue Zeile im selben Absatz, etwa in einer Anschrift oder einem Gedicht, entsteht mit Umschalt und Eingabe, \
so wie hier.

Text, den du aus einer Webseite, einem Textprogramm oder einer PDF-Datei einfügst, wird zu Absätzen: Seine Absätze kommen mit, die Zeilenumbrüche mitten im Satz nicht. Zeichen, die in Typst etwas bedeuten, wie \# oder \@, werden dabei geschützt, damit sie als Text stehen bleiben.

Ein Schrägstrich am Anfang einer Zeile öffnet ein Menü mit allem, was ein Absatz sein kann und was sich einfügen lässt: Überschriften, Listen, Zitate, Fußnoten, Bilder, Tabellen, Formeln und mehr. Weitere Buchstaben grenzen es ein, „/tab“ etwa auf die Tabelle. Dort steht auch der Trenner, der zwei Teile eines Textes voneinander absetzt, wie hier:

#divider()

Wie der Trenner gedruckt wird, als drei Sternchen, als Linie oder nur als Abstand, bestimmt die Vorlage.

== Überschriften und Listen <sec-listen>

Überschriften gliedern den Text und erscheinen in der Gliederung und im Inhaltsverzeichnis des Exports. Wie sie nummeriert sind, bestimmt die Vorlage. Listen gibt es mit Punkten und mit Zahlen:

- Ein Punkt der Liste.
- Ein zweiter Punkt, der länger sein darf und über mehrere Zeilen geht, wenn er es braucht.
  - Eine Ebene tiefer.

+ Der erste Schritt.
+ Der zweite Schritt.

Eine Begriffsliste erklärt Begriffe, jeden mit ein paar Worten. Du beginnst sie im Schrägstrich-Menü oder mit einem Schrägstrich und einem Leerzeichen am Anfang der Zeile; vom Begriff zur Erklärung führt die Tabulatortaste.

/ Blatt: Ein Stück Text in einer eigenen Datei, das du in der Seitenleiste ordnest.
/ Vorlage: Sie bestimmt, wie das Dokument gedruckt wird, von der Schrift bis zum Seitenrand, und lässt den Text selbst unberührt.

== Markierungen und Kommentare <sec-markierungen>

Zwei Hilfen kommen beim Schreiben nie ins fertige Dokument, solange du es nicht willst. Eine ::Markierung:: hebt Text hervor, über den du später nachdenken willst. Ein Kommentar ist eine Notiz an dich selbst, hier direkt hinter diesem Satz./* Dieser Kommentar druckt nicht. Er steht als kleine Marke im Text oder, wenn du es in den Einstellungen wählst, als Karte am Rand. */ Beide stehen auch als Liste in der rechten Seitenleiste, unter „Notizen“: ein Klick führt zur Stelle. Im Export entscheidest du, ob markierter Text als normaler Text erscheint, farbig markiert ist oder wegbleibt, und ob Kommentare als Fußnoten erscheinen, zum Beispiel für ein Exemplar zur Durchsicht.

Texte in Typst-Schreibweise siehst du, wenn du „Quelltext“ unten in der Statusleiste einschaltest: Dann zeigt der Editor überall den reinen Text, zum Beispiel `_betonen_` für betont und `*hervorheben*` für wichtig.
