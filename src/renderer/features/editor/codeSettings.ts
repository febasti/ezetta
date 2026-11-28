import { CODE_LANGUAGES, codeLanguage } from '@core/typst/code'
import type { CodeConfig } from '../../editor/codeState'
import { languageBlock } from '../../editor/codeWidgets'
import { popupContextMenu } from '../../lib/menu.svelte'
import type { MenuItem } from '../../lib/menu.svelte'
import { CAPTION_MARKS, headingNumbering } from '../export/numbering.svelte'
import { i18n } from '../../i18n/i18n.svelte'
import { project } from '../sidebar/project.svelte'

/**
 * How the captions of code blocks read here: numbered on from the listings before the sheet `first`,
 * with the template's mark after the number, and the words of the interface.
 */
export function codeSettings(first: string | null): CodeConfig {
  return {
    offset: first ? project.listingOffset(first) : 0,
    separator: CAPTION_MARKS[headingNumbering.captionSeparator],
    pickLanguage: (view, contentFrom, current, anchor) => {
      const box = anchor.getBoundingClientRect()
      void popupContextMenu(
        Math.round(box.left),
        Math.round(box.bottom),
        languageItems(current, (tag) => languageBlock(view, contentFrom, tag)),
        anchor,
      )
    },
    labels: {
      language: i18n.t('code.language'),
      captionPlaceholder: i18n.t('figure.captionPlaceholder'),
      captionInvalid: i18n.t('figure.captionInvalid'),
    },
  }
}

/**
 * The languages of a code block as a menu: none, a tag the writer typed that the editor has no
 * name for, and the languages by name, with a check mark at the block's own.
 */
function languageItems(current: string, choose: (tag: string) => void): MenuItem[] {
  const known = codeLanguage(current)
  return [
    { label: i18n.t('code.noLanguage'), checked: current === '', onselect: () => choose('') },
    ...(current !== '' && !known
      ? [{ label: current, checked: true, onselect: () => undefined }]
      : []),
    { separator: true },
    ...CODE_LANGUAGES.map((language): MenuItem => ({
      label: language.name,
      checked: known === language,
      onselect: () => choose(language.tag),
    })),
  ]
}
