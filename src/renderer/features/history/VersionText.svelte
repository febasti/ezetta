<script lang="ts">
  import { tick } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import { foldUnchanged } from '@core/history/paragraphs'
  import { i18n } from '../../i18n/i18n.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { editor } from '../editor/editorSession.svelte'
  import { project } from '../sidebar/project.svelte'
  import { history } from './history.svelte'
  import { HEADING } from './readable'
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

  const runs = $derived(comparison ? foldUnchanged(comparison.paragraphs) : [])
  /** The folded runs the writer opened, by where they begin. */
  const opened = new SvelteSet<number>()
  /** The place the arrows led to last, or null before they did. */
  let at = $state<number | null>(null)
  let text = $state<HTMLElement | null>(null)
  $effect(() => {
    // Another text: nothing of the one before holds, and it is read from its start.
    void comparison
    opened.clear()
    at = null
    if (text) text.scrollTop = 0
  })

  const places = $derived(comparison?.places ?? [])
  async function go(step: 1 | -1): Promise<void> {
    const count = places.length
    at = at === null ? (step === 1 ? 0 : count - 1) : (at + step + count) % count
    await tick()
    const there = text?.querySelector<HTMLElement>(`[data-at="${places[at]}"]`)
    if (text && there) text.scrollTop = there.offsetTop - text.clientHeight / 4
  }

  const same = $derived(comparison !== null && comparison.version === comparison.current)
  const sizeOf = (bytes: number | null): string =>
    bytes === null ? i18n.t('history.noFile') : size(bytes)
</script>

{#snippet paragraph(index: number)}
  {@const part = comparison!.paragraphs[index]!}
  {@const heading = part.pieces.some((piece) => piece.text.startsWith(HEADING))}
  <p class:heading class:here={at !== null && index === places[at]} data-at={index}>
    {#each part.pieces as piece, i (i)}<span class={piece.kind}
        >{piece.text.replaceAll(HEADING, '')}</span
      >{/each}
  </p>
{/snippet}

<header>
  <div class="title">
    <h3>{name}</h3>
    <p>{when}</p>
  </div>
  {#if places.length > 1}
    <div class="places">
      <span aria-live="polite"
        >{at === null
          ? i18n.t('history.places', { count: places.length })
          : i18n.t('history.placeAt', { at: at + 1, count: places.length })}</span
      >
      <IconButton
        size="sm"
        icon="chevron-up"
        label={i18n.t('history.placePrevious')}
        onclick={() => void go(-1)}
      />
      <IconButton
        size="sm"
        icon="chevron-down"
        label={i18n.t('history.placeNext')}
        onclick={() => void go(1)}
      />
    </div>
  {/if}
</header>

{#if history.unknown}
  <p class="note">{i18n.t('history.unknown')}</p>
{:else if history.ready && history.files.length === 0}
  <p class="note">{i18n.t('history.noSheets')}</p>
{:else if history.ready && history.only && !file}
  <p class="note">{i18n.t('history.identical')}</p>
{:else if comparison}
  {#if comparison.binary}
    <p class="note">
      {i18n.t('history.binary', {
        version: sizeOf(comparison.versionSize),
        current: sizeOf(comparison.currentSize),
      })}
    </p>
  {:else}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <div
      class="text selectable {comparison.by}"
      bind:this={text}
      use:scrollbar
      role="region"
      tabindex="0"
      aria-label={i18n.t('history.diff')}
    >
      {#each runs as run (run.from)}
        {#if run.folded && !opened.has(run.from)}
          <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- the line that stands for the folded paragraphs of the text, and shows them -->
          <button
            type="button"
            class="fold"
            aria-expanded="false"
            onclick={() => opened.add(run.from)}
            ><span
              >{i18n.t(comparison.by === 'line' ? 'history.foldLines' : 'history.foldParagraphs', {
                count: run.to - run.from,
              })}</span
            ></button
          >
        {:else}
          {#each { length: run.to - run.from } as _, n (n)}{@render paragraph(run.from + n)}{/each}
        {/if}
      {/each}
    </div>
  {/if}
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
  header {
    display: flex;
    flex: none;
    gap: var(--sp-8);
    align-items: flex-start;
    /* Clear of the dialog's close button. */
    padding: var(--sp-16) calc(var(--sp-12) * 2 + var(--control-md)) var(--sp-12) var(--sp-32);
  }
  .title {
    flex: 1;
    min-width: 0;
  }
  h3 {
    margin: 0;
    overflow: hidden;
    color: var(--color-label);
    font: var(--type-title);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title p {
    margin: 2px 0 0;
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  .places {
    display: flex;
    flex: none;
    gap: 2px;
    align-items: center;
    color: var(--color-label-secondary);
    font: var(--type-body);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .places span {
    margin-right: var(--sp-4);
  }
  .note {
    margin: 0;
    padding: var(--sp-8) var(--sp-32);
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  /* The text, on the white of the page and in the writing face, as it is read in the window. */
  .text {
    position: relative;
    flex: 1;
    min-height: 0;
    padding: var(--sp-8) var(--sp-32) var(--sp-32);
    overflow-y: auto;
    color: var(--color-label);
    font-family: var(--font-writing);
    font-size: 16px;
    line-height: 1.6;
    overflow-wrap: anywhere;
    outline: none;
  }
  .text:focus-visible {
    box-shadow: inset 0 0 0 3px var(--color-focus);
  }
  .text p {
    max-width: 600px;
    margin: 0 0 var(--sp-12);
    white-space: pre-line;
  }
  .text .heading {
    font-size: 1.15em;
    font-weight: 600;
  }
  .text.line {
    font-family: var(--font-mono);
    font-size: 12px;
  }
  .text.line p {
    max-width: none;
    min-height: 1.6em;
    margin: 0;
    white-space: pre-wrap;
  }
  .fold {
    display: flex;
    gap: var(--sp-12);
    align-items: center;
    width: 100%;
    max-width: 600px;
    margin: 0 0 var(--sp-12);
    padding: 2px 0;
    border: 0;
    border-radius: var(--r-sm);
    background: none;
    color: var(--color-label-secondary);
    font: var(--type-caption);
    cursor: default;
  }
  .fold::after {
    content: '';
    flex: 1;
    height: 1px;
    background: var(--color-separator);
  }
  .fold:hover {
    color: var(--color-label);
  }
  .fold:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .lost {
    background: color-mix(in srgb, var(--color-danger) 14%, transparent);
    color: var(--color-danger);
    text-decoration: line-through;
  }
  .back {
    background: color-mix(in srgb, var(--color-success) 22%, transparent);
  }
  .text .lost,
  .text .back {
    padding: 2px 0;
    -webkit-box-decoration-break: clone;
    box-decoration-break: clone;
  }
  /* The place the arrows led to has a hairline in the accent under its marks. */
  .text .here .lost,
  .text .here .back {
    box-shadow: 0 2px 0 var(--color-accent);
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
