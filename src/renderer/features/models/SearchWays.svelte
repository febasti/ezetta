<script lang="ts">
  import { i18n } from '../../i18n/i18n.svelte'
  import Icon from '../../ui/Icon.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'

  /**
   * What the search in the PDFs does, shown and not only said: a piece of a sheet, and what comes of
   * it. With a `choice` the two are what the writer chooses to load.
   */
  type Way = 'passages' | 'answers'
  interface Props {
    choice?: {
      passages: boolean
      answers: boolean
      /** What each has to load. */
      sizes: readonly [string, string]
      choose: (way: Way, chosen: boolean) => void
    }
  }
  let { choice }: Props = $props()
  const WAYS = ['passages', 'answers'] as const
</script>

<div class="ways" role="group" aria-label={i18n.t('pdfs.ways')}>
  {#each WAYS as way, i (way)}
    <div class="way" class:small={choice} class:chosen={choice?.[way]}>
      <div class="shot" aria-hidden="true">
        {#if way === 'passages'}
          <div class="sheet">
            {i18n.t('pdfs.sample.text')} <mark>{i18n.t('pdfs.sample.chosen')}</mark>
          </div>
          <ul>
            <li>
              <b>Keller 1998</b>, {i18n.t('pdfs.sample.page', { page: 42 })}<q
                >{i18n.t('pdfs.sample.first')}</q
              >
            </li>
            <li>
              <b>Orlow 2011</b>, {i18n.t('pdfs.sample.page', { page: 7 })}<q
                >{i18n.t('pdfs.sample.second')}</q
              >
            </li>
          </ul>
        {:else}
          <div class="sheet">
            {i18n.t('pdfs.sample.before')}
            <span class="pill"
              ><Icon name="bookmark" size={13} />{i18n.t('pdfs.sample.question')}</span
            >
          </div>
          <ul>
            <li>
              <span class="answer">1857</span>
              <span class="source">Keller 1998, {i18n.t('pdfs.sample.page', { page: 44 })}</span>
            </li>
            <li><q>{i18n.t('pdfs.sample.sentence')}</q></li>
          </ul>
        {/if}
      </div>
      <div class="name">
        {#if choice}
          <Checkbox checked={choice[way]} onchange={(chosen) => choice.choose(way, chosen)}
            >{i18n.t(`pdfs.${way}`)}</Checkbox
          >
          <span class="size">{choice.sizes[i]}</span>
        {:else}
          {i18n.t(`pdfs.${way}`)}
        {/if}
      </div>
      <p>{i18n.t(`pdfs.${way}.detail`)}</p>
    </div>
  {/each}
</div>

<style>
  .ways {
    display: grid;
    grid-template-columns: 1fr 1fr;
    /* The pictures are as high as each other, and grow where their words take more lines. */
    grid-template-rows: auto auto auto;
    gap: var(--sp-8) var(--sp-16);
  }
  .way {
    display: grid;
    grid-row: span 3;
    grid-template-rows: subgrid;
    min-width: 0;
  }
  .shot {
    box-sizing: border-box;
    min-height: 160px;
    padding: var(--sp-12);
    border-radius: var(--r-md);
    background: var(--color-panel);
  }
  .small .shot {
    min-height: 152px;
    padding-top: var(--sp-8);
  }
  .chosen .shot {
    background: var(--color-selection);
  }
  .sheet {
    font: 400 17px / 1.35 var(--font-writing);
  }
  mark {
    background: color-mix(in oklch, var(--color-accent) 22%, transparent);
    color: inherit;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    padding: 0 var(--sp-4);
    border-radius: var(--r-sm);
    background: var(--color-control-pressed);
    color: var(--color-label-secondary);
    white-space: nowrap;
  }
  ul {
    margin: var(--sp-8) 0 0;
    padding: var(--sp-4) var(--sp-8);
    border-radius: var(--r-md);
    background: var(--color-window);
    box-shadow: 0 0 0 1px var(--color-separator);
    font: var(--type-caption);
    list-style: none;
  }
  li {
    padding: var(--sp-4) 0;
  }
  li + li {
    border-top: 1px solid var(--color-separator);
  }
  li b {
    font-weight: 600;
  }
  q {
    color: var(--color-label-secondary);
  }
  b ~ q {
    display: block;
  }
  .answer {
    margin-right: var(--sp-4);
    font: 400 16px / 1.4 var(--font-writing);
  }
  .source {
    padding: 1px var(--sp-4);
    border-radius: var(--r-sm);
    background: var(--color-selection);
    color: var(--color-accent);
    font: 400 14px / 1.4 var(--font-writing);
  }
  .name {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font: var(--type-emphasis);
  }
  .name :global(.checkbox) {
    font: inherit;
  }
  .size,
  p {
    color: var(--color-label-secondary);
    font: var(--type-body);
  }
  p {
    margin: 0;
  }
</style>
