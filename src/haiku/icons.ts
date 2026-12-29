/** `src/shared/icons.ts` for Haiku: pictures made of the drawings in `icons/`. */
import pictures from 'virtual:haiku-icons'
import symbols from 'virtual:haiku-symbols'
import type { Drawing, Strip } from '../shared/icons'
import { EDITOR, UI } from './iconNames'

export const TOOL_ICON_SIZE = 20

const theme = (): string =>
  document.documentElement.dataset['theme'] === 'dark' ? 'dark' : 'light'

/** A picture in the theme of now. `id` is its size and name ("16/folder"). */
const address = (id: string): string =>
  `data:image/png;base64,${pictures[id.replace('/', `/${theme()}/`)]!}`

/** The sizes there are. Only a few drawings come in the smallest and in the two large ones. */
const SIZES = [12, 16, 20, 24, 32]

/** The sizes for one that is asked for, the best first: the next larger, else the ones below. */
function sizesFor(size: number): number[] {
  const at = SIZES.findIndex((one) => one >= size)
  if (at === 0) return [12, 16]
  return SIZES.slice(1, at < 0 ? undefined : at + 1).reverse()
}

export function drawing(
  set: 'ui' | 'editor' | 'folder',
  name: string,
  size: number,
): Drawing | null {
  const drawn =
    set === 'folder'
      ? name === ''
        ? 'folder'
        : `folder-${name}`
      : ((set === 'ui' ? UI : EDITOR)[name] ?? name)
  const shown = sizesFor(size).find((one) => `${one}/light/${drawn}` in pictures)
  if (shown === undefined) return null
  const id = `${shown}/${drawn}`
  return { id, url: address(id), size: shown }
}

export function symbolStrip(name: string, colour: string | null): Strip | null {
  const at = symbols.indexOf(name)
  if (at < 0) return null
  const strip = (theme: string): string => `/symbols/${theme}-${colour ?? 'plain'}.png`
  return { light: strip('light'), dark: strip('dark'), from: 16 * at }
}

// The pictures cannot see the theme of the page around them, so they are exchanged with it.
new MutationObserver(() => {
  for (const image of document.querySelectorAll<HTMLImageElement>('img[data-drawing]'))
    image.src = address(image.dataset['drawing']!)
}).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
