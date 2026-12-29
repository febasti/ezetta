import {
  cursorLineDown,
  cursorLineUp,
  redo,
  selectLineDown,
  selectLineUp,
  undo,
} from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import { EditorSelection } from '@codemirror/state'
import type { EditorView, KeyBinding } from '@codemirror/view'
import {
  continueList,
  indentListItems,
  insertComment,
  insertDivider,
  insertFootnote,
  linkAt,
  removeLink,
  setLink,
  setParagraphStyle,
  toggleInline,
} from '@core/typst/edit'
import type { EditInput, EditResult, InlineKind, ParagraphStyle } from '@core/typst/edit'
import { indentCode, insertCodeBlock, leaveCodeBlock, toggleInlineCode } from '@core/typst/code'
import { footnoteAt } from '@core/typst/footnotes'
import { continueTerms, stepInTerm } from '@core/typst/terms'
import {
  joinBackward,
  joinForward,
  lineBreak,
  lineBreakHere,
  newParagraph,
} from '@core/typst/paragraphs'
import {
  addTranslation,
  blockQuoteAt,
  inlineQuoteAt,
  leaveBlockQuote,
  quoteToBlock,
  quoteToInline,
  toggleInlineQuote,
} from '@core/typst/quotes'
import { commentField, commentsBeside, openComment } from '../../editor/commentState'
import { footnoteField, openNote } from '../../editor/footnoteState'
import type { NoteView } from '../../editor/footnoteState'
import { citeField } from '../../editor/citeState'
import { quoteConfig, quoteField, smartQuoteField } from '../../editor/quoteState'
import { citedPair, longPair, pairAround, pairAsQuote, togglePair } from '@core/typst/quoteTyping'
import { overGaps } from '../../editor/paragraphCaret'
import { showSourceFacet } from '../../editor/markup'
import { chooseCitation } from './citations'
import { chooseCrossReference } from './crossRefCommand'
import { askLiterature } from './questionCommand'
import { insertTableCommand } from './tables'
import { linkField } from './linkAddress.svelte'
import type { LinkPlace } from './linkAddress.svelte'
import { insertFormulaCommand } from './formulas'
import { chooseAndInsert, insertGridCommand, insertPlaceholder } from './images'
import { i18n } from '../../i18n/i18n.svelte'
import type { MessageKey } from '../../i18n/translate'
import type { IconName } from '../../ui/Icon.svelte'
import type { MenuItem } from '../../lib/menu.svelte'
import type { Shortcut } from '../../lib/shortcut'
import { keybindings } from '../../lib/keybindings.svelte'
import { exceptOnWindows, toCodeMirrorKey } from '../../lib/shortcut'

/** Commands that change the text of the open sheet. Each applies a pure function from
 * `src/core/typst/edit.ts` as one transaction, so undo and redo work. */
export type EditorCommandId =
  | 'undo'
  | 'redo'
  | 'emphasis'
  | 'strong'
  | 'highlight'
  | 'subscript'
  | 'superscript'
  | 'smallcaps'
  | 'comment'
  | 'question'
  | 'link'
  | 'footnote'
  | 'figure'
  | 'inline-image'
  | 'figure-grid'
  | 'citation'
  | 'cross-reference'
  | 'table'
  | 'formula'
  | 'formula-display'
  | 'divider'
  | 'code'
  | 'code-block'
  | 'line-break'
  | 'style-text'
  | 'style-heading-1'
  | 'style-heading-2'
  | 'style-heading-3'
  | 'style-heading-4'
  | 'style-bullet'
  | 'style-numbered'
  | 'style-term'
  | 'style-quote'
  | 'style-epigraph'
  | 'quote-inline'
  | 'quote-translation'

export interface EditorCommand {
  id: EditorCommandId
  label: () => string
  /** The shortcut it has now: the writer's choice, else the default. */
  shortcut?: Shortcut | undefined
  /** The shortcut it comes with. */
  defaultShortcut?: Shortcut | undefined
  run: (view: EditorView) => void | Promise<void>
}

function inputOf(view: EditorView): EditInput {
  const { from, to } = view.state.selection.main
  return { doc: view.state.doc.toString(), tree: syntaxTree(view.state), from, to }
}

