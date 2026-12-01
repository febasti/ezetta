// The prelude: what the app defines for every export, whatever the template. Sheets only
// use Typst's own elements (`#highlight`, `#footnote`, `#link`), which the template styles, so there
// is little here: the words the app needs in the language of the text.
#let app-bibliography-title(lang) = if lang == "de" { "Literaturverzeichnis" } else { "Bibliography" }

// An export of a selection: in place of the sheets left out, the counters move on by what those
// sheets hold, so the printed ones keep the numbers of the whole document. The headings by their
// levels, in order; the figures, tables, listings and block formulas by their own counters; the
// footnotes by Typst's counter and by that of the notes in the margin (`marginalia.typ`).
#let app-skip(headings: (), figures: 0, tables: 0, equations: 0, listings: 0, footnotes: 0) = {
  for level in headings { counter(heading).step(level: level) }
  counter(figure.where(kind: image)).update(n => n + figures)
  counter(figure.where(kind: table)).update(n => n + tables)
  counter(figure.where(kind: raw)).update(n => n + listings)
  counter(math.equation).update(n => n + equations)
  counter(footnote).update(n => n + footnotes)
  counter("marginalia-note").update(n => n + footnotes)
}
