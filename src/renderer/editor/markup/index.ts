import { syntaxTree } from '@codemirror/language'
import { Prec, StateField } from '@codemirror/state'
import type { Extension, Facet } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { atomicKeys } from '../atomicKeys'
import { captionRefresh } from '../captionDrawing'
import { drawnField } from '../citeDrawn'
import { activeCiteField, citeConfig, citeField, missingField } from '../citeState'
import { codeConfig, codeField } from '../codeState'
import { activeCommentField, commentConfig, commentField, marginRoomField } from '../commentState'
import { excerptConfig, excerptField, formField, promptField, takenField } from '../excerptState'
import { figureConfig, figureField, figureGridField } from '../figureState'
import { activeNoteField, footnoteConfig, footnoteField } from '../footnoteState'
import { activeMathField, mathConfig, mathField } from '../mathState'
import { armedQuoteField, quoteConfig, quoteField, smartQuoteField } from '../quoteState'
import { activeQuestionField, questionConfig, questionField } from '../questionState'
import { activeRefField, refConfig, refField } from '../refState'
import { searchField } from '../search'
import { cellMarksField, tableConfig, tableField } from '../tableState'
import { build } from './build'
import type { Built } from './build'
import { labelsFacet, showSourceFacet } from './facets'
import type { MarkupLabels } from './facets'

export { labelsFacet, showSourceFacet }
export type { MarkupLabels }

/**
 * How simple Typst markup looks in the editor. Everything here is a decoration
 * over the plain source: nothing is stored in a hidden format, and the text is never changed.
 *
 * - Headings, emphasis, and strong keep their markers visible, dimmed. Only the text is styled. The
 *   signs of a heading hang in the margin, so its words start where the paragraphs do.
 * - Subscript, superscript, and small caps hide their wrapper like the marks of an inline quote.
 * - Code in the text hides its backticks like a highlight its marks; a code block is a box of lines
 *   in the mono face whose fences are hidden for good (`code.ts`).
 * - An item of a term list shows its term in bold and its description, without the slash and the
 *   colon, which the caret cannot enter.
 * - Highlights and list markers hide their syntax and show the styled result. A link and a block
 *   quote hide their wrapper for good (atomic, never revealed by touch).
 * - Block comments become small pills, or, while comments are shown beside the text, the comment
 *   symbol at their place (atomic, their words in a card in the margin). A `//` comment is shown as
 *   written, on a grey line.
 * - Wherever the selection touches hidden syntax of those, the raw source is shown again. "Show
 *   source" turns all hiding off.
 * - An inline quote shows the quotation marks of the project's language in place of its syntax. The
 *   marks go only with the last of the quote's words, never by a press next to them (`atomicKeys.ts`).
 * - Citations are chips, and like footnote markers, images, and formulas they never reveal their
 *   source by touch. They are atomic: the caret jumps over them, and Backspace or Delete next to one
 *   first selects it, a second press deletes it (see `atomicKeys.ts`). Their source can only be
 *   edited with "Quelltext" on.
 * - Text the parser does not understand carries no decoration at all, so it is shown as written.
 *
 * - The passages of an excerpt are blocks of their own (`excerpt.ts`), wherever they stand.
 *
 * The parts: `build.ts` walks the syntax tree and hands each node to the part that draws its kind:
 * `text.ts` (the simple markup), `chips.ts` (citations and cross-references), `quotes.ts`, and
 * `embeds.ts` (formulas, tables, images, footnotes). `builder.ts` collects what they draw, and
 * `layout.ts` decides from all of it what stays on one line and the space between lines.
 */

/** Every field `build` reads: a new value of one draws the text again. Keep in step with `build`. */
const FIELDS: readonly StateField<unknown>[] = [
  searchField,
  footnoteField,
  activeNoteField,
  figureField,
  figureGridField,
  mathField,
  activeMathField,
  quoteField,
  armedQuoteField,
  smartQuoteField,
  citeField,
  missingField,
  activeCiteField,
  drawnField,
  tableField,
  cellMarksField,
  refField,
  activeRefField,
  questionField,
  activeQuestionField,
  commentField,
  activeCommentField,
  marginRoomField,
  codeField,
  excerptField,
  formField,
  promptField,
  takenField,
]

