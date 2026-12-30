<script lang="ts">
  import { TOOL_ICON_SIZE } from '@shared/icons'
  import type { Snippet } from 'svelte'
  import Icon from '../Icon.svelte'
  import type { IconName } from '../Icon.svelte'

  /**
   * A tool in a bar (the toolbar, the status bar): an icon, or a short text, or both; no fill until
   * hovered, the selection's ground when a toggle is on, a small chevron when it opens a menu. A toggle
   * that shows a part of the window (`shows`: a column, a sidebar, the search) has a quiet fill of its
   * own while that part is there: the accent is for what is chosen and for the format at the caret. It
   * keeps the focus where it was (the text), so a tool acts on the selection. `md` is the toolbar's
   * size, `sm` the status bar's; `tone` colours a state that needs the writer's attention.
   */
  interface Props {
    icon?: IconName
    /** A small sign of its own before the name, in the icon's place (a sheet's status). */
    leading?: Snippet
    /** The name: the tooltip and screen readers; shown beside the icon with `showLabel`, and always
     *  shown when there is no icon. */
    label: string
    /** The tooltip, usually the name with its shortcut. */
    title?: string
    showLabel?: boolean
    pressed?: boolean
    /** The toggle shows a part of the window: its state is drawn without the accent. */
    shows?: boolean
    menu?: boolean
    disabled?: boolean
    size?: 'sm' | 'md'
    tone?: 'default' | 'quiet' | 'warning' | 'danger'
    onclick: (event: MouseEvent) => void
  }
  let {
    icon,
    leading,
    label,
    title,
    showLabel = false,
    pressed,
    shows = false,
    menu = false,
    disabled = false,
    size = 'md',
    tone = 'default',
    onclick,
  }: Props = $props()
  const text = $derived(!icon || showLabel)
</script>

<!-- mousedown is cancelled so the editor keeps its focus and selection while a tool is used -->
<button
  class="tool {size} {tone}"
  class:text
  class:shows
  class:icon-only={!text}
  type="button"
  aria-label={label}
  title={title ?? label}
  aria-pressed={pressed}
  aria-haspopup={menu ? 'menu' : undefined}
  {disabled}
  onmousedown={(event) => event.preventDefault()}
  {onclick}
>
  {#if icon}<Icon name={icon} size={size === 'sm' ? 14 : TOOL_ICON_SIZE} />{/if}
  {#if leading}{@render leading()}{/if}
  {#if text}<span class="label">{label}</span>{/if}
  {#if menu}<span class="chevron"><Icon name="chevron-down" size={10} /></span>{/if}
</button>

<style>
  .tool {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: var(--sp-4);
    height: var(--control-md);
    padding: 0 var(--sp-8);
    border: 0;
    border-radius: var(--r-md);
    background: transparent;
    color: var(--color-label);
    font: var(--type-body);
    white-space: nowrap;
    cursor: default;
    transition: background var(--duration);
  }
  .md.icon-only {
    min-width: var(--control-md);
    padding: 0 var(--sp-4);
  }
  .sm {
    height: var(--control-sm);
    padding: 0 var(--sp-8);
  }
  .quiet {
    color: var(--color-label-secondary);
  }
  .warning {
    color: var(--color-warning);
  }
  .danger {
    color: var(--color-danger);
  }
  .chevron {
    display: inline-flex;
    margin-left: calc(-1 * var(--sp-4) / 2);
    color: var(--color-label-tertiary);
  }
  .tool:hover:not(:disabled) {
    background: var(--color-control);
  }
  .tool:active:not(:disabled) {
    background: var(--color-control-pressed);
  }
  .tool[aria-pressed='true'] {
    background: var(--color-selection);
    color: var(--color-accent);
  }
  .tool.shows[aria-pressed='true'] {
    background: var(--color-control);
    color: var(--color-label);
  }
  .tool.shows[aria-pressed='true']:hover {
    background: var(--color-control-hover);
  }
  .tool:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .tool:disabled {
    color: var(--color-label-tertiary);
    opacity: 0.6;
  }
</style>