function apply(view: EditorView, result: EditResult): void {
  const { anchor, head } = view.state.selection.main
  if (result.changes.length === 0 && result.anchor === anchor && result.head === head) return
  view.dispatch({
    changes: result.changes,
    selection: EditorSelection.single(result.anchor, result.head),
    scrollIntoView: true,
    userEvent: 'input.format',
  })
}

const inline = (
  id: EditorCommandId,
  label: MessageKey,
  kind: InlineKind,
  shortcut?: Shortcut,
): EditorCommand => ({
  id,
  label: () => i18n.t(label),
  ...(shortcut ? { shortcut } : {}),
  run: (view) => apply(view, toggleInline(inputOf(view), kind)),
})

const paragraph = (
  id: EditorCommandId,
  style: ParagraphStyle,
  label: () => string,
  shortcut?: Shortcut,
): EditorCommand => ({
  id,
  label,
  ...(shortcut ? { shortcut } : {}),
  run: (view) => apply(view, setParagraphStyle(inputOf(view), style)),
})

/**
 * The key of a paragraph style that has a digit: with Option on a Mac and with Alt on Linux, as
 * other writing programs have it, and with Shift on Windows (see `exceptOnWindows`).
 */
const digitKey = (digit: string): Shortcut =>
  exceptOnWindows({ key: digit, alt: true }, { key: digit, shift: true })

const heading = (level: number): EditorCommand =>
  paragraph(
    `style-heading-${level}` as EditorCommandId,
    { kind: 'heading', level },
    () => i18n.t('cmd.styleHeading', { level }),
    level <= 3 ? digitKey(String(level)) : undefined,
  )

/** Applies an inserted note and returns it. */
function created(view: EditorView, result: EditResult): NoteView | undefined {
  apply(view, result)
  return view.state.field(footnoteField).find((note) => note.contentFrom === result.anchor)
}