/** Every facet `build` reads (a reconfiguration gives it a new value). */
const FACETS: readonly Facet<never, unknown>[] = [
  showSourceFacet,
  labelsFacet,
  footnoteConfig,
  figureConfig,
  mathConfig,
  quoteConfig,
  citeConfig,
  tableConfig,
  refConfig,
  commentConfig,
  questionConfig,
  codeConfig,
  excerptConfig,
]

const decorations = StateField.define<Built>({
  create: (state) => build(state),
  update(value, tr) {
    const { state, startState } = tr
    const changed =
      tr.docChanged ||
      tr.selection ||
      syntaxTree(state) !== syntaxTree(startState) ||
      FIELDS.some((field) => state.field(field, false) !== startState.field(field, false)) ||
      FACETS.some((facet) => state.facet(facet) !== startState.facet(facet))
    return changed ? build(tr.state) : value
  },
  provide: (field) => [
    EditorView.decorations.from(field, (built) => built.decorations),
    // Lower precedence than the marks of the search and the spelling check, which are then drawn
    // inside a ground and do not cut it (`splitGrounds`).
    Prec.low(EditorView.decorations.from(field, (built) => built.grounds)),
    // Outside the grounds, which keep their shape, and inside what stays on one line.
    Prec.low(EditorView.decorations.from(field, (built) => built.quoted)),
    // Lower precedence, so the marks wrap the widgets (and the images beside them).
    Prec.low(EditorView.decorations.from(field, (built) => built.together)),
    EditorView.atomicRanges.of((view) => view.state.field(field).atomic),
  ],
})

