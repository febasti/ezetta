<script lang="ts">
  import { menuState, openDropdown } from '../../lib/menu.svelte'
  import type { MenuItem } from '../../lib/menu.svelte'
  import Icon from '../../ui/Icon.svelte'
  import type { IconName } from '../../ui/Icon.svelte'

  /**
   * What a list of the Literatur tab shows, chosen in a menu as wide as the pane: the sheet, the
   * group or the project in Zitiert, a collection in the Bibliothek. As the sheet list switches its
   * group. It stays over the list while it scrolls.
   */
  interface Props {
    icon: IconName
    /** What kind of thing is shown, before its name, where that says something ("Gruppe"). */
    kind?: string
    name: string
    /** What a screen reader says of it. */
    label: string
    items: () => MenuItem[]
  }
  let { icon, kind, name, label, items }: Props = $props()

  let button = $state<HTMLElement>()
</script>

<div class="switch">
  <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- the name of what the list shows, which opens the menu to choose another -->
  <button
    type="button"
    class="switcher"
    aria-haspopup="menu"
    aria-expanded={menuState.current !== null && menuState.current.opener === button}
    aria-label={label}
    bind:this={button}
    title={kind ? `${kind} ${name}` : name}
    onclick={(event) => openDropdown(event.currentTarget, items, { wide: true })}
  >
    <Icon name={icon} size={16} />
    <span class="name"
      >{#if kind}<span class="kind">{kind}</span>{/if}<span class="what">{name}</span></span
    >
    <Icon name="chevron-down" size={14} />
  </button>
</div>

<style>
  .switch {
    position: sticky;
    top: calc(-1 * var(--sp-4));
    z-index: 2;
    margin: calc(-1 * var(--sp-4)) 0 var(--sp-4);
    padding-top: var(--sp-4);
    background: var(--color-sidebar);
  }
  .switcher {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
    width: 100%;
    height: var(--control-md);
    padding: 0 var(--sp-8);
    border: 0;
    border-radius: var(--r-md);
    background: var(--color-control);
    color: var(--color-label-secondary);
    text-align: left;
    cursor: default;
    transition: background var(--duration);
  }
  .switcher:hover,
  .switcher[aria-expanded='true'] {
    background: var(--color-control-hover);
  }
  .switcher:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--color-label);
    font: var(--type-emphasis);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* The kind is what is chosen; the name only says which. */
  .kind + .what {
    margin-left: var(--sp-8);
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
</style>
