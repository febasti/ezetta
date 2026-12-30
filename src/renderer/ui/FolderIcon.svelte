<script lang="ts" module>
  import { own } from '@core/own'
  import { i18n } from '../i18n/i18n.svelte'
  import type { MessageKey } from '../i18n/translate'
  import { FOLDER_COLORS, FOLDER_ICON_COMPONENTS } from './folderIcons'

  /** The token of a stored colour, or null for the plain one (also for a name this version does not know). */
  export function folderColor(color: string | null): string | null {
    return (FOLDER_COLORS as readonly string[]).includes(color ?? '')
      ? `var(--color-tag-${color})`
      : null
  }

  /** The name of a symbol, for its tooltip, screen readers, and the search. */
  export function folderIconLabel(id: string): string {
    const number = /^(square|circle)-number-(\d)$/.exec(id)
    if (number)
      return i18n.t(number[1] === 'circle' ? 'icon.numberCircle' : 'icon.number', {
        n: number[2]!,
      })
    const letter = /^square-letter-([a-z])$/.exec(id)
    if (letter) return i18n.t('icon.letter', { letter: letter[1]!.toUpperCase() })
    return i18n.t(`icon.${id}` as MessageKey)
  }
</script>

<script lang="ts">
  import IconFolder from '@tabler/icons-svelte/icons/folder'
  import { drawing, symbolStrip } from '@shared/icons'

  interface Props {
    /** The stored symbol id; null or one this version does not know shows the plain folder. */
    icon: string | null
    color?: string | null
    size?: number
  }
  let { icon, color = null, size = 15 }: Props = $props()
  // An id the app does not know (a project file from elsewhere) is the plain folder.
  const Component = $derived((icon && own(FOLDER_ICON_COMPONENTS, icon)) || IconFolder)
  // The plain folder can have a drawing of its own, in each of the colours.
  const drawn = $derived(
    Component === IconFolder ? drawing('folder', folderColor(color) ? color! : '', size) : null,
  )
  const strip = $derived(
    icon && Component !== IconFolder ? symbolStrip(icon, folderColor(color) ? color : null) : null,
  )
</script>

<span class="folder-icon" style:color={folderColor(color)}>
  {#if drawn}
    <img
      src={drawn.url}
      data-drawing={drawn.id}
      width={drawn.size}
      height={drawn.size}
      alt=""
      draggable="false"
    />
  {:else if strip}
    <span
      class="symbol"
      style:--light="url({strip.light})"
      style:--dark="url({strip.dark})"
      style:background-position-x="-{strip.from}px"
    ></span>
  {:else}
    <Component {size} stroke={1.75} aria-hidden="true" />
  {/if}
</span>

<style>
  .folder-icon {
    display: inline-flex;
    flex: none;
  }
</style>
