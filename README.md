# Ezetta

A desktop app for writing long academic texts, such as a doctoral thesis. The text stays plain [Typst](https://typst.app) in ordinary files, while the editor shows it the way a writer thinks of it: citations as chips, footnotes in the margin, tables and formulas drawn in place. The PDF comes from Typst, with templates the writer can adjust.

Ezetta is in active development, and its releases so far (all below 1.0) are pre-releases: expect rough edges, and keep a copy of anything that matters. It is made for macOS, Linux and Windows. The interface is in German and English.

## What it does

- **Projects of sheets.** A text is split into sheets, ordered in groups that are folders on disk. Each sheet has a status, and a sheet, a group and the whole project can each have a word goal; the statistics cover a sheet, a group or the whole project. An outline shows the headings of the whole project, numbered as the PDF numbers them. Two sheets can stand side by side: one is written in, the other is read, and a click swaps them.
- **An editor over plain Typst.** Emphasis, headings, lists (with bullets, numbers or terms), links and quotes, figures (alone, side by side, or as one figure in lettered parts), tables, code (coloured by its language) and dividers are shown styled, and their syntax stays out of the way. A slash at the start of a line offers everything a paragraph can be and everything that can be inserted. Nothing is stored in a hidden format: every sheet is a Typst file that can be read and changed without the app.
- **Citations** from a CSL-JSON or BibTeX file (from Zotero, for example), shown as chips, with a marker for places that still need one and a list of the works cited. Adding citations is easy from within Ezetta. A work can have a short form it is cited by, so that a passage prints as "Hdt. 1,5" or "KrV A 51/B 75" in every citation style.
- **Highlights from Zotero, and excerpts.** What was marked in the PDFs of a Zotero on the same computer stands with its work in the sidebar and goes into the text as a quotation with its citation. An excerpt collects the marked passages of a work, each with its page and as much of the text around it as is wanted, their wording protected and the writer's notes over them; passages can also be typed in from a book without a PDF. In a scrapsheet the passages of several works are brought together under headings of its own, and beside the text either one gives its passages as quotations. The page a citation names can be opened from the citation itself. Zotero is only read, never changed.
- **Search in the PDFs (experimental).** Switched on in the settings, the app reads the PDFs of a Zotero on the same computer and finds the passages that are about the same as a selected text, also in works not read yet. A question written in the text can be answered from them, with the sentence and the page it comes from. The models are downloaded once, on request, and run on the machine; answers need [llama.cpp](https://github.com/ggml-org/llama.cpp), which is installed separately, and can be wrong.
- **Cross-references** to headings, figures, tables, formulas and code listings, which say what the PDF will print ("Abbildung 3", "Abschnitt 2.1").
- **Footnotes, images, tables and formulas**, edited where they stand. Formulas are drawn by Typst itself.
- **Spelling and grammar** in German, English, French, Spanish, Italian, Dutch and Polish, with the rules and dictionaries of [LanguageTool](https://languagetool.org), and **synonyms** in German and English; all of it on the machine, never sending text anywhere.
- **A title page and front matter** (title, authors, date, version, abstract, dedication, preface, acknowledgements) edited while writing, and printed by the template, on a page of its own or above the text.
- **An example project** on the start screen: a tour of Ezetta, written in Ezetta, in German and English. It opens as a copy, so the original stays as it is however much is tried out.
- **Versions** are kept automatically, and backups go to a folder of the writer's choice.
- **PDF export** with twenty-six bundled templates and a template editor with a live preview. The templates range from a monograph, a journal article and a technical report to a novel, a nonfiction book with its headings beside the text, a manual and designs after typographers such as Bodoni, Tschichold and Tufte; their typefaces come with the app, so a document looks the same on every computer. Any font installed on the computer can be used as well, with only the weights and styles it has offered. Every template is drawn for A4, and the paper is the document's choice: a template sets its margins as shares of the page, so the text keeps its place on another paper. Sheets chosen in the sidebar can be exported on their own, with the numbers they have in the whole document.
- **Any Typst template.** A template from [Typst Universe](https://typst.app/universe) or from a folder (a university's, a journal's) is added to the templates and set up in its own main file, with the pages beside it. The project can also be saved as a plain Typst project, a folder that compiles without the app. Typst fetches the packages such a template needs from the internet. The only other use of the internet is the download of the models for the search in PDFs, when the writer asks for it.
- **Word, LaTeX, Markdown, HTML and EPUB** through [Pandoc](https://pandoc.org), which comes with the app: the text and its structure with figures, tables, formulas, cross-references, citations and the list of works. In Word, HTML and EPUB the citations are in the project's citation style, the same text as in the PDF. LaTeX and Markdown keep citations as keys and count headings, figures and formulas themselves, so they can be worked on further.
- **Import of Markdown, LaTeX and Word**, also through Pandoc: a document comes into the project as a new group, divided into sheets at its headings, with its pictures, formulas, footnotes, comments and citations; the literature file it names becomes one of the project's literature files, read where it is. The app asks before it reads a part of the document that lies outside its folder, and lists what did not come over as it was.

## Download

The packages are on the [releases page](https://github.com/febasti/ezetta/releases). They bring everything the app needs (Typst, Pandoc, the checker with its dictionaries and the thesaurus files), which is why they are about 170 MB. Nothing else has to be installed.

| System               | File                               |
| -------------------- | ---------------------------------- |
| macOS, Apple Silicon | `Ezetta-<version>-arm64.dmg`       |
| macOS, Intel         | `Ezetta-<version>-x64.dmg`         |
| Linux, 64 bit        | `Ezetta-<version>-x86_64.AppImage` |
| Windows, 64 bit      | `Ezetta-Setup-<version>-x64.exe`   |

`SHA256SUMS.txt` on the same page lists the checksum of each file (`shasum -a 256 <file>` on macOS, `sha256sum <file>` on Linux, `Get-FileHash <file>` in PowerShell on Windows).

### macOS: the first start

The app is not notarized (that needs a paid Apple developer account), so macOS asks before it opens a downloaded copy for the first time. Open the dmg, drag Ezetta into Applications, then:

1. Open Ezetta from Applications. macOS says it cannot verify the app.
2. Open System Settings, then Privacy & Security, scroll down to the Security section and choose **Open Anyway** (in German: "Dennoch öffnen"). Confirm with your password. This is needed once.

On macOS 14 and older, a right click on the app and **Open** ("Öffnen") does the same in one step.

If you prefer the terminal, this removes the download mark and the question does not come up:

```bash
xattr -dr com.apple.quarantine /Applications/Ezetta.app
```

### Linux

The Linux version has only been tested on Arch Linux.

Make the file executable and start it:

```bash
chmod +x Ezetta-*.AppImage
./Ezetta-*.AppImage
```

AppImages need FUSE 2 (the package `libfuse2`, or `fuse2` on Arch). Without it, `./Ezetta-*.AppImage --appimage-extract-and-run` starts the app anyway.

### Windows

The Windows version is new since 0.9.3.

Run the installer. It installs Ezetta for your user account and needs no administrator rights. The installer is not signed, so Windows SmartScreen warns the first time: choose **More info**, then **Run anyway**. Ezetta is removed again under Settings, Apps; its settings and templates stay.

## Building from source

You need macOS or Linux, Node 22.12 or newer, and npm.

```bash
npm install
npm run dev
```

Formulas and the export need [Typst](https://github.com/typst/typst) 0.15.1 (`brew install typst`). Spelling, grammar and synonyms need [Rust](https://rustup.rs), with which `npm run build:proof` builds the checker, and the files that `npm run fetch:dev-data` downloads. The export to other formats and the import need Pandoc's WebAssembly module, which the same command downloads; their tests are skipped without it. [CONTRIBUTING.md](CONTRIBUTING.md) has the details, every command, and how the code is organised.

## Documentation

- [CONTRIBUTING.md](CONTRIBUTING.md): setting up, the rules the code keeps to, tests and commands
- [docs/DESIGN.md](docs/DESIGN.md): the design system

## License

Copyright © 2026 Felix Schorn. Ezetta is free software, released under the [GNU General Public License](LICENSE), version 3 or any later version. The programs and data it bundles (Typst, the rules and dictionaries of LanguageTool, the thesaurus files) keep their own licenses, listed in [THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt) and in the app's Info tab (Settings).
