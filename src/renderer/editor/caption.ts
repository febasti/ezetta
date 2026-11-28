/**
 * The caption under a figure, a table and a code block: one look for the three (`ui/captions.css`).
 * A row with the label ("Abbildung 3:") and the caption, which is a field typed in directly, or
 * plain text where nothing can be typed. The label is always there. With a caption it is the quiet
 * start of the line; without one the whole row is as faint as a placeholder, so it reads as the
 * place of a caption and not as one that lost its words. What has no number (a table or a code
 * block that is not a figure yet) shows the word alone.
 */

/** The classes of the parts, beside the ones each widget has of its own. */
export const CAPTION = {
  row: 'cm-caption',
  label: 'cm-caption-label',
  input: 'cm-caption-input',
  text: 'cm-caption-text',
} as const

/** The label of a caption: "Abbildung 3:" for what is numbered, the word alone for what is not. */
export function captionLabel(word: string, number: number | null, separator: string): string {
  return number === null ? word : `${word} ${number}${separator}`
}

/** Writes the label of a caption row, and says whether the caption is empty. */
export function paintCaption(row: HTMLElement, label: string, empty: boolean): void {
  const at = row.querySelector<HTMLElement>(`.${CAPTION.label}`)
  if (at && at.textContent !== label) at.textContent = label
  row.toggleAttribute('data-empty', empty)
}
