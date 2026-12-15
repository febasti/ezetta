import { madeToFit } from '@core/typst/fits'

/**
 * A field of a widget (a caption, a quote's source) writes into the sheet as it is typed in, and
 * holds back a text that does not fit its brackets yet: a lone bracket, backtick or dollar sign, a
 * backslash at the end (`fitsIn`). Most such states pass with the next key. One that is still
 * there when the writer leaves the field would be lost with the words typed after it, so it is
 * written then all the same, with the sign that stands alone escaped (`madeToFit`): "5 $ je Stück"
 * prints its dollar sign.
 */

type Field = HTMLInputElement | HTMLTextAreaElement

/** The fields whose held-back text is being written right now. */
const settling = new WeakSet<Field>()

/** True while `field` writes the text it held back: it was left, and must not take the focus. */
export const settlingField = (field: Field): boolean => settling.has(field)

/** What `field` holds back, made to fit; null when it holds nothing back or nothing makes it fit. */
export function heldBack(field: Field): string | null {
  if (field.getAttribute('aria-invalid') !== 'true') return null
  const fitted = madeToFit(field.value)
  return fitted === field.value ? null : fitted
}

/** Gives `field` a text and lets it write it, as if it were typed there. */
export function settle(field: Field, text: string): void {
  settling.add(field)
  try {
    field.value = text
    field.dispatchEvent(new Event('input'))
  } finally {
    settling.delete(field)
  }
}

/**
 * When `field` is left with a text it holds back, the text is written, made to fit. Not within the
 * `blur` event: the field may lose the focus to a press in the text, whose place the editor has
 * worked out already, and the sheet must not change under it. `still` says that the writer is
 * still at this text (a panel that shows the same caption took over).
 */
export function writeHeldBackOnLeave(field: Field, still: () => boolean = () => false): void {
  field.addEventListener('blur', () => {
    const fitted = heldBack(field)
    if (fitted === null) return
    setTimeout(() => {
      if (!field.isConnected || document.activeElement === field || still()) return
      settle(field, fitted)
    })
  })
}
