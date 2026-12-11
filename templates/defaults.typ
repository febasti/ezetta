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

// Citations the app formatted itself (`citations`, the data of `citations.json`): pieces of text
// with what is italic, bold and so on. Nothing of it is markup, so a title is printed as it is.
// A piece can be the number of another footnote ("wie Anm. 3"), which is counted where it is set.
#let cite-pieces(list) = list.map(r => {
  let body = if "ref" in r {
    context {
      let found = query(label("ezetta-fn-" + str(r.ref)))
      if found.len() == 0 { r.t } else { numbering(footnote.numbering, ..counter(footnote).at(found.first().location())) }
    }
  } else { [#r.t] }
  if r.at("i", default: false) { body = text(style: "italic", body) }
  if r.at("b", default: false) { body = text(weight: "bold", body) }
  if r.at("sc", default: false) { body = smallcaps(body) }
  if r.at("u", default: false) { body = underline(body) }
  if r.at("sup", default: false) { body = super(body) }
  if r.at("sub", default: false) { body = sub(body) }
  if "url" in r { body = link(r.url, body) }
  body
}).join()

#let rules(lang: "en", quotes: auto, quote-marks: auto, footnote-cite-style: none, citations: none, doc) = {
  set text(lang: lang)
  // A citation is written in the text as Typst has it, in a box with its place in the data before
  // it. With the data, the formatted citation stands in the box's place: as it is, or in a footnote
  // where the citation style sets one. Without the data the citation is Typst's own.
  show <ezetta-cited>: it => {
    if citations == none { return it.body }
    let mark = if it.body.has("children") { it.body.children.first() } else { it.body }
    let place = mark.at("value", default: none)
    if place == none { return none }
    let one = citations.cites.at(place)
    let body = context {
      let work = if one.work == none { () } else { query(label("ezetta-work-" + one.work)) }
      if work.len() == 0 { cite-pieces(one.runs) } else { link(work.first().location(), cite-pieces(one.runs)) }
    }
    cite-pieces(one.lead)
    if one.note [#footnote(body)#label("ezetta-fn-" + str(one.unit))] else { body }
  }
  // The list of works that goes with them: a heading, and the entries as the style has them.
  show <ezetta-works>: it => {
    if citations == none or citations.works == none { return none }
    let w = citations.works
    heading(numbering: none, it.value.title)
    set par(first-line-indent: 0pt)
    let entry(e, part: none) = [#cite-pieces(e.runs.filter(r => r.at("part", default: none) == part))]
    let marked(e, body) = [#block(width: 100%, body)#label("ezetta-work-" + e.key)]
    let listed(entries) = if w.numbered {
      grid(columns: (auto, 1fr), column-gutter: 0.65em, row-gutter: 0.65em,
        ..entries.map(e => (entry(e, part: "left"), marked(e, entry(e)))).flatten())
    } else {
      for e in entries { marked(e, par(hanging-indent: if w.hanging { 1.5em } else { 0pt }, cite-pieces(e.runs))) }
    }
    // In parts, the sources apart from the literature: each under a heading of the next level.
    let sections = citations.at("sections", default: none)
    if sections == none or "parts" not in it.value { listed(w.entries) } else {
      for section in sections {
        heading(level: 2, numbering: none, it.value.parts.at(section.list))
        listed(section.entries)
      }
    }
  }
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
