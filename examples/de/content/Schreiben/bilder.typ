= Abbildungen, Tabellen und Formeln <sec-bilder>

Bilder, Tabellen und Formeln bekommen eine Nummer, und im Text verweist du mit einem Querverweis auf sie, der sich mitnummeriert, wenn sich etwas verschiebt. Abbildung, Tabelle und Formel stehen im Menü „Einfügen“ und in der Leiste. Wie du ein Bild einfügst, bleibt dir überlassen: durch einen Dialog, mit Einfügen aus der Zwischenablage oder indem du eine Datei in den Text ziehst; Ezetta legt sie im Ordner `assets` ab.

#figure(
  image("assets/stichprobe.svg", width: 60%),
  caption: [Verteilung der Teilnehmenden],
) <fig-stichprobe>

@fig-stichprobe zeigt, wie sich die Teilnehmenden auf vier Gruppen verteilen. Die genauen Zahlen stehen in @tbl-gruppen. Ein Klick auf einen Querverweis öffnet die Liste aller Ziele im Projekt, ein Klick auf „Querverweis“ in der Leiste fügt einen neuen ein.

== Tabellen <sec-tabellen>

Tabellen schreibst du direkt in die Zellen; Zeilen und Spalten fügst du über die Leiste hinzu, und Zellen aus einem Tabellenprogramm lassen sich einfügen. Eine Spalte ist so breit wie ihr Inhalt. Mit „Spalte dehnen“ nimmt sie den Platz, den die anderen lassen, und die Tabelle ist so breit wie der Text, wie hier die erste Spalte. In einer Zelle schreibst du wie im Text: Belege, Querverweise, Fußnoten, Formeln, Zitate und Code fügst du über die Leiste ein, und sie sehen aus und verhalten sich wie dort. Die Prüfung liest die Zellen mit.

#figure(
  table(
    columns: (1fr, auto, auto),
    align: (left, right, right),
    table.header[Gruppe][n][Anteil],
    [A], [8], [23 %],
    [B], [12], [34 %],
    [C], [10], [29 %],
    [D, mit $n < 10$ (siehe @fig-stichprobe)], [5], [14 %],
  ),
  caption: [Teilnehmende nach Gruppe],
) <tbl-gruppen>

Zellen lassen sich verbinden: Wähle mehrere aus, indem du über sie ziehst oder mit gedrückter Umschalttaste klickst, und klicke in der Leiste auf „Zellen verbinden“. Eine Zeile oberhalb der Kopfzeile wird eine zweite Kopfzeile. Eine „Zwischenüberschrift“ benennt die Zeilen, die auf sie folgen, und „Fußzeile“ macht die letzte Zeile zum Abschluss der Tabelle, etwa für eine Summe, wie in @tbl-werte. Welche Linien dazu gehören, bestimmt die Vorlage. Eine Tabelle, die länger ist als eine Seite, läuft im PDF über die Seiten weiter, mit ihrer Kopfzeile oben und ihrer Fußzeile unten auf jeder.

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
