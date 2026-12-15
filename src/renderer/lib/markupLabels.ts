import { i18n } from '../i18n/i18n.svelte'
import type { MarkupLabels } from '../editor/markup'

/** Texts the markup decorations need from the i18n layer. */
export const markupLabels: MarkupLabels = {
  comment: (text) => i18n.t('comment.label', { text }),
  get openComment() {
    return i18n.t('comment.open')
  },
  get divider() {
    return i18n.t('divider.label')
  },
  get term() {
    return i18n.t('term.placeholder')
  },
  get termDescription() {
    return i18n.t('term.description')
  },
}
