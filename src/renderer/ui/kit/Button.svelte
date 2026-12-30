<script lang="ts">
  import type { Snippet } from 'svelte'
  import { ON_HAIKU } from '@shared/system'
  import Icon from '../Icon.svelte'
  import type { IconName } from '../Icon.svelte'

  /**
   * A push button. `primary` is the one main action of a dialog or a view (filled with the accent),
   * `secondary` any other (a quiet fill), `plain` an action that should not draw the eye (no fill
   * until hovered). `menu` is for one that opens a menu: a small chevron says so, and one on a fill,
   * whose words are what is chosen, looks as `Select` does; its words are cut where there is no room.
   * Sizes: `sm` in bars and dense places, `md` everywhere else, `lg` only for the main action of a
   * dialog. On Haiku a button that is filled has its words only, without an icon.
   */
  interface Props {
    variant?: 'primary' | 'secondary' | 'plain' | 'danger'
    size?: 'sm' | 'md' | 'lg'
    icon?: IconName
    disabled?: boolean
    /** For a button that shows something and takes it away again: whether it shows now. */
    pressed?: boolean
    /** The button opens a menu. */
    menu?: boolean
    /** Whether that menu is open. */
    expanded?: boolean
    /** Its whole name, where the word on it is short: the tooltip, and for screen readers. */
    label?: string
    id?: string
    type?: 'button' | 'submit'
    onclick?: (event: MouseEvent) => void
    children: Snippet
  }
  let {
    variant = 'secondary',
    size = 'md',
    icon,
    disabled = false,
    pressed,
    menu = false,
    expanded,
    label,
    id,
    type = 'button',
    onclick,
    children,
  }: Props = $props()
</script>

<button
  class="button {variant} {size}"
  class:menu
  {type}
  {id}
  aria-pressed={pressed}
  aria-haspopup={menu ? 'menu' : undefined}
  aria-expanded={expanded}
  aria-label={label}
  title={label}
  {disabled}
  {onclick}
>
  {#if icon && !(ON_HAIKU && variant !== 'plain')}
    <Icon name={icon} size={size === 'sm' ? 14 : 16} />
  {/if}
  {#if menu}
    <span class="words">{@render children()}</span>
    <!-- On Haiku the triangle is the look's own (`src/haiku/controls.css`). -->
    {#if !ON_HAIKU}
      <span class="chevron"
        ><Icon name={variant === 'plain' ? 'chevron-down' : 'selector'} size={12} /></span
      >
    {/if}
  {:else}
    {@render children()}
  {/if}
</button>

<style>
  .button {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: var(--sp-4);
    height: var(--control-md);
    padding: 0 var(--sp-12);
    border: 0;
    border-radius: var(--r-md);
    font: var(--type-body);
    white-space: nowrap;
    cursor: default;
    transition: background var(--duration);
  }
  .sm {
    height: var(--control-sm);
    padding: 0 var(--sp-8);
  }
  .lg {
    height: var(--control-lg);
    padding: 0 var(--sp-16);
    font: var(--type-emphasis);
  }
  .primary {
    background: var(--color-accent);
    color: var(--color-on-accent);
  }
  .primary:hover:not(:disabled) {
    background: color-mix(in oklch, var(--color-accent) 90%, black);
  }
  .primary:active:not(:disabled) {
    background: color-mix(in oklch, var(--color-accent) 80%, black);
  }
  .secondary {
    background: var(--color-control);
    color: var(--color-label);
  }
  .secondary:hover:not(:disabled),
  .secondary[aria-expanded='true'] {
    background: var(--color-control-hover);
  }
  .secondary:active:not(:disabled) {
    background: var(--color-control-pressed);
  }
  .plain {
    background: transparent;
    color: var(--color-label);
  }
  .plain:hover:not(:disabled) {
    background: var(--color-control);
  }
  .plain:active:not(:disabled) {
    background: var(--color-control-pressed);
  }
  .button[aria-pressed='true'] {
    background: var(--color-selection);
    color: var(--color-accent);
  }
  .danger {
    background: var(--color-control);
    color: var(--color-danger);
  }
  .danger:hover:not(:disabled) {
    background: var(--color-control-hover);
  }
  .menu {
    flex: 0 1 auto;
    min-width: 0;
  }
  .secondary.menu {
    gap: var(--sp-8);
    padding: 0 var(--sp-8);
  }
  .words {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .chevron {
    display: inline-flex;
    flex: none;
    color: var(--color-label-tertiary);
  }
  .secondary .chevron {
    color: var(--color-label-secondary);
  }
  .button:disabled {
    opacity: 0.45;
  }
  .button:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
</style>
