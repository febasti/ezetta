<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import { formatNumber } from '../../lib/format'
  import EmptyState from '../../ui/kit/EmptyState.svelte'
  import KeyValue from '../../ui/kit/KeyValue.svelte'
  import KeyValues from '../../ui/kit/KeyValues.svelte'
  import Meter from '../../ui/kit/Meter.svelte'
  import Section from '../../ui/kit/Section.svelte'
  import StatusDot from '../../ui/kit/StatusDot.svelte'
  import { project } from '../sidebar/project.svelte'
  import { stats, WORDS_PER_MINUTE, WORDS_PER_PAGE } from './stats.svelte'
  import { scrollbar } from '../../ui/scrollbar'

  const num = (n: number): string => formatNumber(n, i18n.locale)
  const minutes = (words: number): string => {
    if (words < WORDS_PER_MINUTE / 2) return i18n.t('stats.underMinute')
    const total = Math.max(1, Math.round(words / WORDS_PER_MINUTE))
    return total < 60
      ? i18n.t('stats.minutes', { count: num(total) })
      : i18n.t('stats.hours', { hours: num(Math.floor(total / 60)), minutes: num(total % 60) })
  }
  const pages = (words: number): string =>
    words < WORDS_PER_PAGE / 2
      ? i18n.t('stats.underPage')
      : i18n.t('stats.pages', { count: num(Math.round(words / WORDS_PER_PAGE)) })
  const share = (value: number, of: number): number => (of > 0 ? Math.min(1, value / of) : 0)

  const sheet = $derived(stats.sheet)
  const whole = $derived(stats.project)
  const goal = $derived(project.snapshot?.goalWords ?? null)
  const group = $derived(stats.group)
  const STATUSES = ['draft', 'revised', 'final'] as const
</script>

