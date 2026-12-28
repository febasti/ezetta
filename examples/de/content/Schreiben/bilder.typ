= Abbildungen, Tabellen und Formeln <sec-bilder>

Bilder, Tabellen und Formeln bekommen eine Nummer, und im Text verweist du mit einem Querverweis auf sie, der sich mitnummeriert, wenn sich etwas verschiebt. Abbildung, Tabelle und Formel stehen im Menü „Einfügen“ und in der Leiste. Wie du ein Bild einfügst, bleibt dir überlassen: durch einen Dialog, mit Einfügen aus der Zwischenablage oder indem du eine Datei in den Text ziehst; Ezetta legt sie im Ordner `assets` ab.

#figure(
  image("assets/ezetta.png", width: 30%),
  caption: [Das Zeichen von Ezetta],
) <fig-logo> /* #layout: margin */

@fig-logo zeigt das Zeichen des Programms, ein Bild im PNG-Format. Ein Klick auf ein Bild zeigt seine Werkzeuge: Dort stellst du die Breite ein oder ersetzt das Bild durch ein anderes. Die Beschriftung schreibst du direkt unter das Bild. Ohne Beschriftung hat ein Bild keine Nummer, und kein Querverweis kann auf es zeigen. Ein kleines Bild kann auch mitten in einer Zeile stehen, so wie hier #box(image("assets/ezetta.png", height: 1em)), über „Bild im Text …“ im Menü „Bild“ der Leiste.

Wo ein Bild auf der Seite steht, sagt seine *Platzierung*, ebenfalls in den Werkzeugen des Bildes: so breit wie der Text, über Text und Rand, so breit wie die Seite, im Rand, auf einer eigenen Seite oder über eine ganze Seite. Was das im PDF heißt, bestimmt die Vorlage; hat sie keine Spalte für Randnotizen, steht ein Bild für den Rand an seinem gewohnten Platz. Im Editor nennt ein kleines Wort in der Ecke des Bildes die Platzierung, wie hier „Rand“ beim Zeichen. Ein Bild über eine ganze Seite zeigt der Editor im Format der Seite: Ziehe es, um den Ausschnitt zu wählen, der stehen bleibt. Tabellen und Listings kennen zwei Platzierungen, über Text und Rand und auf einer eigenen Seite: in der Leiste der Tabelle und in der Ecke des Codeblocks.

Bilder stehen auch *nebeneinander*, in einem Bildraster: Wähle „Bildraster“ im Menü „Bild“ der Leiste und daneben, wie bei einer Tabelle, die Zeilen und Spalten. Jeder Rahmen des Rasters hat eine Schaltfläche, die sein Bild auswählt. Ein Bild, das schon im Text steht, bekommt über „Bild daneben setzen“ in seinen Werkzeugen ein zweites zur Seite. Jedes Bild hat seine Beschriftung und seine Nummer. Schreibst du darunter eine gemeinsame Beschriftung, werden sie zu einer einzigen Abbildung, und ihre Teile tragen Buchstaben, wie in @fig-dialoge; ein Querverweis auf einen Teil nennt beides, etwa @fig-teilb. In jeder Zeile sind die Bilder gleich hoch, jedes so breit, wie seine Form es verlangt; die Werkzeuge des Rasters stellen das auf gleich breite Spalten um, und das angeklickte Bild hat in seiner Ecke eine Schaltfläche, die ein anderes an seine Stelle setzt. Eine Beschriftung, die unter ihrem Bild keinen Platz hat, ist dort gekürzt; ein Klick zeigt sie ganz. Auch Bilder nebeneinander haben eine Platzierung; den Abstand zwischen ihnen bestimmt die Vorlage.

#figure(caption: [Zwei Fenster von Ezetta])[#grid(
  columns: (auto, auto),
  [#figure(image("assets/versionen.png"), caption: [Die Versionen]) <fig-teila>],
  [#figure(image("assets/einstellungen.png"), caption: [Die Einstellungen]) <fig-teilb>],
)] <fig-dialoge>

Ein Klick auf einen Querverweis öffnet ihn unter seiner Zeile, mit dem Inhaltsverzeichnis deines Buches und der Stelle, an der du schreibst; die Reiter darüber zeigen nur Abbildungen, Tabellen oder eine andere Art, und Worte suchen in Überschriften und Beschriftungen. Ein Klick auf „Querverweis“ in der Leiste fügt einen neuen ein. Der Verweis zeigt schon im Editor, was das PDF drucken wird, etwa „Abbildung 1“, und zählt mit, wenn sich etwas verschiebt. Die Bilder des Fensters in diesem Projekt sind Bildschirmfotos, und @tbl-bilder zählt sie auf.

