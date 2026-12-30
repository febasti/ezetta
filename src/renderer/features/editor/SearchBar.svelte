<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { slotOf } from '@core/project/paths'
  import { ON_HAIKU } from '@shared/system'
  import { i18n } from '../../i18n/i18n.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import ListRow from '../../ui/kit/ListRow.svelte'
  import TextField from '../../ui/kit/TextField.svelte'
  import { menuState, openDropdown } from '../../lib/menu.svelte'
  import type { MenuItem } from '../../lib/menu.svelte'
  import { ui } from '../../lib/ui.svelte'
  import type { Scope } from '../../lib/ui.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { project } from '../sidebar/project.svelte'
  import { editor } from './editorSession.svelte'
  import { search } from './search.svelte'

  /**
   * Find and replace. It looks at the open sheet, or, by the menu under the field, at the
   * selected group or the whole project: then the counter counts the matches of all those sheets,
   * the arrows lead from sheet to sheet, and the matches are listed under the fields, by sheet,
   * each with its line. A click on one opens its sheet at the match.
   *
   * On Haiku the rules for a match are check boxes in a line under the fields, the count stands in
   * the field, and the line for replacing opens with an arrow before it.
   */
  const SCOPES: readonly Scope[] = ['sheet', 'group', 'project']
  const SCOPE_ICON = { sheet: 'file', group: 'folder', project: 'notebook' } as const

  /** What counts as a match, each a switch of the menu and, while it is on, a word on its button. */
  const RULES = ['caseSensitive', 'wholeWord', 'regexp'] as const

  /**
   * How to search: where to look, whether the matches of several sheets are listed (the list can
   * hide text), and what counts as a match.
   */
  const howItems = (): MenuItem[] => [
    ...SCOPES.map((scope): MenuItem => ({
      label: i18n.t(`search.in.${scope}`),
      icon: SCOPE_ICON[scope],
      checked: search.scope === scope,
      onselect: () => search.setScope(scope),
    })),
    { separator: true },
    ...RULES.map((rule): MenuItem => ({
      label: i18n.t(`search.${rule}`),
      toggle: true,
      checked: search[rule],
      onselect: () => {
        search[rule] = !search[rule]
        search.apply()
      },
    })),
    // Only a search in several sheets has a list.
    ...(search.wide
      ? [
          { separator: true },
          {
            label: i18n.t('search.list'),
            toggle: true,
            checked: search.listed,
            onselect: () => search.setListed(!search.listed),
          },
        ]
      : []),
  ]
  const how = $derived(
    [
      i18n.t(`search.in.${search.scope}`),
      ...RULES.filter((rule) => search[rule]).map((rule) => i18n.t(`search.${rule}.word`)),
    ].join(', '),
  )
  let howButton = $state<HTMLElement | null>(null)

  /** The menu on Haiku: where to look, and whether the matches of several sheets are listed. */
  const scopeItems = (): MenuItem[] => [
    ...SCOPES.map((scope): MenuItem => ({
      label: i18n.t(`literature.scope.${scope}`),
      icon: SCOPE_ICON[scope],
      checked: search.scope === scope,
      onselect: () => search.setScope(scope),
    })),
    { separator: true },
    {
      label: i18n.t('search.list'),
      icon: 'list',
      toggle: true,
      checked: search.listed,
      disabled: !search.wide,
      onselect: () => search.setListed(!search.listed),
    },
  ]

  const count = $derived(search.wide ? search.total : search.count)
  const listed = $derived(
    search.wide && search.listed && search.query !== '' && !search.invalid && !search.slow,
  )

  // With Quelltext turned on or off other matches count, and their lines read differently.
  $effect(() => {
    void ui.showSource
    untrack(() => {
      if (search.open) search.apply()
    })
  })

  // The other sheets are read again when the project changed (a sheet was saved, moved, added) or
  // another group was chosen.
  $effect(() => {
    void project.snapshot
    void project.selectedGroup
    void editor.path
    if (search.open && search.wide) search.readOthers()
  })

  /** The row of the match the bar stands at, to keep it in view while stepping. */
  let list = $state<HTMLElement>()
  $effect(() => {
    void search.totalPosition
    void tick().then(() =>
      list?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' }),
    )
  })

  // Opening the bar, or Cmd+F while it is open, puts the caret in the query field.
  $effect(() => {
    if (search.focusTick > 0) {
      void tick().then(() => {
        const field = document.getElementById('search-find') as HTMLInputElement | null
        field?.focus()
        field?.select()
      })
    }
  })

  const status = $derived.by(() => {
    if (search.query === '') return ''
    if (search.invalid) return i18n.t('search.invalid')
    if (search.slow) return i18n.t('search.slow')
    // The worker is still looking: nothing is said until it has answered.
    if (count === 0 && search.awaiting) return ''
    if (count === 0) return i18n.t('search.none')
    if (search.wide)
      return i18n.t('search.position', {
        at: search.totalPosition,
        count: `${search.total}${search.totalTruncated ? '+' : ''}`,
      })
    return i18n.t('search.position', {
      at: search.position,
      count: `${search.count}${search.truncated ? '+' : ''}`,
    })
  })

  /** On Haiku the count stands in the field, at its end; what is wrong with an expression is a line. */
  const wrong = $derived(search.query !== '' && (search.invalid || search.slow))
  let countWidth = $state(0)

  /** The line for replacing, with the caret in it. It goes when the bar is closed. */
  function openReplace(): void {
    search.replaceOpen = true
    void tick().then(() => document.getElementById('search-replace')?.focus())
  }

  function onQueryKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault()
      search.next(!event.shiftKey)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      search.close()
    }
  }
  function onReplaceKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault()
      if (event.metaKey || event.ctrlKey) search.replaceEverything()
      else search.replaceOne()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      search.close()
    }
  }
