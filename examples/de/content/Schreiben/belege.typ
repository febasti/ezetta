= Belege und Bibliografie <sec-belege>

Belege verweisen auf Werke aus deiner Bibliografiedatei, hier `library.json` im Projekt. Die Datei pflegst du außerhalb von Ezetta, zum Beispiel mit einem Literaturprogramm; Ezetta liest sie und merkt, wenn sie sich ändert. Eine Bibliografiedatei ist eine CSL-JSON-Datei, wie Zotero sie schreibt, oder eine BibTeX-Datei. Welche Dateien gelten, legst du in den Einstellungen unter „Bibliografie“ fest: Dort kannst du weitere hinzufügen und siehst, was jede enthält.

Einen Beleg setzt du mit der Taste „Beleg“ in der Leiste oder indem du \@ tippst und das Werk suchst. Im Text erscheint er als kleine Marke, die anzeigt, wie er gedruckt wird: Kant beschreibt die Aufklärung als Ausgang aus der „selbstverschuldeten Unmündigkeit“ @kant1784[S. 481]. Die Seitenzahl gehört zum Beleg und ist im Editor ein Feld, kein Text.

== Formen eines Belegs <sec-formen>

Ein Beleg hat fünf Formen. Er steht in Klammern, wie bei Kuhn und Eco @kuhn1962 @eco1977, oder als Teil des Satzes: #cite(<kuhn1962>, form: "prose") beschreibt Revolutionen in der Wissenschaft. Nur das Jahr (#cite(<eco1977>, form: "year")) oder nur den Autor (#cite(<eco1977>, form: "author")) kannst du ebenso drucken lassen. Die fünfte Form druckt nichts, führt das Werk aber im Literaturverzeichnis auf. Mehrere Belege hintereinander werden zu einer Gruppe, die ein Beleg-Fenster bearbeitet.

Im Feld des Beleg-Fensters schreibst du den Beleg so, wie er gelesen wird: Worte davor und danach als Text, die Werke als Marken, und in jeder Marke die Stelle. Die Worte stehen dann mit in der Klammer #[vgl. @kuhn1962[Kap. 2]; anders @eco1977]. Eine Stelle muss keine Seite sein: Das Wort vor der Zahl wählst du aus einer Liste, etwa Kapitel, Vers oder Zeile, und der Zitierstil setzt es. Den Stil wählst du unter „Dokument“, auch aus einer eigenen CSL-Datei.

== Stellen <sec-stellen>

Manche Werke belegt man nicht mit Autor und Jahr, sondern mit einer festen Kurzform und der Stelle: Herodot will von kleinen und großen Städten gleichermaßen erzählen @herodot[1,5], und nach Aristoteles strebt jede Kunst und jede Untersuchung nach einem Gut @aristoteles[1094a]. Eine solche Stelle wird in jedem Zitierstil gleich gedruckt. Dafür hat das Werk in der Bibliografiedatei eine Kurzform, hier „Hdt.“ und „Arist. EN“; in Zotero trägst du sie im Feld „Extra“ ein, als Zeile `Citation Label: Hdt.`. Bei einem klassischen Text kommt eine zweite Zeile dazu, `Type: classic`: Zotero hat für ein solches Werk keinen eigenen Typ, und mit der Zeile führt der Zitierstil es als klassischen Text und nicht als gewöhnliches Buch. Alles in der Marke ist dann die Stelle, so wie du sie schreibst. Ein Stern in der Kurzform steht für die Stelle: Mit `*` allein wird nur die Stelle gedruckt, wie bei einer Bibelstelle, mit `* (LUT)` folgt die Ausgabe auf die Stelle. Im Literaturverzeichnis steht ein solches Werk, wenn sein Eintrag eine Ausgabe nennt, wie hier die Ethik. Ein Siglenverzeichnis, das jedes so belegte Werk mit seiner Kurzform aufführt, schaltest du in der Vorlage ein; die Werke stehen dann dort und nicht im Literaturverzeichnis.

== Quellen und Literatur <sec-quellen>

Viele Arbeiten trennen im Verzeichnis am Ende die Quellen von der Literatur. Dafür gibst du in den Einstellungen unter „Bibliografie“ jeder Bibliografiedatei ein Verzeichnis: Literatur, Quellen, Ungedruckte Quellen oder Gedruckte Quellen. Hier steht Kants Aufsatz noch einmal in `quellen.json`, die zu den gedruckten Quellen gehört. Im PDF steht er darum unter „Gedruckte Quellen“, obwohl `library.json` ihn auch enthält; seine Angaben kommen weiter aus der oberen Datei. In Zotero legst du für die Quellen eine eigene Sammlung an und exportierst sie mit Better BibTeX in eine eigene Datei, die aktuell bleibt. Ein Zitierstil, der seine Werke nummeriert, druckt ein einziges Verzeichnis, und in der Vorlage kannst du das auch sonst einstellen.

== Offene und zu prüfende Belege <sec-offen>

Zwei Marken helfen, wenn der Beleg noch fehlt oder noch geprüft werden muss. Hier fehlt ein Beleg: Die Zahl der Abschlussarbeiten pro Jahr steigt/*#cite-needed*/. Und hier ist eine Seitenzahl noch nicht gesichert: @knuth1984[S. 97]/*#check: Seitenzahl prüfen*/. Beide sind Absicht; der Export zählt sie vor dem Speichern und sagt dir, was noch offen ist.

Die Karte „Literatur“ in der rechten Seitenleiste listet die Werke, die im Blatt, in der Gruppe oder im Projekt vorkommen, mit der Zahl der Belege. Ein Klick auf ein Werk zeigt, in welchen Blättern und mit welchen Seiten es belegt ist, und eine Seite führt zu ihrer Stelle. „Hier zitieren“ setzt das Werk an den Cursor. Farbige Marken zeigen oben, was noch offen ist, und am Ende der Projektansicht stehen die Werke, die du noch nicht zitiert hast.