const DEFAULT_EDITOR_COMMANDS: readonly EditorCommand[] = [
  // Undo and redo are bound by CodeMirror's own history keymap, so they have no shortcut here.
  { id: 'undo', label: () => i18n.t('cmd.undo'), run: (view) => void undo(view) },
  { id: 'redo', label: () => i18n.t('cmd.redo'), run: (view) => void redo(view) },
  inline('emphasis', 'cmd.emphasis', 'emphasis', { key: 'i' }),
  inline('strong', 'cmd.strong', 'strong', { key: 'b' }),
  inline('highlight', 'cmd.highlight', 'highlight', { key: 'h', shift: true }),
  // No shortcut: Cmd+, is the settings (macOS), and no other key is chosen yet.
  inline('subscript', 'cmd.subscript', 'subscript'),
  inline('superscript', 'cmd.superscript', 'superscript', { key: '.' }),
  inline('smallcaps', 'cmd.smallcaps', 'smallcaps'),
  {
    id: 'comment',
    label: () => i18n.t('cmd.comment'),
    shortcut: { key: 'm', shift: true },
    run: (view) => {
      apply(view, insertComment(inputOf(view)))
      // Beside the text a comment is written in its card: the caret steps out of it, and the
      // symbol shows at its place.
      const { head } = view.state.selection.main
      const comment = commentsBeside(view.state)
        ? view.state.field(commentField).find((c) => c.from < head && head < c.to)
        : undefined
      if (!comment) return
      view.dispatch({ selection: { anchor: comment.to } })
      openComment(view, comment.from)
    },
  },
  {
    id: 'question',
    label: () => i18n.t('cmd.question'),
    run: (view) => askLiterature(view),
  },
  {
    id: 'link',
    label: () => i18n.t('cmd.link'),
    shortcut: { key: 'k', shift: true },
    run: (view) => promptLink(view),
  },
  {
    id: 'footnote',
    label: () => i18n.t('cmd.footnote'),
    shortcut: { key: 'f', alt: true },
    run: (view) => {
      // On an existing note this opens its editor; elsewhere it inserts an empty note and opens that.
      const { from, to } = view.state.selection.main
      const existing = footnoteAt(view.state.field(footnoteField), from, to)
      const note = existing ?? created(view, insertFootnote(inputOf(view)))
      if (!note) return
      // The note edits in its own popover, so the main caret steps out and the marker shows.
      view.dispatch({ selection: { anchor: note.to } })
      openNote(view, note.from)
    },
  },
  {
    id: 'figure',
    label: () => i18n.t('cmd.figure'),
    shortcut: { key: 'b', alt: true },
    run: (view) => insertPlaceholder(view),
  },
  {
    id: 'table',
    label: () => i18n.t('cmd.table'),
    run: (view) => insertTableCommand(view),
  },
  {
    id: 'citation',
    label: () => i18n.t('cmd.citation'),
    shortcut: { key: 'c', alt: true },
    run: (view) => chooseCitation(view),
  },
  {
    id: 'cross-reference',
    label: () => i18n.t('cmd.crossReference'),
    shortcut: { key: 'r', alt: true },
    run: (view) => chooseCrossReference(view),
  },
  {
    id: 'formula',
    label: () => i18n.t('cmd.formula'),
    // On Windows the key of the dollar sign, which a formula is written with.
    shortcut: exceptOnWindows({ key: 'm', alt: true }, { key: '4', shift: true }),
    run: (view) => insertFormulaCommand(view, false),
  },
  {
    id: 'formula-display',
    label: () => i18n.t('cmd.formulaDisplay'),
    run: (view) => insertFormulaCommand(view, true),
  },
  {
    id: 'inline-image',
    label: () => i18n.t('cmd.inlineImage'),
    run: (view) => chooseAndInsert(view, 'inline'),
  },
  {
    id: 'figure-grid',
    label: () => i18n.t('cmd.figureGrid'),
    run: (view) => insertGridCommand(view),
  },
  {
    id: 'divider',
    label: () => i18n.t('cmd.divider'),
    run: (view) => apply(view, insertDivider(inputOf(view))),
  },
  {
    id: 'code',
    label: () => i18n.t('cmd.code'),
    shortcut: { key: 'e' },
    run: (view) => apply(view, toggleInlineCode(inputOf(view))),
  },
  {
    id: 'code-block',
    label: () => i18n.t('cmd.codeBlock'),
    run: (view) => apply(view, insertCodeBlock(inputOf(view))),
  },
  // Shift+Enter is its key in the text (`paragraphKeymap`); as a command (the slash menu)
  // it also works at the start of a paragraph, which it makes the next line of the one above.
  {
    id: 'line-break',
    label: () => i18n.t('cmd.lineBreak'),
    run: (view) => {
      const result = lineBreakHere(inputOf(view))
      if (result) apply(view, result)
    },
  },
  paragraph('style-text', { kind: 'text' }, () => i18n.t('cmd.styleText'), digitKey('0')),
  heading(1),
  heading(2),
  heading(3),
  heading(4),
  paragraph('style-bullet', { kind: 'bullet' }, () => i18n.t('cmd.styleBullet'), {
    key: '8',
    shift: true,
  }),
  paragraph('style-numbered', { kind: 'numbered' }, () => i18n.t('cmd.styleNumbered'), {
    key: '7',
    shift: true,
  }),
  paragraph('style-term', { kind: 'term' }, () => i18n.t('cmd.styleTerm'), {
    key: '9',
    shift: true,
  }),
  quoteAsBlock(),
  paragraph('style-epigraph', { kind: 'epigraph' }, () => i18n.t('cmd.styleEpigraph')),
  quoteAsInline(),
  quoteTranslation(),
]

/**
 * The commands as the menus, the toolbar and the keymap read them: `shortcut` is looked up each
 * time, so a shortcut the writer sets in the settings applies at once. The id of a command in the
 * writer's choices is `editor-` and its own.
 */
export const editorCommands: readonly EditorCommand[] = DEFAULT_EDITOR_COMMANDS.map((command) => ({
  ...command,
  defaultShortcut: command.shortcut,
  get shortcut(): Shortcut | undefined {
    return keybindings.of(`editor-${command.id}`, command.shortcut)
  },
}))

/**
 * Block quote (the paragraph style). In an inline quote it makes that quote a block of its own
 * instead; elsewhere it toggles the paragraph style like the other styles.
 */
