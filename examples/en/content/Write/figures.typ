= Figures, tables and formulas <sec-figures>

Pictures, tables and formulas get a number, and in the text you point to them with a cross-reference that is renumbered when something moves. Figure, table and formula are in the menu "Insert" and in the bar. How you put in a picture is up to you: through a dialog, by pasting from the clipboard or by dragging a file into the text; Ezetta stores it in the folder `assets`.

#figure(
  image("assets/ezetta.png", width: 30%),
  caption: [The Ezetta logo],
) <fig-logo> /* #layout: margin */

@fig-logo shows the program's logo, a picture in PNG format. A click on a picture shows its tools: there you set the width or replace the picture with another. You write the caption right below the picture. Without a caption a picture has no number, and no cross-reference can point to it. A small picture can also stand in the middle of a line, like this one #box(image("assets/ezetta.png", height: 1em)), through "Image in the text …" in the menu "Image" in the bar.

Where a picture stands on the page is its *placement*, also in the picture's tools: as wide as the text, over the text and the margin, as wide as the page, in the margin, on a page of its own or over a whole page. What that means in the PDF is up to the template; if it has no column for margin notes, a picture for the margin stands in its usual place. In the editor a small word in the corner of the picture names the placement, as "Margin" does at the logo here. A picture over a whole page is shown in the shape of the page: drag it to choose the part that stays. Tables and listings take two placements, over the text and the margin and on a page of their own: in the table's bar and in the corner of the code block.

Pictures also stand *side by side*, in an image grid: choose "Image grid" in the menu "Image" in the bar and beside it, as for a table, the rows and columns. Every frame of the grid has a button that chooses its picture. A picture that is in the text already gets a second one at its side with "Put a picture beside it" in its tools. Each picture has its caption and its number. If you write a caption for all of them below, they become one figure, and its parts have letters, as in @fig-dialogs; a cross-reference to a part names both, @fig-partb for instance. In every row the pictures are equally high, each as wide as its shape asks; the grid's tools change that to columns of equal width, and the picture you clicked has a button in its corner that puts another in its place. A caption that has no room under its picture is shortened there; a click shows it whole. Pictures side by side have a placement too; the gap between them is the template's.

#figure(caption: [Two windows of Ezetta])[#grid(
  columns: (auto, auto),
  [#figure(image("assets/versions.png"), caption: [The versions]) <fig-parta>],
  [#figure(image("assets/settings.png"), caption: [The settings]) <fig-partb>],
)] <fig-dialogs>

A click on a cross-reference opens it under its line, with the table of contents of your book and the place you are writing at; the tabs above show only figures, tables or another kind, and words search headings and captions. A click on "Cross-reference" in the bar inserts a new one. The reference shows in the editor what the PDF will print, "Figure 1" for instance, and counts along when something moves. The pictures of the window in this project are screenshots, and @tbl-pictures lists them.

== Tables <sec-tables>

You write tables straight into the cells; you add rows and columns with the bar, and cells from a spreadsheet can be pasted. A column is as wide as its content. With "Stretch column" in the menu "Column" it takes the room the others leave, and the table is as wide as the text, like the first column here. A new table is chosen in its size from a small grid in the bar. You write in a cell as in the text: citations, cross-references, footnotes, formulas, quotes and code are inserted with the bar, and they look and behave as they do there. The spelling and grammar check reads the cells too.

#figure(
  table(
    columns: (1fr, auto, auto),
    align: (left, left, right),
    table.header[Figure][Format][Width],
    [The logo, square with $w = h$ (@fig-logo)], [PNG], [30 %],
    [The window (@fig-window)], [PNG], [100 %],
    [The settings (@fig-settings)], [PNG], [60 %],
    [Export and templates (@fig-export)], [PNG], [100 %],
    [Versions (@fig-versions)], [PNG], [75 %],
  ),
  caption: [The figures of this project],
) <tbl-pictures>

Cells can be merged: choose several by dragging over them or by clicking with Shift held down, and click "Merge" in the bar. A row above the header row is a second header row. A subheading, in the menu "Row", names the rows that follow it, and "Footer" makes the last row the close of the table, for a sum, say, as in @tbl-scores. Which lines go with them is the template's. A table that is longer than a page goes on over the pages in the PDF, with its header row at the top and its footer row at the foot of each.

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
