import { excerptHead } from '@core/excerpts/head'
import type { ExcerptConfig } from '../../editor/excerptState'
import { i18n } from '../../i18n/i18n.svelte'
import { ui } from '../../lib/ui.svelte'
import { bibliography } from '../bibliography/bibliography.svelte'
import { project } from '../sidebar/project.svelte'

/** How an excerpt is drawn: how much of its passages, what stands over it, and its words. */
export function excerptSettings(): ExcerptConfig {
  return {
    context: ui.excerptContext,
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