function quoteAsBlock(): EditorCommand {
  const style = paragraph(
    'style-quote',
    { kind: 'quote' },
    () => i18n.t('cmd.styleQuote'),
    exceptOnWindows({ key: 'q', alt: true }, { key: 'q', shift: true }),
  )
  return {
    ...style,
    run: (view) => {
      const { from, to } = view.state.selection.main
      const doc = view.state.doc.toString()
      const citations = view.state.field(citeField)
      // A quotation in marks becomes a block quote when it is long or has its source behind it;
      // a short one, as in dialogue, leaves it to the paragraph.
      const pair = pairAround(view.state.field(smartQuoteField, false) ?? [], from, to)
      const long = (open: NonNullable<typeof pair>): boolean =>
        longPair(doc, open, view.state.facet(quoteConfig).blockFromWords) !== null ||
        citedPair(doc, open, citations)
      const quote =
        inlineQuoteAt(view.state.field(quoteField), from, to) ??
        (pair && long(pair) ? pairAsQuote(doc, pair) : null)
      const result = quote ? quoteToBlock(doc, quote, citations) : null
      if (!result) return style.run(view)
      view.dispatch({
        changes: result.edit,
        selection: { anchor: result.caret },
        scrollIntoView: true,
        userEvent: 'input.format',
      })
      return undefined
    },
  }
}

/**
 * Quote in the text. On a selection it puts it in quotation marks, in a pair of marks (or a `#quote`
 * of an older version) it takes them off, and in a block quote it makes that a quotation in the text
 * (when it is one paragraph).
 */
function quoteAsInline(): EditorCommand {
  return {
    id: 'quote-inline',
    label: () => i18n.t('cmd.quoteInline'),
    shortcut: { key: 'g', alt: true },
    run: (view) => {
      const { from, to } = view.state.selection.main
      const quotes = view.state.field(quoteField)
      const block = quotes.find((q) => q.block && q.from <= from && q.to >= to)
      const edits = block
        ? quoteToInline(view.state.doc.toString(), block, view.state.field(citeField))
        : null
      if (edits) return void view.dispatch({ changes: edits, userEvent: 'input.format' })
      if (inlineQuoteAt(quotes, from, to)) apply(view, toggleInlineQuote(inputOf(view)))
      else {
        const made = togglePair(inputOf(view))
        if (made) apply(view, made)
      }
      return undefined
    },
  }
}

/** Adds a translation behind the block quote the caret is in, and puts the caret in it. */
function quoteTranslation(): EditorCommand {
  return {
    id: 'quote-translation',
    label: () => i18n.t('cmd.quoteTranslation'),
    run: (view) => {
      const quotes = view.state.field(quoteField)
      const quote = blockQuoteAt(quotes, view.state.selection.main.head)
      const made = quote ? addTranslation(view.state.doc.toString(), quotes, quote) : null
      if (!made) return
      view.dispatch({
        changes: made.edit,
        selection: { anchor: made.caret },
        scrollIntoView: true,
        userEvent: 'input.format',
      })
    },
  }
}

export function runEditorCommand(view: EditorView, id: EditorCommandId): void {
  const command = editorCommands.find((c) => c.id === id)
  if (command) void command.run(view)
}

/**
 * Asks for the address of the link at the caret of `view`, or of a new one around what is chosen
 * there, in a field at the words, and writes it. The text and the place are taken before the
 * question: the question takes the focus, and a small editor (a note that is being written) closes
 * when it loses it. `write` then puts the result where that editor's text stands in the sheet (or
 * goes back there, for a result without a change); without it the result goes into `view`. `left`
 * says that the writer has gone on somewhere else, where the caret and the focus are to stay.
 */
export async function promptLink(
  view: EditorView,
  write: (result: EditResult, left: boolean) => void = (result, left) => {
    if (left) {
      view.dispatch({ changes: result.changes, userEvent: 'input.format' })
      return
    }
    view.focus()
    apply(view, result)
  },
): Promise<void> {
  const asked = inputOf(view)
  const { doc } = view.state
  const existing = linkAt(asked)
  const rect = (): ReturnType<LinkPlace> => {
    const { main } = view.state.selection
    return view.dom.isConnected ? view.coordsAtPos(main.from, main.empty ? -1 : 1) : null
  }
  // A note's editor is gone once the field has the focus: the place it had is kept.
  const start = rect() ?? view.dom.getBoundingClientRect()
  const answer = await linkField.ask({
    place: () => rect() ?? start,
    initial: existing?.url ?? '',
    existing: existing !== null,
  })
  // The sheet is not behind a dialog meanwhile: where its text changed (it was read anew from the
  // disk), the place is where the caret is in it now.
  const changed = view.dom.isConnected && view.state.doc !== doc
  const left = 'left' in answer && answer.left
  if (changed && left) return
  const input = changed ? inputOf(view) : asked
  if (answer.kind === 'remove') write(removeLink(input), false)
  else if (answer.kind === 'take') write(setLink(input, answer.url), left)
  else if (!left) write({ changes: [], anchor: input.from, head: input.to }, false)
}

