<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import { editor } from '../editor/editorSession.svelte'
  import { project } from '../sidebar/project.svelte'
  import ComparedText from './ComparedText.svelte'
  import { history } from './history.svelte'
  import { size } from './signed'

  /**
   * The chosen file as it was, compared with now: what would come back is marked, what would go is
   * struck through, and the paragraphs that did not change are folded away. Under it what bringing
   * it back does, and the button that does it.
   */
  const comparison = $derived(history.comparison)
  const version = $derived(history.selected)
  const file = $derived(history.files.find((f) => f.path === comparison?.path) ?? null)
  const name = $derived.by((): string => {
    if (file) return file.sheet === null ? file.path : file.title || i18n.t('history.noText')
    const only = history.only
    return only && history.sheetFile === only.path ? project.sheetLabel(editor.path ?? '') : ''
  })
  const when = $derived.by((): string => {
    if (!version) return ''
    const then = new Date(version.time)
    const at = new Intl.DateTimeFormat(i18n.locale, {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: '2-digit',
      minute: '2-digit',
      ...(then.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' as const }),
    }).format(then)
    return version.name
      ? i18n.t('history.comparedNamed', { when: at, name: version.name })
      : i18n.t('history.compared', { when: at })
  })

  /** Why there is nothing to compare, where that is so. */
  const nothing = $derived.by((): string | null => {
    if (history.unknown) return i18n.t('history.unknown')
    if (!history.ready) return null
    if (history.files.length === 0) return i18n.t('history.noSheets')
    return history.only && !file ? i18n.t('history.identical') : null
  })
  const same = $derived(comparison !== null && comparison.version === comparison.current)
  const sizeOf = (bytes: number | null): string =>
    bytes === null ? i18n.t('history.noFile') : size(bytes)
</script>

<ComparedText
  {name}
  about={when}
  label={i18n.t('history.diff')}
  comparison={nothing === null && comparison && !comparison.binary ? comparison : null}
>
  {#if nothing !== null}
    <p class="note">{nothing}</p>
  {:else if comparison}
    <p class="note">
      {i18n.t('history.binary', {
        version: sizeOf(comparison.versionSize),
        current: sizeOf(comparison.currentSize),
      })}
    </p>
  {/if}
</ComparedText>

{#if comparison && nothing === null}
  <footer>
    <div class="says">
      {#if same}
        <span class="quiet">{i18n.t('history.identical')}</span>
      {:else if !comparison.binary && comparison.lost + comparison.back === 0}
        <span class="quiet">{i18n.t('history.onlyMarkup')}</span>
      {:else if !comparison.binary}
        {#if comparison.back > 0}
          <span class="back">{i18n.t('history.wordsBack', { count: comparison.back })}</span>
        {/if}
        {#if comparison.lost > 0}
          <span class="lost">{i18n.t('history.wordsLost', { count: comparison.lost })}</span>
        {/if}
      {/if}
      {#if !same}<small>{i18n.t('history.keepsNow')}</small>{/if}
    </div>
    <Button
      variant="primary"
      disabled={history.busy || same}
      onclick={() => void history.restore()}
    >
      {i18n.t(file?.sheet === null ? 'history.restoreFile' : 'history.restoreSheet')}
    </Button>
  </footer>
{/if}

<style>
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
    gap: var(--sp-16);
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