== Tabellen <sec-tabellen>

Tabellen schreibst du direkt in die Zellen; Zeilen und Spalten fügst du über die Leiste hinzu, und Zellen aus einem Tabellenprogramm lassen sich einfügen. Eine Spalte ist so breit wie ihr Inhalt. Mit „Spalte dehnen“ im Menü „Spalte“ nimmt sie den Platz, den die anderen lassen, und die Tabelle ist so breit wie der Text, wie hier die erste Spalte. Eine neue Tabelle wählst du in ihrer Größe aus einem kleinen Raster in der Leiste. In einer Zelle schreibst du wie im Text: Belege, Querverweise, Fußnoten, Formeln, Zitate und Code fügst du über die Leiste ein, und sie sehen aus und verhalten sich wie dort. Die Prüfung liest die Zellen mit.

#figure(
  table(
    columns: (1fr, auto, auto),
    align: (left, left, right),
    table.header[Abbildung][Format][Breite],
    [Das Zeichen, quadratisch mit $b = h$ (@fig-logo)], [PNG], [30 %],
    [Das Fenster (@fig-fenster)], [PNG], [100 %],
    [Die Einstellungen (@fig-einstellungen)], [PNG], [60 %],
    [Export und Vorlagen (@fig-export)], [PNG], [100 %],
    [Versionen (@fig-versionen)], [PNG], [75 %],
  ),
  caption: [Die Abbildungen dieses Projekts],
) <tbl-bilder>

Zellen lassen sich verbinden: Wähle mehrere aus, indem du über sie ziehst oder mit gedrückter Umschalttaste klickst, und klicke in der Leiste auf „Verbinden“. Eine Zeile oberhalb der Kopfzeile wird eine zweite Kopfzeile. Eine Zwischenüberschrift, im Menü „Zeile“, benennt die Zeilen, die auf sie folgen, und „Fußzeile“ macht die letzte Zeile zum Abschluss der Tabelle, etwa für eine Summe, wie in @tbl-werte. Welche Linien dazu gehören, bestimmt die Vorlage. Eine Tabelle, die länger ist als eine Seite, läuft im PDF über die Seiten weiter, mit ihrer Kopfzeile oben und ihrer Fußzeile unten auf jeder.

#figure(
  table(
    columns: 5,
    align: (left, right, right, right, right),
    table.header(
      table.cell(rowspan: 2)[Durchgang], table.cell(colspan: 2)[Vorher], table.cell(colspan: 2)[Nachher],
      [M], [SD], [M], [SD],
    ),
    table.header(level: 2, table.cell(colspan: 5)[Übung]),
    [1], [3,1], [0,8], [4,2], [0,7],
    [2], [2,9], [0,9], [3,8], [0,6],
    table.header(level: 2, table.cell(colspan: 5)[Kontrolle]),
    [1], [3,0], [0,7], [3,1], [0,8],
    [2], [3,2], [0,8], [3,2], [0,9],
    table.footer[Gesamt][3,1][0,8][3,6][0,8],
  ),
  caption: [Mittelwerte und Standardabweichungen vor und nach der Übung, je zwei Durchgänge],
) <tbl-werte>

== Formeln <sec-formeln>

Formeln schreibst du in der Schreibweise von Typst. Ein Klick darauf öffnet das Feld mit dem Quelltext und einer Vorschau. Im Text steht etwa $n = 35$, und eine abgesetzte Formel bekommt eine Nummer:

$ overline(x) = 1/n sum_(i=1)^n x_i $ <eq-mittel>

Aus @eq-mittel folgt, wie der Mittelwert aus den Einzelwerten entsteht.

== Code <sec-code>

Programmcode steht in einer Schrift mit festen Zeichenbreiten: im Text, wie `mean(xs)`, über „Code“ in der Leiste, und als Codeblock auf eigenen Zeilen. Im Block ist nichts Auszeichnung; Enter beginnt eine neue Zeile, Tab rückt ein, und Enter auf einer leeren letzten Zeile führt wieder in den Text. Die Zeilen des Codes sind nummeriert. Steht der Cursor im Block, zeigt seine obere Ecke die Sprache: Ein Klick darauf öffnet die Liste der Sprachen, und der Code wird nach der gewählten gefärbt, hier wie im PDF. Mit einer Beschriftung, im Feld unter dem Block geschrieben, wird der Block zu einem nummerierten Listing, auf das ein Querverweis zeigen kann:

#figure(caption: [Der Mittelwert einer Liste])[
```python
def mean(xs):
    return sum(xs) / len(xs)
```
] <lst-mittel>

@lst-mittel rechnet, was @eq-mittel beschreibt.
