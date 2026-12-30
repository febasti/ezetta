import type { EditorView } from '@codemirror/view'
import { placeOf } from '@core/excerpts/make'
import { marksOf } from '@core/excerpts/read'
import type { ExcerptPassage } from '@core/excerpts/read'
import type { LibraryMark, MarkedWork } from '@core/zotero/library'
import type { ExcerptBeside, TakeKind } from '../../editor/excerptState'
import { askPrinted } from '../../editor/excerptTools'
import { i18n } from '../../i18n/i18n.svelte'
import { project } from '../sidebar/project.svelte'
import { editor } from './editorSession.svelte'
import { sourceOf } from './excerptSettings'
import { passageUses } from './passageUses.svelte'
import { printPicture, putFigure, putQuotation } from './putIn'

/** What Zotero knows of the works whose passages stand beside the text. */
export interface PassageSource {
  workOf: (key: string | null) => MarkedWork | null
  /** Says which number is printed on the page of a mark, and gives the work as it is then. */
  setPrinted: (mark: LibraryMark, printed: number) => Promise<MarkedWork | null>
}

const marksIn = (source: PassageSource, passage: ExcerptPassage): LibraryMark[] =>
  marksOf(passage).flatMap(
    (key) => source.workOf(passage.work)?.marks.find((mark) => mark.key === key) ?? [],
  )

const placeNow = (source: PassageSource, passage: ExcerptPassage): string | null =>
  passage.place ?? placeOf(marksIn(source, passage), project.snapshot?.language ?? i18n.locale)

/**
 * Puts something of a passage that stands beside the text into it, where the writer is writing.
 * Where only the page of the PDF is known the writer is asked for the printed number first, once
 * for a file.
 */
export function takePassage(
  view: EditorView,
  passage: ExcerptPassage,
  taken: { kind: TakeKind; words: string },
  source: PassageSource,
): void {
  const place = placeNow(source, passage)
  const mark = marksIn(source, passage).find((one) => one.page.state === 'unknown')
  const count = mark?.page.state === 'unknown' ? mark.page.count : null
  if (place !== null || !mark || count === null) return put(passage, taken, place, source)
  const back = editor.holdSpot()
  askPrinted(view, passage, { mark, count }, (printed) => {
    void (async () => {
      if (printed !== null) await source.setPrinted(mark, printed)
      if (await back()) put(passage, taken, placeNow(source, passage), source)
    })()
  })
}

function put(
  passage: ExcerptPassage,
  { kind, words }: { kind: TakeKind; words: string },
  place: string | null,
  source: PassageSource,
): void {
  const { work, picture } = sourceOf(passage)
  if (kind !== 'figure') putQuotation({ words, work, place }, kind)
  else if (picture !== null) {
    const comment = marksIn(source, passage)[0]?.comment ?? ''
    const { path } = editor
    void printPicture(picture).then((file) => {
      // It took a moment: the writer may have gone to another sheet.
      if (file === null || editor.path !== path || !editor.view) return
      putFigure({ path: file, comment, work, place })
      passageUses.readHere()
    })
  }
  passageUses.readHere()
}

/** What the tools are called that put a passage into the text. */
export const besideLabels = (): ExcerptBeside['labels'] => ({
  quote: i18n.t('excerpt.insert.quote'),
  block: i18n.t('excerpt.insert.block'),
  cite: i18n.t('excerpt.insert.cite'),
  figure: i18n.t('excerpt.insert.figure'),
  hidden: (count) => i18n.t('excerpt.hidden', { count }),
  showAll: i18n.t('excerpt.showAll'),
})
