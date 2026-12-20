<script lang="ts">
  import { tick } from 'svelte'
  import type { Snippet } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'
  import { foldUnchanged } from '@core/history/paragraphs'
  import type { ComparedParagraph } from '@core/history/paragraphs'
  import { i18n } from '../../i18n/i18n.svelte'
  import IconButton from '../../ui/kit/IconButton.svelte'
  import { scrollbar } from '../../ui/scrollbar'
  import { HEADING } from './readable'

  /**
   * Two texts of a file as one: what is only in the text now is struck through, what is only in the
   * other is marked, and the paragraphs that are the same are folded away. Over it the file's name
   * and the arrows that lead from place to place. Without a comparison it shows its children, words
   * that say why there is none.
   */
  interface Props {
    name: string
    /** What is compared, under the name. */
    about: string
    label: string
    comparison: {
      paragraphs: readonly ComparedParagraph[]
      places: readonly number[]
      by: 'paragraph' | 'line'
    } | null
    children?: Snippet
  }
  let { name, about, label, comparison, children }: Props = $props()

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
    <p>{about}</p>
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

{#if comparison}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div
    class="text selectable {comparison.by}"
    bind:this={text}
    use:scrollbar
    role="region"
    tabindex="0"
    aria-label={label}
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
{:else}
  {@render children?.()}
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
</style>
