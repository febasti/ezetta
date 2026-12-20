<script lang="ts">
  import type { ConflictCopyDto } from '@shared/conflicts'
  import { placeOf } from '../history/place'
  import { i18n } from '../../i18n/i18n.svelte'
  import { roving } from '../../lib/roving'
  import Button from '../../ui/kit/Button.svelte'
  import Dialog from '../../ui/kit/Dialog.svelte'
  import ComparedText from '../history/ComparedText.svelte'
  import PickRow from '../history/PickRow.svelte'
  import { size } from '../history/signed'
  import { scrollbar } from '../../ui/scrollbar'
  import { conflicts } from './conflicts.svelte'

  /**
   * The files that two computers changed, laid out as the versions are: the files at the left, the
   * two texts of the chosen one as one text beside them, and under it what can be done.
   */

  const when = (time: number): string =>
    new Intl.DateTimeFormat(i18n.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(time)
  const sizeOf = (bytes: number | null): string =>
    bytes === null ? i18n.t('conflicts.noFile') : size(bytes)
  const nameOf = (conflict: ConflictCopyDto): string =>
    conflict.sheet === null ? conflict.original : conflict.title || i18n.t('history.noText')

  const chosen = $derived(conflicts.selected)
  const comparison = $derived(conflicts.comparison)
  const times = $derived(
    !chosen
      ? ''
      : chosen.originalTime === null
        ? i18n.t('conflicts.timeOther', { other: when(chosen.copyTime) })
        : i18n.t('conflicts.times', {
            original: when(chosen.originalTime),
            other: when(chosen.copyTime),
          }),
  )
  const compared = $derived(
    chosen?.originalExists === true &&
      comparison !== null &&
      !comparison.binary &&
      comparison.original !== comparison.copy,
  )
</script>

{#if conflicts.open}
  <Dialog
    title={i18n.t('conflicts.title')}
    closeLabel={i18n.t('history.close')}
    width="large"
    position="center"
    sideWidth="roomy"
    onclose={() => conflicts.close()}
  >
    {#snippet side()}
      <div
        class="list"
        use:scrollbar
        use:roving={{
          items: '[data-row]',
          direction: 'vertical',
          chosen: ['[aria-current="true"]'],
        }}
        role="group"
        aria-label={i18n.t('conflicts.title')}
      >
        {#each conflicts.conflicts as conflict (conflict.path)}
          <PickRow
            current={conflict.path === conflicts.selectedPath}
            onpick={() => void conflicts.select(conflict.path)}
          >
            <span class="name">{nameOf(conflict)}</span>
            {#if conflict.sheet !== null && placeOf(conflict.sheet)}
              <span class="place">{placeOf(conflict.sheet)}</span>
            {/if}
          </PickRow>
        {/each}
      </div>
      <p class="intro">{i18n.t('conflicts.intro')}</p>
    {/snippet}
    <section class="main" aria-live="polite">
      {#if chosen && comparison}
        <ComparedText
          name={nameOf(chosen)}
          about={times}
          label={i18n.t('conflicts.diff')}
          comparison={compared ? comparison : null}
        >
          <p class="note">
            {#if !chosen.originalExists}
              {i18n.t('conflicts.onlyCopy')}
            {:else if comparison.binary}
              {i18n.t('conflicts.binary', {
                original: sizeOf(comparison.originalSize),
                copy: sizeOf(comparison.copySize),
              })}
            {:else}
              {i18n.t('conflicts.identical')}
            {/if}
          </p>
        </ComparedText>
        <footer>
          <div class="says">
            {#if compared}
              {#if comparison.lost > 0}
                <span class="lost">{i18n.t('conflicts.legendOriginal')}</span>
              {/if}
              {#if comparison.back > 0}
                <span class="back">{i18n.t('conflicts.legendCopy')}</span>
              {/if}
              {#if comparison.lost + comparison.back === 0}
                <span class="quiet">{i18n.t('history.onlyMarkup')}</span>
              {/if}
            {/if}
            <small>{i18n.t('conflicts.hint')}</small>
          </div>
          {#if chosen.originalExists}
            {#if chosen.canKeepBoth}
              <Button disabled={conflicts.busy} onclick={() => void conflicts.resolve('both')}>
                {i18n.t('conflicts.keepBoth')}
              </Button>
            {/if}
            <Button disabled={conflicts.busy} onclick={() => void conflicts.resolve('copy')}>
              {i18n.t('conflicts.keepCopy')}
            </Button>
            <Button disabled={conflicts.busy} onclick={() => void conflicts.resolve('original')}>
              {i18n.t('conflicts.keepOriginal')}
            </Button>
          {:else}
            <Button disabled={conflicts.busy} onclick={() => void conflicts.resolve('original')}>
              {i18n.t('conflicts.discardCopy')}
            </Button>
            <Button disabled={conflicts.busy} onclick={() => void conflicts.resolve('copy')}>
              {i18n.t('conflicts.bringBack')}
            </Button>
          {/if}
        </footer>
      {/if}
    </section>
  </Dialog>
{/if}

<style>
  .list {
    flex: 1;
    min-height: 0;
    /* With room for the focus ring of a row. */
    padding: var(--sp-4) var(--sp-8);
    overflow-y: auto;
  }
  .name,
  .place {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name {
    font: var(--type-emphasis);
  }
  .place {
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .intro {
    flex: none;
    margin: 0;
    padding: var(--sp-12) var(--sp-16) var(--sp-16);
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .main {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .note {
    margin: 0;
    padding: var(--sp-8) var(--sp-32);
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  .lost {
    background: color-mix(in srgb, var(--color-danger) 14%, transparent);
    color: var(--color-danger);
    text-decoration: line-through;
  }
  .back {
    background: color-mix(in srgb, var(--color-success) 22%, transparent);
  }
  footer {
    display: flex;
    flex: none;
    gap: var(--sp-8);
    align-items: center;
    margin-top: auto;
    padding: var(--sp-12) var(--sp-16) var(--sp-16) var(--sp-32);
    border-top: 1px solid var(--color-separator);
  }
  .says {
    display: flex;
    flex: 1;
    flex-wrap: wrap;
    gap: 2px var(--sp-12);
    min-width: 0;
    color: var(--color-label);
    font: var(--type-body);
  }
  .quiet {
    color: var(--color-label-secondary);
  }
  small {
    flex-basis: 100%;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
</style>
