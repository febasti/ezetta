import type { EditorView } from '@codemirror/view'
import { chipText } from '@core/bib/cite'
import type { CellSegment } from '@core/typst/cells'
import { cutAtQuoted } from '@core/typst/quotedText'
import type { QuotedText } from '@core/typst/quotedText'
import { smartGlyph } from '@core/typst/smartQuotes'
import { attachChipTooltip } from './chipTooltip'
import { citeConfig, openCite } from './citeState'
import { chipElement, chipSides, groupChipFor } from './citeWidget'
import { highlightCode } from './codeHighlight'
import { el } from './dom'
import { footnoteField, openNote } from './footnoteState'
import { drawOutcome, drawSource } from './mathDraw'
import { mathConfig, openMath } from './mathState'
import { quoteConfig } from './quoteState'
import { chipText as refChipText, refConfig, refField, resolve } from './refState'
import { cellMarkCard } from './tableState'
import type { CellMark } from './tableState'

/**
 * Markup drawn inside a widget: the text of a table's cell, and the caption of a figure, a table or
 * a listing. The widget lies over its source, so what the editor draws in the text (chips, formulas,
 * marks) does not show there and is drawn from here.
 */

/** What a piece is drawn with besides its text: where it starts in the sheet, and the marks in it. */
export interface Drawing {
  view: EditorView
  /** Where the piece starts in the sheet; null for one that is not in the text. */
  from: number | null
  marks: readonly CellMark[]
  /**
   * Where a place of the piece is in the sheet now, asked from an element drawn in it: the text
   * above may have moved since it was drawn.
   */
  place: (element: HTMLElement, offset: number) => number | null
  /** A press on something with a window of its own (a citation, a formula) opens it, where it can. */
  opens?: (element: HTMLElement, from: number, open: (editor: EditorView) => void) => void
  /** Told where each drawn text and chip starts in the piece's source. */
  drawn?: (node: Node, from: number) => void
}

/**
 * A piece of plain text, with the marks that lie in it: the marked words are wrapped, with the
 * classes the editor gives the same marks in the text.
 */
function drawText(parent: HTMLElement, text: string, start: number, drawing: Drawing): void {
  const at = drawing.from === null ? null : drawing.from + start
  const marks =
    at === null ? [] : drawing.marks.filter((m) => m.from < at + text.length && m.to > at)
  if (at === null || marks.length === 0) {
    const node = document.createTextNode(text)
    drawing.drawn?.(node, start)
    parent.append(node)
    return
  }
  // The places where a mark starts or ends cut the text into runs that are each marked alike.
  const cuts = new Set([0, text.length])
  for (const mark of marks) {
    cuts.add(Math.max(0, mark.from - at))
    cuts.add(Math.min(text.length, mark.to - at))
  }
  const points = [...cuts].sort((x, y) => x - y)
  for (let i = 0; i + 1 < points.length; i += 1) {
    const [from, to] = [points[i]!, points[i + 1]!]
    const here = marks.filter((m) => m.from - at <= from && m.to - at >= to)
    const node = document.createTextNode(text.slice(from, to))
    drawing.drawn?.(node, start + from)
    if (here.length === 0) parent.append(node)
    else {
      const span = el('span', here.map((m) => m.kind).join(' '))
      const title = here.find((m) => m.title !== '')?.title
      const card = drawing.view.state.facet(cellMarkCard)
      // What the mark is about: a card with what can be done, or else its words as a tooltip. The
      // card asks for the place where the word is now, since the text above may have moved.
      if (title && card) {
        const offset = start + from
        attachChipTooltip(
          span,
          () => {
            const at = drawing.place(span, offset)
            return at === null ? null : card(drawing.view, at)
          },
          true,
        )
      } else if (title) span.title = title
      span.append(node)
      parent.append(span)
    }
  }
}

/**
 * A footnote in a cell: its mark with the number it has in the sheet, as in the text. A click opens
 * the note where the notes are written (in the margin, below the text, or in a card), not the cell.
 */
function noteMark(segment: { text: string; from: number }, drawing: Drawing): HTMLElement {
  const { view } = drawing
  const at = drawing.from === null ? null : drawing.from + segment.from
  const note = view.state.field(footnoteField, false)?.find((n) => n.from === at)
  const mark = el('sup', 'cm-footnote-marker')
  mark.dataset['noteMark'] = ''
  mark.textContent = note ? String(note.number) : '*'
  mark.title = segment.text
  mark.setAttribute('role', 'button')
  mark.setAttribute('aria-label', segment.text)
  mark.addEventListener('mousedown', (event) => {
    event.preventDefault()
    event.stopPropagation()
  })
  mark.addEventListener('click', (event) => {
    event.stopPropagation()
    const now = drawing.place(mark, segment.from)
    if (now !== null) openNote(view, now)
  })
  return mark
}

/** A cross-reference as the chip the text has for it: what the PDF prints, marked when it points at nothing. */
function refChip(label: string, supplement: string | null, view: EditorView): HTMLElement {
  const index = view.state.field(refField, false)
  const resolved = index ? resolve(index, label) : ({ state: 'missing' } as const)
  const chip = el('span', 'cm-xref' + (resolved.state === 'ok' ? '' : ` ${resolved.state}`))
  chip.textContent = refChipText(
    { from: 0, to: 0, label, supplement, long: false },
    resolved,
    view.state.facet(refConfig),
  )
  return chip
}

