import { ON_HAIKU } from '@shared/system'
import { el } from '../../editor/dom'
import { drawnIcon } from '../../editor/icons'
import { i18n } from '../../i18n/i18n.svelte'

/**
 * What the small windows at the caret have besides on Haiku: a picture before their field, and at
 * their foot what the next key does (`src/haiku/widgets.css`). Elsewhere they have neither.
 */

type Next = 'insert' | 'replace' | 'done' | 'cancel'

/** The picture that says what a card is for, to stand before its field. */
export function cardSign(name: 'books' | 'tag' | 'formula'): HTMLElement[] {
  const picture = ON_HAIKU ? drawnIcon(name, 32) : null
  if (!picture) return []
  const sign = el('span', 'cm-card-sign')
  sign.append(picture)
  return [sign]
}

/** The picture before a row of a list. */
export function rowSign(name: 'book' | 'warning'): HTMLElement[] {
  const picture = ON_HAIKU ? drawnIcon(name, 24, 'pic') : null
  return picture ? [picture] : []
}

/** What the next key does. `show` changes it. */
export class CardKeys {
  /** To stand in the card, last. */
  readonly dom: HTMLElement[] = ON_HAIKU ? [el('span', 'cm-card-keys')] : []

  show(next: Next): void {
    this.dom[0]?.replaceChildren(
      i18n.t(`card.${next}`),
      el('b', '', next === 'cancel' ? 'Esc' : 'Enter'),
    )
  }
}
