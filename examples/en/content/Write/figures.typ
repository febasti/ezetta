= Figures, tables and formulas <sec-figures>

Pictures, tables and formulas get a number, and in the text you point to them with a cross-reference that is renumbered when something moves. Figure, table and formula are in the menu "Insert" and in the bar. How you put in a picture is up to you: through a dialog, by pasting from the clipboard or by dragging a file into the text; Ezetta stores it in the folder `assets`.

#figure(
  image("assets/sample.svg", width: 60%),
  caption: [Distribution of the participants],
) <fig-sample>

@fig-sample shows how the participants are spread over four groups. The exact numbers are in @tbl-groups. A click on a cross-reference opens the list of all targets in the project, and a click on "Cross-reference" in the bar inserts a new one.

== Tables <sec-tables>

You write tables straight into the cells; you add rows and columns with the bar, and cells from a spreadsheet can be pasted. A column is as wide as its content. With "Stretch column" it takes the room the others leave, and the table is as wide as the text, like the first column here. You write in a cell as in the text: citations, cross-references, footnotes, formulas, quotes and code are inserted with the bar, and they look and behave as they do there. The spelling and grammar check reads the cells too.

#figure(
  table(
    columns: (1fr, auto, auto),
    align: (left, right, right),
    table.header[Group][n][Share],
    [A], [8], [23 %],
    [B], [12], [34 %],
    [C], [10], [29 %],
    [D, with $n < 10$ (see @fig-sample)], [5], [14 %],
  ),
  caption: [Participants by group],
) <tbl-groups>

Cells can be merged: choose several by dragging over them or by clicking with Shift held down, and click "Merge cells" in the bar. A row above the header row is a second header row. A "Subheading" names the rows that follow it, and "Footer row" makes the last row the close of the table, for a sum, say, as in @tbl-scores. Which lines go with them is the template's. A table that is longer than a page goes on over the pages in the PDF, with its header row at the top and its footer row at the foot of each.

#figure(
  table(
    columns: 5,
    align: (left, right, right, right, right),
    table.header(
      table.cell(rowspan: 2)[Run], table.cell(colspan: 2)[Before], table.cell(colspan: 2)[After],
      [M], [SD], [M], [SD],
    ),
    table.header(level: 2, table.cell(colspan: 5)[Practice]),
    [1], [3.1], [0.8], [4.2], [0.7],
    [2], [2.9], [0.9], [3.8], [0.6],
    table.header(level: 2, table.cell(colspan: 5)[Control]),
    [1], [3.0], [0.7], [3.1], [0.8],
    [2], [3.2], [0.8], [3.2], [0.9],
    table.footer[All][3.1][0.8][3.6][0.8],
  ),
  caption: [Means and standard deviations before and after the practice, two runs each],
) <tbl-scores>

== Formulas <sec-formulas>

You write formulas in Typst notation. A click opens the field with the source and a preview. In the text there is, say, $n = 35$, and a display formula gets a number:

$ overline(x) = 1/n sum_(i=1)^n x_i $ <eq-mean>

@eq-mean shows how the mean comes from the single values.

== Code <sec-code>

Program code is set in a face with characters of one width: in the text, like `mean(xs)`, with "Code" in the bar, and as a code block on lines of its own. Nothing in a block is markup; Enter starts a new line, Tab indents, and Enter on an empty last line leads back into the text. The lines of the code are numbered. While the cursor is in the block, its top corner shows the language: a click on it opens the list of languages, and the code is coloured by the one chosen, here as in the PDF. With a caption, typed in the field under the block, the block becomes a numbered listing that a cross-reference can point at:

#figure(caption: [The mean of a list])[
```python
def mean(xs):
    return sum(xs) / len(xs)
```
] <lst-mean>

@lst-mean computes what @eq-mean describes.
