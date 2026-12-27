<script lang="ts">
  import type { LibraryMark } from '@core/zotero/library'
  import { excerptOf } from '@core/zotero/search'
  import { i18n } from '../../i18n/i18n.svelte'
  import Icon from '../../ui/Icon.svelte'
  import Button from '../../ui/kit/Button.svelte'
  import Checkbox from '../../ui/kit/Checkbox.svelte'
  import Link from '../../ui/kit/Link.svelte'
  import TextField from '../../ui/kit/TextField.svelte'
  import { excerptDesk } from '../editor/excerptDesk.svelte'
  import { editor } from '../editor/editorSession.svelte'
  import { project } from '../sidebar/project.svelte'
  import { goTo } from '../literature/uses'
  import { finds } from './finds.svelte'
  import type { MarkAction } from './finds.svelte'
  import MarkPicture from './MarkPicture.svelte'
  import { pull } from './pull'

  /**
   * A mark from Zotero as a row: its page on the mark's own colour, its words, and what the writer
   * noted at it. Opened it has all its words and what can be done with it. A page that is not
   * known shows as the page of the PDF, marked as such, and is asked for before it is cited.
   */
  interface Props {
    mark: LibraryMark
    /** Where the row is: the same mark stands in each collection of its work, and in the search. */
    at?: string
    /** Whose it is, where that is not said by what stands over it. */
    source?: string
    /** Words to be shown bold, as places in the text, or in the comment of a mark without a text. */
    bold?: readonly { from: number; to: number }[]
  }
  let { mark, at = '', source = '', bold = [] }: Props = $props()

  const open = $derived(finds.chosen === mark.key && finds.chosenAt === at)
  const used = $derived(finds.used.has(mark.key))
  /** Where it is used: its words, or only its page, in a sheet that leads to the place. */
  const where = $derived(used ? finds.usedAt(mark.key) : null)
  const page = $derived(
    mark.page.state === 'unknown'
      ? mark.page.count === null
        ? null
        : i18n.t('finds.pdfPage', { count: mark.page.count })
      : i18n.t('finds.page', {
          page: mark.page.to ? `${mark.page.page}–${mark.page.to}` : mark.page.page,
        }),
  )
  const canWrite = $derived(editor.path !== null && project.mode === 'editor')
  const question = $derived(open && finds.question?.mark.key === mark.key ? finds.question : null)

  /** The open sheet is the excerpt of this work, and has not got this mark. */
  const forExcerpt = $derived(
    open && canWrite && excerptDesk.canTake(finds.markOf(mark.key)?.work ?? '', mark),
  )
  async function takeIn(): Promise<void> {
    if (editor.view) await excerptDesk.take(editor.view, [mark.key])
  }

  type Piece = { text: string; bold: boolean; digit: boolean }
  /** A text in pieces: bold where words are shared, marked where a number sticks to a word. */
  function piecesOf(
    text: string,
    bold: readonly { from: number; to: number }[],
    digits: LibraryMark['digits'],
  ): Piece[] {
    const cuts: number[] = [0, text.length]
    for (const { from, to } of bold) cuts.push(from, to)
    for (const { at, length } of digits) cuts.push(at, at + length)
    const at = cuts.sort((a, b) => a - b).filter((cut, i, all) => cut !== all[i - 1])
    return at.slice(1).map((to, i) => {
      const from = at[i]!
      return {
        text: text.slice(from, to),
        bold: bold.some((range) => range.from <= from && range.to >= to),
        digit: digits.some((digit) => digit.at <= from && digit.at + digit.length >= to),
      }
    })
  }
  /** The words of a picture are to be read in it. */
  const shownText = $derived(mark.picture ? [] : piecesOf(mark.text, bold, open ? mark.digits : []))
  /** Beside a picture only what was found of its words, or what the paragraph shares with them. */
  const excerpt = $derived(
    mark.picture && mark.text !== '' ? excerptOf(mark.text, bold) : { text: '', places: [] },
  )
  const pictureLabel = $derived(mark.text || i18n.t('finds.picture'))
  const numbers = $derived(
    mark.digits.map(({ at, length }) => mark.text.slice(at, at + length)).join(', '),
  )
  /** The numbers at the words are left out when it is put in: only if the writer wants that. */
  let bare = $state(false)

  /** What can be put in, the likelier first: a long passage belongs in a block. */
  const kinds = $derived.by((): MarkAction[] => [
    ...(mark.text === ''
      ? []
      : finds.isLong(mark)
        ? (['block', 'quote'] as const)
        : (['quote'] as const)),
    ...(mark.picture?.id ? (['figure'] as const) : []),
    // The words of a scan are in its picture alone.
    ...(mark.picture && mark.text === '' ? (['typed'] as const) : []),
    'cite',
  ])
  let typed = $state('')
  const printed = $derived(/^\d{1,5}$/.test(typed.trim()) ? Number(typed) : null)
  let field = $state<HTMLElement>()
  $effect(() => {
    if (!question) return
    typed = ''
    field?.querySelector('input')?.focus()
  })
  const take = (): void => {
    if (printed !== null && printed > 0) void finds.answer(printed)
  }
