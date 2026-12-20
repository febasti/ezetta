<script lang="ts">
  import { untrack } from 'svelte'
  import { SvelteMap } from 'svelte/reactivity'
  import type { VersionDto } from '@shared/history'
  import { i18n } from '../../i18n/i18n.svelte'
  import { popupContextMenu } from '../../lib/menu.svelte'
  import { roving } from '../../lib/roving'
  import Icon from '../../ui/Icon.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { editor } from '../editor/editorSession.svelte'
  import { project } from '../sidebar/project.svelte'
  import { history } from './history.svelte'
  import PickRow from './PickRow.svelte'
  import { clock, dayName, signed } from './signed'

  /**
   * The versions, newest first and by day, each with what it changed: the sheets and how many words
   * more or less. Over them the present state, and what the list is narrowed to.
   */

  /** The days from the newest on are open until this many versions are in sight. */
  const IN_SIGHT = 40

  interface Day {
    key: string
    label: string
    versions: VersionDto[]
    /** Open to begin with. */
    near: boolean
  }
  const days = $derived.by((): Day[] => {
    const out: Day[] = []
    let count = 0
    for (const version of history.listed) {
      const key = new Date(version.time).toDateString()
      let day = out[out.length - 1]
      if (day?.key !== key) {
        day = { key, label: dayName(version.time), versions: [], near: count < IN_SIGHT }
        out.push(day)
      }
      day.versions.push(version)
      count += 1
    }
    return out
  })

  /**
   * Which days the writer opened or closed. A year of writing holds thousands of versions, so an
   * earlier day shows all of its versions only when open; closed, it still shows those with a name,
   * and the chosen one.
   */
  const toggled = new SvelteMap<string, boolean>()
  const isOpen = (day: Day): boolean => toggled.get(day.key) ?? day.near
  const shownOf = (day: Day): VersionDto[] =>
    isOpen(day)
      ? day.versions
      : day.versions.filter((v) => v.kind === 'named' || v.id === history.selectedId)

  // What the versions in sight changed is asked for as they come into sight.
  $effect(() => {
    const ids = days.flatMap((day) => shownOf(day).map((version) => version.id))
    untrack(() => void history.loadChanges(ids))
  })

  /** The sheets a version changed, by name; what else it changed, or that nothing did. */
  function changed(version: VersionDto): string {
    const changes = history.changes.get(version.id)
    if (!changes) return ''
    if (changes.first) return i18n.t('history.firstVersion')
    const names = changes.sheets.map((sheet) => sheet.title || i18n.t('history.noText'))
    if (names.length > 0) return [...new Set(names)].join(', ')
    return changes.others > 0 ? i18n.t('history.others') : ''
  }
  const wordsOf = (version: VersionDto): number =>
    history.changes.get(version.id)?.sheets.reduce((sum, sheet) => sum + sheet.words, 0) ?? 0

  /** What a row says: its first line, the words at its end, and a quieter second line. */
  function saying(version: VersionDto): { main: string; count: string; sub: string } {
    const on = version.computer ? i18n.t('history.onComputer', { computer: version.computer }) : ''
    const only = history.only
    if (only) {
      const words = only.words.get(version.id) ?? 0
      const first = version.id === history.versions[history.versions.length - 1]?.id
      const main = first
        ? i18n.t('history.firstVersion')
        : words === 0
          ? i18n.t('history.sameWords')
          : i18n.t('history.words', { signed: signed(words), count: Math.abs(words) })
      return { main, count: '', sub: [version.name, on].filter(Boolean).join(', ') }
    }
    const what = changed(version)
    const count = signed(wordsOf(version))
    if (version.name)
      return { main: version.name, count: '', sub: [what, on].filter(Boolean).join(', ') }
    const kind = i18n.t(`history.kind.${version.kind}`)
    if (version.kind === 'auto') return { main: what || kind, count, sub: on }
    return { main: kind, count, sub: [what, on].filter(Boolean).join(', ') }
  }

  /** A clock of twelve hours takes more room ("10:08 AM"): the names stand under each other all the same. */
  const longClock = $derived(clock(new Date(2026, 0, 1, 22, 0).getTime()).length > 5)

  const sheetName = $derived(editor.path === null ? '' : project.sheetLabel(editor.path))
  /** The choice as a system menu under its words, as the roles of a picture are offered. */
  function choose(anchor: HTMLElement): void {
    const box = anchor.getBoundingClientRect()
    void popupContextMenu(
      Math.round(box.left),
      Math.round(box.bottom),
      [
        {
          label: i18n.t('history.allSheets'),
          checked: history.only === null,
          onselect: () => void history.narrow(false),
        },
        {
          label: i18n.t('history.onlySheet', { name: sheetName }),
          checked: history.only !== null,
          onselect: () => void history.narrow(true),
        },
      ],
      anchor,
    )
  }
