<script lang="ts">
  import type { LibraryMark, MarkedWork } from '@core/zotero/library'
  import { colorOf, endsOf, flagsOf, nextOf, ticksOf } from '@core/zotero/edge'
  import type { Flag } from '@core/zotero/edge'
  import { i18n } from '../../i18n/i18n.svelte'
  import BookEdge, { placesFor } from '../../ui/kit/BookEdge.svelte'
  import { finds } from './finds.svelte'

  /**
   * The edges of a work's files, with a flag above for its marks and a tick below for each page the
   * project cites. A press on a flag leads to its mark.
   */
  interface Props {
    work: MarkedWork
    /** The place of the rows the flags lead to. */
    at: string
    /** The marks that have a flag: all, or those a filter lets through. */
    only?: (mark: LibraryMark) => boolean
    onmark: (key: string) => void
  }
  let { work, at, only = () => true, onmark }: Props = $props()

  /** A work with its supplement has two files; one with a whole folder of them shows the first. */
  const FILES = 3
  let width = $state(0)
  const files = $derived(
    work.files.slice(0, FILES).map((file) => {
      const marks = work.marks.filter((mark) => mark.file === file.key)
      const places = placesFor(width)
      return {
        ...file,
        ends: endsOf(marks, file.pages),
        flags: flagsOf(marks.filter(only), { pages: file.pages, places, used: finds.used }),
        ticks: ticksOf(marks, {
          pages: file.pages,
          places,
          cited: finds.citedPages(work.key),
        }),
      }
    }),
  )
  /** The one that is open, if it is one of the book's own rows. */
  const chosen = $derived(finds.chosenAt === at ? finds.chosen : null)
  function titleOf(flag: Flag): string {
    if (flag.marks.length > 1) return i18n.t('finds.flag', { count: flag.marks.length })
    const mark = finds.markOf(flag.marks[0]!.key)?.mark
    const words = mark?.text || mark?.comment || (mark?.picture ? i18n.t('finds.picture') : '')
    return words.slice(0, 120)
  }
</script>

{#each files as file (file.key)}
  <BookEdge
    ends={file.ends}
    flags={file.flags.map((flag) => ({
      place: flag.place,
      color: colorOf(flag),
      sunk: flag.marks.every((mark) => mark.used),
      chosen: flag.marks.some((mark) => mark.key === chosen),
      picture: flag.marks.every((mark) => mark.picture),
      title: titleOf(flag),
    }))}
    ticks={file.ticks.map((one) => ({ ...one, title: i18n.t('finds.tick', { page: one.page }) }))}
    onwidth={(value) => (width = value)}
    onpress={(place) => {
      const flag = file.flags.find((one) => one.place === place)
      if (flag) onmark(nextOf(flag, chosen))
    }}
  />
{/each}