</script>

{#if search.open}
  <div class="bar" role="search" aria-label={i18n.t('search.label')}>
    <div class="line">
      {#if ON_HAIKU}
        <IconButton
          icon={search.replaceOpen ? 'chevron-down' : 'chevron-right'}
          label={i18n.t('search.toggleReplace')}
          expanded={search.replaceOpen}
          onclick={() => (search.replaceOpen = !search.replaceOpen)}
        />
      {/if}
      <span class="entry" style:--count={ON_HAIKU ? `${countWidth}px` : undefined}>
        {#if ON_HAIKU}
          <span class="status" aria-live="polite" bind:clientWidth={countWidth}
            >{wrong ? '' : status}</span
          >
        {/if}
        <TextField
          id="search-find"
          value={search.query}
          onvalue={(v) => {
            search.query = v
            search.apply()
          }}
          invalid={search.invalid ||
            search.slow ||
            (search.query !== '' && count === 0 && !search.awaiting)}
          placeholder={i18n.t('search.find')}
          label={i18n.t('search.find')}
          onkeydown={onQueryKeydown}
        />
      </span>
      <span class="tools">
        <IconButton
          icon="arrow-up"
          word={i18n.t('proof.previous')}
          filled
          label={i18n.t('search.previous')}
          disabled={count === 0}
          onclick={() => search.next(false)}
        />
        <IconButton
          icon="arrow-down"
          word={i18n.t('proof.next')}
          filled
          label={i18n.t('search.next')}
          disabled={count === 0}
          onclick={() => search.next(true)}
        />
        <IconButton
          icon="x"
          word={i18n.t('search.close')}
          label={i18n.t('search.close')}
          onclick={() => search.close()}
        />
      </span>
    </div>
    {#if search.replaceOpen}
      <div class="line replace">
        <span class="entry">
          <TextField
            id="search-replace"
            value={search.replacement}
            onvalue={(v) => (search.replacement = v)}
            placeholder={i18n.t('search.replaceWith')}
            label={i18n.t('search.replaceWith')}
            onkeydown={onReplaceKeydown}
          />
        </span>
        <span class="tools">
          <Button onclick={() => search.replaceOne()}>{i18n.t('search.replace')}</Button>
          <Button disabled={search.replacing} onclick={() => search.replaceEverything()}
            >{i18n.t('search.replaceAll')}</Button
          >
        </span>
      </div>
    {/if}
    {#if ON_HAIKU}
      <div class="line options">
        {#each RULES as rule (rule)}
          <span title={i18n.t(`search.${rule}`)}>
            <Checkbox
              checked={search[rule]}
              onchange={(on) => {
                search[rule] = on
                search.apply()
              }}>{i18n.t(`search.${rule}.box`)}</Checkbox
            >
          </span>
        {/each}
        <span class="tools">
          <Button
            size="sm"
            menu
            label={i18n.t('search.scope', { scope: i18n.t(`literature.scope.${search.scope}`) })}
            onclick={(e) => openDropdown(e.currentTarget as HTMLElement, scopeItems)}
            >{i18n.t(`literature.scope.${search.scope}`)}</Button
          >
        </span>
      </div>
      {#if wrong}<p class="wrong" role="status">{status}</p>{/if}
    {:else}
      <!-- How is searched, as one choice in words, and what was found. -->
      <div class="line how">
        <Button
          menu
          label={i18n.t('search.how', { how })}
          expanded={howButton !== null && menuState.current?.opener === howButton}
          onclick={(e) => {
            howButton = e.currentTarget as HTMLElement
            openDropdown(howButton, howItems)
          }}>{how}</Button
        >
        <span class="status" aria-live="polite">{status}</span>
        {#if !search.replaceOpen}
          <span class="tools">
            <Button onclick={openReplace}>{i18n.t('search.openReplace')}</Button>
          </span>
        {/if}
      </div>
    {/if}
    {#if listed && search.sheets.length > 0}
      <div class="list" bind:this={list} use:scrollbar>
        {#each search.sheets as sheet (sheet.path)}
          {@const name = project.sheetLabel(sheet.path)}
          {@const here = sheet.path === editor.path}
          {@const node = project.node(sheet.path)}
          {@const slot = slotOf(sheet.path)}
          <section aria-label={name}>
            <h3>
              <span class="name">{name}</span>
              <!-- A sheet of the Titelei says which one it is, as its row in the sidebar does. -->
              {#if slot !== null}
                <span class="aside">{i18n.t(`titelei.slot.${slot}`)}</span>
              {/if}
              {#if node?.kind === 'sheet' && !node.inExport}
                <span class="aside">{i18n.t('sidebar.notInExport')}</span>
              {/if}
              <span class="aside number">{sheet.count}{sheet.truncated ? '+' : ''}</span>
            </h3>
            <ul>
              {#each sheet.hits as hit, at (hit.from)}
                {@const current = here && at === search.position - 1}
                <li>
                  <ListRow
                    role="button"
                    tabindex={0}
                    aria-selected={undefined}
                    aria-current={current ? 'true' : undefined}
                    aria-label={i18n.t('search.openMatch', {
                      text: `${hit.before}${hit.match}${hit.after}`,
                    })}
                    selected={current}
                    onclick={() => void search.goTo(sheet.path, { from: hit.from, index: at })}
                    onkeydown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        void search.goTo(sheet.path, { from: hit.from, index: at })
                      } else if (e.key === 'Escape') {
                        e.stopPropagation()
                        search.close()
                      }
                    }}
                  >
                    {#snippet content()}
                      <span class="words" title={`${hit.before}${hit.match}${hit.after}`}
                        >{hit.before}<mark>{hit.match}</mark>{hit.after}</span
                      >
                    {/snippet}
                  </ListRow>
                </li>
              {/each}
            </ul>
            {#if sheet.count > sheet.hits.length}
              <p class="more">
                {i18n.t('search.more', { count: sheet.count - sheet.hits.length })}{sheet.truncated
                  ? '+'
                  : ''}
              </p>
            {/if}
          </section>
        {/each}
      </div>
    {/if}
  </div>
{/if}

<style>
  /* The foundation's popover, floating at the top right of the text. A line wraps when the text is
   * narrow (the preview beside it), so the fields never shrink to nothing. */
  .bar {
    position: absolute;
    z-index: 3;
    top: var(--sp-12);
    right: var(--sp-16);
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    width: min(460px, calc(100% - var(--sp-32)));
    padding: var(--sp-8);
    border-radius: var(--r-lg);
    background: var(--color-window);
    box-shadow: var(--shadow-float);
  }
  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-8);
  }
  /* The choice gives way before the count and the button do: its words are cut. */
  .how {
    flex-wrap: nowrap;
  }
  .entry {
    flex: 1 1 160px;
    min-width: 140px;
  }
  .tools {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: var(--sp-4);
    margin-left: auto;
  }
  /* The matches of all sheets, under the fields: as high as half the text at most. */
  .list {
    max-height: min(360px, 50vh);
    margin: 0 calc(-1 * var(--sp-8)) calc(-1 * var(--sp-8));
    padding: var(--sp-4) var(--sp-8) var(--sp-8);
    overflow-y: auto;
    border-top: 1px solid var(--color-separator);
  }
  /* A sheet's name over its matches, and how many it has at the line's end. */
  h3 {
    display: flex;
    align-items: baseline;
    gap: var(--sp-8);
    margin: 0;
    padding: var(--sp-8) var(--sp-8) var(--sp-4);
    color: var(--color-label);
    font: var(--type-emphasis);
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .aside {
    flex: none;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .number {
    font-variant-numeric: tabular-nums;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* One line each, cut where the bar ends; the match in the weight of emphasis. */
  .words {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--color-label-secondary);
    text-overflow: ellipsis;
    white-space: pre;
  }
  mark {
    background: none;
    color: var(--color-label);
    font: var(--type-emphasis);
  }
  .more {
    margin: 0;
    padding: var(--sp-4) var(--sp-8) 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .wrong {
    margin: 0;
    padding: 0 var(--sp-8);
    color: var(--color-danger);
    font: var(--type-caption);
  }
  .status {
    flex: none;
    padding: 0 var(--sp-4);
    color: var(--color-label-secondary);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
</style>