</script>

<li
  class="mark"
  class:open
  class:used
  class:inside={source === ''}
  style:--flag={mark.color}
  data-mark={mark.key}
>
  <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a passage of a book, which opens with a press and can be pulled into the text -->
  <button
    type="button"
    class="passage"
    data-row
    aria-expanded={open}
    title={open || mark.picture ? undefined : i18n.t('finds.pullHint')}
    use:pull={{
      off: mark.picture !== null,
      words: mark.text || mark.comment,
      drop: () => finds.insert(mark, mark.text === '' ? 'cite' : 'quote', { bare, at }),
    }}
    onclick={() => finds.choose(mark.key, at)}
  >
    <span class="words">
      {#if page}<span class="page" class:unsure={mark.page.state === 'unknown'}>{page}</span>{/if}
      {#if mark.picture && source}<span class="source beside">{source}</span>{/if}
      {#each shownText as piece, i (i)}{#if piece.bold}<strong>{piece.text}</strong
          >{:else if piece.digit}<span class="digit">{piece.text}</span
          >{:else}{piece.text}{/if}{/each}
    </span>
    {#if source && !mark.picture}<span class="source">{source}</span>{/if}
    {#if mark.picture}
      <MarkPicture mark={{ ...mark, picture: mark.picture }} whole={open} label={pictureLabel} />
      {#if excerpt.text}
        <span class="excerpt"
          >{#each piecesOf(excerpt.text, excerpt.places, []) as piece, i (i)}{#if piece.bold}<strong
                >{piece.text}</strong
              >{:else}{piece.text}{/if}{/each}</span
        >
      {/if}
    {/if}
    {#if mark.comment}
      <span class="comment">
        <Icon name="comment" size={12} />
        <span
          >{#if mark.text === ''}{#each piecesOf(mark.comment, bold, []) as piece, i (i)}{#if piece.bold}<strong
                  >{piece.text}</strong
                >{:else}{piece.text}{/if}{/each}{:else}{mark.comment}{/if}</span
        >
      </span>
    {/if}
  </button>
  {#if where}
    <p class="in-text">
      <Icon name="check" size={12} />
      <span
        >{i18n.t(where.words ? 'finds.quotedIn' : 'finds.pageIn')}
        <Link onclick={() => goTo({ path: where.path, at: where.at })}
          >{where.path === editor.path
            ? i18n.t('finds.thisSheet')
            : project.sheetLabel(where.path)}</Link
        ></span
      >
    </p>
  {/if}
  {#if open}
    {#if mark.digits.length > 0}
      <Checkbox bind:checked={bare}>
        {i18n.t('finds.withoutDigits', { count: mark.digits.length, numbers })}
      </Checkbox>
    {/if}
    {#if question}
      <div
        class="question"
        role="group"
        aria-label={i18n.t('finds.question', {
          count: question.mark.page.state === 'unknown' ? (question.mark.page.count ?? 0) : 0,
        })}
      >
        <p>
          {i18n.t('finds.question', {
            count: question.mark.page.state === 'unknown' ? (question.mark.page.count ?? 0) : 0,
          })}
        </p>
        <div class="answer" bind:this={field}>
          <TextField
            size="sm"
            value={typed}
            label={i18n.t('finds.printed')}
            placeholder={i18n.t('finds.printed')}
            onvalue={(value) => (typed = value)}
            onkeydown={(event) => {
              if (event.key === 'Enter') take()
              if (event.key !== 'Escape') return
              event.stopPropagation()
              void finds.leaveQuestion()
            }}
          />
          <Button size="sm" disabled={!printed} onclick={take}>{i18n.t('finds.takePage')}</Button>
        </div>
        <p class="aside">{i18n.t('finds.forAll')}</p>
        <Link onclick={() => void finds.answer(null)}>{i18n.t('finds.noPage')}</Link>
      </div>
    {:else}
      <div class="actions">
        {#if canWrite}
          {#each kinds as kind (kind)}
            <Link onclick={() => finds.insert(mark, kind, { bare, at })}
              >{i18n.t(`finds.insert.${kind}`)}</Link
            >
          {/each}
        {/if}
        {#if forExcerpt}
          <Link onclick={() => void takeIn()}>{i18n.t('excerpt.takeMark')}</Link>
        {/if}
        <Link onclick={() => void finds.show(mark)}>{i18n.t('finds.show')}</Link>
      </div>
    {/if}
  {/if}
</li>

<style>
  .mark {
    position: relative;
    padding: var(--sp-8);
    border-radius: var(--r-md);
    /* A book with two hundred marks: those out of sight are not laid out. */
    content-visibility: auto;
    contain-intrinsic-size: auto 72px;
  }
  /* A hairline to the row above, but not beside the open one. */
  .mark:not(:first-child)::before {
    content: '';
    position: absolute;
    top: 0;
    right: var(--sp-8);
    left: var(--sp-8);
    height: 1px;
    background: var(--color-separator);
  }
  .mark.open::before,
  .mark.open + :global(.mark)::before {
    background: none;
  }
  .mark.open {
    display: flex;
    flex-direction: column;
    gap: var(--sp-8);
    background: var(--color-open-sheet);
  }
  /* On the white of its book's entry an open row stands on the panel's ground. */
  .mark.open.inside {
    background: var(--color-panel);
  }
  .passage {
    display: block;
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: var(--r-sm);
    background: none;
    color: var(--color-label);
    font: var(--type-body);
    text-align: left;
    overflow-wrap: anywhere;
    cursor: default;
  }
  .passage:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .words {
    display: -webkit-box;
    overflow: hidden;
    white-space: pre-line;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }
  /* What was found of the words under a picture, in two lines. */
  .excerpt {
    display: -webkit-box;
    margin-top: var(--sp-4);
    overflow: hidden;
    color: var(--color-label-secondary);
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }
  .excerpt strong {
    color: var(--color-label);
  }
  .source.beside {
    display: inline;
  }
  .open .words {
    display: block;
  }
  .used .words {
    color: var(--color-label-secondary);
  }
  /* The page is the flag of the row: it stands on the colour the mark has in Zotero. */
  .page {
    display: inline-block;
    margin-right: var(--sp-4);
    padding: 1px var(--sp-4);
    border-radius: var(--r-sm);
    background: color-mix(in srgb, var(--flag) var(--flag-strength), var(--color-window));
    color: var(--color-label);
    font: var(--type-caption);
    font-variant-numeric: tabular-nums;
  }
  .used .page {
    background: color-mix(in srgb, var(--flag) calc(var(--flag-strength) / 2), var(--color-window));
  }
  /* Not the number that is printed there: it stands on no ground of its own. */
  .page.unsure {
    background: none;
    box-shadow: inset 0 0 0 1px var(--color-field-border);
    color: var(--color-label-secondary);
  }
  strong {
    font-weight: 600;
  }
  .digit {
    text-decoration: underline dotted var(--color-warning);
    text-underline-offset: 3px;
  }
  .source {
    display: block;
    margin: 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .passage .source {
    margin-top: 2px;
  }
  .comment {
    display: flex;
    gap: var(--sp-4);
    margin-top: var(--sp-4);
    color: var(--color-label-secondary);
  }
  .comment :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 2px var(--sp-16);
  }
  /* Where it stands in the text, with a small check in the accent: the sheet leads there. */
  .in-text {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
    margin: var(--sp-4) 0 0;
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .open .in-text {
    margin: 0;
  }
  .in-text :global(svg) {
    flex: none;
    color: var(--color-accent);
  }

  .question {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--sp-4);
  }
  .question p {
    margin: 0;
  }
  .question .aside {
    color: var(--color-label-secondary);
    font: var(--type-caption);
  }
  .answer {
    display: flex;
    gap: var(--sp-8);
    width: 100%;
  }
  .answer :global(.field),
  .answer :global(input) {
    min-width: 0;
  }
</style>
