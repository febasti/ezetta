<script lang="ts">
  import { elementById } from '@core/export/elements'
  import { i18n } from '../../i18n/i18n.svelte'
  import { roving } from '../../lib/roving'
  import Icon from '../../ui/Icon.svelte'
  import type { IconName } from '../../ui/Icon.svelte'
  import ListRow from '../../ui/kit/ListRow.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { exporting, OPTIONS } from '../export/export.svelte'
  import { OPTIONS_ICON } from '../export/groupIcons'
  import { inspector } from '../export/inspector.svelte'
  import { TREE, elementIcon, underOf } from './elementTree'
  import type { TreeRow } from './elementTree'
  import { openRows } from './openRows.svelte'

  /**
   * All elements of the template, each a row with its symbol: the way to one that is not on the
   * pages just now, and to see what there is. What belongs to a row (the levels of the headings, the
   * parts of a table) is folded under it and shown with the arrow at its end.
   */
  const lang = $derived(i18n.locale)
  const changed = (id: string): boolean =>
    Object.keys(exporting.detail?.overrides[id] ?? {}).length > 0

  /**
   * The rows that are there: a quote in the text of the old form only where the text still has one,
   * or the template was changed for it.
   */
  const there = (id: string): boolean =>
    id !== 'quote_inline' || (inspector.countIn(id) ?? 0) > 0 || changed(id)
  const under = (row: TreeRow): { key: string; name: string }[] =>
    underOf(row, exporting.resolved[row.id] ?? {}, lang).filter((part) => there(part.key))

  /** Whether something that is folded away was changed: the row says it meanwhile. */
  const holdsChange = (row: TreeRow): boolean =>
    changed(row.id) ||
    (!openRows.has(row.id) && under(row).some((part) => elementById(part.key) && changed(part.key)))

  /** Elements a document has one of, or on every page: there is nothing to count. */
  const UNCOUNTED = new Set([
    'page',
    'palette',
    'header',
    'footer',
    'page_number',
    'title_page',
    'title_head',
    'body',
    'contents',
    'bibliography',
    'list_of_short_forms',
    'initial',
  ])
  const count = (id: string): number | null => (UNCOUNTED.has(id) ? null : inspector.countIn(id))

  /** A row works as a button; on one with parts the arrow keys at its sides open and close it. */
  const keys =
    (action: () => void, row?: TreeRow) =>
    (event: KeyboardEvent): void => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        action()
      } else if (row && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
        event.preventDefault()
        openRows.set(row.id, event.key === 'ArrowRight')
      }
    }
</script>

{#snippet item(
  key: string,
  icon: IconName | undefined,
  name: string,
  mark: boolean,
  row: TreeRow | undefined,
  onclick: () => void,
)}
  {@const parts = row ? under(row) : []}
  {@const open = row !== undefined && openRows.has(row.id)}
  {@const n = icon || elementById(key)?.props.length ? count(key) : null}
  <ListRow
    {icon}
    title={name}
    depth={icon ? 0 : 1.5}
    role="button"
    tabindex={-1}
    aria-label={name}
    aria-selected={undefined}
    aria-expanded={parts.length > 0 ? open : undefined}
    data-row={key}
    {onclick}
    onkeydown={keys(onclick, parts.length > 0 ? row : undefined)}
  >
    {#snippet accessory()}
      {#if mark}<span class="dot" title={i18n.t('templates.changed')}></span>{/if}
      {#if n !== null && n > 0}
        <span class="count" title={i18n.t('templates.inText', { count: n })}>{n}</span>
      {/if}
      <span class="arrow-place">
        {#if parts.length > 0}
          <!-- For the pointer: the row itself says whether it is open, and the arrow keys open it. -->
          <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- the arrow of a row, which folds its parts away -->
          <button
            type="button"
            class="arrow"
            tabindex="-1"
            aria-hidden="true"
            title={i18n.t(open ? 'templates.collapse' : 'templates.expand', { name })}
            onclick={(event) => {
              event.stopPropagation()
              openRows.set(row!.id, !open)
            }}
          >
            <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} />
          </button>
        {/if}
      </span>
    {/snippet}
  </ListRow>
{/snippet}

<nav
  class="list"
  use:scrollbar
  use:roving={{ items: '[data-row]', direction: 'vertical' }}
  aria-label={i18n.t('templates.elements')}
>
  {#each TREE as group, index (index)}
    <div class="group">
      {#each group as row (row.id)}
        {@render item(
          row.id,
          elementIcon(row.id),
          elementById(row.id)![lang],
          holdsChange(row),
          row,
          () => inspector.choose(row.id),
        )}
        {#if openRows.has(row.id)}
          <div
            role="group"
            aria-label={i18n.t('templates.parts', { name: elementById(row.id)![lang] })}
          >
            {#each under(row) as part (part.key)}
              {@render item(
                part.key,
                undefined,
                part.name,
                elementById(part.key) !== undefined && changed(part.key),
                undefined,
                () => inspector.choose(part.key),
              )}
            {/each}
          </div>
        {/if}
      {/each}
    </div>
  {/each}
  <div class="group">
    {@render item(
      OPTIONS,
      OPTIONS_ICON,
      i18n.t('templates.options'),
      false,
      undefined,
      () => (exporting.elementId = OPTIONS),
    )}
  </div>
</nav>

<style>
  .list {
    position: relative;
    flex: 1;
    min-height: 0;
    padding-bottom: var(--sp-8);
    overflow-y: auto;
  }
  .group + .group {
    margin-top: var(--sp-8);
  }
  .list :global(.row:hover) {
    background: var(--color-control);
  }
  .count {
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
  }
  .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--color-accent);
  }
  /* The arrow's place is kept in every row, so the numbers stand under each other. */
  .arrow-place {
    display: inline-flex;
    width: var(--control-sm);
  }
  .arrow {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--control-sm);
    height: var(--control-sm);
    padding: 0;
    border: 0;
    border-radius: var(--r-sm);
    background: transparent;
    color: var(--color-label-secondary);
    cursor: default;
  }
  .arrow:hover {
    background: var(--color-control-hover);
  }
</style>
