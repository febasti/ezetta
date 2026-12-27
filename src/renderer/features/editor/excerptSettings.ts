import { excerptHead } from '@core/excerpts/head'
import type { ExcerptConfig, ExcerptTools } from '../../editor/excerptState'
import { assetUrl } from '../../editor/figureState'
import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'
import { ui } from '../../lib/ui.svelte'
import { bibliography } from '../bibliography/bibliography.svelte'
import { project } from '../sidebar/project.svelte'
import { finds } from '../zotero/finds.svelte'
import { excerptDesk } from './excerptDesk.svelte'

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
      context: i18n.t('excerpt.context'),
      contexts: {
        marks: i18n.t('excerpt.context.marks'),
        sentence: i18n.t('excerpt.context.sentence'),
        paragraph: i18n.t('excerpt.context.paragraph'),
      },
      passage: (place) =>
        place === null ? i18n.t('excerpt.passageBare') : i18n.t('excerpt.passage', { place }),
      note: i18n.t('excerpt.noteHint'),
      intro: i18n.t('excerpt.introHint'),
    },
  }
}

/** What can be done with the passages of the open excerpt. */
export function excerptTools(): ExcerptTools {
  return {
    language: project.snapshot?.language ?? 'de',
    work: excerptDesk.work,
    page: async (keys, step) =>
      (await call(window.api.zotero.page({ keys: [...keys], step })))?.page ?? null,
    show: (mark) => void finds.show(mark),
    take: (view, keys) => excerptDesk.take(view, keys),
    setPrinted: (mark, printed) => excerptDesk.setPrinted(mark, printed),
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
      byHand: i18n.t('excerpt.byHand'),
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
      news: (count, pages) =>
        i18n.t('excerpt.news', { count }) + (pages && `, ${i18n.t('finds.page', { page: pages })}`),
      leaveOut: i18n.t('excerpt.leaveOut'),
    },
  }
}
