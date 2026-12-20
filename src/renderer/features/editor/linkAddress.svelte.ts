/**
 * The field for the address of a link. It stands at the words the link is of, and the text stays in
 * sight, as with a formula (`LinkField.svelte` draws it).
 */

/** Where the words stand in the window, or null when they are no longer drawn. */
export type LinkPlace = () => { left: number; top: number; bottom: number } | null

/**
 * What became of the question: an address, the link taken off, or nothing. `left` when the writer
 * went on somewhere else (a press in the text) instead of ending it by a key: what was typed is
 * taken then too, but the focus and the caret are where they went.
 */
export type LinkAnswer =
  | { kind: 'take'; url: string; left: boolean }
  | { kind: 'remove' }
  | { kind: 'cancel'; left: boolean }

export interface LinkRequest {
  place: LinkPlace
  /** The address there is, or empty for a new link. */
  initial: string
  /** There is a link: it can be taken off. */
  existing: boolean
  resolve: (answer: LinkAnswer) => void
}

class LinkFieldStore {
  request = $state.raw<LinkRequest | null>(null)

  ask(request: Omit<LinkRequest, 'resolve'>): Promise<LinkAnswer> {
    this.answer({ kind: 'cancel', left: true })
    return new Promise((resolve) => {
      this.request = { ...request, resolve }
    })
  }

  answer(answer: LinkAnswer): void {
    const request = this.request
    this.request = null
    request?.resolve(answer)
  }
}

export const linkField = new LinkFieldStore()
