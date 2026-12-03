// What the app puts around a template that is not its own, so that a text written in the app
// compiles with it. The template's own rules come after these and win. The file is copied into
// every Typst project the app writes (`ezetta/defaults.typ`), and `project.typ` beside it calls
// `rules` with the project's values.

// The width and the height of the text on the page, from what the page is set to; none for a page
// that grows with what is on it.
#let text-area() = {
  if page.height == auto or page.width == auto { return none }
  let margin = page.margin
  // What Typst takes for a margin that is not set.
  let usual = calc.min(page.width, page.height) * 2.5 / 21
  let side(key, base) = {
    let value = if type(margin) == dictionary { margin.at(key, default: auto) } else { margin }
    if value == auto { usual }
    else if type(value) == relative { value.ratio * base + value.length.to-absolute() }
    else if type(value) == ratio { value * base }
    else { value.to-absolute() }
  }
  let sides = if type(margin) == dictionary and "inside" in margin { ("inside", "outside") } else { ("left", "right") }
  (
    width: (page.width - side(sides.at(0), page.width) - side(sides.at(1), page.width)) / page.columns,
    height: page.height - side("top", page.height) - side("bottom", page.height),
  )
}

#let rules(lang: "en", quotes: auto, quote-marks: auto, footnote-cite-style: none, doc) = {
  set text(lang: lang)
  // With citations in footnotes, a citation that already stands in a footnote is set as text; the
  // style would otherwise make a footnote in the footnote.
  show footnote.entry: set cite(style: footnote-cite-style) if footnote-cite-style != none
  // The quotation marks the project chose, and whether a block quote has them.
  set smartquote(quotes: quotes)
  set quote(quotes: quote-marks)
  // A formula on lines of its own can be referred to only if it has a number.
  set math.equation(numbering: "(1)")
  // A reference to a heading that has no number names it by its title.
  show ref: it => {
    let target = it.element
    if target != none and target.func() == heading and target.numbering == none {
      link(target.location(), ["#target.body"])
    } else { it }
  }
  // A table longer than a page goes on over the pages, with its header rows at the top of each;
  // any other stays in one piece. A table that floats cannot break.
  show figure.where(kind: table): it => context {
    let area = text-area()
    if it.placement != none or area == none or measure(it, width: area.width).height <= area.height { it } else {
      set block(breakable: true)
      it
    }
  }
  doc
}
