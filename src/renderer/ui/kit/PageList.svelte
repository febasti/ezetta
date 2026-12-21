<script lang="ts" generics="T extends string">
  import ListRow from './ListRow.svelte'
  import type { IconName } from '../Icon.svelte'

  /**
   * The pages of a dialog as a list at its side (`Dialog` with `side`): tabs that stand under one
   * another, in groups. A group after the first has a name: whose pages they are. The arrow keys go
   * through all of them, Home and End to the first and the last (the ARIA tab pattern).
   */
  interface Page {
    id: T
    label: string
    icon?: IconName
    /** What the page is for, in a quiet line under its name. */
    detail?: string
  }
  interface Group {
    /** What the pages belong to; the first group is the dialog's own and has none. */
    title?: string
    pages: readonly Page[]
  }
  interface Props {
    groups: readonly Group[]
    value: T
    label: string
    /** The tabs' ids are `<idPrefix>-<id>`; the panel they control is `panelId`. */
    idPrefix: string
    panelId: string
    onchange: (id: T) => void
  }
  let { groups, value, label, idPrefix, panelId, onchange }: Props = $props()

  const all = $derived(groups.flatMap((group) => group.pages))

  function onKeydown(event: KeyboardEvent): void {
    const at = all.findIndex((page) => page.id === value)
    const to = {
      ArrowDown: all[(at + 1) % all.length],
      ArrowUp: all[(at - 1 + all.length) % all.length],
      Home: all[0],
      End: all.at(-1),
    }[event.key]
    if (!to) return
    event.preventDefault()
    onchange(to.id)
    queueMicrotask(() => document.getElementById(`${idPrefix}-${to.id}`)?.focus())
  }
</script>

{#each groups as group, index (index)}
  {#if group.title}<p class="title" title={group.title}>{group.title}</p>{/if}
  <div
    role="tablist"
    aria-orientation="vertical"
    aria-label={group.title ?? label}
    tabindex="-1"
    onkeydown={onKeydown}
  >
    {#each group.pages as page (page.id)}
      <ListRow
        id="{idPrefix}-{page.id}"
        role="tab"
        icon={page.icon}
        title={page.label}
        subtitle={page.detail}
        selected={page.id === value}
        aria-controls={panelId}
        onclick={() => onchange(page.id)}
      />
    {/each}
  </div>
{/each}

<style>
  .title {
    margin: var(--sp-24) var(--sp-8) var(--sp-4);
    overflow: hidden;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
