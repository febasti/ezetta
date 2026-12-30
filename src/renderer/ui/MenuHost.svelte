<script lang="ts">
  import { tick } from 'svelte'
  import { ON_HAIKU } from '@shared/system'
  import { closeMenu, markOpen, menuState } from '../lib/menu.svelte'
  import { shortcutCaps } from '../lib/shortcut'
  import { shortcutText } from '../lib/shortcutText'
  import Icon from './Icon.svelte'
  import { scrollbar } from './scrollbar'
  import SizeGrid from './SizeGrid.svelte'

  let element = $state<HTMLElement>()
  let position = $state({ left: 0, top: 0 })
  /** The item the pointer or the keys are on; none when the menu opens, so the chosen one stands out. */
  let active = $state(-1)
  /** The grid of sizes that is open beside its item: which item, and where it stands. */
  let flyout = $state<{ index: number; left: number; top: number } | null>(null)
  let sizeGrid = $state<SizeGrid>()

  /** The items: given as a function they are read again when what it reads changes. */
  const items = $derived.by(() => {
    const given = menuState.current?.items ?? []
    return typeof given === 'function' ? given() : given
  })
  const actionable = $derived(
    items.flatMap((item, i) =>
      item.separator || item.disabled || item.heading || item.info ? [] : [i],
    ),
  )
  /** With a symbol on any item every label starts after the symbols' column. */
  const symbols = $derived(items.some((item) => item.icon !== undefined))
  /** The menu is called what the control that opened it is called. */
  const name = $derived(menuState.current?.opener?.getAttribute('aria-label') ?? undefined)

  $effect(() => {
    const current = menuState.current
    if (!current) return
    position = { left: current.x, top: current.y }
    active = -1
    flyout = null
    void tick().then(() => {
      if (!element) return
      // Keep the menu inside the window.
      const rect = element.getBoundingClientRect()
      const lowest = window.innerHeight - rect.height - 4
      // A menu that hangs under a button and has no room there stands on top of it: over the
      // button it would hide what it belongs to (the status bar's menus).
      const button = current.opener?.getBoundingClientRect()
      const hangs = button !== undefined && Math.abs(button.bottom + 2 - current.y) < 1
      const top =
        hangs && current.y > lowest && button.top - 2 - rect.height >= 4
          ? button.top - 2 - rect.height
          : Math.min(current.y, lowest)
      position = {
        left: Math.max(4, Math.min(current.x, window.innerWidth - rect.width - 4)),
        top: Math.max(4, top),
      }
      element.focus()
    })
  })

  // An item with a grid of sizes shows it while the pointer or the keys are on the item, and the
  // grid goes when they are on another one. (The pointer in the grid is still on its item.)
  $effect(() => {
    if (active === -1 || flyout?.index === active) return
    if (items[active]?.sizes) openSizes(active)
    else flyout = null
  })

  $effect(() => markOpen(menuState.current?.opener))

  /** Opens the grid of sizes of the item beside it: right of the menu, or left where that has no room. */
  function openSizes(index: number): void {
    const sizes = items[index]?.sizes
    const item = element?.querySelector(`[data-item="${index}"]`)?.getBoundingClientRect()
    const menu = element?.getBoundingClientRect()
    if (!sizes || !item || !menu) return
    // The grid's size follows from its cells: 18 px and 4 px between them, 12 px around, and a
    // line of words under them.
    const width = sizes.most.columns * 22 + 20
    const height = sizes.most.rows * 22 + 48
    const right = menu.right + 2
    flyout = {
      index,
      left: right + width > window.innerWidth - 4 ? Math.max(4, menu.left - width - 2) : right,
      top: Math.max(4, Math.min(item.top - 12, window.innerHeight - height - 4)),
    }
  }

  function choose(index: number): void {
    const item = items[index]
    if (!item || item.disabled || item.separator || item.heading || item.info) return
    // An item with sizes is chosen by choosing a size: the keys go on in its grid.
    if (item.sizes) {
      openSizes(index)
      void tick().then(() => sizeGrid?.focus())
      return
    }
    const action = item.onselect
    // A switch is turned with the menu open, so its new state is seen.
    if (!item.toggle) closeMenu()
    action?.()
  }

  /** Back from the grid of sizes to the menu's own items. */
  function leaveSizes(): void {
    flyout = null
    element?.focus()
  }

  function onKeydown(event: KeyboardEvent): void {
    const at = actionable.indexOf(active)
    // The keys start at the chosen item (or the first), and from the end going up.
    const chosen = actionable.find((i) => items[i]?.checked && !items[i]?.toggle)
    if (event.key === 'ArrowDown')
      active =
        at === -1
          ? (chosen ?? actionable[0] ?? -1)
          : (actionable[(at + 1) % actionable.length] ?? active)
    else if (event.key === 'ArrowUp')
      active =
        at === -1
          ? (actionable.at(-1) ?? -1)
          : (actionable[(at - 1 + actionable.length) % actionable.length] ?? active)
    else if (event.key === 'Enter' || event.key === ' ') choose(active)
    else if (event.key === 'ArrowRight' && (items[active]?.sizes || items[active]?.more))
      choose(active)
    // Tab leaves a menu, as it leaves the system's.
    else if (event.key === 'Escape' || event.key === 'Tab') closeMenu()
    else return
    event.preventDefault()
    event.stopPropagation()
    // In a menu that scrolls, the item the keys are on stays in sight.
    void tick().then(() =>
      element?.querySelector('.item.active')?.scrollIntoView({ block: 'nearest' }),
    )
  }