/** A code block as the text draws it: a box in the mono face, coloured by its language. */
function codeBlock(lang: string, code: string): HTMLElement {
  const box = el('pre', 'cm-table-code')
  let at = 0
  for (const token of highlightCode(lang, code)) {
    if (token.from > at) box.append(document.createTextNode(code.slice(at, token.from)))
    const span = el('span', token.className)
    span.textContent = code.slice(token.from, token.to)
    box.append(span)
    at = token.to
  }
  box.append(document.createTextNode(code.slice(at)))
  return box
}

/** A formula as the compiler draws it: at once if the drawing is known, its source until it comes. */
function formula(source: string, display: boolean, view: EditorView): HTMLElement {
  const node = el('span', 'cm-math-widget')
  node.dataset['block'] = 'false'
  node.setAttribute('role', 'math')
  node.setAttribute('aria-label', source)
  const { service } = view.state.facet(mathConfig)
  const options = { source, inline: true }
  const known = service?.peek(source, display)
  if (known) drawOutcome(node, known, options)
  else {
    drawSource(node, `$${source}$`)
    void service?.get(source, display).then((outcome) => {
      if (!node.isConnected) return
      drawOutcome(node, outcome, options)
      view.requestMeasure()
    })
  }
  return node
}

/**
 * The text of a piece with its quotation marks as the PDF prints them, one character for each, so
 * that a place in the text is still a place in the source.
 */
function withQuotes(segment: Extract<CellSegment, { kind: 'text' }>, view: EditorView): string {
  if (!segment.quotes) return segment.text
  const { marks } = view.state.facet(quoteConfig)
  let text = segment.text
  for (const mark of segment.quotes) {
    const at = mark.at - segment.from
    text = text.slice(0, at) + smartGlyph(mark, marks).trim().slice(0, 1) + text.slice(at + 1)
  }
  return text
}

/** `quoted`: the passages of the cell in quotation marks. */
export function drawSegments(
  parent: HTMLElement,
  segments: CellSegment[],
  drawing: Drawing,
  quoted: readonly QuotedText[],
): void {
  const { view } = drawing
  for (const [index, segment] of segments.entries()) {
    if (segment.kind === 'text') {
      // A code block is a box of its own: the empty lines that set it apart in the source are not
      // drawn as empty lines beside it.
      const before = segments[index - 1]?.kind === 'codeblock'
      const after = segments[index + 1]?.kind === 'codeblock'
      const lead = before ? (/^\s*\n/.exec(segment.text)?.[0].length ?? 0) : 0
      const text = withQuotes(segment, view).slice(lead)
      const kept = after ? text.replace(/\n\s*$/, '') : text
      const start = segment.from + lead
      for (const piece of cutAtQuoted(quoted, start, start + kept.length)) {
        const host = piece.quoted ? el('span', 'cm-quoted') : parent
        drawText(host, kept.slice(piece.from - start, piece.to - start), piece.from, drawing)
        if (host !== parent) parent.append(host)
      }
    } else if (segment.kind === 'cite') {
      const config = view.state.facet(citeConfig)
      const entry = config.lookup(segment.key)
      const chip = el('span', 'cm-cite' + (entry ? '' : ' missing'))
      chip.textContent = entry
        ? chipText(entry, {
            language: config.language,
            supplement: segment.supplement,
            form: segment.form,
          })
        : segment.key
      // A press on the chip opens the citation's own window, in the cell's editor.
      drawing.opens?.(chip, segment.from, (editor) => openCite(editor, segment.from))
      drawing.drawn?.(chip, segment.from)
      parent.append(chip)
    } else if (segment.kind === 'cites') {
      const config = view.state.facet(citeConfig)
      const next = segments[index + 1]
      const chip = chipElement(groupChipFor(segment.citations, config), config, {
        active: false,
        selected: false,
        ...chipSides(
          parent.textContent?.slice(-1) ?? '',
          next?.kind === 'text' ? next.text.slice(0, 1) : '',
        ),
      })
      drawing.opens?.(chip, segment.from, (editor) => openCite(editor, segment.from))
      drawing.drawn?.(chip, segment.from)
      parent.append(chip)
    } else if (segment.kind === 'note') parent.append(noteMark(segment, drawing))
    else if (segment.kind === 'ref') {
      const chip = refChip(segment.label, segment.supplement, view)
      drawing.drawn?.(chip, segment.from)
      parent.append(chip)
    } else if (segment.kind === 'math') {
      const drawn = formula(segment.source, segment.display, view)
      // A press on the formula opens its window, with its source and the drawing that follows it.
      drawing.opens?.(drawn, segment.from, (editor) => openMath(editor, segment.from + 1))
      drawing.drawn?.(drawn, segment.from)
      parent.append(drawn)
    } else if (segment.kind === 'code') {
      const code = el('code', 'cm-raw')
      code.textContent = segment.text
      parent.append(code)
    } else if (segment.kind === 'codeblock') parent.append(codeBlock(segment.lang, segment.text))
    else if (segment.kind === 'quote') {
      // A quote in the text has the quotation marks of the project's language, as the text draws
      // them; the sheet holds none.
      const { marks } = view.state.facet(quoteConfig)
      const depth = parent.closest('.cm-table-quote') ? 1 : 0
      const quote = el('span', 'cm-table-quote cm-quoted')
      quote.append(document.createTextNode(marks.open[depth]!))
      drawSegments(quote, segment.children, drawing, [])
      quote.append(document.createTextNode(marks.close[depth]!))
      parent.append(quote)
    } else {
      const node =
        segment.kind === 'highlight'
          ? el('span', 'cm-highlight')
          : el(segment.kind === 'emphasis' ? 'em' : 'strong')
      drawSegments(node, segment.children, drawing, quoted)
      parent.append(node)
    }
  }
}
