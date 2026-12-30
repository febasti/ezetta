/**
 * Icons a system has drawings of its own for, in the place of the app's line icons. Here there are
 * none. Haiku has them: `src/haiku/icons.ts`, which `vite.haiku.config.ts` puts in the place of this
 * file.
 */

/** A drawing: its address, and the size it is meant for where the app asks for `size` pixels. */
export interface Drawing {
  /** Kept with the picture (`data-drawing`), so that it can be exchanged when the theme changes. */
  id: string
  url: string
  size: number
}

/** The icon the toolbar shows, in pixels. */
export const TOOL_ICON_SIZE = 16

/**
 * The drawing of an icon, or null where the line icon stays. `set` is whose name it is: that of the
 * interface (`ui/Icon.svelte`), of the editor (`editor/icons.ts`), or of a group's folder, whose
 * name is its colour.
 */
export const drawing = (
  _set: 'ui' | 'editor' | 'folder',
  _name: string,
  _size: number,
): Drawing | null => null

/** A symbol of a group: a strip of pictures for each theme, and where in them it is, in pixels. */
export interface Strip {
  light: string
  dark: string
  from: number
}

/** The drawing of a group's symbol in a colour (null: its own), or null where the line icon stays. */
export const symbolStrip = (_name: string, _colour: string | null): Strip | null => null
