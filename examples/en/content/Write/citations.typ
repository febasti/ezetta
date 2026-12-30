= Citations and literature <sec-citations>

Citations refer to works from your bibliography file, here `library.json` in the project. You maintain the file outside Ezetta, with a reference manager for example; Ezetta reads it and notices when it changes. A bibliography file is a CSL-JSON file, as Zotero writes it, or a BibTeX file. Which files apply is set in the settings under “Bibliography”: there you can add more and see what each holds.

You place a citation with the button "Citation" in the bar or by typing \@ and searching for the work; once you have chosen it, you type the page right away. The \@ also finds headings, figures and tables you want to refer to. In the text it appears as a small mark that shows how it will print: Kant describes the Enlightenment as the exit from "self-incurred immaturity" @kant1784[p. 481]. The page number belongs to the citation and is a field in the editor, not text.

== Forms of a citation <sec-forms>

A citation has five forms. It stands in parentheses, as with Kuhn and Eco @kuhn1962 @eco1977, or as part of the sentence: #cite(<kuhn1962>, form: "prose") describes revolutions in science. You can print only the year (#cite(<eco1977>, form: "year")) or only the author (#cite(<eco1977>, form: "author")) just the same. The fifth form prints nothing but lists the work in the bibliography. You choose the form at the end of the line you write the citation in; it holds for the whole citation.

A click on a citation opens it under its line, and the text makes room. There you write it in one line, the way it is read: words are text, works are marks, and each mark has a blank for the place. What you type looks for a work; only when you take one with Enter does the text become a mark. Every space can be clicked, so a word or a work can still go between two works. The words then stand inside the parentheses #[cf. @kuhn1962[ch. 2]; but see @eco1977]. A place need not be a page: you choose the word before the number from a list, such as chapter, verse or line, and the citation style sets it. You choose the style under "Document", from a CSL file of your own too.

== Passages <sec-passages>

Some works are not cited by author and year but by a fixed short form and the place: Herodotus means to tell of small cities and great ones alike @herodot[1.5], and for Aristotle every art and every inquiry aims at some good @aristoteles[1094a]. Such a passage prints the same in every citation style. For that the work has a short form in the bibliography file, here "Hdt." and "Arist. EN"; in Zotero you enter it in the field "Extra", as a line `Citation Label: Hdt.`. For a classical text add a second line, `Type: classic`: Zotero has no item type for such a work, and with it the citation style lists the work as a classical text and not as an ordinary book. Everything in the mark is then the place, as you write it. An asterisk in the short form stands for the place: with `*` alone only the place is printed, as for a verse of the Bible, and with `* (KJV)` the edition follows the place. Such a work is in the bibliography when its entry names an edition, as the Ethics does here. A list of short forms, which names every work that is cited this way with its short form, is switched on in the template; the works are then there and not in the bibliography.

== Sources and literature <sec-sources>

Many works keep the sources apart from the literature in the list at the end. For that you give each bibliography file a list in the settings under "Bibliography": Literature, Sources, Unpublished sources or Published sources. Here Kant's essay stands once more in `sources.json`, which belongs to the published sources. In the PDF it therefore stands under "Published Sources", although `library.json` holds it too; its details still come from the upper file. In Zotero you make a collection of its own for the sources and export it with Better BibTeX into a file of its own that is kept up to date. A citation style that numbers its works prints a single list, and the template can be set to do so otherwise too.

== Excerpts <sec-excerpts>

What you mark while reading can go on into your text. If you read your PDFs in Zotero, turn on the highlights from Zotero in the settings under "Bibliography": they then stand with their work in the literature tab and can be put into the text with their citation. Ezetta only reads Zotero and changes nothing there.

An *excerpt* collects the passages of one work with your notes. You make it at its work in the literature tab with "Make an excerpt"; from then on it stands on the left under "Excerpts". Two are there already, of Kant and of Aristotle. The wording of a passage is protected, and your note goes above it. With "Highlight", "Sentence" and "Paragraph" you decide how much around the highlight is shown. A passage from a book without a PDF is taken in by hand with "+ Passage".

"Sort in" puts a passage into a scrapsheet, under one of its headings. That brings passages of several works together in an order of your own: look at the sheet "Passages" in this folder. When you open an excerpt or such a scrapsheet beside the sheet you are writing, "Insert quotation" puts the chosen passage at the cursor, with its citation. Excerpts and scrapsheets do not go into the export and are not counted.

If the PDF is in Zotero, the book in the row under an open citation shows the page it names. So you can check a quotation without leaving Ezetta.

== Open citations and citations to check <sec-open>

Two marks help when a citation is still missing or still has to be checked. Here one is missing: the number of theses per year is rising/*#cite-needed*/. And here a page number is not yet secured: @knuth1984[p. 97]/*#check: check page number*/. Both are intentional; the export counts them before saving and tells you what is still open.

The literature tab in the right sidebar lists the works that occur in the sheet, the group or the project, with the number of citations. A click on a work shows in which sheets and with which pages it is cited, and a page leads to its place. “Cite here” puts the work at the cursor. Coloured marks at the top show what is still open. "Library" lists every work, and a filter shows those you have not cited yet.
