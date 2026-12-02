import { CODE_LANGUAGES, codeLanguage } from '@core/typst/code'
import { BLOCK_ROLES } from '@core/typst/figureLayout'
import type { CodeConfig } from '../../editor/codeState'
import { languageBlock, placeListing } from '../../editor/codeWidgets'
import { popupContextMenu } from '../../lib/menu.svelte'
import type { MenuItem } from '../../lib/menu.svelte'
import { headingNumbering } from '../export/numbering.svelte'
import { i18n } from '../../i18n/i18n.svelte'
import { project } from '../sidebar/project.svelte'
import { roleLabels, rolePicker } from './roleMenu'

/**
 * How the captions of code blocks read here: numbered on from the listings before the sheet `first`,
 * with the template's mark after the number, and the words of the interface.
 */
export function codeSettings(first: string | null): CodeConfig {
  return {
    offset: first ? project.listingOffset(first) : 0,
    separator: headingNumbering.captionMark('lst'),
    captions: true,
    pickLanguage: (view, contentFrom, current, anchor) => {
      const box = anchor.getBoundingClientRect()
      void popupContextMenu(
        Math.round(box.left),
        Math.round(box.bottom),
        languageItems(current, (tag) => languageBlock(view, contentFrom, tag)),
        anchor,
      )
    },
    pickRole: rolePicker(placeListing, BLOCK_ROLES),
    labels: {
      ...roleLabels(),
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
