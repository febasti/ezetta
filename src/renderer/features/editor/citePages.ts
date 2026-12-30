import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'
import { finds } from '../zotero/finds.svelte'
import type { CitePages } from './citePage'

/** The pages of the cited works, from the writer's Zotero. */
export function citePages(): CitePages {
  return {
    has: async (work) => (await call(window.api.zotero.hasPdf({ work })))?.pdf ?? 'away',
    find: (work, place, near) => call(window.api.zotero.citedPage({ work, place, near })),
    turn: (work, file, index) => call(window.api.zotero.citedPage({ work, file, index })),
    setPrinted: async (file, index, printed) =>
      (await call(window.api.zotero.setPage({ file, page: { count: index + 1, printed } }))) !==
      null,
    show: (file, index, mark) => void finds.showPage(file, index, mark),
    labels: {
      open: i18n.t('cite.page.open'),
      close: i18n.t('cite.page.close'),
      noPdf: i18n.t('cite.page.noPdf'),
      none: i18n.t('cite.page.none'),
      away: i18n.t('excerpt.noPage'),
      loading: i18n.t('excerpt.pageLoading'),
      before: i18n.t('excerpt.pageBefore'),
      after: i18n.t('excerpt.pageAfter'),
      whole: i18n.t('excerpt.wholePage'),
      onlyPlace: i18n.t('excerpt.onlyPlace'),
      take: i18n.t('cite.page.take'),
      home: (place) => i18n.t('cite.page.home', { place }),
      outside: (place) => i18n.t('cite.page.outside', { place }),
      pdfPage: (count) => i18n.t('finds.pdfPage', { count }),
      ask: i18n.t('cite.page.ask'),
      askLeft: i18n.t('cite.page.askLeft'),
      printed: i18n.t('finds.printed'),
      takePrinted: i18n.t('finds.takePage'),
      show: i18n.t('finds.show'),
    },
  }
}
