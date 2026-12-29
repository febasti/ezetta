= Exporting as PDF <sec-export>

The finished document comes from the export: project menu, "Export as PDF …" (Shift+Cmd+E). The dialog has two halves, and both show the pages on the right, which update when you change something: "Document" has everything this export needs, "Design" the elements of the template with their values. A template decides everything that belongs to the look: paper, margins, typefaces, headings, quotations, tables, headers and footers.

#figure(
  image("assets/export.png", width: 100%),
  caption: [Export and templates: on the left the document with its template and what is still open, on the right the pages],
) <fig-export>

The preview sets the pages as they will be in the PDF (@fig-export). You zoom them with the bar above the pages, with Cmd and plus or minus (Ctrl elsewhere) or with two fingers on the trackpad. Its sidebar shows the pages small or the headings, and a click jumps there. A document with facing pages lies open like a book; the button with the book shows the pages one by one.

Twenty-six templates come with the program. Some are made for academic texts, such as Monograph, Journal, Manuscript and Technical report. Others follow typographers, such as Bodoni, Tschichold and Tufte, and still others are meant for other things, such as Novel, Nonfiction, Manual and Gazette. The program brings their typefaces with it. "Other template" shows all of them at once: pick one, look at your pages and switch. Under "Design" you see how a template is made. From a template you can make a copy of your own and change it element by element, from the body text to the page number. Click what you want to change on the page, or choose it in the list. The distances are measured beside the paper, and you can drag them. Headings can stand above the text or beside it, as in the template "Nonfiction". What your text does not have is shown on the "Sample page". Beside the name of an element two arrows lead from place to place. For the typeface you take one of those that come with the program or any that is installed on the computer; what it lacks, a bold weight or small caps, say, is greyed out and you are told. You save a template of your own with "Save as file …" and pass it on; "Load from file …" takes it in on another computer.

Some things the document sets itself, with a template that comes with the program as well: the paper (A4, A5, Letter or a size of its own, upright or across) and whether the pages are set single or facing (the text then starts on a right page, and one before it stays empty where needed), the binding offset, the line spacing, hyphenation, the citation style and which parts are printed, such as the table of contents. All of them are under "Document", and each one also on the page of the element it is about, under "For this document". All templates are drawn for A4. Their margins are shares of the page, so the text keeps its place on another paper as well.

The type stays as large as the template sets it: on a larger paper the lines get longer, on a smaller one shorter.

Besides the templates that come with the program, Ezetta takes Typst templates that are not made for it, such as those from Typst Universe, from your university or from a journal. You add them among the templates, with "From Typst Universe …" or "From Folder …". Such a template has no elements to set. You set it up in its main file, which hands the title, the authors and your text to the template, and you see the pages beside it. With it the project can also be saved as a Typst folder, which needs no Ezetta. What a Typst template needs, Typst fetches from the internet.

== Title page and front matter <sec-titlepage>

The title page prints what is in the front matter: title, subtitle, authors with their institution, date and version. The dedication, the abstract and the preface stand before the table of contents. If an author is missing, the export tells you beforehand. For the title page alone you can also enter a few lines above the title and at the foot of the page in the front matter, such as the university and the kind of work, and choose a picture. Without a title page, the title, the authors and the abstract stand above the text. How the title page looks is up to the template. To start from, it has ten ready layouts under "Layout", such as one with a frame, one with the right half in colour, or one with everything at the bottom left. A click sets one, and you change it further like any other value.

== What is still open <sec-still-open>

Before saving, the dialog names what is still open: comments, missing citations and citations to check, references to nowhere and pictures that are still missing. Each line leads to the place. So none of it ends up unnoticed in a submission.

== Only some sheets <sec-selection>

Sometimes only a part should go out, such as a chapter for your supervisor. Select the sheets in the sidebar, several with Cmd or Shift, and then choose "Export selection" from the right-click menu, as a PDF or as a Word file to comment on. The export prints only those sheets, with the numbers of the whole document: chapter 3 stays chapter 3, and the footnotes count on (only in Word they start at 1). A reference to a sheet that is not included is printed as text. The selection leaves out the title page and the lists until you tick "Front matter and lists".

== Word, LaTeX and other formats <sec-formats>

For everything that is not a PDF there is a second export: project menu, "Export as Word, LaTeX, HTML …". It writes the project as a Word file, as LaTeX, Markdown, HTML or EPUB. The work is done by Pandoc, a free program that converts texts into other formats. It comes with Ezetta, so there is nothing to install. A few lines at the top of the dialog show what the file will hold, and below them is what is still open.

The other way round goes "Import document …" in the project menu: a Markdown, LaTeX or Word file comes into the project as a new group, divided into sheets at its headings, down to the level you choose. Pictures, formulas, footnotes, comments and citations come along, and the literature file it names is one of the project's afterwards: Ezetta reads it where it is. What could not be taken over as it was, the dialog lists afterwards with its place. Pandoc does this too, and the file itself stays as it is. If the document needs files outside its folder, Ezetta asks before it reads them.

This export takes the text and its structure, not the look of the template: headings, lists, quotations, footnotes, pictures, tables, formulas, references and the citations with their list of works. For the look you can name a file of your own, such as a Word file with your styles. In Word, HTML and EPUB the citations are in the document's citation style, as in the PDF. LaTeX and Markdown are meant to be worked on further: there the citations stay as keys, and the numbers of headings, figures and formulas are counted by the format itself.