/**
 * CodeMirror key bindings for every command that has a shortcut. `run` says how a command is run,
 * for an editor whose commands do not all go to itself (a note's: `editor.run`).
 */
export function editorKeymap(
  run: (view: EditorView, command: EditorCommand) => void = (view, command) =>
    void command.run(view),
): KeyBinding[] {
  return editorCommands.flatMap((command) =>
    command.shortcut
      ? [
          {
            key: toCodeMirrorKey(command.shortcut),
            preventDefault: true,
            run: (view: EditorView) => {
              run(view, command)
              return true
            },
          },
        ]
      : [],
  )
}

/**
 * Enter, Tab, and Shift-Tab in lists. Each falls through to the next binding outside a list. In an
 * item of a term list the keys go from its term to its description (`core/typst/terms.ts`); with
 * Quelltext on the item is a line as written.
 */
export function listKeymap(): KeyBinding[] {
  const handle =
    (compute: (input: EditInput) => EditResult | null) =>
    (view: EditorView): boolean => {
      const result = compute(inputOf(view))
      if (!result) return false
      apply(view, result)
      return true
    }
  const inTerm =
    (compute: (input: EditInput) => EditResult | null) =>
    (view: EditorView): boolean => {
      if (view.state.facet(showSourceFacet)) return false
      const result = compute(inputOf(view))
      if (!result) return false
      view.dispatch({
        changes: result.changes,
        selection: EditorSelection.single(result.anchor, result.head),
        scrollIntoView: true,
        userEvent: result.changes.length > 0 ? 'input' : 'select',
      })
      return true
    }
  return [
    { key: 'Enter', run: inTerm(continueTerms) },
    { key: 'Tab', run: inTerm((input) => stepInTerm(input, 1)) },
    { key: 'Shift-Tab', run: inTerm((input) => stepInTerm(input, -1)) },
    {
      key: 'Enter',
      run: (view) => !view.state.facet(showSourceFacet) && handle(continueList)(view),
    },
    { key: 'Tab', run: handle((input) => indentListItems(input, 1)) },
    { key: 'Shift-Tab', run: handle((input) => indentListItems(input, -1)) },
  ]
}

/**
 * Tab and Shift+Tab where nothing takes them (a list, a term, a code block do): nothing happens.
 * Left to the page, the key would move the focus out of the text to the next control of the window,
 * and what is typed next would be lost or press that control. The way out of the text by key is
 * the editor's own: Escape, then Tab.
 */
export function tabKeymap(): KeyBinding[] {
  return [{ key: 'Tab', run: () => true, shift: () => true }]
}

/**
 * Paragraphs as Typst reads them (`core/typst/paragraphs.ts`): Enter writes a new paragraph, Shift+Enter
 * a line break, Backspace and Delete join two paragraphs in one press, and Up and Down go over the
 * empty line between them (`editor/paragraphCaret.ts`). Each falls through to the
 * editor's own binding where it does not apply (code, math, raw text, comments), and everywhere
 * with Quelltext on, where the text is lines as written.
 */
export function paragraphKeymap(): KeyBinding[] {
  const handle =
    (compute: (input: EditInput) => EditResult | null, userEvent: string) =>
    (view: EditorView): boolean => {
      if (view.state.selection.ranges.length !== 1 || view.state.facet(showSourceFacet))
        return false
      const result = compute(inputOf(view))
      if (!result) return false
      view.dispatch({
        changes: result.changes,
        selection: EditorSelection.single(result.anchor, result.head),
        scrollIntoView: true,
        userEvent,
      })
      return true
    }
  return [
    { key: 'Enter', run: handle(newParagraph, 'input'), shift: handle(lineBreak, 'input') },
    { key: 'Backspace', run: handle(joinBackward, 'delete.backward') },
    { key: 'Delete', run: handle(joinForward, 'delete.forward') },
    // Up and Down go over the empty line between two paragraphs, keeping the column.
    { key: 'ArrowUp', run: overGaps(cursorLineUp), shift: overGaps(selectLineUp) },
    { key: 'ArrowDown', run: overGaps(cursorLineDown), shift: overGaps(selectLineDown) },
  ]
}