<!-- The main fact of a section: the number large, its noun quiet beside it. -->
{#snippet total(words: number)}
  {@const text = i18n.t('stats.words', { count: num(words) })}
  {@const at = text.indexOf(num(words)) + num(words).length}
  <p class="big"><strong>{text.slice(0, at)}</strong>{text.slice(at)}</p>
{/snippet}

<!-- A count of something the text may not have at all: what is not there has no row. -->
{#snippet some(label: string, count: number, detail?: string)}
  {#if count > 0}<KeyValue {label} value={num(count)} {detail} />{/if}
{/snippet}

{#snippet extent(words: number, chars: number, spaces: number)}
  <KeyValue label={i18n.t('stats.reading')} value={minutes(words)} />
  <KeyValue label={i18n.t('stats.pagesLabel')} value={pages(words)} />
  <KeyValue label={i18n.t('stats.chars')} value={num(chars)} />
  <KeyValue label={i18n.t('stats.noSpaces')} value={num(chars - spaces)} />
{/snippet}

<div class="stats" role="tabpanel" aria-labelledby="right-tab-stats">
  <div class="body" use:scrollbar>
    <Section title={i18n.t('stats.sheet')}>
      {#if sheet}
        {@render total(sheet.counts.words)}
        {#if sheet.node.goal}
          <Meter
            size="sm"
            value={share(sheet.counts.words, sheet.node.goal)}
            label={i18n.t('stats.goal')}
          />
          <p class="note">
            {i18n.t('stats.ofGoal', {
              percent: num(Math.round((sheet.counts.words / sheet.node.goal) * 100)),
              goal: num(sheet.node.goal),
            })}
          </p>
        {/if}
        <KeyValues>
          {@render extent(
            sheet.counts.words + sheet.counts.footnoteWords,
            sheet.counts.chars + sheet.counts.footnoteChars,
            sheet.counts.spaces,
          )}
          {@render some(i18n.t('stats.footnoteWords'), sheet.counts.footnoteWords)}
          {@render some(i18n.t('stats.footnotes'), sheet.counts.footnotes)}
          {@render some(i18n.t('stats.figures'), sheet.counts.figures)}
          {@render some(i18n.t('stats.tables'), sheet.counts.tables)}
          {@render some(
            i18n.t('stats.citations'),
            sheet.counts.citations,
            sheet.counts.works > 0
              ? i18n.t('stats.works', { count: num(sheet.counts.works) })
              : undefined,
          )}
        </KeyValues>
      {:else}
        <EmptyState icon="file" title={i18n.t('stats.noSheet')} />
      {/if}
    </Section>

    {#if group && project.selectedGroup !== ''}
      <!-- Its writing sheets count, as in the project: scrapsheets are no part of the text. -->
      {@const words = project.writingWords(group)}
      <Section title={i18n.t('stats.group')}>
        {@render total(words)}
        {#if group.goal}
          <Meter size="sm" value={words / group.goal} label={i18n.t('stats.goal')} />
          <p class="note">
            {i18n.t('stats.ofGoal', {
              percent: num(Math.round((words / group.goal) * 100)),
              goal: num(group.goal),
            })}
          </p>
        {/if}
        <p class="facts">
          <span>{i18n.t('sidebar.sheetCount', { count: project.writingSheets(group).length })}</span
          >
          <span>{minutes(words)}</span>
          <span>{pages(words)}</span>
        </p>
      </Section>
    {/if}

    <Section title={i18n.t('stats.project')}>
      {@render total(whole.counts.words)}
      {#if goal}
        <Meter size="sm" value={share(whole.counts.words, goal)} label={i18n.t('stats.goal')} />
        <p class="note">
          {i18n.t('stats.ofGoal', {
            percent: num(Math.round((whole.counts.words / goal) * 100)),
            goal: num(goal),
          })}
        </p>
      {/if}
      <p class="note">{i18n.t('stats.inExport')}</p>

      <h4>{i18n.t('stats.byStatus')}</h4>
      <div class="split" role="img" aria-label={i18n.t('stats.byStatus')}>
        {#each STATUSES as status (status)}
          <span
            class="part {status}"
            style:flex-grow={whole.byStatus[status].words}
            title="{i18n.t(`status.${status}`)}: {num(whole.byStatus[status].words)}"
          ></span>
        {/each}
      </div>
      <ul class="legend">
        {#each STATUSES as status (status)}
          <li>
            <StatusDot {status} />
            <span class="what">{i18n.t(`status.${status}`)}</span>
            <span class="n">
              {i18n.t('stats.words', { count: num(whole.byStatus[status].words) })}
              <span class="sheets"
                >{i18n.t('stats.sheets', { count: num(whole.byStatus[status].sheets) })}</span
              >
            </span>
          </li>
        {/each}
      </ul>

      <KeyValues>
        {@render extent(
          whole.counts.words + whole.counts.footnoteWords,
          whole.counts.chars + whole.counts.footnoteChars,
          whole.counts.spaces,
        )}
        {@render some(i18n.t('stats.footnotes'), whole.counts.footnotes)}
        {@render some(i18n.t('stats.figures'), whole.counts.figures)}
        {@render some(i18n.t('stats.tables'), whole.counts.tables)}
        {@render some(
          i18n.t('stats.citations'),
          whole.counts.citations,
          whole.counts.works > 0
            ? i18n.t('stats.works', { count: num(whole.counts.works) })
            : undefined,
        )}
        {#if whole.excludedSheets > 0}
          <KeyValue
            label={i18n.t('stats.excluded')}
            value={i18n.t('stats.words', { count: num(whole.excludedWords) })}
            detail={i18n.t('stats.sheets', { count: num(whole.excludedSheets) })}
          />
        {/if}
      </KeyValues>
    </Section>
  </div>
</div>

<style>
  .stats {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }
  .body {
    flex: 1;
    min-height: 0;
    padding: var(--sp-16) var(--inset-pane);
    overflow-y: auto;
  }
  .body :global(.section) {
    gap: var(--sp-8);
    padding: var(--sp-12) 0;
  }
  .body :global(.section:first-child) {
    padding-top: 0;
  }
  /* What is counted is said quietly; how much there is is the section's main fact. */
  .body :global(.section > header) {
    min-height: 0;
  }
  .body :global(.section > header > .heading) {
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  .big {
    margin: calc(-1 * var(--sp-8)) 0 0;
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  .big strong {
    color: var(--color-label);
    font: var(--type-large-title);
  }
  /* What a group amounts to, over the width of the pane. */
  .facts {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0 var(--sp-12);
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .note {
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  h4 {
    margin: var(--sp-8) 0 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  /* The project's words by status, as one bar in three parts of the one ink its circles have: the
     further a text is, the darker. */
  .split {
    display: flex;
    gap: 2px;
    height: var(--sp-4);
    border-radius: 2px;
    overflow: hidden;
  }
  .part {
    flex-basis: 0;
    min-width: 0;
    background: var(--color-label-secondary);
  }
  .part.draft {
    background: color-mix(in srgb, var(--color-label-secondary) 22%, transparent);
  }
  .part.revised {
    background: color-mix(in srgb, var(--color-label-secondary) 55%, transparent);
  }
  .legend {
    display: flex;
    flex-direction: column;
    gap: var(--sp-4);
    margin: 0;
    padding: 0;
    list-style: none;
    font: var(--type-body);
  }
  .legend li {
    display: flex;
    align-items: center;
    gap: var(--sp-8);
  }
  .what {
    flex: 1;
    color: var(--color-label-secondary);
  }
  .n {
    color: var(--color-label);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .sheets {
    margin-left: var(--sp-4);
    color: var(--color-label-secondary);
  }
</style>
