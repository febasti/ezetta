import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'

/** The writing surface, from design tokens only. Shared by the editor and the continuous view. */
export const writingTheme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--color-window)', color: 'var(--color-label)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': {
    fontFamily: 'var(--font-writing)',
    fontSize: 'var(--text-writing)',
    lineHeight: 'var(--line-writing)',
    overflow: 'auto',
  },
  '.cm-content': {
    maxWidth: 'calc(var(--measure-writing) + var(--sp-16))',
    boxSizing: 'border-box',
    // As wide as its pane at most: a table wider than that scrolls in itself, and would otherwise
    // widen all of the text with it, whose lines were cut off at the pane's edge.
    minWidth: '0',
    margin: '0 auto',
    // At the left the signs of a heading hang; the right has the same room, so the text is centred.
    padding: 'var(--sp-32) var(--sp-32) 30vh',
    caretColor: 'var(--color-label)',
  },
  '.cm-line': { padding: '0' },
  // The signs of a heading (`=`, `==`), with the space behind them, take no room in the line: they
  // hang in the margin, all at one small size, and end where the words begin. A level's width is
  // what its signs need in the widest of the writing faces.
  '.cm-heading-sign': {
    display: 'inline-block',
    boxSizing: 'border-box',
    width: 'calc(var(--sign-width) + 2px)',
    marginLeft: 'calc(-1 * var(--sign-width) - 2px)',
    paddingRight: '2px',
    fontSize: 'min(calc(var(--text-writing) * 0.74), 13px)',
    verticalAlign: '0.12em',
    textAlign: 'right',
    whiteSpace: 'pre',
  },
  '.cm-heading-sign-1': { '--sign-width': '1.2em' },
  '.cm-heading-sign-2': { '--sign-width': '1.8em' },
  '.cm-heading-sign-3': { '--sign-width': '2.4em' },
  '.cm-heading-sign-4': { '--sign-width': '3em' },
  // The writer's space at every line break: a blank line is that tall, and a line that follows
  // another directly is set off by it. The markup decides which lines these are, from the text
  // (`lineSpacing` in `markup/layout.ts`): a style that looks at the neighbouring lines in the DOM makes
  // CodeMirror's heights jump while scrolling.
  '.cm-line.cm-blank': { lineHeight: 'var(--paragraph-gap-writing)' },
  // The empty line between two paragraphs is the gap between them.
  '.cm-line.cm-gap': { lineHeight: 'var(--paragraph-gap-writing)' },
  '.cm-line.cm-spaced': { paddingTop: 'var(--paragraph-gap-writing)' },
  // A heading keeps its own space above and adds the gap when it directly follows a line.
  '.cm-line.cm-spaced.cm-heading': { paddingTop: 'calc(0.5em + var(--paragraph-gap-writing))' },
  // The rule beside a quote runs through its padding, so the gap before a quote belongs to the line
  // above it: the rule starts at the quote's first line and does not reach up into the line break.
  // (Not a margin, which CodeMirror would leave out of the line's height.)
  '.cm-line.cm-before-quote': { paddingBottom: 'var(--paragraph-gap-writing)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--color-label)' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground':
    {
      backgroundColor: 'var(--color-selection)',
    },
  // The menus that `@` and `/` open (CodeMirror's completion list): the foundation's popover with the kit's
  // rows (kit/dom.css), the row the keys are on on the selection's ground.
  '.cm-tooltip.cm-tooltip-autocomplete': {
    overflow: 'hidden',
    border: '0',
    borderRadius: 'var(--r-lg)',
    background: 'var(--color-window)',
    boxShadow: 'var(--shadow-float)',
    color: 'var(--color-label)',
    font: 'var(--type-body)',
  },
  // The list scrolls inside the menu's rounded corners: a clear band above and below it as deep as
  // the corner keeps the scrollbar's ends whole (macOS draws it to the very edge of the list).
  '.cm-tooltip.cm-tooltip-autocomplete > ul': {
    maxHeight: '16em',
    padding: '0 var(--sp-4)',
    borderBlock: 'var(--r-lg) solid transparent',
    font: 'var(--type-body)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
    display: 'flex',
    alignItems: 'center',
    gap: 'var(--sp-8)',
    minHeight: 'var(--row-single)',
    padding: '0 var(--sp-8)',
    borderRadius: 'var(--r-md)',
    color: 'var(--color-label)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    background: 'var(--color-selection)',
    color: 'var(--color-label)',
  },
  // The headings of the slash menu's groups ("Absatz", "Einfügen").
  '.cm-tooltip.cm-tooltip-autocomplete > ul > completion-section': {
    display: 'block',
    padding: 'var(--sp-8) var(--sp-8) var(--sp-4)',
    border: '0',
    opacity: '1',
    color: 'var(--color-label-secondary)',
    font: 'var(--type-caption)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > completion-section:first-child': {
    paddingTop: 'var(--sp-4)',
  },
  '.cm-completionKind': { flex: 'none', color: 'var(--color-label-tertiary)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionKind': {
    color: 'var(--color-accent)',
  },
  '.cm-completionLabel': { font: 'var(--type-emphasis)' },
  '.cm-completionDetail': {
    marginLeft: 'auto',
    color: 'var(--color-label-secondary)',
    font: 'var(--type-caption)',
    fontStyle: 'normal',
  },
  // The `@` menu: rows of two lines as in the cards it leads into, a picture before them (its look
  // is `ui/refs.css`), and a hairline between its two groups.
  '.cm-tooltip.cm-tooltip-autocomplete.cm-at-menu > ul': {
    width: 'min(440px, 90vw)',
    maxWidth: 'none',
    maxHeight: '460px',
    borderBlockWidth: 'var(--sp-4)',
  },
  '.cm-tooltip.cm-tooltip-autocomplete.cm-at-menu > ul > li': {
    display: 'grid',
    gridTemplateColumns: '40px minmax(0, 1fr) auto',
    gridTemplateAreas: '"pic name side" "pic title side"',
    alignContent: 'center',
    gap: '0 var(--sp-8)',
    minHeight: '40px',
    lineHeight: '16px',
  },
  '.cm-tooltip.cm-tooltip-autocomplete.cm-at-menu > ul > li.more': {
    gridTemplateAreas: '"pic name side"',
    minHeight: 'var(--row-single)',
  },
  '.cm-at-row .pic': { gridArea: 'pic' },
  '.cm-at-row .cm-completionLabel, .cm-at-title': {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    lineHeight: '16px',
    // Room for the line under the letters typed, which would be cut off.
    paddingBottom: '2px',
    marginBottom: '-2px',
  },
  '.cm-at-row .cm-completionLabel': { gridArea: 'name' },
  '.cm-at-row.more .cm-completionLabel': {
    font: 'var(--type-body)',
    color: 'var(--color-label-secondary)',
  },
  '.cm-at-title': { gridArea: 'title', color: 'var(--color-label-secondary)' },
  '.cm-at-side': {
    gridArea: 'side',
    color: 'var(--color-label-secondary)',
    font: 'var(--type-caption)',
    fontVariantNumeric: 'tabular-nums',
  },
  '.cm-at-row .cm-completionMatchedText, .cm-at-title mark': {
    background: 'none',
    color: 'inherit',
    textDecoration: 'underline 1.5px var(--color-accent)',
    textUnderlineOffset: '2px',
  },
  '.cm-at-menu completion-section .count': {
    marginLeft: 'calc(var(--sp-12) / 2)',
    fontVariantNumeric: 'tabular-nums',
  },
  // The slash menu: wider and taller than the `@` menu, its names in the text's weight with the
  // letters typed marked in the accent, and a hairline between its two groups.
  '.cm-tooltip.cm-tooltip-autocomplete.cm-slash-menu > ul': {
    minWidth: 'calc(var(--sp-32) * 9)',
    maxHeight: 'calc(var(--row-single) * 12)',
  },
  '.cm-slash-menu .cm-completionLabel': { font: 'var(--type-body)' },
  '.cm-slash-menu .cm-completionMatchedText': {
    textDecoration: 'none',
    color: 'var(--color-accent)',
  },
  '.cm-placeholder': { color: 'var(--color-label-tertiary)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > completion-section:not(:first-child)': {
    marginTop: 'var(--sp-4)',
    borderTop: '1px solid var(--color-separator)',
  },
  '.cm-tooltip.cm-completionInfo': {
    maxWidth: '24em',
    padding: 'var(--sp-8) var(--sp-12)',
    border: '0',
    borderRadius: 'var(--r-md)',
    background: 'var(--color-window)',
    boxShadow: 'var(--shadow-float)',
    color: 'var(--color-label-secondary)',
    font: 'var(--type-caption)',
  },
})

/** The main process hands the page a fresh nonce; CodeMirror needs it for the styles it injects. */
export function cspNonceExtension(): Extension[] {
  const value = document.querySelector<HTMLMetaElement>('meta[name="csp-nonce"]')?.content
  return value && !value.startsWith('__') ? [EditorView.cspNonce.of(value)] : []
}

/** Spell-check is LanguageTool's job; the browser's is off. */
export const noBrowserProofing = (lang: string, label: string): Extension =>
  EditorView.contentAttributes.of({
    spellcheck: 'false',
    autocorrect: 'off',
    autocapitalize: 'off',
    lang,
    'aria-label': label,
  })