/** Styling for the classes above, from design tokens only. */
export const markupTheme = EditorView.theme({
  '.cm-marker': { color: 'var(--color-label-tertiary)', fontStyle: 'normal', fontWeight: '400' },
  // Syntax drawn as a widget or hidden stays on the line of the text it touches (`keepTogether`):
  // `pre` keeps the spaces as the line has them (`pre-wrap`), without the breaks.
  '.cm-together': { whiteSpace: 'pre' },
  '.cm-emphasis': { fontStyle: 'italic' },
  '.cm-strong': { fontWeight: '700' },
  '.cm-sub': { verticalAlign: 'sub', fontSize: '0.75em', lineHeight: '0' },
  '.cm-super': { verticalAlign: 'super', fontSize: '0.75em', lineHeight: '0' },
  '.cm-smallcaps': { fontVariantCaps: 'small-caps' },
  '.cm-line.cm-heading': { fontWeight: '600' },
  '.cm-line.cm-heading-1': { fontSize: '1.55em', lineHeight: '1.3', paddingTop: '0.6em' },
  '.cm-line.cm-heading-2': { fontSize: '1.3em', lineHeight: '1.35', paddingTop: '0.5em' },
  '.cm-line.cm-heading-3': { fontSize: '1.12em', lineHeight: '1.4', paddingTop: '0.4em' },
  '.cm-line.cm-heading-4, .cm-line.cm-heading-5, .cm-line.cm-heading-6': { fontStyle: 'italic' },
  '.cm-highlight': { backgroundColor: 'var(--color-mark-text)', borderRadius: 'var(--r-sm)' },
  '.cm-comment': { color: 'var(--color-label-secondary)', fontStyle: 'italic' },
  // The ground of a `//` line is drawn by a box behind it, so it can reach past the line without
  // changing its height: half the paragraph gap above and below (the line's own gap above it is the
  // whole gap), and 20px beyond the text on both sides. Lines of comments one after another meet.
  '.cm-line.cm-comment-line': { position: 'relative' },
  '.cm-comment-line-text': { color: 'var(--color-label-secondary)' },
  // A line with no gap above it (the first) has the box reach up the same distance from its text.
  '.cm-line.cm-comment-line:not(.cm-spaced)::before': {
    top: 'calc(var(--paragraph-gap-writing) / -2)',
  },
  '.cm-line.cm-comment-line::before': {
    content: '""',
    position: 'absolute',
    zIndex: '-1',
    top: 'calc(var(--paragraph-gap-writing) / 2)',
    bottom: 'calc(var(--paragraph-gap-writing) / -2)',
    left: 'calc(var(--sp-16) * -1 - var(--sp-4))',
    right: 'calc(var(--sp-16) * -1 - var(--sp-4))',
    backgroundColor: 'var(--color-comment-line)',
    borderRadius: 'var(--r-sm)',
    pointerEvents: 'none',
  },
  // Comments on lines right under each other are one ground: the boxes end where the lines meet,
  // and do not lie over one another, which showed as darker stripes.
  '.cm-line.cm-comment-line:has(+ .cm-comment-line:not(.cm-spaced))::before': {
    bottom: '0',
    borderBottomLeftRadius: '0',
    borderBottomRightRadius: '0',
  },
  '.cm-line.cm-comment-line + .cm-comment-line:not(.cm-spaced)::before': {
    top: '0',
    borderTopLeftRadius: '0',
    borderTopRightRadius: '0',
  },
  '.cm-comment-pill': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 'var(--sp-4)',
    // It stands right behind the text, with no space: the gap is its margin.
    marginLeft: 'var(--sp-4)',
    padding: '1px var(--sp-4)',
    borderRadius: 'var(--r-sm)',
    backgroundColor: 'var(--color-panel)',
    color: 'var(--color-label-secondary)',
    fontFamily: 'var(--font-ui)',
    fontSize: '0.72em',
    lineHeight: '1.5',
    verticalAlign: 'baseline',
    cursor: 'text',
  },
  '.cm-link': { color: 'var(--color-accent)', textDecoration: 'underline' },
  '.cm-func': { color: 'var(--color-accent)' },
  '.cm-args': { color: 'var(--color-label-secondary)' },
  '.cm-label, .cm-ref': { color: 'var(--color-accent)' },
  '.cm-math': { color: 'var(--color-label-secondary)' },
  '.cm-code': {
    fontFamily: 'var(--font-mono)',
    fontSize: '0.88em',
    color: 'var(--color-label-secondary)',
  },
  // Code in the text: the mono face on the faint ground of a code block, as high as the letters
  // around it.
  '.cm-raw': {
    padding: '1px 0.2em',
    borderRadius: 'var(--r-sm)',
    backgroundColor: 'var(--color-code-text)',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.84em',
  },
  // A ground cut into pieces where a letter is kept with the mark after it (`splitGrounds`): the
  // pieces are one box, without rounding or space where the ground goes on.
  '.cm-cut-before': {
    paddingLeft: '0',
    borderTopLeftRadius: '0',
    borderBottomLeftRadius: '0',
  },
  '.cm-cut-after': {
    paddingRight: '0',
    borderTopRightRadius: '0',
    borderBottomRightRadius: '0',
  },
  // A code block: its lines are one box in the mono face. The space inside the box is on its first
  // and last line, where its corners are rounded.
  '.cm-line.cm-code-block': {
    position: 'relative',
    padding: '0 var(--sp-16) 0 var(--code-gutter)',
    // The numbers of the lines stand in a column of their own, wide enough for three digits.
    '--code-gutter': 'calc(var(--sp-16) + 2.4em)',
    backgroundColor: 'var(--color-panel)',
    fontFamily: 'var(--font-mono)',
    fontSize: '0.84em',
    lineHeight: '1.6',
    fontVariantLigatures: 'none',
    tabSize: '4',
    // A line's height is a fraction of a pixel, which would show as a hairline between two lines.
    boxShadow: '0 1px 0 var(--color-panel)',
  },
  '.cm-line.cm-code-block.cm-code-last': { boxShadow: 'none' },
  // The number of a line of code, at the left of its first row; not part of the text.
  '.cm-line.cm-code-block[data-code-line]::before': {
    content: 'attr(data-code-line)',
    position: 'absolute',
    left: '0',
    width: 'calc(var(--code-gutter) - var(--sp-12))',
    color: 'var(--color-label-tertiary)',
    fontVariantNumeric: 'tabular-nums',
    textAlign: 'right',
    userSelect: 'none',
    pointerEvents: 'none',
  },
  // The editor draws its selection behind the text, where the ground of the box would hide it: in
  // a code block the selection is the system's own, on top of the ground.
  '.cm-content .cm-line.cm-code-block::selection, .cm-content .cm-line.cm-code-block ::selection': {
    backgroundColor: 'var(--color-selection) !important',
  },
  '.cm-line.cm-code-block .cm-raw': {
    padding: '0',
    backgroundColor: 'transparent',
    fontSize: 'inherit',
  },
  '.cm-line.cm-code-first': {
    paddingTop: 'var(--sp-12)',
    borderTopLeftRadius: 'var(--r-md)',
    borderTopRightRadius: 'var(--r-md)',
  },
  '.cm-line.cm-code-last': {
    paddingBottom: 'var(--sp-12)',
    borderBottomLeftRadius: 'var(--r-md)',
    borderBottomRightRadius: 'var(--r-md)',
  },
  // Chosen whole by Backspace or Delete next to its edge: on the selection's ground.
  '.cm-line.cm-code-selected': { backgroundColor: 'var(--color-selection)' },
  // A block quote: a fine rule, the faint ground of a quote, and the ink of the text, of which it is
  // a part. The room inside is on its first and last line, as a code block's is.
  '.cm-line.cm-quote': {
    paddingLeft: 'var(--sp-16)',
    paddingRight: 'var(--sp-12)',
    borderLeft: '2px solid var(--color-field-border)',
    backgroundColor: 'var(--color-quote)',
  },
  '.cm-line.cm-quote-first': {
    paddingTop: 'var(--sp-4)',
    borderTopRightRadius: 'var(--r-md)',
  },
  '.cm-line.cm-quote-last': {
    paddingBottom: 'var(--sp-4)',
    borderBottomRightRadius: 'var(--r-md)',
  },
  // The block quote the caret is in has its rule in the accent; one marked for removal (a press next
  // to its edge, see `atomicKeys.ts`) is on the selection's ground until the next press.
  '.cm-line.cm-quote.cm-quote-current': { borderLeftColor: 'var(--color-accent)' },
  '.cm-line.cm-quote-armed': { backgroundColor: 'var(--color-selection)' },
  // A translation: a block quote like its original, its name at the right of its first line.
  // (It stands before the words, so it floats beside the first of them and not behind the last.)
  '.cm-line.cm-quote-translation-first::before': {
    content: 'attr(data-label)',
    float: 'right',
    marginLeft: 'var(--sp-8)',
    font: 'var(--type-caption)',
    // As high as a line of the text, so it stands in the middle of the first one.
    lineHeight: 'calc(var(--text-writing) * var(--line-writing))',
    color: 'var(--color-label-secondary)',
  },
  // An epigraph (motto): set apart, right-aligned and italic, with no rule beside it.
  '.cm-line.cm-epigraph': {
    paddingLeft: 'calc(var(--sp-32) + var(--sp-16))',
    fontStyle: 'italic',
    color: 'var(--color-label-secondary)',
    textAlign: 'right',
  },
  '.cm-line.cm-list': { textIndent: 'calc(var(--sp-16) * -1)' },
  '.cm-line.cm-list-1': { paddingLeft: 'calc(var(--sp-16) * 2)' },
  '.cm-line.cm-list-2': { paddingLeft: 'calc(var(--sp-16) * 3)' },
  '.cm-line.cm-list-3': { paddingLeft: 'calc(var(--sp-16) * 4)' },
  '.cm-line.cm-list-4': { paddingLeft: 'calc(var(--sp-16) * 5)' },
  '.cm-line.cm-list-5': { paddingLeft: 'calc(var(--sp-16) * 6)' },
  // An item of a term list: the term in bold at the left, and every row after the first indented.
  '.cm-line.cm-term': {
    paddingLeft: 'var(--sp-32)',
    textIndent: 'calc(var(--sp-32) * -1)',
  },
  '.cm-line.cm-term-more': { paddingLeft: 'var(--sp-32)' },
  // The indent is the line's alone. It is inherited, and a box in the line (a citation, a formula,
  // the card under it) would move its own words by it, out of its left edge.
  '.cm-line.cm-list > *, .cm-line.cm-term > *': { textIndent: '0' },
  '.cm-term-name': { fontWeight: '600' },
  '.cm-term-gap': { display: 'inline-block', width: '0.6em' },
  '.cm-term-placeholder': { color: 'var(--color-label-tertiary)' },
  '.cm-list-marker': {
    display: 'inline-block',
    width: 'var(--sp-16)',
    color: 'var(--color-label-tertiary)',
    textAlign: 'left',
  },
})

/** The extensions for rendering markup. Put them in a Compartment to change `showSource` later. */
export function markupExtension(options: { showSource: boolean; labels: MarkupLabels }): Extension {
  return [
    showSourceFacet.of(options.showSource),
    labelsFacet.of(options.labels),
    codeField,
    smartQuoteField,
    decorations,
    captionRefresh,
    atomicKeys((state) => state.field(decorations, false)?.atomic),
    markupTheme,
  ]
}
