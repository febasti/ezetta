<script lang="ts">
  import type { EditorView } from '@codemirror/view'
  import { marksOf } from '@core/excerpts/read'
  import type { ExcerptContext } from '@core/excerpts/read'
  import { colorOf, endsOf, flagsOf, nextOf } from '@core/zotero/edge'
  import type { Flag } from '@core/zotero/edge'
  import type { ZoteroColor } from './besideColors'
  import { colorKey } from './besideColors'
  import { chooseMark } from '../../editor/excerptTools'
  import { i18n } from '../../i18n/i18n.svelte'
  import { setExcerptContext, ui } from '../../lib/ui.svelte'
  import BookEdge, { placesFor } from '../../ui/kit/BookEdge.svelte'
  import type { EdgeFlag } from '../../ui/kit/BookEdge.svelte'
  import Segmented from '../../ui/kit/Segmented.svelte'
  import { besideDesk } from './excerptBeside.svelte'

  /**
   * What stands under the title of an excerpt beside a sheet: the edge of the book, on which the
   * flags of the cited passages are pushed in; how much is shown of a passage; and which passages
   * are shown at all: those of one colour, and those that are not cited yet.
   */
  interface Props {
    view: () => EditorView | null
  }
  let { view }: Props = $props()

  const { excerpt, work, chosen, usedMarks, colors, color, uncitedOnly } = $derived(besideDesk)
  const inIt = $derived(new Set(excerpt?.passages.flatMap(marksOf)))
  const chosenKeys = $derived(
    excerpt?.passages[chosen ?? -1] ? marksOf(excerpt.passages[chosen!]!) : [],
  )

  const FILES = 3
  let width = $state(0)
  const files = $derived(
    (work?.files ?? []).slice(0, FILES).flatMap((file) => {
      const marks = work!.marks.filter(
        (mark) => mark.file === file.key && (mark.text !== '' || mark.picture),
      )
      if (marks.length === 0) return []
      const options = { pages: file.pages, places: placesFor(width), used: usedMarks }
      const flags = (isIn: boolean): Flag[] =>
        flagsOf(
          marks.filter((mark) => inIt.has(mark.key) === isIn),
          options,
        )
      return [
        { ...file, ends: endsOf(marks, file.pages), inIt: flags(true), missing: flags(false) },
      ]
    }),
  )
  function shown(flag: Flag, isIn: boolean): EdgeFlag {
    const keys = flag.marks.map((mark) => mark.key)
    const page = work?.marks.find((mark) => mark.key === keys[0])?.page
    const where =
      page && page.state !== 'unknown' ? i18n.t('finds.page', { page: page.page }) : null
    return {
      place: flag.place,
      color: colorOf(flag),
      sunk: isIn && flag.marks.every((mark) => mark.used),
      chosen: isIn && keys.some((key) => chosenKeys.includes(key)),
      picture: flag.marks.every((mark) => mark.picture),
      title: [where, isIn ? null : i18n.t('excerpt.absentList')].filter(Boolean).join(': '),
    }
  }

  const contexts: ExcerptContext[] = ['marks', 'sentence', 'paragraph']
  const nameOf = (name: string): string => {
    const key: ZoteroColor | null = colorKey(name)
    return key ? i18n.t(`color.${key}`) : name
  }

  let root = $state<HTMLElement>()
  $effect(() => {
    if (!root) return
    const watch = new ResizeObserver(() => view()?.requestMeasure())
    watch.observe(root)
    return () => watch.disconnect()
  })
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="overview"
  bind:this={root}
  onmousedown={(event) => {
    // The caret stays in the text.
    event.preventDefault()
  }}
>
  {#each files as file (file.key)}
    <BookEdge
      hang
      ends={file.ends}
      flags={file.inIt.map((flag) => shown(flag, true))}
      absent={file.missing.map((flag) => shown(flag, false))}
      onwidth={(value) => (width = value)}
      onpress={(place) => {
        const flag = file.inIt.find((one) => one.place === place)
        const target = view()
        if (!flag || !target) return
        const now = flag.marks.find((mark) => chosenKeys.includes(mark.key))
        // A flag leads to its passage also where that is hidden.
        const key = nextOf(flag, now?.key ?? null)
        const number = excerpt?.passages.findIndex((one) => marksOf(one).includes(key)) ?? -1
        if (besideDesk.isHidden(number)) besideDesk.config().showAll()
        requestAnimationFrame(() => chooseMark(target, key))
      }}
    />
  {/each}

  {#if excerpt && excerpt.passages.length > 0}
    <div class="row">
      <Segmented
        size="sm"
        label={i18n.t('excerpt.context')}
        value={ui.excerptContext}
        options={contexts.map((value) => ({ value, label: i18n.t(`excerpt.context.${value}`) }))}
        onchange={setExcerptContext}
      />
      <!-- Which of them are shown: beside how much of each, or under it as one piece. -->
      <div class="which">
        {#if colors.length > 1}
          <div
            class="colors"
            class:narrowed={color !== null}
            role="group"
            aria-label={i18n.t('excerpt.colors')}
          >
            {#each colors as one (one.name)}
              {@const label = i18n.t('excerpt.color', { color: nameOf(one.name) })}
              <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- a piece of a marker, which leaves only what it marked -->
              <button
                type="button"
                title={label}
                aria-label={label}
                aria-pressed={color === one.name}
                style:--flag={one.value}
                onclick={() => (besideDesk.color = color === one.name ? null : one.name)}
                ><i></i></button
              >
            {/each}
          </div>
        {/if}
        <!-- eslint-disable-next-line svelte/no-restricted-html-elements -- words that leave only what they name -->
        <button
          type="button"
          class="uncited"
          title={i18n.t('excerpt.uncitedHint')}
          aria-pressed={uncitedOnly}
          onclick={() => (besideDesk.uncitedOnly = !uncitedOnly)}
          >{i18n.t('excerpt.uncited')}</button
        >
      </div>
    </div>
  {/if}
</div>

<style>
  .overview {
    font: var(--type-body);
    /* Not as the text of the view, which keeps every space. */
    white-space: normal;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--sp-8);
    padding-top: var(--sp-4);
  }
  .which {
    display: flex;
    align-items: center;
    gap: var(--sp-4);
  }
  button {
    border: 0;
    color: inherit;
    font: inherit;
    cursor: default;
  }
  button:focus-visible {
    outline: none;
    box-shadow: 0 0 0 3px var(--color-focus);
  }
  .colors {
    display: flex;
    /* The first piece begins where the text does. */
    margin-left: -4px;
  }
  .colors button {
    display: grid;
    place-items: center;
    width: 20px;
    height: var(--control-sm);
    padding: 0;
    border-radius: var(--r-sm);
    background: none;
  }
  .colors button:hover {
    background: var(--color-control);
  }
  .colors i {
    width: 12px;
    height: 12px;
    border-radius: 2px;
    background: color-mix(in srgb, var(--flag) 82%, var(--color-sidebar));
  }
  .narrowed i {
    opacity: 0.3;
  }
  .colors [aria-pressed='true'] {
    background: var(--color-control-pressed);
  }
  .colors [aria-pressed='true'] i {
    opacity: 1;
  }
  .uncited {
    height: var(--control-sm);
    padding: 0 var(--sp-8);
    border-radius: var(--r-md);
    background: var(--color-control);
  }
  .uncited:hover {
    background: var(--color-control-hover);
  }
  .uncited[aria-pressed='true'] {
    background: var(--color-selection);
    color: var(--color-accent);
  }
</style>
