// The engine shared by all templates. It holds no visual values: the app resolves the
// template's style.toml into `style.typ` on every export (one dictionary per element, every property
// already inherited), and this file only applies it. `project(meta, body)` is called by the
// generated main file with what the export dialog gathered: the title, the language, and the
// options of template.toml.

#import "style.typ": style, heading-numbering, page-numbering
#import "marginalia.typ"

// The properties of an element that are text properties, as arguments for `set text(..)`. What an
// element leaves unset is left out, so the compiler's own value stays.
#let text-args(c, italic: true) = {
  let args = (:)
  if c.at("font", default: none) != none { args.insert("font", c.font) }
  if c.at("size", default: none) != none { args.insert("size", c.size) }
  if c.at("weight", default: none) != none { args.insert("weight", c.weight) }
  if italic and c.at("italic", default: none) != none {
    args.insert("style", if c.italic { "italic" } else { "normal" })
  }
  if c.at("color", default: none) != none { args.insert("fill", c.color) }
  if c.at("letter_spacing", default: none) != none { args.insert("tracking", c.letter_spacing) }
  args
}

// A line spacing as a factor of single spacing, which is 1.2 times the size of the type (the
// usual setting, close to a word processor's "single"): 1.5 puts the baselines 1.8 times the size
// apart. The line box is made exactly 1em high (the default is the font's cap height, which differs
// from font to font), so the distance is 1em plus the leading in every font. `none` leaves the text
// as it is (an element that follows the document).
#let spaced(factor, body) = if factor == none { body } else {
  set text(top-edge: 0.8em, bottom-edge: -0.2em)
  set par(leading: (float(factor) * 1.2 - 1) * 1em)
  body
}

// Where the elements stand, for the template editor. Typst says where an element starts and nothing
// more; a mark before it and one after it say where it ends as well, and how large its type is.
// The marks are invisible and take no room (`main/services/spots.test.ts` holds the pages with and
// without them against each other), and they are there only when the pages are made for the editor
// (`--input ezetta-spots=on`). `core/export/spots.ts` reads them.
// A start mark stands in the flow, never placed at the top: what is placed there can be counted as
// standing on the page before.
#let spots-on = sys.inputs.at("ezetta-spots", default: "") == "on"
// No space stands before the label of a mark: it would be one in the line.
#let spot(id, side, ..more) = if spots-on {
  if side == "a" { context [#metadata((id: id, s: side, em: text.size.pt()) + more.named())<ezetta-spot>] }
  else [#metadata((id: id, s: side) + more.named())<ezetta-spot>]
}
// Something that stands in a line, or a block between others: a mark before it and one after it.
#let spot-run(id, body) = if spots-on { spot(id, "a"); body; spot(id, "z") } else { body }
// What fills a block: its first corner and its last.
#let spot-block(id, body) = if spots-on { spot(id, "a"); body; place(bottom + right, spot(id, "z")) } else { body }

#let align-of(a) = if a == "center" { center } else if a == "right" { right } else { left }

// A heading and the title page are not set as the text is: their lines are never stretched to the
// full width, and a word is divided only where it does not fit on a line of its own (large type
// and long words), whatever the text does.
#let unjustified(body) = {
  set par(justify: false, linebreaks: "optimized")
  set text(hyphenate: true, costs: (hyphenation: 1000000%))
  body
}

// The letter case of an element's text: capitals, small caps, or small letters throughout.
#let cased(mode, body) = {
  if body == none { none }
  else if mode == "upper" { upper(body) }
  else if mode == "smallcaps" { smallcaps(body) }
  else if mode == "lower" { lower(body) }
  else { body }
}

// An initial: the first letter of a paragraph, as high as `lines` lines of it, with the first of
// them beside it. Typst has no text that runs around a box, so the paragraph is taken apart at its
// spaces (emphasis is kept, word by word), as many words as the lines beside the letter hold are set
// there in a box that is the paragraph's first line, and the rest follows it. `width` is the width
// of the text. A paragraph that does not begin with a letter (a quotation mark, a formula) is
// `fallback`, as it was.
#let space-element = [ ].func()
// Pieces of text one after the other, as a sheet or a paragraph is: what may be read piece by
// piece. A table, a grid or a stack has children too, but they are its cells, not text in a row.
#let sequence-element = ([a] + [b]).func()
#let atoms(body) = {
  if body.func() == text {
    let out = ()
    for (i, word) in body.text.split(" ").enumerate() {
      if i > 0 { out.push([ ]) }
      if word != "" { out.push(text(word)) }
    }
    out
  } else if body.func() == sequence-element { body.children.map(atoms).flatten() }
  else if body.func() in (emph, strong) { atoms(body.body).map(a => if a.func() == space-element { a } else { (body.func())(a) }) }
  else if body.has("child") and body.has("styles") { atoms(body.child).map(a => if a.func() == space-element { a } else { (body.func())(a, body.styles) }) }
  else { (body,) }
}
#let unwrapped(a) = if a.func() in (emph, strong) { unwrapped(a.body) } else if a.has("child") and a.has("styles") { unwrapped(a.child) } else { a }
#let rewrapped(a, new) = if a.func() in (emph, strong) { (a.func())(rewrapped(a.body, new)) } else if a.has("child") and a.has("styles") { (a.func())(rewrapped(a.child, new), a.styles) } else { new }
#let with-initial(body, lines, gap, args, width, fallback) = {
  let pieces = atoms(body)
  while pieces.len() > 0 and pieces.first().func() == space-element { pieces = pieces.slice(1) }
  if pieces.len() == 0 { return fallback }
  let word = unwrapped(pieces.first())
  if word.func() != text { return fallback }
  let clusters = word.text.clusters()
  if clusters.len() == 0 or clusters.first().match(regex("^[\p{L}\p{N}]")) == none { return fallback }
  let letter = upper(clusters.first())
  let rest = clusters.slice(1).join("")
  pieces = (if rest == "" { () } else { (rewrapped(pieces.first(), text(rest)),) }) + pieces.slice(1)
  context {
    // A line of the text and the distance to the next; the letter stands on the last line's
    // baseline and reaches up to the capitals of the first.
    let line = measure[X].height
    let leading = par.leading.to-absolute()
    let cap-height = measure(text(top-edge: "cap-height", bottom-edge: "baseline")[X]).height
    let rise = measure(text(bottom-edge: "baseline")[X]).height
    let target = (lines - 1) * (line + leading) + cap-height
    let probe = measure(text(..args, size: 100pt, top-edge: "cap-height", bottom-edge: "baseline", letter)).height
    if probe == 0pt { return fallback }
    let initial = text(..args, size: 100pt * (target / probe), top-edge: "cap-height", bottom-edge: "baseline", letter)
    let initial-width = measure(initial).width
    let space = measure(h(gap)).width
    let room = width - initial-width - space
    if room < 3em.to-absolute() { return fallback }
    let limit = lines * line + (lines - 1) * leading + 0.5pt
    let breaks = pieces.enumerate().filter(((i, a)) => a.func() == space-element).map(((i, a)) => i)
    let fits(n) = measure(block(width: room, pieces.slice(0, n).join())).height <= limit
    let (head, tail) = if breaks.len() == 0 or fits(pieces.len()) { (pieces, ()) } else {
      // The most words that stand beside the letter: the last space the lines still hold.
      let (low, high) = (0, breaks.len() - 1)
      while low < high {
        let mid = calc.ceil((low + high) / 2)
        if fits(breaks.at(mid)) { low = mid } else { high = mid - 1 }
      }
      (pieces.slice(0, breaks.at(low)), pieces.slice(breaks.at(low) + 1))
    }
    // One paragraph, so that the next is told apart from it as from any other: its first line is a
    // box with the letter and the lines beside it, and the rest follows on the lines after. The box
    // reaches as far under the baseline as a line of text does, so the next line keeps its distance.
    // The mark says where an initial stands, for the template editor's count of them: it is not drawn.
    par(first-line-indent: 0pt, {
      [#metadata("initial") <ezetta-initial>]
      box(width: 100%, baseline: line - rise, grid(
        columns: (initial-width, 1fr),
        column-gutter: space,
        pad(top: rise - cap-height, { spot("initial", "a", w: initial-width.pt(), h: target.pt()); initial; spot("initial", "z") }),
        { head.join(); if tail.len() > 0 { linebreak(justify: par.justify) } },
      ))
      tail.join()
    })
  }
}

// A rule: one line, two alike, or a heavy and a fine one (the heavy one over the fine or under it).
// `thickness` is the weight of a single line, of each of two alike, and of the heavy one; the fine
// line beside a heavy one has three tenths of it. Two alike stand twice their weight apart, a heavy
// and a fine one the weight of the heavy one.
#let ruled(length, paint, thickness, kind) = {
  let one(weight) = line(length: length, stroke: (paint: paint, thickness: weight))
  if kind not in ("double", "thick_thin", "thin_thick") { return one(thickness) }
  let fine = if kind == "double" { thickness } else { thickness * 0.3 }
  let (first, second) = if kind == "thin_thick" { (fine, thickness) } else { (thickness, fine) }
  let gap = if kind == "double" { thickness * 2 } else { thickness }
  stack(dir: ttb, spacing: gap + first / 2 + second / 2, one(first), one(second))
}

// The text with an initial at the start of every chapter: `make` is given the first paragraph after
// each heading of the first level (its pieces, up to the end of the paragraph) and returns what
// stands there instead. The text is read as it was written, before it is laid out: a chapter's
// heading, then the first words that are not a block of their own (a block quote before them, an
// epigraph, is passed; a list, a figure or a table there means the chapter does not begin with a
// paragraph). Returns the text and whether an initial is still due at its end.
#let block-level(a) = (
  a.func() in (heading, parbreak, list.item, enum.item, terms.item, figure, table, pagebreak, colbreak, v, block, grid, bibliography, outline)
  or (a.func() in (quote, raw, math.equation) and a.at("block", default: false))
)
// Whether a piece holds a block somewhere inside it (a whole sheet that follows, not words).
#let holds-blocks(a) = a.func() == sequence-element and a.children.any(c => block-level(c) or holds-blocks(c))
#let initials(body, due, make) = {
  if body.has("child") and body.has("styles") {
    let (child, still) = initials(body.child, due, make)
    return ((body.func())(child, body.styles), still)
  }
  let out = ()
  let run = none
  for child in if body.func() == sequence-element { body.children } else { (body,) } {
    if run != none {
      if not block-level(child) and not holds-blocks(child) { run.push(child); continue }
      out.push(make(run))
      run = none
      due = false
    }
    if child.func() == heading {
      due = child.at("depth", default: 1) == 1
      out.push(child)
    } else if child.func() == sequence-element or (child.has("child") and child.has("styles")) {
      let (inner, still) = initials(child, due, make)
      out.push(inner)
      due = still
    } else if not due or child.func() in (space-element, parbreak, metadata) or (child.func() == quote and child.at("block", default: false)) {
      out.push(child)
    } else if block-level(child) {
      due = false
      out.push(child)
    } else {
      run = (child,)
    }
  }
  if run != none {
    out.push(make(run))
    due = false
  }
  (out.join(), due)
}

