import { EditorView } from '@codemirror/view'
import { editor } from '../editor/editorSession.svelte'

/** So far a press has to move before it pulls. */
const FAR = 5

/** The editor under the pointer that text can be put into, with the place in it; null beside the text. */
function placeAt(x: number, y: number): { view: EditorView; pos: number } | null {
  const main = editor.view
  const under = document.elementFromPoint(x, y)
  if (!main || !(under instanceof HTMLElement) || !main.dom.contains(under)) return null
  const view = EditorView.findFromDOM(under) ?? main
  if (view.state.readOnly) return null
  // A table, a picture, a formula: nothing can be put between their parts.
  if (view === main && under.closest('[contenteditable="false"]')) return null
  const pos = view.posAtCoords({ x, y })
  if (pos === null) return null
  // Never into a word: at the end of it that is nearer.
  const word = view.state.wordAt(pos)
  if (!word || pos === word.from || pos === word.to) return { view, pos }
  return { view, pos: pos - word.from <= word.to - pos ? word.from : word.to }
}

/** What is pulled: the words shown at the pointer, and what puts it in once the caret is there. */
export interface Pulled {
  words: string
  /** It cannot be pulled: a picture is put in by its row's own commands. */
  off?: boolean
  drop: () => void
}

/**
 * Pulls a mark out of the list into the text: it goes in where it is let go, as "Zitat einfügen"
 * would put it. Not the browser's own dragging, which would need the press to take the focus and
 * so close the note that is being written. Escape lets it go.
 */
export function pull(
  node: HTMLElement,
  pulled: Pulled,
): { update(pulled: Pulled): void; destroy(): void } {
  let current = pulled
  let stop: (() => void) | null = null

  function begin(down: PointerEvent): void {
    if (current.off || down.button !== 0 || down.pointerType === 'touch') return
    let ghost: HTMLElement | null = null
    let caret: HTMLElement | null = null
    let target: ReturnType<typeof placeAt> = null

    const move = (event: PointerEvent): void => {
      if (!ghost && Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < FAR)
        return
      if (!ghost) {
        ghost = document.createElement('div')
        ghost.className = 'pull-ghost'
        ghost.textContent = current.words
        caret = document.createElement('div')
        caret.className = 'pull-caret'
        document.body.append(ghost, caret)
      }
      ghost.style.translate = `${event.clientX + 12}px ${event.clientY + 12}px`
      target = placeAt(event.clientX, event.clientY)
      const at = target?.view.coordsAtPos(target.pos)
      caret!.hidden = !at
      if (at) {
        caret!.style.translate = `${at.left - 1}px ${at.top}px`
        caret!.style.height = `${at.bottom - at.top}px`
      }
    }
    const end = (): void => {
      stop = null
      ghost?.remove()
      caret?.remove()
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('keydown', key, true)
    }
    const up = (): void => {
      const pulled = ghost !== null
      const place = target
      end()
      if (!pulled) return
      // The press that ends the pull is no press on the row.
      const swallow = (event: MouseEvent): void => event.stopPropagation()
      window.addEventListener('click', swallow, true)
      setTimeout(() => {
        window.removeEventListener('click', swallow, true)
        if (!place) return
        place.view.dispatch({ selection: { anchor: place.pos } })
        place.view.focus()
        current.drop()
      })
    }
    const key = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      end()
    }
    stop = end
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', end)
    window.addEventListener('keydown', key, true)
  }
  node.addEventListener('pointerdown', begin)
  return {
    update: (next) => (current = next),
    destroy() {
      stop?.()
      node.removeEventListener('pointerdown', begin)
    },
  }
}