/** Enter on an empty last line of a block quote leaves the quote, as Enter in an empty list item ends the list. */
export function quoteKeymap(): KeyBinding[] {
  return [
    {
      key: 'Enter',
      run: (view) => {
        if (view.state.facet(showSourceFacet)) return false
        const { from, to } = view.state.selection.main
        const result = leaveBlockQuote(
          view.state.doc.toString(),
          view.state.field(quoteField),
          from,
          to,
        )
        if (!result) return false
        apply(view, result)
        return true
      },
    },
  ]
}

/**
 * In a code block Enter is a line break of the code, and on its empty last line it leaves the block;
 * Tab and Shift+Tab indent. With Quelltext on the block is lines as written.
 */
export function codeKeymap(): KeyBinding[] {
  const handle =
    (compute: (input: EditInput) => EditResult | null) =>
    (view: EditorView): boolean => {
      if (view.state.selection.ranges.length !== 1 || view.state.facet(showSourceFacet))
        return false
      const result = compute(inputOf(view))
      if (!result) return false
      view.dispatch({
        changes: result.changes,
        selection: EditorSelection.single(result.anchor, result.head),
        scrollIntoView: true,
        userEvent: 'input',
      })
      return true
    }
  return [
    { key: 'Enter', run: handle(leaveCodeBlock) },
    { key: 'Tab', run: handle((input) => indentCode(input, 1)) },
    { key: 'Shift-Tab', run: handle((input) => indentCode(input, -1)) },
  ]
}

/** The command that sets a paragraph style, for menus. */
export function styleCommandId(style: ParagraphStyle): EditorCommandId {
  switch (style.kind) {
    case 'heading':
      return `style-heading-${Math.min(style.level, 4)}` as EditorCommandId
    case 'bullet':
      return 'style-bullet'
    case 'numbered':
      return 'style-numbered'
    case 'term':
      return 'style-term'
    case 'quote':
      return 'style-quote'
    case 'epigraph':
      return 'style-epigraph'
    default:
      return 'style-text'
  }
}

export function paragraphLabel(style: ParagraphStyle): string {
  switch (style.kind) {
    case 'heading':
      return i18n.t('paragraph.heading', { level: style.level })
    case 'bullet':
      return i18n.t('paragraph.bullet')
    case 'numbered':
      return i18n.t('paragraph.numbered')
    case 'term':
      return i18n.t('paragraph.term')
    case 'quote':
      return i18n.t('paragraph.quote')
    case 'epigraph':
      return i18n.t('paragraph.epigraph')
    default:
      return i18n.t('paragraph.text')
  }
}

/** Styles offered in the paragraph menus. */
export const PARAGRAPH_STYLES: readonly ParagraphStyle[] = [
  { kind: 'text' },
  { kind: 'heading', level: 1 },
  { kind: 'heading', level: 2 },
  { kind: 'heading', level: 3 },
  { kind: 'heading', level: 4 },
  { kind: 'bullet' },
  { kind: 'numbered' },
  { kind: 'term' },
  { kind: 'quote' },
  { kind: 'epigraph' },
]

const sameStyle = (a: ParagraphStyle, b: ParagraphStyle): boolean =>
  a.kind === b.kind && (a.kind !== 'heading' || (b.kind === 'heading' && a.level === b.level))

/** The symbol of a paragraph style in a menu. */
const paragraphIcon = (style: ParagraphStyle): IconName =>
  style.kind === 'heading'
    ? (`heading-${Math.min(4, Math.max(1, style.level))}` as IconName)
    : style.kind === 'bullet'
      ? 'list'
      : style.kind === 'numbered'
        ? 'list-numbers'
        : style.kind === 'term'
          ? 'list-details'
          : style.kind === 'quote'
            ? 'blockquote'
            : style.kind === 'epigraph'
              ? 'align-right'
              : 'paragraph'

/** The paragraph style menu, for the selection popover and the status bar. Focus returns to the editor. */
export function paragraphMenu(view: EditorView, current: ParagraphStyle): MenuItem[] {
  return PARAGRAPH_STYLES.map((style) => ({
    icon: paragraphIcon(style),
    label: paragraphLabel(style),
    checked: sameStyle(style, current),
    onselect: () => {
      view.focus()
      runEditorCommand(view, styleCommandId(style))
    },
  }))
}