// The text with room for the headings that stand beside it: `beside` says of a heading whether it
// does, and `make` is given such a heading, what stands under it (its pieces, up to the next heading
// or to what reaches out of the text's column) and the heading that follows, or none. What it
// returns stands at the end of that section. The text is read as it was written, as `initials` does.
#let out-of-column(c) = c.func() == metadata and c.at("label", default: none) == <ezetta-placed> and c.value.role == "page-width"
#let make-room(body, beside, make) = {
  let walk(c, open) = {
    if c.has("child") and c.has("styles") {
      let (child, still) = walk(c.child, open)
      return ((c.func())(child, c.styles), still)
    }
    if c.func() == sequence-element {
      let out = ()
      for child in c.children {
        let (one, still) = walk(child, open)
        out.push(one)
        open = still
      }
      return (out.join(), open)
    }
    if c.func() == heading {
      let room = if open == none { none } else { make(open.heading, open.under, c) }
      return ([#room#c], if beside(c) { (heading: c, under: ()) } else { none })
    }
    if open == none { return (c, none) }
    if out-of-column(c) { return ([#make(open.heading, open.under, none)#c], none) }
    open.under.push(c)
    (c, open)
  }
  let (out, open) = walk(body, none)
  if open == none { out } else { [#out#make(open.heading, open.under, none)] }
}

// The mark of a divider or of the title page: three asterisks, an asterism, a rule, a mark of the
// template's own, or nothing (space only).
#let mark-of(c) = {
  let ink = if c.color == none { black } else { c.color }
  if c.divider_mark == "line" {
    ruled(c.width, ink, c.rule_width, c.rule_style)
  } else if c.divider_mark == "custom" {
    // A mark of the template's own: printed as text, in the mark's type.
    if c.divider_text != none { text(..text-args(c, italic: false), c.divider_text) }
  } else if c.divider_mark == "asterism" {
    text(..text-args(c, italic: false), "⁂")
  } else if c.divider_mark == "asterisks" {
    text(..text-args(c, italic: false), [\*#h(1em)\*#h(1em)\*])
  }
}

// The names of the months, by the document's language: a date in words is written with them, and
// in digits in a language that has none here.
#let month-names = (
  de: ("Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"),
  en: ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"),
  fr: ("janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"),
  es: ("enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"),
  it: ("gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"),
)
// A day in the form a template chooses: in digits, in words, the month and the year, or the year.
#let date-in(day, form, lang) = {
  let names = month-names.at(lang, default: none)
  let (d, y) = (str(day.day()), str(day.year()))
  if form == "year" { y }
  else if names == none {
    if form == "month_year" { day.display("[month].[year]") } else { day.display("[day].[month].[year]") }
  } else {
    let month = names.at(day.month() - 1)
    let of = if lang == "es" { " de " } else { " " }
    if form == "month_year" { month + of + y }
    else if form == "long" {
      if lang == "de" { d + ". " + month + " " + y }
      else if lang == "fr" and d == "1" { "1er " + month + " " + y }
      else { d + of + month + of + y }
    } else { day.display("[day].[month].[year]") }
  }
}

#let project(meta, body) = {
  let bd = style.body
  let paper = if style.page.paper == "b5" { "iso-b5" } else { style.page.paper }
  // Facing pages (a book): the inside margin is at the spine, on a right-hand page at the left and on a
  // left-hand page at the right; chapters may start on a right-hand page; a header may be mirrored.
  // Single pages: every page is the same, the inside margin is the left one.
  let facing = style.page.facing == "facing"
  // Where the text stands on the page. A margin is a length or a share of the page (a percentage: of
  // the width for the sides, of the height for the top and the bottom), so a template holds on
  // another paper than the one it was drawn for. Everything is counted out here, in absolute lengths.
  let em-size = if bd.size == none { 11pt } else { bd.size.abs + bd.size.em * 11pt }
  let fixed(l, whole) = if l == none { 0pt } else if type(l) == ratio { l * whole } else if type(l) == relative {
    l.ratio * whole + l.length.abs + l.length.em * em-size
  } else { l.abs + l.em * em-size }
  let papers = (a3: (297mm, 420mm), a4: (210mm, 297mm), a5: (148mm, 210mm), "iso-b5": (176mm, 250mm), "us-letter": (8.5in, 11in), "us-legal": (8.5in, 14in))
  let (page-width, page-height) = if style.page.paper == "custom" { (style.page.page_width, style.page.page_height) } else {
    let (w, h) = papers.at(paper, default: papers.a4)
    if style.page.orientation == "landscape" { (h, w) } else { (w, h) }
  }
  let cols = int(style.page.columns)
  let fn = style.footnote
  // Footnotes in the margin stand in a column beside the text. Not with columns: the text would have
  // no single edge to put them beside.
  let notes-in-margin = fn.placement == "margin" and cols == 1
  let notes-width = fixed(fn.margin_width, page-width)
  let notes-gap = fixed(fn.margin_gap, page-width)
  let notes = if notes-in-margin { notes-width + notes-gap } else { 0pt }
  // Headings beside the text stand in a column of their own: at the left, on facing pages at the
  // outer edge, and where the notes stand there at the inner one. Not with columns, as the notes.
  let head-style(level) = style.at("heading_" + str(calc.min(level, 4)))
  let heads-beside = cols == 1 and range(1, 5).any(level => head-style(level).heading_place == "beside")
  let heads-outside = facing and not notes-in-margin
  let heads-width = if heads-beside { fixed(style.heading.heading_column, page-width) } else { 0pt }
  let heads-gap = if heads-beside { fixed(style.heading.heading_column_gap, page-width) } else { 0pt }
  let heads = heads-width + heads-gap
  // The binding offset of the document: added to the inside margin, for what the binding takes.
  let binding = meta.at("binding", default: 0pt)
  let margin-top = fixed(style.page.margin_top, page-height)
  let margin-bottom = fixed(style.page.margin_bottom, page-height)
  let margin-inside = fixed(style.page.margin_inside, page-width)
  let margin-outside = fixed(style.page.margin_outside, page-width)
  // The text keeps a tenth of the page in each direction. Margins that would leave it less give way
  // in proportion, at the sides with the columns of the notes and the headings: two halves of the page leave no text area at
  // all, and the compiler does not finish the contents of such a page.
  let most-high = page-height * 90%
  if margin-top + margin-bottom > most-high {
    let share = most-high / (margin-top + margin-bottom)
    (margin-top, margin-bottom) = (margin-top * share, margin-bottom * share)
  }
  let most-wide = calc.max(0pt, page-width * 90% - binding)
  if margin-inside + margin-outside + notes + heads > most-wide {
    let share = most-wide / (margin-inside + margin-outside + notes + heads)
    (margin-inside, margin-outside) = (margin-inside * share, margin-outside * share)
    (notes-width, notes-gap, notes) = (notes-width * share, notes-gap * share, notes * share)
    (heads-width, heads-gap, heads) = (heads-width * share, heads-gap * share, heads * share)
  }
  let room = page-width - margin-inside - margin-outside - binding - notes - heads
  // The gaps between the columns take half of the text's width at most, so each column has a width.
  let column-gap = if cols > 1 {
    calc.min(fixed(style.page.column_gap, room), room / (2 * (cols - 1)))
  } else { 0pt }
  let inside = margin-inside + binding
  // From the edges of the page to the text, without the column of the notes.
  let before-text = inside + (if heads-outside { 0pt } else { heads })
  let after-text = margin-outside + (if heads-outside { heads } else { 0pt })
  // Where the title stands: on a page of its own, above the text, or nowhere.
  let title-place = meta.at("title_place", default: "page")
  let title-page = title-place == "page"
  let title-head = title-place == "head"
  let parts = meta.at("parts", default: (:))
  let part-titles = if meta.lang == "de" {
    (abstract: "Abstract", preface: "Vorwort", acknowledgements: "Danksagung")
  } else {
    (abstract: "Abstract", preface: "Preface", acknowledgements: "Acknowledgements")
  }
  // The Titelei counts on its own: what its texts hold (footnotes, figures, tables, listings,
  // formulas, headings) does not move the numbers of the text, which start at one after it, as the
  // editor counts them; the acknowledgements at the end start again for themselves.
  let apart = {
    counter(heading).update(0)
    for kind in (image, table, raw) { counter(figure.where(kind: kind)).update(0) }
    counter(math.equation).update(0)
    counter(footnote).update(0)
    marginalia.notecounter.update(0)
  }
  let contents = meta.at("contents", default: true)
  let author = meta.at("author", default: "")

  set document(title: meta.title, author: if author != "" { author } else { () })
  set text(..text-args(bd), lang: meta.lang, hyphenate: bd.hyphenate)
  set par(
    justify: bd.justify,
    spacing: bd.paragraph_spacing,
    first-line-indent: if bd.first_line_indent == none { 0pt } else { bd.first_line_indent },
  )
  // The line spacing of the whole document: the template's option, which "Dokument einrichten" shows.
  show: spaced.with(meta.at("line_height", default: none))
  show: it => if spots-on { show par: p => spot-run("body", p); it } else { it }
  // The initial of a chapter: the first paragraph after a chapter's heading begins with it (see
  // `initials` above). The width of the text is counted here, since a paragraph does not know it:
  // one column of the text, or the whole page in the front matter. A paragraph with a note in the
  // margin keeps its plain beginning: such a note is placed on the page and cannot be measured.
  let ini = style.initial
  let initial-lines = if ini.initial_lines == "none" { 0 } else { int(ini.initial_lines) }
  let text-width = (page-width - before-text - after-text - notes - (cols - 1) * column-gap) / cols
  let front-width = page-width - inside - margin-outside
  let with-initials(content, width, due: false) = if initial-lines == 0 { content } else {
    initials(content, due, run => {
      let plain = run.join()
      if notes-in-margin and run.any(a => unwrapped(a).func() == footnote) { plain }
      else { with-initial(plain, initial-lines, ini.marker_gap, text-args(ini), width, plain) }
    }).at(0)
  }
  // The size: a named paper, upright or turned (landscape), or a custom width and height.
  let size = if style.page.paper == "custom" {
    (width: style.page.page_width, height: style.page.page_height)
  } else {
    (paper: paper, flipped: style.page.orientation == "landscape")
  }
  set page(
    ..size,
    margin: if facing {
      (top: margin-top, bottom: margin-bottom, inside: inside, outside: margin-outside)
    } else {
      (top: margin-top, bottom: margin-bottom, left: inside, right: margin-outside)
    },
  )
  // Footnotes in the margin (Tufte style): the notes stand beside the text in the outer margin, whose
  // width is the page's outside margin plus the notes' column. Only the text has it (below), not the
  // title page and the contents.
  // The margin notes are given their lengths in absolute units, as the body text resolves them: the
  // package works out where each note goes from them, and a length in em would be read at another
  // size where it measures a note, so the notes would never settle (and a citation in one fails).
  let notes-layout(content) = if notes-in-margin {
    context {
      let abs(l) = if type(l) == length { l.to-absolute() } else { l }
      marginalia.setup(
        inner: (far: before-text, width: 0pt, sep: 0pt),
        outer: (far: margin-outside, width: notes-width, sep: notes-gap),
        top: margin-top,
        bottom: margin-bottom,
        book: facing,
        clearance: if fn.note_gap == none { 12pt } else { abs(fn.note_gap) },
        content,
      )
    }
  } else if heads-beside {
    set page(margin: if facing {
      (top: margin-top, bottom: margin-bottom, inside: before-text, outside: after-text)
    } else {
      (top: margin-top, bottom: margin-bottom, left: before-text, right: after-text)
    })
    content
  } else { content }
  // Lists: the marker, the numbering, the indent, and the spacing.
  let ls = style.list
  // Typst indents every level by the same amount: that is the indent per level, and the outermost
  // list is moved so that its first level stands at the indent of the list.
  let list-indent = if ls.list_indent == none { 0pt } else { ls.list_indent }
  let level-indent = if ls.level_indent == none { 0pt } else { ls.level_indent }
  let markers = if ls.marker == "bullet" { [•] } else if ls.marker == "dash" { [–] } else if ls.marker == "circle" { [◦] } else if ls.marker == "square" { [▪] } else { ([•], [‣], [–]) }
  let enum-patterns = (arabic_dot: "1.", arabic_paren: "1)", arabic_brackets: "(1)", letter_paren: "a)", letter_dot: "a.", letter_upper_dot: "A.", roman_dot: "i.")
  let marker-gap = if ls.marker_gap == none { 0.5em } else { ls.marker_gap }
  let item-gap = if ls.item_spacing == none { auto } else { ls.item_spacing }
  // The bullets and numbers may have a typeface, a weight and a colour of their own.
  let marker-args = (:)
  if ls.marker_font != none { marker-args.insert("font", ls.marker_font) }
  if ls.marker_weight != none { marker-args.insert("weight", ls.marker_weight) }
  if ls.marker_color != none { marker-args.insert("fill", ls.marker_color) }
  let marked(m) = {
    let m = if marker-args.len() == 0 { m } else { text(..marker-args, m) }
    if spots-on { context spot("marker", "a", w: measure(m).width.pt()); m; spot("marker", "z") } else { m }
  }
  let enum-pattern = enum-patterns.at(ls.enum_format)
  set list(indent: level-indent, marker: if type(markers) == array { markers.map(marked) } else { marked(markers) }, body-indent: marker-gap, spacing: item-gap)
  set enum(indent: level-indent, numbering: if marker-args.len() == 0 and not spots-on { enum-pattern } else { (..n) => marked(numbering(enum-pattern, ..n)) }, body-indent: marker-gap, spacing: item-gap)
  show list: set text(fill: ls.color) if ls.color != none
  show enum: set text(fill: ls.color) if ls.color != none
  // The space before and after a list and its indent, for the outermost list only: a list inside a
  // list is part of it. A side that is not set keeps the paragraph spacing.
  let list-depth = state("ezetta-list-depth", 0)
  let list-around(it) = if ls.above == none and ls.below == none and list-indent == level-indent { spot-run("list", it) } else {
    context if list-depth.get() > 0 { it } else {
      block(
        above: if ls.above != none { ls.above } else { par.spacing },
        below: if ls.below != none { ls.below } else { par.spacing },
        pad(left: list-indent - level-indent, { list-depth.update(1); spot-run("list", it); list-depth.update(0) }),
      )
    }
  }
  show list: list-around
  show enum: list-around
  // A term list: its type, its indent (the term stands there), the indent of the rows after an
  // item's first, the space between the items and around the list. What it does not set is the
  // lists' own value. Lines on any side, a background, and padding make it a box, as with a block
  // quote: a side with a line keeps its distance to the text, a side without one the padding.
  let ts = style.terms
  let tn = style.terms_term
  let terms-indent = if ts.list_indent == none { 0pt } else { ts.list_indent }
  set terms(
    spacing: if ts.item_spacing == none { auto } else { ts.item_spacing },
    hanging-indent: if ts.hanging_indent == none { 2em } else { ts.hanging_indent },
  )
  show terms: set text(..text-args(ts))
  let terms-line(on) = if on { (paint: ts.border_color, thickness: ts.border_thickness) } else { none }
  let terms-inset(on) = if on { ts.border_gap } else { ts.padding }
  let terms-boxed = ts.border_top or ts.border_bottom or ts.border_left or ts.border_right or ts.fill != none or ts.padding != 0pt
  show terms: it => if ts.above == none and ts.below == none and terms-indent == 0pt and not terms-boxed { spot-run("terms", it) } else {
    context if list-depth.get() > 0 { it } else {
      let items = { list-depth.update(1); spot-run("terms", it); list-depth.update(0) }
      block(
        above: if ts.above != none { ts.above } else { par.spacing },
        below: if ts.below != none { ts.below } else { par.spacing },
        pad(left: terms-indent, if not terms-boxed { items } else {
          block(
            width: 100%,
            fill: ts.fill,
            stroke: (
              top: terms-line(ts.border_top),
              bottom: terms-line(ts.border_bottom),
              left: terms-line(ts.border_left),
              right: terms-line(ts.border_right),
            ),
            inset: (
              top: terms-inset(ts.border_top),
              bottom: terms-inset(ts.border_bottom),
              left: terms-inset(ts.border_left),
              right: terms-inset(ts.border_right),
            ),
            items,
          )
        }),
      )
    }
  }
  // The term in its own type. Typst sets a term strong: that is taken back, and the weight is the
  // element's (bold unless the template says otherwise). The list is made again with its terms
  // dressed, and a mark in the first of them tells that it has been. This rule is the last one for
  // term lists, so it is the first to see one, and the rules above see the list it makes.
  let term-mark = metadata("ezetta-term")
  show terms: it => {
    let first = it.children.at(0, default: none)
    if first == none or (first.term.has("children") and first.term.children.at(0, default: none) == term-mark) { it } else {
      let args = it.fields()
      let children = args.remove("children")
      terms(..args, ..children.map(c => terms.item(term-mark + strong(delta: -300, text(..text-args(tn), spot-run("terms_term", c.term))), c.description)))
    }
  }

  // Headings: numbered 1, 1.1, 1.1.1; a chapter may start on a new page.
  // Numbers by level (their format) down to a depth; deeper headings have none.
  let depth = heading-numbering.depth
  set heading(numbering: if depth == 0 { none } else {
    (..nums) => if nums.pos().len() > depth { none } else { numbering(heading-numbering.pattern, ..nums.pos()) }
  })
  // The words of a heading with its lines, its ground and its number (content, or none).
  let heading-words(level, number, body) = {
    let c = style.heading + head-style(level)
    let name = "heading_" + str(calc.min(level, 4))
    // A decorative line: as long as `width`, in the alignment of the heading, `distance` from the text.
    let rule(side) = ruled(
      c.at("line_" + side + "_width"),
      c.at("line_" + side + "_color"),
      c.at("line_" + side + "_thickness"),
      c.at("line_" + side + "_style"),
    )
    spaced(style.heading.line_height, {
      set align(align-of(c.align))
      set par(spacing: 0pt)
      show: unjustified
      set block(spacing: 0pt)
      spot(name, "a")
      // Without a gap there is nothing to mark, and a mark would part the number from the title.
      let number-gap = if c.number_gap == 0pt { h(c.number_gap) } else { spot-run("number_gap", h(c.number_gap)) }
      if c.line_above {
        rule("above")
        v(c.line_above_distance)
      }
      let title = cased(c.text_case, body)
      // The number: a text before it, a text after it, and a gap to the title.
      let prefix = if c.number_prefix == none { "" } else { c.number_prefix }
      let suffix = if c.number_suffix == none { "" } else { c.number_suffix }
      let words = if number != none and level == 1 and c.number_line {
        // A chapter's number on a line of its own over the title, in a look of its own.
        let n = style.heading_1_number
        block(text(..text-args(n), spot-run("heading_1_number", cased(n.text_case, [#prefix#number#suffix]))))
        v(n.below)
        block(title)
      } else if number != none and c.number_style == "hanging" {
        // Lines after the first start under the title, not under the number.
        let num = [#prefix#number#suffix]
        context par(hanging-indent: measure(num).width + c.number_gap)[#num#number-gap#title]
      } else {
        [
          #if number != none {
            prefix
            number
            suffix
            number-gap
          }
          #title
        ]
      }
      // A ground behind the heading: a bar as wide as the text, the words in it with the padding.
      if c.fill != none { block(width: 100%, fill: c.fill, inset: c.padding, words) } else { words }
      if c.line_below {
        v(c.line_below_distance)
        rule("below")
      }
      place(bottom + right, spot(name, "z"))
    })
  }
  // A heading, above the text or (`in-text`: not in the front matter, which has no column) beside it.
  let set-a-heading(it, in-text) = {
    let hs = head-style(it.level)
    let breaks = hs.break_before != "none" and (it.level > 1 or meta.at("chapter_new_page", default: true))
    let set-heading(fresh) = {
      if fresh {
        // "odd": the heading starts on a right-hand page, with a blank page before it where needed.
        pagebreak(weak: true, to: if hs.break_before == "odd" and facing { "odd" } else { none })
        // The space above a heading that starts its page is kept: this is how low a chapter opens. A
        // block's own space above is dropped at the top of a page, which is right for a heading that
        // only happens to stand there.
        v(hs.above)
      }
      set text(..text-args(style.heading + hs))
      let numbered = it.numbering != none and it.level <= depth
      let words = heading-words(it.level, if numbered { counter(heading).display(it.numbering) }, it.body)
      if in-text and heads-beside and hs.heading_place == "beside" {
        // The heading is placed in its column from a block that is as high and takes its height back:
        // so it is kept with the text beside it, and goes to the next page with it where it does not
        // fit. Its first line and the text's stand on one line.
        context {
          let column = block(width: heads-width, spacing: 0pt, words)
          let high = measure(column).height
          let letter = text(bottom-edge: "baseline")[H]
          let down = if style.heading.line_above or hs.line_above or hs.fill != none { 0pt } else {
            measure(text(..text-args(bd), letter)).height - measure(spaced(style.heading.line_height, letter)).height
          }
          let at-left = heads-outside == (facing and calc.even(here().page()))
          block(above: if fresh { 0pt } else { hs.above }, below: -high, sticky: true, breakable: false, height: high, width: 100%,
            place(top + left, dx: if at-left { -heads } else { text-width + heads-gap }, dy: down, column))
        }
      } else {
        block(above: if fresh { 0pt } else { hs.above }, below: hs.below, sticky: style.heading.keep_with_next, width: 100%, words)
      }
    }
    // Under a title block the first chapter follows it on its page, whatever starts a page after it.
    if title-head and it.level == 1 and breaks {
      context set-heading(query(heading.where(level: 1)).first().location() != it.location())
    } else { set-heading(breaks) }
  }
  show heading: it => set-a-heading(it, false)
  // A heading beside the text that is taller than what stands under it would run into the next one:
  // the height that is missing follows the text. It is measured, never asked of the page: where the
  // things stand depends on these heights, and a document of short sections would not settle.
  // In the type of a heading, outside of one: the compiler enlarges a heading before the template's
  // own size is counted from that.
  let as-heading(level, body) = {
    set text(size: if level == 1 { 1.4em } else if level == 2 { 1.2em } else { 1em })
    set text(..text-args(style.heading + head-style(level)))
    body
  }
  let room-beside(body) = if not heads-beside { body } else {
    show heading: it => set-a-heading(it, true)
    make-room(body, h => head-style(h.depth).heading_place == "beside", (h, under, next) => context {
      let number = if h.at("numbering", default: auto) != none and h.depth <= depth {
        numbering(heading-numbering.pattern, ..counter(heading).get())
      }
      let words = as-heading(h.depth, heading-words(h.depth, number, h.body))
      let high = measure(block(width: heads-width, spacing: 0pt, words)).height
      let (there, seen) = (0pt, ())
      for c in under {
        if c.func() in (parbreak, space-element) { seen.push(c); continue }
        // The list of works that ends the text starts with a heading of its own.
        if c.func() in (pagebreak, colbreak) or c.at("label", default: none) in (<ezetta-works>, <ezetta-short-forms>) { return }
        if c.at("label", default: none) == <ezetta-placed> and c.value.role in ("margin", "own-page", "full-page") { continue }
        seen.push(c)
        there = measure({ show heading: none; show footnote: none; seen.join() }, width: text-width).height
        if there >= high { return }
      }
      // The space over the next heading is kept between the two.
      if next == none { v(high - there + 1em, weak: true) }
      else { as-heading(next.depth, context v((high - there).to-absolute() + head-style(next.depth).above, weak: true)) }
    })
  }

  // Headers and footers: three places (left, centre, right), each with the page number, the title
  // of the chapter or section on the page, the title of the work, or the author.
  let hd = style.header
  let ft = style.footer
  let pn = style.page_number
  // The front matter and the text each count their pages from one. The first page of each has this
  // mark, and the numbers are counted from it: a header stands before the content that sets the
  // counter, and would still have the number of the pages before it.
  let count-pages = [#counter(page).update(1)#metadata(none) <ezetta-first-page>]
  let page-label() = {
    let format = here().page-numbering()
    if format == none { return none }
    let first = query(<ezetta-first-page>).map(m => m.location().page()).filter(p => p <= here().page())
    let n = if first.len() == 0 { counter(page).display(format) } else { numbering(format, here().page() - first.last() + 1) }
    if pn.page_style == "dashes" { [– #n –] }
    else if pn.page_style == "prefix" { [#if meta.lang == "de" [Seite] else [Page] #n] }
    else { n }
  }
  let marked-label() = { let l = page-label(); if l != none { spot-run("page_number", l) } }
  // The last heading of a level that starts on this page or before it.
  let heading-before(level) = {
    let found = query(heading.where(level: level)).filter(h => h.location().page() <= here().page())
    if found.len() == 0 { none } else { found.last() }
  }
  let is-after(a, b) = {
    let (pa, pb) = (a.location().position(), b.location().position())
    pa.page > pb.page or (pa.page == pb.page and pa.y > pb.y)
  }
  let heading-label(h, with-number) = {
    if h == none { return none }
    let number = if with-number and h.numbering != none and h.level <= depth {
      numbering(h.numbering, ..counter(heading).at(h.location()))
    } else { none }
    if number == none { h.body } else { [#number #h.body] }
  }
  let slot(kind, c) = {
    if kind == "page" { marked-label() }
    else if kind == "title" { meta.title }
    else if kind == "author" { meta.at("author", default: "") }
    else if kind in ("chapter", "chapter_number") { heading-label(heading-before(1), kind == "chapter_number") }
    else if kind in ("section", "section_number") {
      let (chapter, section) = (heading-before(1), heading-before(2))
      if section != none and (chapter == none or is-after(section, chapter)) { heading-label(section, kind == "section_number") } else { none }
    } else { none }
  }
  let bar(c, divider-side) = context {
    // A page that a picture covers has no head and no foot.
    if query(<ezetta-full-page>).any(m => m.location().page() == here().page()) { return none }
    // Nor has the empty left page before a part that starts on the right (`turn`).
    let on(mark, page) = query(mark).any(m => m.location().page() == page)
    if on(<ezetta-turn>, here().page() - 1) and on(<ezetta-first-page>, here().page() + 1) { return none }
    // The page that starts with the title block has no running head.
    if divider-side == "below" and query(<ezetta-title-head>).any(m => m.location().page() == here().page()) { return none }
    let on-chapter-page = query(heading.where(level: 1)).any(h => h.location().page() == here().page())
    if c.skip_chapter_start and on-chapter-page { return none }
    let (l, m, r) = (c.slot_left, c.slot_center, c.slot_right)
    if facing and c.mirror and calc.even(here().page()) { (l, r) = (r, l) }
    let cased = cased.with(c.text_case)
    set text(..text-args(c))
    let name = if divider-side == "below" { "header" } else { "footer" }
    let row = grid(
      columns: (1fr, auto, 1fr),
      column-gutter: 1em,
      align: (left, center, right),
      spot-run(name + "_left", cased(slot(l, c))),
      spot-run(name + "_center", cased(slot(m, c))),
      spot-run(name + "_right", cased(slot(r, c))),
    )
    let rule = ruled(100%, c.divider_color, c.divider_thickness, c.divider_style)
    if not c.divider { row }
    else if divider-side == "below" { stack(dir: ttb, spacing: c.divider_gap, row, rule) }
    else { stack(dir: ttb, spacing: c.divider_gap, rule, row) }
  }
  // In a book the front matter and the text start on a right page, so that the odd numbers stand on
  // the right: with an empty page before them where the pages before end on the right.
  let turn = [#metadata(none) <ezetta-turn>#pagebreak(to: if facing { "odd" } else { none })]
  let used(c) = c.divider or c.slot_left != "none" or c.slot_center != "none" or c.slot_right != "none"
  let header-bar = if used(hd) { bar(hd, "below") } else { none }
  let footer-bar = if used(ft) { bar(ft, "above") } else { none }
  set page(header-ascent: hd.distance, footer-descent: ft.distance)

  // Equations are numbered (1), (2), …; code and raw text use the code style.
  // Formulas: the math font, the size and colour, the space around one on lines of its own, and
  // the number with its side and colour. What is unset stays as Typst has it.
  let eq = style.equation
  let eq-number = if eq.number_color == none { "(1)" } else { (..n) => text(fill: eq.number_color, numbering("(1)", ..n)) }
  set math.equation(numbering: eq-number, number-align: if eq.number_side == "left" { start + horizon } else { end + horizon })
  show math.equation: set text(size: eq.size)
  show math.equation: set text(font: "Libertinus Math") if eq.math_font == "libertinus"
  show math.equation: set text(fill: eq.color) if eq.color != none
  show math.equation.where(block: true): set block(above: eq.above) if eq.above != none
  show math.equation.where(block: true): set block(below: eq.below) if eq.below != none
  show: it => if spots-on {
    show math.equation.where(block: true): e => { context spot("equation", "a", h: measure(e).height.pt()); e; spot("equation", "z") }
    it
  } else { it }
  let code = style.code
  show raw: set text(..text-args(code))
  // Code in the text has the code block's font and size, and may have a colour and a ground of its
  // own: the ground follows the words over a line break, a little wider than they are.
  let inline-code = style.code_inline
  show raw.where(block: false): set text(fill: inline-code.color) if inline-code.color != none
  show raw.where(block: false): it => spot-run("code_inline", if inline-code.fill == none { it } else { highlight(fill: inline-code.fill, extent: 0.12em, radius: 0.15em, it) })
  // A code block can be a box with a background and a border (all around, or a line above and one
  // below, which have no corners), and can have its lines numbered: the numbers in a column wide
  // enough for the last of them, in a lighter shade of the code's colour.
  let code-line = code.border_thickness + (if code.border_color == none { black } else { code.border_color })
  let code-stroke = if code.box_border == "around" { code-line } else if code.box_border == "ends" { (top: code-line, bottom: code-line) } else { none }
  let code-radius = if code.box_border == "ends" { 0pt } else { code.radius }
  show raw.where(block: true): it => {
    let numbered = if not code.line_numbers and not spots-on { it } else if not code.line_numbers {
      show raw.line: line => {
        spot("code_line", "a", n: line.number, of: line.count)
        line.body
        spot("code_line", "z", n: line.number)
      }
      it
    } else {
      let width = calc.max(2, str(it.lines.len()).len()) * 0.62em
      show raw.line: line => {
        box(width: width, align(right, context {
          let shade = text.fill
          text(fill: if type(shade) == color { shade.transparentize(50%) } else { shade }, str(line.number))
        }))
        h(1em)
        spot("code_line", "a", n: line.number, of: line.count)
        line.body
        spot("code_line", "z", n: line.number)
      }
      it
    }
    if code.fill != none or code.padding != 0pt or code-stroke != none { block(width: 100%, fill: code.fill, stroke: code-stroke, inset: code.padding, radius: code-radius, numbered) } else { numbered }
  }

  // Quotes, figures, tables, footnotes.
  // A quote in the text is set by Typst. A block quote is indented, in the quote size, in the
  // quotation marks of the language with `quotes: true` (the project setting), and its source (the
  // attribution) follows its last word or stands on a line of its own at the right. An epigraph is a
  // block quote with the label <epigraph>: set apart at the right, its source under it. A translation
  // (the label <translation>) is set with the block quote right before it: under it, or beside it.
  show quote.where(block: false): it => spot-run("quote_inline", it)
  show quote.where(block: false): set text(..text-args(style.quote_inline))
  show quote.where(block: true): it => {
    let source = if type(it.attribution) == label { cite(it.attribution) } else { it.attribution }
    if it.at("label", default: none) == <translation> {
      // Set with its original (see below).
    } else if it.at("label", default: none) == <epigraph> {
      let e = style.epigraph
      let s = style.epigraph_source
      align(right, block(
        width: e.width,
        above: e.above,
        below: e.below,
        spaced(e.line_height, {
          set align(left)
          set par(justify: false)
          set text(..text-args(e, italic: false))
          spot("epigraph", "a")
          text(style: if e.italic { "italic" } else { "normal" }, it.body)
          if source != none {
            align(right, block(above: s.above, {
              set text(..text-args(s))
              spot-run("epigraph_source", [— #source])
            }))
          }
          place(bottom + right, spot("epigraph", "z"))
        }),
      ))
    } else {
      let q = style.quote
      let tr = style.translation
      // The source follows the last word of the quote (after its closing mark), or stands on a line of
      // its own at the right. With citations in footnotes it always follows the last word: a line of
      // its own would hold nothing but the note's number.
      let after = q.source_position != "line" or meta.at("note_citations", default: false)
      let marks = it.quotes == true
      // The text of a quote in the look of `c`, with its source.
      let quoted(element, c) = spaced(c.line_height, {
        set text(..text-args(c))
        let source = element.attribution
        if type(source) == label { source = cite(source) }
        let body = if marks { quote(element.body) } else { element.body }
        if source == none { body } else if after { body + [ ] + source } else {
          body
          align(right, source)
        }
      })
      // A block quote labelled <translation> right behind this one is its translation (the export
      // takes the label off one that has no block quote before it): it is set here, under the
      // original or beside it, and leaves nothing where it stands.
      let content = context {
        let next = query(quote.where(block: true).after(here(), inclusive: false))
        let translation = if next.len() > 0 and next.first().at("label", default: none) == <translation> {
          next.first()
        }
        if translation == none {
          quoted(it, q)
        } else if tr.translation_position == "side" {
          grid(columns: (1fr, 1fr), column-gutter: tr.column_gap, quoted(it, q), spot-block("translation", quoted(translation, tr)))
        } else {
          quoted(it, q)
          block(above: tr.above, spot-block("translation", quoted(translation, tr)))
        }
      }
      // Lines on any side, a background, and padding make the quote a box of its own. A side with a
      // line keeps its distance to the text, a side without one the padding.
      let side-line(on) = if on { (paint: q.border_color, thickness: q.border_thickness) } else { none }
      let side-inset(on) = if on { q.border_gap } else { q.padding }
      if q.border_top or q.border_bottom or q.border_left or q.border_right or q.fill != none or q.padding != 0pt {
        block(
          inset: (left: q.indent_left, right: q.indent_right),
          above: q.above,
          below: q.below,
          block(
            width: 100%,
            fill: q.fill,
            stroke: (
              top: side-line(q.border_top),
              bottom: side-line(q.border_bottom),
              left: side-line(q.border_left),
              right: side-line(q.border_right),
            ),
            inset: (
              top: side-inset(q.border_top),
              bottom: side-inset(q.border_bottom),
              left: side-inset(q.border_left),
              right: side-inset(q.border_right),
            ),
            spot-block("quote", content),
          ),
        )
      } else {
        block(
          inset: (left: q.indent_left, right: q.indent_right),
          above: q.above,
          below: q.below,
          spot-block("quote", content),
        )
      }
    }
  }
  // A divider (`#divider()` in a sheet, which the export makes a marker labelled <divider>): a break
  // between two passages, set apart by space above and below, drawn as three asterisks, an asterism,
  // a short rule, a mark of the template's own, or nothing (space only).
  let dv = style.divider
  show <divider>: _ => block(width: 100%, above: dv.above, below: dv.below, spot-block("divider", align(align-of(dv.align), mark-of(dv))))
  // Captions: above or below, with a mark after the number, aligned as the template says.
  let caption-mark(c) = if c.caption_separator == "period" { [. ] } else if c.caption_separator == "dash" { [ – ] } else if c.caption_separator == "space" { [ ] } else { [: ] }
  let caption-side(c) = if c.caption_position == "above" { top } else { bottom }
  let (fc, tc, lc) = (style.figure_caption, style.table_caption, style.code_caption)
  show figure.where(kind: image): set figure.caption(position: caption-side(fc), separator: caption-mark(fc))
  show figure.where(kind: table): set figure.caption(position: caption-side(tc), separator: caption-mark(tc))
  // A listing (a code block with a caption) has a caption of its own. Its code starts at the left
  // like any code block; a figure would centre it.
  show figure.where(kind: raw): it => { show raw.where(block: true): code => block(width: 100%, align(start, code)); it }
  show figure.where(kind: raw): set figure.caption(position: caption-side(lc), separator: caption-mark(lc))
  show figure.where(kind: raw): set figure(gap: lc.caption_gap) if lc.caption_gap != none
  show figure.where(kind: image): set figure(gap: fc.caption_gap) if fc.caption_gap != none
  show figure.where(kind: table): set figure(gap: tc.caption_gap) if tc.caption_gap != none
  // The label of a caption ("Abbildung 1:") may have a typeface, a weight, a style and a colour of its
  // own: the caption is then written again from its parts.
  let label-args(c) = text-args((
    font: c.label_font,
    weight: c.label_weight,
    italic: if c.label_style == "italic" { true } else if c.label_style == "normal" { false } else { none },
    color: c.label_color,
  ))
  let with-label(it, c) = if label-args(c).len() == 0 { it } else {
    text(..label-args(c), {
      if it.supplement != none { it.supplement; "\u{a0}" }
      context it.counter.display(it.numbering)
      it.separator
    })
    it.body
  }
  show figure.caption: it => {
    let c = if it.kind == table { tc } else if it.kind == raw { lc } else { fc }
    set text(..text-args(c))
    // A part of a figure (in a grid of figures): its letter, then its words, or the letter alone.
    let caption = if it.kind == "ezetta-part" {
      text(..label-args(c), context it.counter.display(it.numbering))
      if it.body != [] { [ ]; it.body }
    } else if it.kind == image or it.kind == table or it.kind == raw { with-label(it, c) } else { it }
    let caption = spot-run(if it.kind == table { "table_caption" } else if it.kind == raw { "code_caption" } else { "figure_caption" }, caption)
    spaced(c.line_height, if c.align != none { set align(align-of(c.align)); caption } else { caption })
  }
  // A caption may be limited to the width of what it belongs to. A width in percent is of the space there is.
  let fitted(c) = it => if not c.caption_fit { it } else {
    show figure.caption: cap => layout(area => block(width: measure(it.body, width: area.width).width, cap))
    it
  }
  show figure.where(kind: image): fitted(fc)
  show figure.where(kind: table): fitted(tc)
  // What a reference calls things where the template does not use the language's own words.
  let rf = style.references
  show figure.where(kind: image): set figure(supplement: if rf.supplement_figure == none { auto } else { rf.supplement_figure })
  show figure.where(kind: table): set figure(supplement: if rf.supplement_table == none { auto } else { rf.supplement_table })
  set math.equation(supplement: if rf.supplement_equation == none { auto } else { rf.supplement_equation })
  show figure.where(kind: raw): set figure(supplement: if rf.supplement_listing == none { auto } else { rf.supplement_listing })
  show figure: set block(above: style.figure.above, below: style.figure.below)
  // A table is a figure too: it keeps the figure's space around it unless it has its own.
  show figure.where(kind: table): set block(
    above: if style.table.above != none { style.table.above } else { style.figure.above },
    below: if style.table.below != none { style.table.below } else { style.figure.below },
  )
  // A table too long for a page goes on over the pages, with its header rows at the top of each;
  // any other stays in one piece. The height is taken at the width the table has (a `layout`
  // around the figure would give that width, but nothing in it breaks).
  show figure.where(kind: table): it => context {
    let whole = page.width != auto and page.height != auto
    let floats = it.placement != none
    let width = if whole {
      let text = page.width - before-text - after-text - notes
      if floats and it.scope == "parent" { text } else { (text - (cols - 1) * column-gap) / cols }
    }
    let height = if whole { page.height - margin-top - margin-bottom }
    if not whole or width <= 0pt or measure(it, width: width).height <= height { it }
    else if not floats {
      set block(breakable: true)
      it
    } else {
      // A table that floats cannot break. It is set in the text instead: a figure without a number
      // of its own holds the table and this one's caption, so the count and the references stay.
      let parts = if it.caption == none { (it.body,) } else if caption-side(tc) == top { (it.caption, it.body) } else { (it.body, it.caption) }
      figure(kind: table, numbering: none, outlined: false, placement: none, scope: "column", parts.join(v(it.gap, weak: true)))
    }
  }
  // A picture, as a figure or on its own, stands where the template says, and its caption follows
  // unless it has an alignment of its own. It may have a border. An image in the line of the text (in
  // a box) or in a table has neither. A corner radius rounds the picture too when it touches the
  // border.
  let fg = style.figure
  let image-align = align-of(fg.align)
  show figure.where(kind: image): set align(image-align)
  // A part of a figure is a figure of a kind of its own: counted by letters within its figure, not
  // listed, its caption where the figures have theirs.
  let part-kind = "ezetta-part"
  show figure.where(kind: part-kind): set figure.caption(position: caption-side(fc))
  show figure.where(kind: part-kind): set figure(gap: fc.caption_gap) if fc.caption_gap != none
  let framed = fg.frame_width != none and fg.frame_width != 0pt
  let in-line = state("ezetta-in-line", false)
  let not-apart(it) = { in-line.update(true); it; in-line.update(false) }
  show box: not-apart
  show table: not-apart
  show image: it => context if in-line.get() { it } else {
    align(image-align, spot-block("figure", if not framed { it } else {
      layout(area => {
        // A width in percent is of the space there is: the picture is measured in that, and the
        // frame made to fit it, for inside the frame the percentage would be of the frame.
        let distance = if fg.frame_distance == none { 0pt } else { fg.frame_distance.to-absolute() }
        let inner = area.width - 2 * distance
        let picture = measure(it, width: inner)
        block(
          width: picture.width + 2 * distance,
          height: picture.height + 2 * distance,
          breakable: false,
          stroke: (paint: fg.frame_color, thickness: fg.frame_width),
          radius: if fg.frame_radius == none { 0pt } else { fg.frame_radius },
          clip: true,
          place(top + left, dx: distance, dy: distance, block(width: inner, { set align(left); it })),
        )
      })
    }))
  }
  // The role of a figure: where it stands on the page. The export puts a figure whose sheet names a
  // role into a marker labelled <ezetta-placed> (the role, the part of a picture that stays where it
  // is cut, and the figure itself), and the figure is set here:
  //   text-width       as wide as the text (over all its columns)
  //   text-and-margin  over the text and the notes' column; as wide as the text without that column
  //   page-width       from edge to edge of the paper
  //   margin           in the notes' column; a standard figure without that column
  //   own-page         alone on the next page, while the text runs on
  //   full-page        over the whole next page, cut where it is larger, its caption on the picture
  // A picture too high for its role is set in the next smaller one (the page's width, the text's,
  // then as the sheet sizes it, held to the height of the page). A table or a listing takes two of
  // the roles (text-and-margin, own-page) and is a standard one in the others, and when it is longer
  // than a page. With columns, what is wider than a column floats over all of them, as Typst has it.
  // Nothing here asks for its place inside what the notes are measured with (only for the page, whose
  // side does not change a height): a document with notes in the margin would not settle.
  let on-left-page() = facing and calc.even(here().page())
  let whole-width = page-width - before-text - after-text - notes
  let area-height = page-height - margin-top - margin-bottom
  // What was asked and what was done, at the corner of what was set: for whoever reads the document
  // from outside (a query), not drawn.
  let role-mark(asked, done) = place(top + left, [#metadata((asked: asked, done: done)) <ezetta-role>])
  let element-in(body, kind) = if body.func() == kind { body } else if body.func() == sequence-element {
    body.children.find(c => c.func() == kind)
  } else { none }
  // The figure again with another body (and other arguments), its label kept.
  let remade(fig, body, ..more) = {
    let fields = fig.fields()
    let _ = fields.remove("body")
    let name = fields.remove("label", default: none)
    [#figure(body, ..(fields + more.named()))#name]
  }
  // The picture again, in another size or in its own; and with the mark at its corner.
  let sized(img, ..size) = {
    let fields = img.fields()
    let source = fields.remove("source")
    let _ = fields.remove("label", default: none)
    if size.named().len() > 0 { for key in ("width", "height") { let _ = fields.remove(key, default: none) } }
    image(source, ..fields, ..size)
  }
  let picture(img, asked, done, ..size) = block(spacing: 0pt, { role-mark(asked, done); sized(img, ..size) })
  // Out to both edges of the paper, from the text's width (or from a block over the notes' column).
  let to-paper-edges(body) = context {
    let (left, right) = if on-left-page() { (after-text, before-text) } else { (before-text, after-text) }
    pad(left: -left, right: -right, body)
  }
  // A picture that fills a frame and is cut where it is larger. In a box, so the rule for pictures
  // above (the alignment, the border) leaves it alone.
  let covering(img, focus, width, height) = {
    let natural = measure(image(img.source))
    let shape = natural.width / natural.height
    let (w, h) = if shape > width / height { (height * shape, height) } else { (width, width / shape) }
    block(width: width, height: height, clip: true, spot-block("figure", place(
      top + left,
      dx: -(w - width) * focus.at(0),
      dy: -(h - height) * focus.at(1),
      box(image(img.source, width: w, height: h)),
    )))
  }
  // A grid of figures. The export puts every one into the marker, with the role "standard" where
  // its sheet names none. Without a caption of the whole its cells are figures side by side, each
  // with its own number; in a figure with a caption of the whole they are the parts of that figure,
  // lettered (a), (b), with a caption of their own or without, and a reference to one prints the
  // figure's number and the letter. The grid is made again for the width its role gives it: the
  // columns share that width as the sheet says (equally, or by `fr` shares), the pictures fill
  // their cells, and in a row they stand on one line, so that the captions start on one line.
  // With `auto` columns the pictures of every row are equally high instead, each as wide as its
  // shape asks, and each row fills the width.
  // A grid takes the roles text-width, text-and-margin, page-width and own-page, and is a standard
  // one in the two others. Too high for its role, it is set in the next smaller one, and at last
  // made narrower until the page holds it. A standard grid does what the template's figures do: in
  // a template that floats its figures over all the columns it is as wide as the text and floats.
  let placed-grid(spec, fig, lattice) = {
    // Only with a caption of the whole that has words (the export takes the number from any other).
    let group = fig != none and fig.at("numbering", default: "1") != none
    let gap = (if fg.grid_gap == none { 1em } else { fg.grid_gap }).to-absolute()
    let asked = spec.role
    let role = if asked in ("margin", "full-page") { "standard" } else { asked }
    if role == "text-and-margin" and not notes-in-margin { role = "text-width" }
    let column = (whole-width - (cols - 1) * column-gap) / cols
    let tracks = lattice.columns
    // The sheet's `auto` columns: the pictures of a row are equally high, each as wide as its shape
    // asks, and the tracks say only how many stand in a row. The marker says so: here a number of
    // columns reads as so many `auto` columns too.
    let level = spec.at("level", default: false)
    let shares = if type(tracks) != array { none } else if tracks.all(t => t == auto) { tracks.map(_ => 1.0) } else if tracks.all(t => type(t) == fraction) { tracks.map(t => t / 1fr) } else { none }
    // Typst holds every child of a grid as a cell. A grid with lines, a header or merged cells is
    // not one of figures: it stays as the sheet has it.
    let plain = lattice.children.all(c => c.func() == grid.cell and c.at("colspan", default: 1) == 1 and c.at("rowspan", default: 1) == 1)
    if shares == none or shares.len() == 0 or not plain { return spec.body }
    let cells = lattice.children.map(c => c.body)
    let n = shares.len()
    let figure-in(cell) = element-in(cell, figure)
    let picture-in(cell) = { let f = figure-in(cell); element-in(if f != none { f.body } else { cell }, image) }
    let lettered = (kind: part-kind, numbering: "(a)", supplement: none, outlined: false)
    // A cell as it is set: its picture `wide` in a box `high` (at the box's bottom), as a figure
    // of its own or as a part of the figure around the grid.
    let dressed(cell, wide, high) = {
      let im = picture-in(cell)
      let f = figure-in(cell)
      // A figure without a picture yet is a part all the same; anything else stays what it is.
      if im == none { return if group and f != none { remade(f, f.body, ..lettered) } else { cell } }
      let body = block(width: wide, height: high, spacing: 0pt, align(bottom, sized(im, width: wide)))
      if group {
        if f == none {
          // A picture by itself: a part without words. A label behind it is the part's.
          let name = im.at("label", default: none)
          [#figure(body, caption: [], ..lettered)#name]
        } else { remade(f, body, ..lettered, ..(if f.at("caption", default: none) == none { (caption: []) } else { (:) })) }
      } else if f == none { figure(body, kind: image, numbering: none, outlined: false) } else { remade(f, body, kind: image) }
    }
    // A picture's width over its height; a frame without a picture counts as four to three.
    let shape-of(cell) = {
      let im = picture-in(cell)
      if im == none { 4 / 3 } else { let natural = measure(image(im.source)); natural.width / natural.height }
    }
    let made(width) = if level {
      // Row by row: a row is as wide as the grid, so its pictures are as high as their shapes
      // allow. The last row, if it has fewer pictures, is no higher than the row before it and
      // stands in the middle.
      let rows = ()
      let before = none
      for row in cells.chunks(n) {
        let shapes = row.map(shape-of)
        let high = (width - (row.len() - 1) * gap) / shapes.sum()
        if row.len() < n and before != none and before < high { high = before }
        before = high
        rows.push(block(width: width, spacing: 0pt, align(center, grid(
          columns: shapes.map(a => a * high), column-gutter: gap, align: top + center,
          ..row.zip(shapes).map(((cell, a)) => dressed(cell, a * high, high)),
        ))))
      }
      stack(dir: ttb, spacing: gap, ..rows)
    } else {
      let inner = width - (n - 1) * gap
      let widths = shares.map(s => inner * (s / shares.sum()))
      let out = ()
      for (i, cell) in cells.enumerate() {
        let c = calc.rem(i, n)
        let row = cells.slice(i - c, calc.min(cells.len(), i - c + n))
        // The pictures of a row are set in boxes of one height, each at the bottom of its own.
        let heights = row.enumerate().map(((j, other)) => if picture-in(other) == none { 0pt } else { widths.at(j) / shape-of(other) })
        out.push(dressed(cell, widths.at(c), calc.max(..heights)))
      }
      grid(columns: widths, column-gutter: gap, row-gutter: gap, align: top + center, ..out)
    }
    let spans = cols > 1 and fg.span_columns
    let width-of(r) = if r == "page-width" { page-width } else if r == "text-and-margin" { whole-width + notes } else if r in ("text-width", "own-page") or spans { whole-width } else { column }
    // The grid in its width, with the mark at its corner (what was asked, what was done, how wide).
    let lattice-of(w, r) = block(width: w, spacing: 0pt, {
      place(top + left, [#metadata((asked: asked, done: r, grid: true, width: w, level: level)) <ezetta-role>])
      made(w)
    })
    let whole(w, r, wrap: body => body, ..more) = if group {
      remade(fig, { counter(figure.where(kind: part-kind)).update(0); wrap(lattice-of(w, r)) }, kind: image, ..more.named())
    } else { block(width: 100%, above: fg.above, below: fg.below, align(center, wrap(lattice-of(w, r)))) }
    let limit = area-height - 2em.to-absolute()
    let height(w, r) = measure(whole(w, r), width: width-of(r)).height
    if role == "page-width" and height(page-width, role) > limit { role = if notes-in-margin { "text-and-margin" } else { "text-width" } }
    if role == "text-and-margin" and height(width-of(role), role) > limit { role = "text-width" }
    if role == "text-width" and height(width-of(role), role) > limit { role = "standard" }
    let w = width-of(role)
    let (h, tries) = (height(w, role), 0)
    while h > limit and tries < 6 { w = w * (limit / h) * 0.97; h = height(w, role); tries += 1 }
    let over-columns = if cols > 1 { (placement: auto, scope: "parent") } else { (:) }
    let floated(body) = if cols > 1 { place(auto, float: true, scope: "parent", body) } else { body }
    if role == "standard" { if group or not spans { whole(w, role) } else { floated(whole(w, role)) } }
    else if role == "text-width" { if group { whole(w, role, ..over-columns) } else { floated(whole(w, role)) } }
    else if role == "text-and-margin" { marginalia.wideblock(whole(w, role)) }
    else if role == "page-width" {
      // The pictures reach the paper's edges; the parts' captions keep the gap's distance from them.
      let edges(body) = {
        let wide = to-paper-edges({ show figure.caption: cap => pad(x: gap, cap); body })
        if notes-in-margin { marginalia.wideblock(wide) } else { wide }
      }
      if group { whole(w, role, wrap: edges, ..over-columns) } else { floated(whole(w, role, wrap: edges)) }
    } else if role == "own-page" {
      place(top + center, float: true, clearance: 0pt, ..(if cols > 1 { (scope: "parent") } else { (:) }), block(width: 100%, height: area-height, align(center + horizon, whole(w, role))))
    }
  }
  let placed(spec) = context {
    let img = element-in(spec.body, image)
    let fig = element-in(spec.body, figure)
    let lattice = element-in(if fig != none { fig.body } else { spec.body }, grid)
    if lattice != none { return placed-grid(spec, fig, lattice) }
    // A picture by itself is set as a figure without a caption and without a number.
    if fig == none and img != none { fig = figure(img, numbering: none, outlined: false, kind: image) }
    if fig == none { return spec.body }
    if img == none and fig.body.func() == image { img = fig.body }
    let asked = spec.role
    let role = asked
    let column = (whole-width - (cols - 1) * column-gap) / cols
    let limit = area-height - 3em.to-absolute()
    if role == "margin" and not notes-in-margin { role = "standard" }
    if role == "text-and-margin" and not notes-in-margin { role = "text-width" }
    // A picture's width over its height.
    let shape = if img != none { let natural = measure(image(img.source)); natural.width / natural.height }
    if img != none {
      if role == "page-width" and page-width / shape > limit { role = "text-width" }
      if role == "text-and-margin" and (whole-width + notes) / shape > limit { role = "text-width" }
      if role == "text-width" and whole-width / shape > limit { role = "standard" }
    } else if role == "text-and-margin" {
      if measure(spec.body, width: whole-width + notes).height > area-height { role = "standard" }
    } else if role == "own-page" {
      if measure(spec.body, width: column).height > area-height { role = "standard" }
    } else { role = "standard" }
    let kind = if img != none and "kind" not in fig.fields() { (kind: image) } else { (:) }
    let over-columns = if cols > 1 { (placement: auto, scope: "parent") } else { (:) }
    let float-scope = if cols > 1 { (scope: "parent") } else { (:) }
    // The picture as the sheet sizes it, but no higher than the page.
    let as-written() = if measure(img, width: column).height > limit {
      picture(img, asked, role, width: limit * shape)
    } else { picture(img, asked, role) }

    if role == "standard" {
      if img == none { spec.body } else { remade(fig, as-written(), ..kind) }
    } else if role == "text-width" {
      if img == none { spec.body } else { remade(fig, picture(img, asked, role, width: 100%), ..kind, ..over-columns) }
    } else if role == "text-and-margin" {
      marginalia.wideblock(if img == none { role-mark(asked, role); spec.body } else {
        remade(fig, picture(img, asked, role, width: 100%), ..kind)
      })
    } else if role == "page-width" {
      // Without the border a template gives its pictures: along the paper's edges it is none.
      let wide = to-paper-edges(block(spacing: 0pt, { role-mark(asked, role); spot-block("figure", not-apart(sized(img, width: 100%))) }))
      remade(fig, if notes-in-margin { marginalia.wideblock(wide) } else { wide }, ..kind, ..over-columns)
    } else if role == "margin" {
      let fields = fig.fields()
      for key in ("body", "placement", "scope", "gap") { let _ = fields.remove(key, default: none) }
      let name = fields.remove("label", default: none)
      let note = marginalia.notefigure(spot-block("figure", picture(img, asked, role, width: 100%)), alignment: "top", text-style: text-args(fn), ..fields, ..kind)
      // Placed, so that it takes no line of its own: it stands beside the paragraph that follows.
      place([#note#name])
    } else if role == "own-page" {
      let side = caption-side(if img != none { fc } else if element-in(fig.body, table) != none { tc } else { lc })
      show figure: it => place(top + center, float: true, clearance: 0pt, ..float-scope, block(width: 100%, height: area-height, {
        if img == none { role-mark(asked, role) }
        let parts = if it.caption == none { (it.body,) } else if side == top { (it.caption, it.body) } else { (it.body, it.caption) }
        align(center + horizon, parts.join(v(it.gap, weak: true)))
      }))
      if img == none { spec.body } else { remade(fig, as-written(), ..kind) }
    } else if role == "full-page" {
      // The picture covers the paper from the text's corner; the page has no head and no foot (the
      // mark <ezetta-full-page> tells them), and the caption stands on the picture, on a ground of
      // the paper's colour, inside the text's area.
      show figure: it => place(top + left, float: true, clearance: 0pt, ..float-scope, block(width: 100%, height: area-height, {
        place(top + left, [#metadata(none) <ezetta-full-page>])
        place(top + left, context move(
          dx: -(if on-left-page() { after-text + notes } else { before-text }),
          dy: -margin-top,
          { role-mark(asked, role); covering(img, spec.focus, page-width, page-height) },
        ))
        if it.caption != none { place(bottom + left, block(fill: white, inset: 0.5em, align(left, it.caption))) }
      }))
      remade(fig, img, ..kind)
    }
  }
  show <ezetta-placed>: it => placed(it.value)
  let tb = style.table
  // The rules of a table: between the rows (the usual), three (above, under the header, under the
  // last row), a grid, or none.
  let border = tb.border_style
  // Where the parts of a table are: how many rows its header has, the rows that are subheadings
  // (a header of the second level, which names the rows after it), and the rows of its footer. The
  // cells are put into the grid as Typst puts them, each into the next free place, a merged cell
  // taking the places beside and below it; a header and a footer start a row and end one.
  let subheading(c) = c.func() == table.header and c.at("level", default: 1) > 1
  let table-parts(it) = {
    let n = it.columns.len()
    let (row, col) = (0, 0)
    let below = ()
    let (head, subs, foot, rows) = (0, (), none, 0)
    for c in it.children {
      let part = c.func() == table.header or c.func() == table.footer
      let cells = if part { c.children } else { (c,) }
      if part and col > 0 { (row, col) = (row + 1, 0) }
      let (start, end) = (row, row)
      for cell in cells {
        if cell.func() != table.cell { continue }
        while col >= n or (row * n + col) in below {
          if col >= n { (row, col) = (row + 1, 0) } else { col += 1 }
        }
        let (w, h) = (cell.at("colspan", default: 1), cell.at("rowspan", default: 1))
        for dy in range(1, h) { for dx in range(w) { below.push((row + dy) * n + col + dx) } }
        end = calc.max(end, row + h)
        col += w
      }
      if part { (row, col) = (end, 0) }
      rows = calc.max(rows, end)
      if subheading(c) { subs += range(start, end) }
      else if c.func() == table.header { head = calc.max(head, end) }
      else if c.func() == table.footer { foot = start }
    }
    (head: head, subs: subs, feet: if foot == none { () } else { range(foot, rows) })
  }
  // `head` is the number of rows that have the header's rule under them. With three rules every
  // cell of the header has it, so a cell over several columns has a rule of its own width under it.
  let strokes(head) = (x, y) => if border == "rows" {
    (top: if y == 0 { tb.rule_strong_width } else { none }, bottom: tb.rule_width)
  } else if border == "booktabs" {
    (top: if y == 0 { tb.rule_strong_width } else { none }, bottom: if y < head { tb.rule_width } else { none })
  } else if border == "grid" { tb.rule_width } else { none }
  set table(
    inset: tb.inset,
    stroke: strokes(1),
    align: if tb.cell_align == none { auto } else { align-of(tb.cell_align) },
  )
  // A line the writer drew between two groups of rows shows in every look: the table's rule, and
  // the strong one where every row has a rule under it already.
  set table.hline(stroke: if border in ("rows", "grid") { tb.rule_strong_width } else { tb.rule_width })
  // The rule above the footer and above a subheading: the table's rule with three rules, the
  // strong one where every row has a rule under it already, and none in a table without rules.
  let part-rule = if border == "booktabs" { (table.hline(stroke: tb.rule_width),) }
    else if border in ("rows", "grid") { (table.hline(stroke: tb.rule_strong_width),) }
    else { () }
  // What depends on the table itself (how many rows its header has, where it ends, its footer and
  // subheadings): such a table is made again with that known. The new one is labelled, so this
  // does not run on it a second time.
  let instance-styles = border == "booktabs" or tb.header_bold or tb.header_fill != none or tb.stripe_fill != none
  show table: it => {
    let parted = it.children.any(c => c.func() == table.footer or subheading(c))
    if not (instance-styles or parted) or it.at("label", default: none) == <wm-table> {
      if not spots-on { return it }
      // Every cell says where it stands and which part of the table it is of.
      let (head, subs, feet) = table-parts(it)
      return {
        show table.cell: c => {
          let part = if c.y < head { "head" } else if c.y in subs { "sub" } else if c.y in feet { "foot" } else { "row" }
          spot("cell", "a", p: part, x: c.x, y: c.y)
          c
          place(bottom + right, spot("cell", "z"))
        }
        spot-run("table", it)
      }
    }
    let (head, subs, feet) = table-parts(it)
    let fields = it.fields()
    let children = fields.remove("children")
    let _ = fields.remove("stroke", default: none)
    let _ = fields.remove("fill", default: none)
    // The header, a subheading and the footer have the ground the template gives each. The stripes
    // are for the rows of the text, and they start anew after a subheading, so that every group of
    // rows looks the same.
    let fills = (x, y) => {
      if y < head { tb.header_fill }
      else if y in subs { tb.subhead_fill }
      else if y in feet { tb.footer_fill }
      else if tb.stripe_fill == none { none }
      else if calc.odd(y - subs.filter(s => s < y).at(-1, default: head - 1) - 1) { tb.stripe_fill }
      else { none }
    }
    // The strong rule under the table is a line after its last row, so that it is whole under a
    // merged cell that ends there too. With a footer it is the footer's last line, and so under
    // the table on every page the table runs over.
    let closing = if border == "booktabs" { (table.hline(stroke: tb.rule_strong_width),) } else { () }
    let footers = children.filter(c => c.func() == table.footer).map(c => table.footer(
      repeat: c.at("repeat", default: true), ..part-rule, ..c.children, ..closing,
    ))
    if footers.len() > 0 { closing = () }
    // A subheading has the rule above it, but not right under the header, which has its own.
    let rows = ()
    let after-header = false
    for c in children {
      if c.func() == table.footer { continue }
      if subheading(c) and not after-header { rows += part-rule }
      rows.push(c)
      if c.func() != table.hline { after-header = c.func() == table.header and not subheading(c) }
    }
    // What is bold and what is italic: the header, a subheading and the footer, as the template
    // says of each.
    let bold = (if tb.header_bold { range(head) } else { () }) + (if tb.subhead_bold { subs } else { () }) + (if tb.footer_bold { feet } else { () })
    let italic = if tb.subhead_italic { subs } else { () }
    show table.cell.where(y: -1).or(..bold.map(y => table.cell.where(y: y))): set text(weight: "bold")
    show table.cell.where(y: -1).or(..italic.map(y => table.cell.where(y: y))): set text(style: "italic")
    [#table(..fields, stroke: strokes(calc.max(head, 1)), fill: fills, ..rows, ..closing, ..footers) <wm-table>]
  }
  // The type of a table. It comes after the rule above, so it is around a table and around the one
  // made again in its place, which stands in that type already: a size in em set once more would
  // count twice.
  show table: it => if it.at("label", default: none) == <wm-table> { it } else {
    set text(..text-args(tb))
    spaced(tb.line_height, it)
  }
  // The number of a footnote: its format, how the marker in the text is set, the number in the
  // note, and its colour. Typst's own marker and entry stay where nothing differs from them.
  let fn-format = (arabic: "1", roman_lower: "i", alpha_lower: "a", symbols: "*").at(fn.note_numbering)
  let fn-paint(body) = if fn.number_color == none { body } else { text(fill: fn.number_color, body) }
  let fn-marker(n) = fn-paint(
    if fn.marker_style == "super" { super(n) }
    else if fn.marker_style == "super_paren" { super[#n)] }
    else if fn.marker_style == "sub" { sub(n) }
    else if fn.marker_style == "brackets" { [\[#n\]] }
    else if fn.marker_style == "parens" { [(#n)] }
    else { n },
  )
  let fn-entry(n) = if fn.entry_number == "period" { fn-paint[#n.] }
    else if fn.entry_number == "plain" { fn-paint(n) }
    else { fn-marker(n) }
  let own-marker = fn.marker_style != "super" or fn.number_color != none
  let own-entry = own-marker or fn.entry_number != "same"
  // A number set as a superscript runs into the note's text, as Typst sets it; any other has a space.
  let runs-in = fn.entry_number == "same" and fn.marker_style in ("super", "super_paren")
  set footnote(numbering: fn-format)
  // The rule above the notes: its style, weight, length and colour; none with the notes in the margin.
  let fn-rule = if notes-in-margin or fn.separator_style == "none" { none } else {
    line(length: fn.rule_length, stroke: (
      paint: fn.separator_color,
      thickness: fn.rule_width,
      dash: if fn.separator_style == "solid" { none } else { fn.separator_style },
    ))
  }
  // A citation style with footnotes makes the note itself, also of a citation that already stands in
  // a footnote the writer wrote: a footnote in the footnote. There the citation is set as text, by
  // the same style written for that (`inFootnote` in `core/export/styles.ts`). The notes the style
  // makes are finished text already and are not touched by this. A show-set rule, since it holds
  // also where a rule below builds the entry anew.
  let cite-style = meta.at("footnote_cite_style", default: none)
  let in-note(body) = if cite-style == none { body } else {
    set cite(style: cite-style)
    body
  }
  show footnote.entry: set cite(style: cite-style) if cite-style != none
  // A citation written `@key` is a reference until the compiler has looked for a label of that name,
  // which takes a pass of its own: the note a style makes of it comes a pass later than that of a
  // `cite`. A note in the margin then does not find its place within Typst's five passes, and notes
  // print over one another. The build names the works' keys (`cite_keys`, for such a style only), so
  // with the notes in the margin a reference to one is a citation from the first pass on. A label of
  // the same name is still found afterwards, and Typst says what is wrong.
  show ref: it => {
    let work = notes-in-margin and str(it.target) in meta.at("cite_keys", default: ())
    if not work or it.element != none { return it }
    cite(it.target, supplement: if it.supplement == auto { none } else { it.supplement })
  }
  show footnote.entry: set text(..text-args(fn))
  show footnote.entry: it => spaced(fn.line_height, it)
  set footnote.entry(
    separator: fn-rule,
    gap: if fn.note_gap == none { 0.5em } else { fn.note_gap },
    indent: if fn.note_indent == none { 1em } else { fn.note_indent },
  )
  // Typst lays out an entry at the foot of the page for every footnote, even one a show rule
  // replaces; with the notes in the margin the entries are hidden and take no room.
  set footnote.entry(clearance: 0pt, gap: 0pt) if notes-in-margin
  show footnote.entry: it => if notes-in-margin { none } else if own-entry {
    let loc = it.note.location()
    spot("footnote", "a")
    h(it.indent)
    link(loc, fn-entry(numbering(fn-format, ..counter(footnote).at(loc))))
    if not runs-in [ ]
    it.note.body
    spot("footnote", "z")
  } else { spot-run("footnote", it) }
  show footnote: it => if notes-in-margin {
    if own-entry {
      marginalia.note(
        // A space after a number that is not a superscript; the margin note would drop a plain one.
        numbering: (..i) => [#fn-entry(numbering(fn-format, ..i))#if not runs-in { h(0.3em) }],
        anchor-numbering: (..i) => fn-marker(numbering(fn-format, ..i)),
        text-style: text-args(fn),
        spot-run("footnote", in-note(it.body)),
      )
    } else {
      marginalia.note(numbering: (..i) => super(numbering(fn-format, ..i)), text-style: text-args(fn), spot-run("footnote", in-note(it.body)))
    }
  } else if own-marker {
    // The marker links to its note, as Typst's own does.
    context {
      let n = numbering(fn-format, ..counter(footnote).at(it.location()))
      let entry = query(footnote.entry).find(e => e.note.location() == it.location())
      link(if entry != none { entry.location() } else { it.location() }, fn-marker(n))
    }
  } else { it }
  show outline: set text(..text-args(style.contents))
  let bib = style.bibliography
  show bibliography: set text(..text-args(bib))
  show bibliography: it => spaced(bib.line_height, it)
  // The entries: an indent from the second line, and the space between them. Typst sets the entries
  // of a citation style that hangs as blocks of its own, indented by a fixed 1.5em and with the first
  // line pulled back as far (the paragraph's hanging indent does not reach them): those are set again
  // with the indent of the style. Numbered styles and those that do not hang keep their own layout.
  show bibliography: it => {
    let (hanging, gap) = (bib.hanging_indent, bib.entry_spacing)
    let other-indent = hanging != none and hanging != 1.5em
    show block: b => if other-indent and b.has("inset") and repr(b.inset).contains("1.5em") {
      pad(left: hanging, { h(1.5em - hanging); b.body })
    } else { b }
    set par(spacing: gap) if gap != none
    it
  }
  // A review PDF can show highlights: this is what they look like.
  show highlight: it => spot-run("highlight", it)
  show highlight: set highlight(fill: style.highlight.fill)
  // A link to a place in the text (a cross-reference to a heading) is set as the references are,
  // a link to the web as the links are.
  show link: it => {
    // A citation's link to its work is no link of the writer's: it keeps the citation's look.
    if it.at("label", default: none) == <ezetta-cite-link> { return it }
    let l = if type(it.dest) == label { style.references } else { style.link }
    set text(..text-args(l))
    let shown = if l.at("fill", default: none) != none { highlight(fill: l.fill, it) } else { it }
    spot-run(if type(it.dest) == label { "references" } else if type(it.dest) == str { "link" } else { "other" }, if l.at("underline", default: false) { underline(shown) } else { shown })
  }
  // The citations as the app formatted them (see below), or none when the compiler cites. With
  // them the document has no bibliography of the compiler's, and a citation of a work that is
  // still written out (in a construct the app does not read; the build names these works,
  // `stray_citations`) would stop the export: it prints as its key, in the colour of what is
  // missing. A reference to a label that is not there is still the compiler's to refuse.
  let cited = meta.at("citations", default: none)
  let stray-keys = meta.at("stray_citations", default: ())
  let stray(key) = text(fill: rgb("#c9473b"))[\[#key\]]
  // A citation (the text the citation style makes of `@key`) has its own look.
  show cite: it => {
    if cited != none and str(it.key) in stray-keys { return stray(str(it.key)) }
    let c = style.citations
    set text(..text-args(c))
    let shown = if c.fill != none { highlight(fill: c.fill, it) } else { it }
    if c.underline { underline(shown) } else { shown }
  }
  // Citations the app formatted itself (`core/cite/`): a sheet has a mark in place of each
  // citation, and `meta.citations` the pieces of text of each, with what is italic or bold. Nothing
  // of it is markup: a title or a name is printed as it is. A style with footnotes says which of
  // them is a note of its own; in a footnote the writer wrote, a citation is a part of the text.
  let cite-piece(r) = {
    let body = if "ref" in r {
      // The number of another footnote ("wie Anm. 3"), counted again where the document is set.
      context {
        let found = query(label("ezetta-fn-" + str(r.ref)))
        if found.len() == 0 { r.t } else { numbering(fn-format, ..counter(footnote).at(found.first().location())) }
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
  }
  let cite-pieces(list) = list.map(cite-piece).join()
  let cite-look(body) = {
    let c = style.citations
    set text(..text-args(c))
    let shown = if c.fill != none { highlight(fill: c.fill, body) } else { body }
    if c.underline { underline(shown) } else { shown }
  }
  show <ezetta-cite>: it => {
    let one = cited.cites.at(it.value)
    // The citation leads to its work in the list, if the work is listed.
    let body = context {
      let work = if one.work == none { () } else { query(label("ezetta-work-" + one.work)) }
      if work.len() == 0 { cite-pieces(one.runs) } else [#link(work.first().location(), cite-pieces(one.runs))<ezetta-cite-link>]
    }
    // In a sentence, the author's name stands before it ("Kant" and the note, "Kant [1]").
    spot-run("citations", cite-look({
      cite-pieces(one.lead)
      if one.note [#footnote(body)#label("ezetta-fn-" + str(one.unit))] else { body }
    }))
  }
  // The list of works: its heading is one of the chapters', its entries have the template's type,
  // indent and space; a style that numbers its works has the numbers in a column of their own.
  show <ezetta-works>: it => {
    let w = cited.works
    // Under a title block the acknowledgements stand before the lists at the end: here, unless the
    // list of short forms stood before this one and had them.
    if title-head and "acknowledgements" in parts {
      context if query(<ezetta-short-forms>).len() == 0 {
        apart
        heading(level: 1, numbering: none, outlined: false, part-titles.acknowledgements)
        parts.acknowledgements
      }
    }
    heading(numbering: none, it.value.title)
    let gap = bib.entry_spacing
    let hanging = if not w.hanging { 0pt } else if bib.hanging_indent != none { bib.hanging_indent } else { 1.5em }
    let entry(e, part: none) = [#cite-pieces(e.runs.filter(r => r.at("part", default: none) == part))]
    let marked(e, body) = [#block(width: 100%, spot-block("work", body))#label("ezetta-work-" + e.key)]
    let listed(entries) = {
      set text(..text-args(bib))
      set par(first-line-indent: 0pt)
      spaced(bib.line_height, context {
        let space = if gap != none { gap } else { par.spacing }
        if w.numbered {
          grid(columns: (auto, 1fr), column-gutter: 0.65em, row-gutter: space,
            ..entries.map(e => (entry(e, part: "left"), marked(e, entry(e)))).flatten())
        } else {
          set block(spacing: space)
          for e in entries { marked(e, par(hanging-indent: hanging, cite-pieces(e.runs))) }
        }
      })
    }
    // In parts, the sources apart from the literature (`bib/lists.ts`): each under a heading of
    // the next level, without a number, in the order the app gives them.
    let sections = cited.at("sections", default: none)
    if sections == none or "parts" not in it.value {
      spot-run("bibliography", listed(w.entries))
    } else {
      for section in sections {
        [#heading(level: 2, numbering: none, it.value.parts.at(section.list))<ezetta-works-part>]
        spot-run("bibliography", listed(section.entries))
      }
    }
  }
  // The list of short forms: every work that is cited by one ("Hdt.", "KrV"), with what it stands
  // for. Its heading is one of the chapters'; the short forms have a column of their own.
  show <ezetta-short-forms>: it => {
    let s = style.list_of_short_forms
    if title-head and "acknowledgements" in parts {
      apart
      heading(level: 1, numbering: none, outlined: false, part-titles.acknowledgements)
      parts.acknowledgements
    }
    heading(numbering: none, it.value.title)
    set text(..text-args(s))
    set par(first-line-indent: 0pt)
    let gap = s.entry_spacing
    spaced(s.line_height, context {
      let space = if gap != none { gap } else { par.spacing }
      spot-run("list_of_short_forms", grid(columns: (auto, 1fr), column-gutter: 1.5em, row-gutter: space,
        ..cited.shortForms.map(e => ([#e.short], [#block(width: 100%, cite-pieces(e.runs))#label("ezetta-work-" + e.key)])).flatten()))
    })
  }
  // A reference to a figure, a table or a formula is set as the references are; a citation is not.
  show ref: it => {
    // A reference to a part of a figure: the figure's word and number, then the part's letter.
    if it.element != none and it.element.func() == figure and it.element.kind == "ezetta-part" {
      let part = it.element
      let r = style.references
      return context {
        let whole = query(figure.where(kind: image).before(part.location())).last()
        set text(..text-args(r))
        let shown = link(part.location(), {
          whole.supplement
          sym.space.nobreak
          numbering(whole.numbering, ..counter(figure.where(kind: image)).at(whole.location()))
          numbering("a", ..counter(figure.where(kind: "ezetta-part")).at(part.location()))
        })
        let shown = if r.fill != none { highlight(fill: r.fill, shown) } else { shown }
        spot-run("references", if r.underline { underline(shown) } else { shown })
      }
    }
    if it.element == none {
      return if cited != none and str(it.target) in stray-keys { stray(str(it.target)) } else { it }
    }
    let r = style.references
    set text(..text-args(r))
    let shown = if r.fill != none { highlight(fill: r.fill, it) } else { it }
    spot-run("references", if r.underline { underline(shown) } else { shown })
  }

  // Title page, contents, lists: the front matter has roman page numbers, the text starts at 1.
  // What the title page and the title block share: a part's words in its type, the authors, the day.
  let plain(c, content) = text(..text-args(c), cased(c.text_case, content))
  let authors = meta.at("authors", default: ())
  // The authors one to a line, the affiliation under each name; or the names in one line and the
  // affiliations, each once, in a line under it. None where the document names no author.
  let authors-of(layout) = {
    let place(name) = spot-run("title_page_affiliation", text(..text-args(style.title_page_affiliation, italic: false), name))
    if authors.len() == 0 { if author != "" { author } else { none } }
    else if layout == "row" {
      author
      let places = authors.map(a => a.affiliation).filter(a => a != "").dedup()
      if places.len() > 0 {
        linebreak()
        place(places.join(" · "))
      }
    } else if authors.len() == 1 and authors.first().affiliation == "" { author }
    else {
      for (i, a) in authors.enumerate() {
        if i > 0 { linebreak() }
        a.name
        if a.affiliation != "" {
          linebreak()
          place(a.affiliation)
        }
      }
    }
  }
  // The day the title carries: a fixed one, or the day of the export.
  let day = meta.at("date", default: datetime.today())
  if title-page {
    // Everything on the title page stands in one box. Its edges are counted from the page's edges
    // (unset, a distance is the page's margin, so the box is the text area); it is the page's text
    // area for this one page, so that a ground reaches as far as the box does. A box that would
    // leave less than a fifth of the page is the text area instead.
    let tp = style.title_page
    let edge(value, whole) = calc.max(0pt, fixed(value, whole))
    let (box-top, box-bottom) = (edge(tp.margin_top, page-height), edge(tp.margin_bottom, page-height))
    let (box-inside, box-outside) = (edge(tp.margin_inside, page-width) + binding, edge(tp.margin_outside, page-width))
    if box-top + box-bottom > page-height * 80% { (box-top, box-bottom) = (margin-top, margin-bottom) }
    if box-inside + box-outside > page-width * 80% { (box-inside, box-outside) = (inside, margin-outside) }
    set page(
      numbering: none,
      header: none,
      footer: none,
      margin: if facing {
        (top: box-top, bottom: box-bottom, inside: box-inside, outside: box-outside)
      } else {
        (top: box-top, bottom: box-bottom, left: box-inside, right: box-outside)
      },
    )
    show: unjustified
    // The lines of the title page are not paragraphs of the text: none of them is indented.
    set par(first-line-indent: 0pt)
    // The parts in the order they are printed, each with where it stands (the top, the middle or
    // the bottom of the box) and the space above it, which is the distance to the part before it
    // in the same place: the first there has none.
    let entry(id, c, body, plain, gap: none) = (id: id, zone: c.zone, gap: gap, body: align(align-of(c.align), if id == "title_page_image" or id == "title_page_mark" { spot-run(id, body) } else { body }), plain: plain)
    let words(id, c, content, gap: none) = {
      let set-words = spaced(c.at("line_height", default: none), spot-run(id, plain(c, content)))
      entry(id, c, set-words, set-words, gap: gap)
    }
    let entries = ()
    // A picture (a seal, a logo): as wide as the template says, a share of the text's width.
    if meta.at("image", default: none) != none {
      let c = style.title_page_image
      // In a box: the rule that centres and frames the figures' pictures does not reach it.
      entries.push(entry("title_page_image", c, box(image(meta.image, width: c.width)), none, gap: c.above))
    }
    if meta.at("head", default: ()).len() > 0 {
      entries.push(words("title_page_head", style.title_page_head, meta.head.join(linebreak()), gap: style.title_page_head.above))
    }
    // The title, with a rule above or below it where the template has one.
    let tt = style.title_page_title
    let title = words("title_page_title", tt, meta.title, gap: tt.above)
    if tt.line_above or tt.line_below {
      let rule(side) = block(ruled(tt.at("line_" + side + "_width"), tt.at("line_" + side + "_color"), tt.at("line_" + side + "_thickness"), tt.at("line_" + side + "_style")))
      title.body = align(align-of(tt.align), {
        set block(spacing: 0pt)
        if tt.line_above { rule("above"); v(tt.line_above_distance) }
        block(title.plain)
        if tt.line_below { v(tt.line_below_distance); rule("below") }
      })
    }
    entries.push(title)
    if meta.at("subtitle", default: "") != "" {
      entries.push(words("title_page_subtitle", style.title_page_subtitle, meta.at("subtitle"), gap: style.title_page_subtitle.above))
    }
    let mark = style.title_page_mark
    if mark.divider_mark != "space" {
      entries.push(entry("title_page_mark", mark, mark-of(mark), mark-of(mark), gap: mark.above))
    }
    let names = authors-of(style.title_page_author.author_layout)
    if names != none {
      entries.push(words("title_page_author", style.title_page_author, names, gap: style.title_page_author.above))
    }
    let td = style.title_page_date
    // The mark says what kind of title the document has and the day as it is printed: it is not drawn.
    [#metadata((kind: "page", date: date-in(day, td.date_format, meta.lang))) <ezetta-title>]
    entries.push(words("title_page_date", td, date-in(day, td.date_format, meta.lang), gap: td.above))
    if meta.at("version", default: "") != "" {
      // The version under the date, in the date's look unless it has its own.
      let look = text-args(td) + text-args(style.title_page_version, italic: false)
      let version = text(..look, cased(td.text_case, [Version #meta.version]))
      entries.push(entry("title_page_version", td, spot-run("title_page_version", version), version))
    }
    if meta.at("foot", default: ()).len() > 0 {
      entries.push(words("title_page_foot", style.title_page_foot, meta.foot.join(linebreak()), gap: style.title_page_foot.above))
    }
    // The lines of the box are drawn inside its edge, and the text keeps the padding from them.
    let weight = calc.max(0pt, fixed(tp.border_thickness, 0pt))
    let side(on) = if on { (paint: tp.border_color, thickness: weight) } else { none }
    let lined = tp.border_top or tp.border_bottom or tp.border_left or tp.border_right
    let padding = calc.max(0pt, fixed(tp.padding, page-width))
    let inset(on) = padding + if on { weight } else { 0pt }
    let (inset-top, inset-bottom) = (inset(tp.border_top), inset(tp.border_bottom))
    let (inset-left, inset-right) = (inset(tp.border_left), inset(tp.border_right))
    layout(outer => {
      let room = (width: outer.width - inset-left - inset-right, height: outer.height - inset-top - inset-bottom)
      // A space down is a length or a share of the room the box leaves the text.
      let down(value) = fixed(value, room.height)
      // The text is as wide as the box, or as wide as its longest line and stands at a side of the
      // box or in its middle; where each part's lines stand is said inside that width.
      let width = if tp.text_block == "full" { room.width } else {
        calc.min(room.width, calc.max(..entries.filter(p => p.plain != none).map(p => measure(width: room.width, p.plain).width)) + 0.01pt)
      }
      let across = if tp.text_block == "full" { left } else { align-of(tp.text_block) }
      // The spaces (the one over the top, the one under the bottom, those between two parts) are
      // `share` of what they say: less than all where the text would not fit the box otherwise.
      let stack-of(zone, lead: 0pt, share: 1) = {
        let mine = entries.filter(p => p.zone == zone)
        if mine.len() == 0 { none } else {
          block(width: width, {
            if lead != 0pt { v(lead * share) }
            for (i, p) in mine.enumerate() {
              if i > 0 and p.gap != none { v(down(p.gap) * share) }
              if spots-on { spot(p.id, "h", h: measure(width: width, p.body).height.pt()) }
              p.body
            }
          })
        }
      }
      let zones(share) = (stack-of("top", lead: down(tp.space_above), share: share), stack-of("middle", share: share), stack-of("bottom", share: share))
      let high(it) = if it == none { 0pt } else { measure(it).height }
      let below-all = calc.max(0pt, down(tp.space_below))
      // Two places that have text keep at least this much between them.
      let apart = 1.5em.to-absolute()
      let gaps = apart * calc.max(0, zones(1).filter(z => z != none).len() - 1)
      let need(share) = zones(share).map(high).sum() + below-all * share + gaps
      // The spaces give way before the box grows: as far as they must, and no further than nothing.
      let share = if need(1) <= room.height { 1 } else {
        let spaces = need(1) - need(0)
        if spaces <= 0pt { 1 } else { calc.clamp((room.height - need(0)) / spaces, 0, 1) }
      }
      let (top-part, middle-part, bottom-part) = zones(share)
      let below = below-all * share
      // The box holds its text: where the text is higher than the box, the box grows downwards.
      let height = calc.max(room.height, need(share))
      // The middle is the middle of the box, as far as the top and the bottom leave it room there.
      let top-end = if top-part == none { 0pt } else { high(top-part) + apart }
      let bottom-start = height - below - if bottom-part == none { 0pt } else { high(bottom-part) + apart }
      let middle-at = calc.min(
        calc.max((height - high(middle-part)) / 2, top-end),
        calc.max(bottom-start - high(middle-part), top-end),
      )
      block(width: 100%, height: height + inset-top + inset-bottom, fill: tp.fill, breakable: false, {
        spot("title_page", "a")
        place(bottom + right, spot("title_page", "z"))
        // The mark says how much of the spaces there is, and whether the box had to grow: it is not drawn.
        [#metadata((share: share, grown: height > room.height + 0.5pt)) <ezetta-title-box>]
        if lined {
          place(dx: weight / 2, dy: weight / 2, rect(
            width: 100% - weight,
            height: 100% - weight,
            stroke: (top: side(tp.border_top), bottom: side(tp.border_bottom), left: side(tp.border_left), right: side(tp.border_right)),
          ))
        }
        pad(top: inset-top, bottom: inset-bottom, left: inset-left, right: inset-right, block(width: 100%, height: height, {
          if top-part != none { place(top + across, top-part) }
          if middle-part != none { place(top + across, dy: middle-at, middle-part) }
          if bottom-part != none { place(top + across, dy: height - below - high(bottom-part), bottom-part) }
        }))
      })
    })
    turn
  }
  // The contents and the lists of figures, of tables and of listings.
  let lists = meta.at("list_of_figures", default: false) or meta.at("list_of_tables", default: false) or meta.at("list_of_listings", default: false)
  let indexes = {
    if contents {
      let toc = style.contents
      let args = (indent: toc.indent)
      let shown = int(toc.show_depth)
      if shown < 6 { args.insert("depth", shown) }
      if toc.title_text != none { args.insert("title", toc.title_text) }
      // Chapters may be set in another weight than the rest of the entries.
      set outline.entry(fill: if toc.leader == "none" { none } else { repeat(gap: 0.15em)[.] })
      show outline.entry.where(level: 1): set text(weight: if toc.chapter_weight == none { toc.weight } else { toc.chapter_weight })
      spot-run("contents", outline(..args))
    }
    // A list of figures, of tables or of listings: its own text and title, and the leader of the contents unless it says another.
    let list-of(id, c, title, kind) = {
      set text(..text-args(c))
      set outline.entry(fill: if c.leader == "none" { none } else { repeat(gap: 0.15em)[.] })
      spot-run(id, outline(title: if c.list_title != none { c.list_title } else { title }, target: figure.where(kind: kind)))
    }
    if meta.at("list_of_figures", default: false) { list-of("list_of_figures", style.list_of_figures, if meta.lang == "de" { "Abbildungsverzeichnis" } else { "List of figures" }, image) }
    if meta.at("list_of_tables", default: false) { list-of("list_of_tables", style.list_of_tables, if meta.lang == "de" { "Tabellenverzeichnis" } else { "List of tables" }, table) }
    if meta.at("list_of_listings", default: false) { list-of("list_of_listings", style.list_of_listings, if meta.lang == "de" { "Listingverzeichnis" } else { "List of listings" }, raw) }
  }
  // The Titelei's texts (dedication, abstract, preface, acknowledgements) come after the title page,
  // before the contents, and are counted with the front matter. Under a title block there is no
  // front matter: its texts stand with the text (below).
  let front = not title-head and (parts.len() > 0 or contents or lists)
  if front {
    set page(numbering: page-numbering.front, header: none, footer: footer-bar)
    count-pages
    let started = false
    for slot in ("dedication", "abstract", "preface", "acknowledgements") {
      if slot in parts {
        if started { pagebreak() }
        started = true
        if slot == "dedication" {
          set par(justify: false)
          align(center + horizon, emph(parts.dedication))
        } else {
          heading(level: 1, numbering: none, outlined: false, part-titles.at(slot))
          with-initials(parts.at(slot), front-width, due: true)
        }
      }
    }
    if started and (contents or lists) { pagebreak() }
    indexes
    turn
  }
  // The title block: the title, the subtitle, the authors and the date at the head of the first
  // page of the text, the dedication and the abstract under them; then the contents and the lists
  // where the document has them, and the preface. The acknowledgements stand before the list of
  // works, or at the end of a text without one.
  let th = style.title_head
  let opening = if not title-head { none } else {
    let block-of = {
      [#metadata(none) <ezetta-title-head>]
      [#metadata((kind: "head", date: date-in(day, style.title_head_date.date_format, meta.lang))) <ezetta-title>]
      let lines = ()
      lines.push((gap: none, body: align(align-of(style.title_head_title.align), spot-run("title_head_title", plain(style.title_head_title, meta.title)))))
      if meta.at("subtitle", default: "") != "" {
        let c = style.title_head_subtitle
        lines.push((gap: c.above, body: align(align-of(c.align), spot-run("title_head_subtitle", plain(c, meta.at("subtitle"))))))
      }
      let ha = style.title_head_author
      let names = authors-of(ha.author_layout)
      if names != none { lines.push((gap: ha.above, body: align(align-of(ha.align), spot-run("title_head_author", plain(ha, names))))) }
      let hd = style.title_head_date
      let dated = {
        date-in(day, hd.date_format, meta.lang)
        if meta.at("version", default: "") != "" [ · Version #meta.version]
      }
      lines.push((gap: hd.above, body: align(align-of(hd.align), spot-run("title_head_date", plain(hd, dated)))))
      if "dedication" in parts {
        lines.push((gap: ha.above, body: align(align-of(ha.align), emph(parts.dedication))))
      }
      {
        show: unjustified
        // The lines of the title block are not paragraphs of the text: none of them is indented.
        set par(first-line-indent: 0pt)
        for l in lines {
          if l.gap != none { v(l.gap) }
          l.body
        }
      }
      if "abstract" in parts {
        let ab = style.title_head_abstract
        let word = if ab.title_text != none { ab.title_text } else { part-titles.abstract }
        let label-args = (weight: ab.label_weight)
        if ab.label_style != "inherit" { label-args.insert("style", ab.label_style) }
        v(ab.above)
        pad(left: ab.indent_left, right: ab.indent_right, { spot("title_head_abstract", "a")
          set text(..text-args(ab))
          spaced(ab.line_height, if ab.label_line {
            block(below: 0.6em, text(..label-args, word))
            parts.abstract
          } else {
            // The label runs into the first line of the abstract.
            text(..label-args, word + ".")
            h(0.5em)
            parts.abstract
          })
          place(bottom + right, spot("title_head_abstract", "z"))
        })
      }
    }
    // As wide as the text (all its columns where it reaches across them): a part's lines stand in that width.
    let head = block(width: 100%, pad(top: th.above, { spot("title_head", "a"); block-of; place(bottom + right, spot("title_head", "z")) }))
    if cols > 1 and th.span_columns { place(top, scope: "parent", float: true, clearance: th.below, head) } else {
      head
      v(th.below)
    }
    indexes
    if "preface" in parts {
      heading(level: 1, numbering: none, outlined: false, part-titles.preface)
      parts.preface
    }
  }
  // The acknowledgements of a text with a title block and no list of works: at its end.
  let closing = if title-head and "acknowledgements" in parts {
    context if query(<ezetta-works>).len() == 0 and query(<ezetta-short-forms>).len() == 0 and query(bibliography).len() == 0 {
      apart
      heading(level: 1, numbering: none, outlined: false, part-titles.acknowledgements)
      parts.acknowledgements
    }
  } else { none }
  // The page as it was counted out above, in points, which the distances on it are measured by.
  let body = if not spots-on { body } else {
    context [#metadata((
      leading: par.leading.to-absolute().pt(), w: page-width.pt(), h: page-height.pt(), facing: facing, em: em-size.pt(),
      top: margin-top.pt(), bottom: margin-bottom.pt(), inside: inside.pt(), outside: margin-outside.pt(),
      has-notes: notes-in-margin, notes: notes-width.pt(), notes-gap: notes-gap.pt(),
      heads: heads-width.pt(), heads-gap: heads-gap.pt(), heads-outer: heads-outside,
      cols: cols, col-gap: column-gap.pt(),
    ))<ezetta-geometry>]
    body
  }
  let text-body = room-beside(with-initials(body, text-width))
  let set-text = if title-head { opening + apart + text-body + closing } else { apart + text-body }
  // The text is set in columns (the front matter above stays in one).
  set columns(gutter: if cols > 1 { column-gap } else { style.page.column_gap })
  // A figure may float across all the columns, at the top or the bottom of the page.
  if cols > 1 and style.figure.span_columns {
    set figure(placement: auto, scope: "parent")
    set page(numbering: page-numbering.body, columns: cols, header: header-bar, footer: footer-bar)
    count-pages
    notes-layout(set-text)
  } else {
    set page(numbering: page-numbering.body, columns: cols, header: header-bar, footer: footer-bar)
    count-pages
    notes-layout(set-text)
  }
}
