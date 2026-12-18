<script lang="ts">
  import type { ConflictCopyDto } from '@shared/conflicts'
  import { isMaterial } from '@core/project/paths'
  import { i18n } from '../../i18n/i18n.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Dialog from '../../ui/kit/Dialog.svelte'
  import ListRow from '../../ui/kit/ListRow.svelte'
  import DiffText from '../history/DiffText.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { conflicts } from './conflicts.svelte'

  const when = (time: number | null): string =>
    time === null
      ? i18n.t('conflicts.noFile')
      : new Intl.DateTimeFormat(i18n.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
          time,
        )
  const size = (bytes: number | null): string =>
    bytes === null
      ? i18n.t('conflicts.noFile')
      : bytes < 1024 * 1024
        ? `${Math.max(1, Math.round(bytes / 1024))} KB`
        : `${Math.round(bytes / (1024 * 1024))} MB`
  const nameOf = (conflict: ConflictCopyDto): string =>
    conflict.sheet === null ? conflict.original : conflict.title || i18n.t('history.noText')

  const chosen = $derived(conflicts.selected)
  const comparison = $derived(conflicts.comparison)
</script>

{#if conflicts.open}
  <Dialog
    title={i18n.t('conflicts.title')}
    closeLabel={i18n.t('history.close')}
    width="wide"
    height="tall"
    onclose={() => conflicts.close()}
  >
    <div class="layout">
      <p class="intro">{i18n.t('conflicts.intro')}</p>
      <div class="body">
        <nav class="list" use:scrollbar aria-label={i18n.t('conflicts.title')}>
          <ul>
            {#each conflicts.conflicts as conflict (conflict.path)}
              <li>
                <ListRow
                  role="button"
                  tabindex={0}
                  aria-selected={undefined}
                  aria-current={conflict.path === conflicts.selectedPath}
                  selected={conflict.path === conflicts.selectedPath}
                  onclick={() => void conflicts.select(conflict.path)}
                  onkeydown={(e) => {
                    if (e.key === 'Enter') void conflicts.select(conflict.path)
                  }}
                >
                  {#snippet content()}
                    <span class="name" class:path={conflict.sheet === null}
                      >{#if conflict.sheet !== null && isMaterial(conflict.sheet)}<span
                          class="material"
                          >{i18n.t('sidebar.material')} ·
                        </span>{/if}{nameOf(conflict)}</span
                    >
                  {/snippet}
                </ListRow>
              </li>
            {/each}
          </ul>
        </nav>

        <section class="detail" aria-live="polite">
          {#if chosen && comparison}
            <dl class="times">
              <dt>{i18n.t('conflicts.inProject')}</dt>
              <dd>{when(chosen.originalTime)}</dd>
              <dt>{i18n.t('conflicts.other')}</dt>
              <dd>{when(chosen.copyTime)}</dd>
            </dl>
            {#if !chosen.originalExists}
              <p class="summary">{i18n.t('conflicts.onlyCopy')}</p>
            {:else if comparison.binary}
              <p class="summary">
                {i18n.t('conflicts.binary', {
                  original: size(comparison.originalSize),
                  copy: size(comparison.copySize),
                })}
              </p>
            {:else if comparison.original === comparison.copy}
              <p class="summary">{i18n.t('conflicts.identical')}</p>
            {/if}
            {#if !comparison.binary && comparison.pieces.length > 0 && comparison.original !== comparison.copy}
              <DiffText
                pieces={comparison.pieces}
                label={i18n.t('conflicts.diff')}
                lost={i18n.t('conflicts.legendOriginal')}
                back={i18n.t('conflicts.legendCopy')}
              />
            {:else}
              <div class="rest"></div>
            {/if}
            <p class="hint">{i18n.t('conflicts.hint')}</p>
            <div class="actions">
              {#if chosen.originalExists}
                <Button
                  disabled={conflicts.busy}
                  onclick={() => void conflicts.resolve('original')}
                >
                  {i18n.t('conflicts.keepOriginal')}
                </Button>
                <Button disabled={conflicts.busy} onclick={() => void conflicts.resolve('copy')}>
                  {i18n.t('conflicts.keepCopy')}
                </Button>
                {#if chosen.canKeepBoth}
                  <Button disabled={conflicts.busy} onclick={() => void conflicts.resolve('both')}>
                    {i18n.t('conflicts.keepBoth')}
                  </Button>
                {/if}
              {:else}
                <Button
                  disabled={conflicts.busy}
                  onclick={() => void conflicts.resolve('original')}
                >
                  {i18n.t('conflicts.discardCopy')}
                </Button>
                <Button disabled={conflicts.busy} onclick={() => void conflicts.resolve('copy')}>
                  {i18n.t('conflicts.bringBack')}
                </Button>
              {/if}
            </div>
          {/if}
        </section>
      </div>
    </div>
  </Dialog>
{/if}

<style>
  .layout {
    display: flex;
    flex-direction: column;
    gap: var(--sp-12);
    height: 100%;
    min-height: 0;
  }
  .intro,
  .summary {
    flex: none;
    margin: 0;
    color: var(--color-label-secondary);
  }
  .body {
    display: grid;
    flex: 1;
    grid-template-columns: 260px 1fr;
    gap: var(--sp-16);
    min-height: 0;
  }
  .list {
    min-height: 0;
    padding-right: var(--sp-8);
    overflow-y: auto;
    border-right: 1px solid var(--color-separator);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name.path {
    font: var(--type-caption);
    font-family: var(--font-mono);
  }
  .material {
    color: var(--color-label-secondary);
  }
  .detail {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    min-height: 0;
  }
  /* When each of the two texts was last changed. */
  .times {
    display: grid;
    flex: none;
    grid-template-columns: max-content 1fr;
    gap: var(--sp-4) var(--sp-12);
    margin: 0;
  }
  .times dt {
    color: var(--color-label-secondary);
  }
  .times dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  .rest {
    flex: 1;
  }
  .hint {
    flex: none;
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .actions {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: var(--sp-8);
  }
</style>
