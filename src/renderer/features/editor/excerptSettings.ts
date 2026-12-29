import { chipText } from '@core/bib/cite'
import { excerptHead } from '@core/excerpts/head'
import { quotationText } from '@core/excerpts/quote'
import type { Quotation } from '@core/excerpts/quote'
import type { ExcerptPassage } from '@core/excerpts/read'
import { quoteMarks } from '@core/typst/quotes'
import type { ExcerptConfig, ExcerptTools } from '../../editor/excerptState'
import { assetUrl } from '../../editor/figureState'
import { rememberCopy } from '../../editor/ownCopy'
import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'
import { ui } from '../../lib/ui.svelte'
import { bibliography } from '../bibliography/bibliography.svelte'
import { project } from '../sidebar/project.svelte'
import { finds } from '../zotero/finds.svelte'

/** How an excerpt is drawn: how much of its passages, what stands over it, and its words. */
export function excerptSettings(): ExcerptConfig {
  return {
    context: ui.excerptContext,
    assetUrl,
    head: (work) => {
      const entry = work === null ? undefined : bibliography.lookup(work)
      if (entry) return excerptHead(entry, project.snapshot?.language ?? 'de')
      return { title: work ?? '', reference: [{ text: i18n.t('excerpt.unknownWork') }] }
    },
    labels: {
      passage: (place) =>
        place === null ? i18n.t('excerpt.passageBare') : i18n.t('excerpt.passage', { place }),
      describe: i18n.t('excerpt.describeHint'),
      note: i18n.t('excerpt.noteHint'),
      intro: i18n.t('excerpt.introHint'),
    },
  }
}

/** What a passage says of where it is from, and the file of its picture. */
export function sourceOf({ work, place, parts }: ExcerptPassage): Omit<Quotation, 'words'> {
  const picture = parts.find((part) => part.picture)?.picture ?? null
  return { work: work ?? '', place, picture }
}

/** Puts a passage on the clipboard: plain text with its source, which comes into a sheet as a quotation. */
function copyPassage(passage: ExcerptPassage, words: string): void {
  const quotation = { words, ...sourceOf(passage) }
  const { work, place } = quotation
  const { language = 'de', quoteStyle } = project.snapshot ?? {}
  const entry = bibliography.lookup(work)
  const cited = entry
    ? chipText(entry, { language, supplement: place })
    : [work, place].filter(Boolean).join(', ')
  const text = quotationText(quotation, { cited, marks: quoteMarks(language, quoteStyle) })
  rememberCopy(text, quotation)
  void call(window.api.app.copyText({ text }))
}

/** What can be done with the passages of an excerpt. */
export function excerptTools(
  overview: HTMLElement | null,
  desk: Pick<ExcerptTools, 'workOf' | 'take' | 'setPrinted'>,
): ExcerptTools {
  return {
    overview,
    language: project.snapshot?.language ?? 'de',
    ...desk,
    page: async (keys, step) =>
      (await call(window.api.zotero.page({ keys: [...keys], step })))?.page ?? null,
    show: (mark) => void finds.show(mark),
    copy: copyPassage,
    labels: {
      tools: i18n.t('excerpt.tools'),
      moreBefore: i18n.t('excerpt.moreBefore'),
      lessBefore: i18n.t('excerpt.lessBefore'),
      moreAfter: i18n.t('excerpt.moreAfter'),
      lessAfter: i18n.t('excerpt.lessAfter'),
      correct: i18n.t('excerpt.correct'),
      typeOff: i18n.t('excerpt.typeOff'),
      takeOut: i18n.t('excerpt.takeOut'),
      corrected: i18n.t('excerpt.corrected'),
      picture: i18n.t('finds.picture'),
      done: i18n.t('excerpt.done'),
      take: i18n.t('excerpt.take'),
      cancel: i18n.t('confirm.cancel'),
      wording: i18n.t('excerpt.wording'),
      wordingHint: i18n.t('excerpt.wordingHint'),
      pictureHint: i18n.t('excerpt.pictureHint'),
      byHandTitle: i18n.t('excerpt.byHandTitle'),
      page: i18n.t('excerpt.page'),
      openPage: i18n.t('excerpt.openPage'),
      noNumber: i18n.t('excerpt.noNumber'),
      setPage: i18n.t('excerpt.setPage'),
      askPage: (count) => i18n.t('finds.question', { count }),
      printed: i18n.t('finds.printed'),
      takePage: i18n.t('finds.takePage'),
      forAll: i18n.t('excerpt.forAll'),
      pdfPage: (count) => i18n.t('finds.pdfPage', { count }),
      pageBefore: i18n.t('excerpt.pageBefore'),
      pageAfter: i18n.t('excerpt.pageAfter'),
      wholePage: i18n.t('excerpt.wholePage'),
      onlyPlace: i18n.t('excerpt.onlyPlace'),
      closePage: i18n.t('excerpt.closePage'),
      pageLoading: i18n.t('excerpt.pageLoading'),
      noPage: i18n.t('excerpt.noPage'),
      show: i18n.t('finds.show'),
      absentHere: (count) => i18n.t('excerpt.absentHere', { count }),
      bringBack: i18n.t('excerpt.bringBack'),
      copy: i18n.t('excerpt.copy'),
      copied: i18n.t('excerpt.copied'),
      withoutPage: i18n.t('finds.noPage'),
    },
  }
}
