<script lang="ts">
  import { SAMPLE_KEY, SAMPLE_PAGE } from '@core/export/pandoc/sample'
  import type { PandocFormat } from '@core/export/pandoc/program'
  import { i18n } from '../../i18n/i18n.svelte'
  import type { PandocCheck, PandocChoice } from './pandoc.svelte'

  /**
   * What the exported file will hold, shown on a few lines of text: a page in Word with its comment
   * in the margin, the source of LaTeX and Markdown, a page in the browser, a page on a reading
   * device. It follows the choices beside it. The citation is the project's citation style's own
   * (`core/export/pandoc/sample.ts`); type, colours and sizes are what Pandoc's own look has in the
   * program the file is for, so they are not the app's.
   */
  interface Props {
    format: PandocFormat
    choice: PandocChoice
    citation: PandocCheck['citation']
    /** Whose comments they are: the first author of the project, or nobody. */
    author: string
  }
  let { format, choice, citation, author }: Props = $props()

  /** The empty line of a source, and how Pandoc's Markdown marks words. */
  /** A space the markup would drop at the end of a block. */
  const SPACE = ' '
  const GAP = '\n\n'
  const MARK = '{.mark}'

  const heading = $derived(
    choice.numberHeadings
      ? `${i18n.t('pandoc.sample.number')} ${i18n.t('pandoc.sample.heading')}`
      : i18n.t('pandoc.sample.heading'),
  )
  const figure = $derived(i18n.t('pandoc.sample.figure'))
  const cite = $derived(
    citation ?? { note: false, runs: [{ t: `(Flick, 2019, ${i18n.t('pandoc.sample.page')})` }] },
  )
  /** A comment is a footnote everywhere but in Word, after that of a citation in one. */
  const noted = $derived(choice.comments && format !== 'docx')
  const commentNumber = $derived(cite.note ? 2 : 1)
</script>