</script>

<div
  class="versions"
  class:long-clock={longClock}
  use:scrollbar
  use:roving={{
    items: '[data-row], .day',
    direction: 'vertical',
    chosen: ['[aria-current="true"]'],
  }}
  role="group"
  aria-label={i18n.t('history.versions')}
>
  <div class="now">
    <PickRow current={history.selectedId === null} onpick={() => history.present()}>
      <span class="line">
        <b>{i18n.t('history.now')}</b>
        <span class="quiet">{i18n.t(history.enabled ? 'history.nowName' : 'history.nowOff')}</span>
      </span>
    </PickRow>
  </div>
  {#if history.versions.length > 0 && history.sheetFile !== null}
    <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- plain words with a chevron that open a menu, as the project's name in the sidebar -->
    <button
      type="button"
      class="narrow"
      aria-haspopup="menu"
      aria-label={i18n.t('history.filter')}
      onclick={(event) => choose(event.currentTarget)}
    >
      <span class="what"
        >{history.only
          ? i18n.t('history.onlySheet', { name: sheetName })
          : i18n.t('history.allSheets')}</span
      >
      <span class="chevron"><Icon name="chevron-down" size={12} /></span>
    </button>
  {/if}
  {#each days as day (day.key)}
    {@const open = isOpen(day)}
    <h3>
      <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a day's heading in the list of versions, which opens and closes the day -->
      <button
        type="button"
        class="day"
        aria-expanded={open}
        onclick={() => toggled.set(day.key, !open)}
      >
        <span class="label">{day.label}</span>
        {#if !open}
          <span
            class="count"
            aria-label={i18n.t('history.dayCount', { count: day.versions.length })}
            >{day.versions.length}</span
          >
        {/if}
        <span class="chevron"
          ><Icon name={open ? 'chevron-down' : 'chevron-right'} size={12} /></span
        >
      </button>
    </h3>
    {#each shownOf(day) as version (version.id)}
      {@const words = saying(version)}
      <div class="version">
        <PickRow
          current={version.id === history.selectedId}
          title={words.main}
          onpick={() => void history.select(version.id)}
        >
          <span class="line">
            <span class="time">{clock(version.time)}</span>
            <span class="what" class:named={version.name !== null && history.only === null}
              >{words.main}</span
            >
            {#if words.count}<span class="count">{words.count}</span>{/if}
          </span>
          {#if words.sub}<span class="sub">{words.sub}</span>{/if}
        </PickRow>
      </div>
    {/each}
  {:else}
    {#if !history.loading && history.only === null}
      <p class="none">{i18n.t('history.empty')}</p>
    {/if}
  {/each}
</div>

<style>
  .versions {
    flex: 1;
    min-height: 0;
    /* Down to the dialog's edge, with room for the ring of a focused row. */
    margin: 0 calc(-1 * var(--sp-4)) calc(-1 * var(--sp-16));
    padding: 2px var(--sp-4) var(--sp-16);
    overflow-y: auto;
  }
  .line {
    display: flex;
    gap: var(--sp-8);
    align-items: baseline;
  }
  b {
    flex: 1;
    font: var(--type-emphasis);
  }
  .quiet,
  .count,
  .time {
    flex: none;
    color: var(--color-label-secondary);
    font-variant-numeric: tabular-nums;
  }
  /* As wide as the longest time, so the names stand under each other. */
  .time {
    width: 36px;
    white-space: nowrap;
  }
  .long-clock .time {
    width: 64px;
  }
  .what {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .named {
    font: var(--type-emphasis);
  }
  .sub {
    display: block;
    margin-left: calc(36px + var(--sp-8));
    overflow: hidden;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .long-clock .sub {
    margin-left: calc(64px + var(--sp-8));
  }
  .narrow,
  .day {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    width: 100%;
    padding: 0 var(--sp-8);
    border: 0;
    border-radius: var(--r-md);
    background: none;
    color: var(--color-label-secondary);
    font: var(--type-body);
    text-align: start;
    cursor: default;
  }
  .narrow {
    width: auto;
    max-width: 100%;
    height: var(--control-md);
    margin-top: var(--sp-4);
  }
  .narrow .what {
    flex: 0 1 auto;
  }
  .narrow:hover,
  .day:hover {
    color: var(--color-label);
  }
  .narrow:focus-visible,
  .day:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .chevron {
    display: inline-flex;
    flex: none;
    color: var(--color-label-tertiary);
  }
  h3 {
    margin: var(--sp-12) 0 2px;
  }
  .day {
    min-height: var(--control-sm);
    font: var(--type-caption);
  }
  .label {
    flex: 1;
    min-width: 0;
  }
  .none {
    margin: var(--sp-16) var(--sp-8);
    color: var(--color-label-secondary);
  }
</style>
