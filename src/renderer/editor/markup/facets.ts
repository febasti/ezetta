import { Facet } from '@codemirror/state'

/** Show raw source everywhere instead of hiding syntax and drawing pills. */
export const showSourceFacet = Facet.define<boolean, boolean>({
  combine: (values) => values.at(-1) ?? false,
})

export interface MarkupLabels {
  /** Accessible label of a comment pill. */
  comment: (text: string) => string
  /** What the start of a comment that is not closed says under the pointer. */
  openComment?: string
  /** Accessible label of a divider. */
  divider?: string
  /** What stands in an empty term of a term list, and in the empty description of the item the caret is in. */
  term?: string
  termDescription?: string
}

export const labelsFacet = Facet.define<MarkupLabels, MarkupLabels>({
  combine: (values) => values.at(-1) ?? { comment: (text) => text },
})