</script>

<svelte:window
  onpointerdown={(e) => menuState.current && !element?.contains(e.target as Node) && closeMenu()}
  onblur={closeMenu}
/>

{#if menuState.current}
  <div
    bind:this={element}
    class="menu"
    role="menu"
    tabindex="-1"
    aria-label={name}
    aria-activedescendant={active === -1 ? undefined : `app-menu-item-${active}`}
    style:left="{position.left}px"
    style:top="{position.top}px"
    style:--at-least={menuState.current.atLeast ? `${menuState.current.atLeast}px` : undefined}
    style:width={menuState.current.width ? `${menuState.current.width}px` : undefined}
    style:max-width={menuState.current.width ? 'none' : undefined}
    onkeydown={onKeydown}
  >
    <div class="items" use:scrollbar>
      {#each items as item, i (i)}
        {#if item.separator}
          <div class="separator" role="separator"></div>
        {:else if item.info}
          <!-- What the menu is about: said at its top, not something to choose. -->
          <div class="info" role="presentation">
            <span class="info-title">{item.info.title}</span>
            {#if item.info.text}<span class="info-text">{item.info.text}</span>{/if}
            {#if item.info.share !== undefined}
              <span class="bar" aria-hidden="true"
                ><span style:width="{Math.min(1, Math.max(0, item.info.share)) * 100}%"
                ></span></span
              >
            {/if}
          </div>
        {:else if item.heading}
          <div class="heading" role="presentation">{item.label}</div>
        {:else}
          <button
            class="item"
            class:active={active === i}
            class:danger={item.danger}
            id="app-menu-item-{i}"
            tabindex="-1"
            data-item={i}
            role={item.toggle ? 'menuitemcheckbox' : 'menuitem'}
            aria-label={item.name ? `${item.label} ${item.name}` : item.label}
            aria-haspopup={item.sizes ? 'dialog' : item.more ? 'menu' : undefined}
            aria-expanded={item.sizes ? flyout?.index === i : undefined}
            aria-checked={item.toggle ? item.checked === true : undefined}
            aria-current={item.checked && !item.toggle ? 'true' : undefined}
            disabled={item.disabled}
            style:padding-left={item.depth
              ? `calc(var(--sp-8) + ${item.depth} * var(--sp-16))`
              : undefined}
            onpointermove={() => !item.disabled && (active = i)}
            onclick={() => choose(i)}
          >
            {#if symbols}
              <span class="symbol"
                >{#if item.icon}<Icon name={item.icon} size={16} />{/if}</span
              >
            {/if}
            <span class="label"
              >{item.label}{#if item.name}<span class="name">{item.name}</span>{/if}</span
            >
            {#if item.detail}<span class="detail">{item.detail}</span>{/if}
            {#if item.shortcut && ON_HAIKU}
              {@const { caps, key } = shortcutCaps(item.shortcut)}
              <!-- As in Haiku's own menus: the modifiers as small caps, then the key. -->
              <span class="keys"
                >{#each caps as cap (cap)}<span class="cap" data-cap={cap}></span>{/each}<span
                  class="key">{key}</span
                ></span
              >
            {:else if item.shortcut}<span class="keys">{shortcutText(item.shortcut)}</span>{/if}
            {#if item.sizes || item.more}
              <span class="more"><Icon name="chevron-right" size={14} /></span>
            {:else if item.toggle}
              <span class="switch" class:on={item.checked === true}></span>
            {:else if item.checked}
              <span class="check"><Icon name="check" size={14} /></span>
            {/if}
          </button>
        {/if}
      {/each}
    </div>
    {#if flyout && items[flyout.index]?.sizes}
      {@const sizes = items[flyout.index]!.sizes!}
      <div
        class="flyout"
        role="dialog"
        aria-label={sizes.labels.title}
        style:left="{flyout.left}px"
        style:top="{flyout.top}px"
      >
        <SizeGrid
          bind:this={sizeGrid}
          most={sizes.most}
          start={sizes.start}
          labels={sizes.labels}
          onpick={(rows, columns) => {
            // Taken before the menu goes: its items go with it.
            const { pick } = sizes
            closeMenu()
            pick(rows, columns)
          }}
          onescape={leaveSizes}
          onback={leaveSizes}
        />
      </div>
    {/if}
  </div>
{/if}

<style>
  /* The app's own menu (the dropdowns under a tool, the project menu): roomy items as high as a
     control, a symbol before the name where the menu has symbols, what an item stands at and its
     shortcut quietly at its end. The item under the pointer or the keys lies on the control's
     ground; the chosen one of a choice has a check mark. */
  .menu {
    position: fixed;
    /* Over a dialog that opened it, under a question. */
    z-index: calc(var(--z-modal) + 1);
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 220px;
    max-width: 380px;
    /* A menu longer than the window scrolls inside it. */
    max-height: calc(100vh - var(--sp-8));
    padding: var(--sp-4);
    border-radius: var(--r-lg);
    background: var(--color-window);
    box-shadow: var(--shadow-float);
    outline: none;
  }
  .items {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-height: 0;
    overflow-y: auto;
  }
  .item {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--sp-8);
    width: 100%;
    min-height: var(--control-md);
    padding: 0 var(--sp-8);
    border: 0;
    border-radius: var(--r-md);
    background: transparent;
    color: var(--color-label);
    font: var(--type-body);
    text-align: left;
    cursor: default;
  }
  .symbol {
    display: inline-flex;
    flex: none;
    justify-content: center;
    width: var(--sp-16);
    color: var(--color-label-secondary);
  }
  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name {
    margin-left: var(--sp-8);
    color: var(--color-label-secondary);
  }
  .detail,
  .keys {
    flex: none;
    margin-left: var(--sp-8);
    color: var(--color-label-secondary);
    font: var(--type-body);
    white-space: nowrap;
  }
  .check {
    display: inline-flex;
    flex: none;
    color: var(--color-accent);
  }
  .more {
    display: inline-flex;
    flex: none;
    color: var(--color-label-tertiary);
  }
  .item.active {
    background: var(--color-control);
  }
  /* What an item opens beside it (a grid of sizes): a menu of its own beside the menu. */
  .flyout {
    position: fixed;
    padding: var(--sp-12);
    border-radius: var(--r-lg);
    background: var(--color-window);
    box-shadow: var(--shadow-float);
  }
  .item:active:not(:disabled) {
    background: var(--color-control-pressed);
  }
  .item:disabled {
    color: var(--color-label-tertiary);
  }
  .item.danger,
  .item.danger .symbol {
    color: var(--color-danger);
  }
  /* A switch in a menu: off on the control's ground, on in the accent, its knob at the other end. */
  .switch {
    position: relative;
    flex: none;
    width: var(--sp-24);
    height: calc(var(--sp-12) + 2px);
    margin-left: var(--sp-8);
    border-radius: var(--r-lg);
    background: var(--color-control-pressed);
    transition: background var(--duration);
  }
  .switch::after {
    content: '';
    position: absolute;
    top: 2px;
    left: 2px;
    width: calc(var(--sp-8) + 2px);
    height: calc(var(--sp-8) + 2px);
    border-radius: 50%;
    background: var(--color-control-raised);
    box-shadow: var(--shadow-raised);
    transition: transform var(--duration);
  }
  .switch.on {
    background: var(--color-accent);
  }
  .switch.on::after {
    transform: translateX(calc(var(--sp-8) + 2px));
  }
  .separator {
    flex: none;
    height: 1px;
    margin: var(--sp-4) var(--sp-8);
    background: var(--color-separator);
  }
  .heading {
    padding: var(--sp-8) var(--sp-8) var(--sp-4);
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  /* The head of a menu: what it is about, in a line or two, and how far it is. */
  .info {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    padding: var(--sp-8) var(--sp-8) var(--sp-8);
  }
  .info-title {
    overflow: hidden;
    color: var(--color-label);
    font: var(--type-emphasis);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .info-text {
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .bar {
    display: block;
    height: var(--sp-4);
    margin-top: 2px;
    overflow: hidden;
    border-radius: var(--r-sm);
    background: var(--color-control);
  }
  .bar span {
    display: block;
    height: 100%;
    border-radius: var(--r-sm);
    background: var(--color-accent);
  }
</style>