{#snippet cited()}{#each cite.runs as run, index (index)}<span
      class:i={run.i}
      class:b={run.b}
      class:sc={run.sc}
      class:sup={run.sup}>{run.t}</span
    >{/each}{/snippet}

<!-- Written on one line each: a break between the pieces would be a space in the text. -->
<!-- prettier-ignore -->
{#snippet text()}{i18n.t('pandoc.sample.before')} {#if choice.marks !== 'omit'}<span class:marked={choice.marks === 'show'}>{i18n.t('pandoc.sample.marked')}</span>{SPACE}{/if}{i18n.t('pandoc.sample.after')}{cite.note ? '' : ' '}{#if cite.note}<span class="sup">1</span>{:else}{@render cited()}{/if}.{#if noted}<span class="sup">{commentNumber}</span>{/if} {i18n.t('pandoc.sample.then')} {figure} 3.{/snippet}

<div
  class="desk {format}"
  role="img"
  aria-label={i18n.t('pandoc.sample', { format: i18n.t(`pandoc.format.${format}`) })}
  lang={i18n.locale}
>
  {#if format === 'latex'}
    <!-- prettier-ignore -->
    <pre><span class="code">\section</span>{`{${i18n.t('pandoc.sample.heading')}}`}<span class="quiet">{`\\label{sec-${i18n.t('pandoc.sample.id')}}`}</span>{GAP}{i18n.t('pandoc.sample.before')} {#if choice.marks === 'show'}<span class="code">\hl</span>{`{${i18n.t('pandoc.sample.marked')}} `}{:else if choice.marks === 'hide'}{i18n.t('pandoc.sample.marked')}{SPACE}{/if}{i18n.t('pandoc.sample.after')} <span class="code">\autocite</span>{`[${SAMPLE_PAGE}]{${SAMPLE_KEY}}.`}{#if noted}<span class="code">\footnote</span>{`{${i18n.t('pandoc.sample.comment')}}`}{/if} {i18n.t('pandoc.sample.then')} {figure}~<span class="code">\ref</span>{`{fig-${i18n.t('pandoc.sample.figureId')}}.`}</pre>
  {:else if format === 'markdown'}
    <!-- prettier-ignore -->
    <pre><span class="code">#</span> {i18n.t('pandoc.sample.heading')} <span class="quiet">{`{#sec-${i18n.t('pandoc.sample.id')}}`}</span>{GAP}{i18n.t('pandoc.sample.before')} {#if choice.marks === 'show'}{`[${i18n.t('pandoc.sample.marked')}]`}<span class="code">{MARK}</span>{SPACE}{:else if choice.marks === 'hide'}{i18n.t('pandoc.sample.marked')}{SPACE}{/if}{i18n.t('pandoc.sample.after')} <span class="code">{`[@${SAMPLE_KEY}, ${i18n.t('pandoc.sample.page')}]`}</span>.{#if noted}<span class="code">[^1]</span>{/if} {i18n.t('pandoc.sample.then')} <span class="code">{`@fig-${i18n.t('pandoc.sample.figureId')}`}</span>.{#if noted}{GAP}<span class="code">[^1]:</span> {i18n.t('pandoc.sample.comment')}{/if}</pre>
  {:else}
    <div class="paper">
      <h4>{heading}</h4>
      <p>
        {@render text()}
        {#if !cite.note}{i18n.t('pandoc.sample.more')}{/if}
      </p>
      {#if cite.note || (noted && format === 'html')}
        <div class="notes">
          {#if cite.note}<p><span class="sup">1</span> {@render cited()}</p>{/if}
          {#if noted}
            <p><span class="sup">{commentNumber}</span> {i18n.t('pandoc.sample.comment')}</p>
          {/if}
        </div>
      {:else if format === 'docx'}
        <p>{i18n.t('pandoc.sample.second')}</p>
      {/if}
    </div>
    {#if format === 'docx' && choice.comments}
      <div class="comment">
        {#if author}<strong>{author}</strong>{/if}
        {i18n.t('pandoc.sample.comment')}
      </div>
    {/if}
  {/if}
</div>

<style>
  .desk {
    display: flex;
    flex: none;
    justify-content: center;
    gap: var(--sp-12);
    height: 228px;
    overflow: hidden;
    border-bottom: 1px solid var(--color-separator);
    background: var(--color-panel);
    user-select: none;
  }
  .paper {
    box-sizing: border-box;
    background: var(--color-paper);
    color: var(--color-ink);
  }
  h4,
  p {
    margin: 0 0 var(--sp-8);
    overflow-wrap: anywhere;
  }
  .i {
    font-style: italic;
  }
  .b {
    font-weight: 700;
  }
  .sc {
    font-variant-caps: small-caps;
  }
  .sup {
    font-size: 0.7em;
    line-height: 0;
    vertical-align: super;
  }
  .marked {
    background: var(--color-paper-mark);
  }

  /* A new Word document, a page on the desk; its comments stand beside it. */
  .docx .paper {
    width: 420px;
    margin-top: var(--sp-24);
    padding: var(--sp-32) var(--sp-32) 0;
    box-shadow: var(--shadow-paper);
    font:
      400 13px/19px Aptos,
      Calibri,
      Carlito,
      var(--font-ui);
  }
  .docx h4 {
    color: var(--color-paper-heading);
    font:
      400 21px/26px 'Aptos Display',
      Calibri,
      Carlito,
      var(--font-ui);
  }
  .comment {
    align-self: flex-start;
    box-sizing: border-box;
    width: 148px;
    margin-top: calc(var(--sp-32) * 2 + var(--sp-24));
    padding: var(--sp-8);
    border-radius: var(--r-sm);
    background: var(--color-paper);
    box-shadow: var(--shadow-paper);
    color: var(--color-ink);
    font: var(--type-caption);
    overflow-wrap: anywhere;
  }
  .comment strong {
    display: block;
    font-weight: 600;
  }

  /* A page in the browser, in the face a browser has for a page that names none. */
  .html .paper {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 100%;
    padding-top: var(--sp-24);
    font:
      400 15px/22px 'Times New Roman',
      Times,
      serif;
  }
  .html .paper > * {
    box-sizing: border-box;
    width: 470px;
  }
  .html h4 {
    font-size: 24px;
    line-height: 28px;
  }

  /* A reading device. */
  .epub .paper {
    width: 330px;
    margin-top: var(--sp-24);
    padding: var(--sp-24) var(--sp-24) 0;
    border-radius: var(--r-lg) var(--r-lg) 0 0;
    box-shadow: 0 0 0 6px var(--color-control-pressed);
    font:
      400 14px/20px Georgia,
      serif;
    hyphens: auto;
  }
  .epub h4 {
    font-size: 18px;
    line-height: 22px;
  }

  .notes {
    padding-top: var(--sp-4);
    font-size: 0.85em;
    line-height: 1.4;
  }
  .notes::before {
    display: block;
    width: 160px;
    margin-bottom: var(--sp-8);
    border-top: 1px solid var(--color-separator);
    content: '';
  }
  .notes p {
    margin-bottom: 0;
  }

  /* The source of a file that another program reads next: text on the window's own ground. */
  .latex,
  .markdown {
    background: var(--color-window);
  }
  pre {
    flex: 1;
    min-width: 0;
    margin: 0;
    padding: var(--sp-32) calc(var(--sp-32) * 2) 0 var(--sp-24);
    color: var(--color-label);
    font: 400 12px/20px var(--font-mono);
    overflow-wrap: break-word;
    white-space: pre-wrap;
  }
  .code {
    color: var(--color-accent);
  }
  .quiet {
    color: var(--color-label-secondary);
  }
</style>
