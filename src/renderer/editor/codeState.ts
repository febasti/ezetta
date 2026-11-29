import { syntaxTree } from '@codemirror/language'
import { Facet, StateField } from '@codemirror/state'
import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { findCodeBlocks } from '@core/typst/code'
import type { CodeBlock } from '@core/typst/code'
import { fullTree, sourceText } from './source'

export interface CodeConfig {
  /** The listings in the sheets before this text: its own are counted on from there. */
  offset: number
  /** What stands between the number and the caption, as the template sets it. */
  separator: string
  /**
   * Shows the languages for the block whose code starts at `contentFrom`, at the button `anchor`;
   * `current` is the tag it has.
   */
  pickLanguage: (
    view: EditorView,
    contentFrom: number,
    current: string,
    anchor: HTMLElement,
  ) => void
  /**
   * A code block has the field of its caption under it, which makes it a listing. Not in a cell of
   * a table, where a block is only a block.
   */
  captions: boolean
  labels: {
    /** The language button of a block that has none, and its name for screen readers. */
    language: string
    /** The caption's field: its name for screen readers and its placeholder. */
    captionPlaceholder: string
    captionInvalid: string
  }
}

const DEFAULT_CONFIG: CodeConfig = {
  offset: 0,
  separator: ':',
  pickLanguage: () => undefined,
  captions: true,
  labels: { language: '', captionPlaceholder: '', captionInvalid: '' },
}

export const codeConfig = Facet.define<Partial<CodeConfig>, CodeConfig>({
  combine: (values) => Object.assign({}, DEFAULT_CONFIG, ...values) as CodeConfig,
})

/** The code blocks of the document, rebuilt when the text or the syntax changes. */
export const codeField = StateField.define<readonly CodeBlock[]>({
  create: (state) => findCodeBlocks(fullTree(state), sourceText(state)),
  update: (value, tr) =>
    tr.docChanged || syntaxTree(tr.state) !== syntaxTree(tr.startState)
      ? findCodeBlocks(fullTree(tr.state), sourceText(tr.state))
      : value,
})

/** The code block (with the figure around it, if any) whose last line ends at `pos`: where its caption is drawn. */
export function blockEndingAt(state: EditorState, pos: number): CodeBlock | undefined {
  return state.field(codeField).find((block) => state.doc.lineAt(block.outerTo).to === pos)
}

/** The code block whose code starts at `pos`: where its language is drawn. */
export function codeStartingAt(state: EditorState, pos: number): CodeBlock | undefined {
  return state.field(codeField).find((block) => block.contentFrom === pos)
}
