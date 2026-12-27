import { Decoration } from '@codemirror/view'
import { marksOf, shownRuns } from '@core/excerpts/read'
import type { ExcerptContext, ExcerptPassage } from '@core/excerpts/read'
import type { TextMatch } from '@core/search/search'
import type { AtomicUnit } from '../atomicKeys'
import {
  chosenBlock,
  excerptConfig,
  excerptField,
  formField,
  formPassage,
  layoutOf,
  takenField,
} from '../excerptState'
import { hiddenStretches, HiddenPassages } from '../excerptBeside'
import { passageTools } from '../excerptTools'
import { ExcerptHead, PassageWidget, wordsOf } from '../excerptWidget'
import { searchField } from '../search'
import { sourceText } from '../source'
import type { Builder } from './builder'

/**
 * The passages of an excerpt, drawn over whatever the text itself would be drawn as there: it is
 * called last, takes back what the others drew in them, and puts its blocks in their place.
 */
export class ExcerptMarkup {
  constructor(private readonly b: Builder) {}

  draw(): void {
    const { b } = this
    const { state } = b
    const excerpt = state.field(excerptField, false)
    const config = state.facet(excerptConfig)
    const layout = layoutOf(state)
    if (!excerpt || !config || !layout || b.showSource) return
    const { slots } = layout
    // Beside a sheet some passages can be hidden, with the notes under them.
    const away = hiddenStretches(state)
    const isAway = (at: number): boolean => away.some((one) => one.from <= at && at <= one.to)
    const blocks = layout.blocks.filter((one) => !isAway(one.coverFrom))
    const hidden = [...layout.hidden.filter((one) => !isAway(one.from)), ...away]
    const inBlock = ({ from }: { from: number }): boolean =>
      blocks.some((one) => one.coverFrom <= from && from <= one.coverTo) ||
      hidden.some((one) => one.from <= from && from <= one.to)
    for (const list of [b.ranges, b.atomic]) {
      const kept = list.filter((range) => !inBlock(range))
      list.length = 0
      list.push(...kept)
    }

    const doc = sourceText(state)
    const chosen = chosenBlock(state, layout)
    const search = state.field(searchField, false)
    const matches = search?.matches ?? []
    const current = search?.matches[search.current]
    const readOnly = state.readOnly
    const open = state.field(formField, false)
    const atForm = formPassage(state, open)
    for (const { from, to } of hidden) {
      const unit: AtomicUnit = { from, to, block: true, silent: true }
      b.ranges.push(Decoration.replace({ block: true }).range(from, to))
      b.atomic.push(Decoration.mark({ unit }).range(from, to))
    }
    for (const block of blocks) {
      const unit: AtomicUnit = { from: block.from, to: block.to, block: true }
      const passage = excerpt.passages[block.passage]
      let widget
      if (passage) {
        const inside = matches.filter((m) => m.from < passage.to && m.to > passage.from)
        const context = shownFor(passage, config.context, current)
        const isChosen = chosen === block || b.selected(block.from, block.to)
        const form = atForm === passage ? open!.form : null
        const keys = marksOf(passage)
        widget = new PassageWidget(
          {
            words: wordsOf(doc, shownRuns(passage, context), inside, current),
            place: passage.place,
            label: config.labels.passage(passage.place),
            chosen: isChosen || form !== null,
            readOnly,
            corrected: passage.corrected,
            use: config.beside?.use(block.passage) ?? null,
            picked: chosen === block ? (state.field(takenField, false)?.words ?? null) : null,
            hasPage: config.tools?.work?.marks.some((mark) => keys.includes(mark.key)) ?? false,
            tools:
              chosen === block && (form === null || form.kind === 'page')
                ? passageTools(state, passage)
                : [],
          },
          config,
          form,
        )
      } else {
        unit.silent = true
        const { title, reference } = config.head(excerpt.work)
        widget = new ExcerptHead({
          title,
          reference,
          overview: config.tools?.overview ?? null,
          form: open?.at === null ? open.form : null,
        })
      }
      b.ranges.push(
        Decoration.replace({ widget, block: true }).range(block.coverFrom, block.coverTo),
      )
      b.atomic.push(Decoration.mark({ unit }).range(block.coverFrom, block.coverTo))
    }
    const count =
      away.length === 0
        ? 0
        : layout.blocks.filter((one) => one.passage >= 0 && isAway(one.coverFrom)).length
    if (config.beside && count > 0) {
      const { labels } = config.beside
      const widget = new HiddenPassages(labels.hidden(count), labels.showAll)
      const end = state.doc.length
      b.ranges.push(Decoration.widget({ widget, block: true, side: 1 }).range(end))
    }
    if (readOnly) return
    const { head } = state.selection.main
    for (const { from, intro } of slots) {
      const { note, intro: first } = config.labels
      b.ranges.push(
        Decoration.line({
          class:
            (intro ? 'cm-note-slot cm-note-intro' : 'cm-note-slot') +
            (head === from ? ' cm-note-here' : ''),
          attributes: { 'data-hint': intro ? first : note },
        }).range(from),
      )
    }
  }
}

/** A match the search points at is shown, also in the words that are left out. */
function shownFor(
  passage: ExcerptPassage,
  context: ExcerptContext,
  current: TextMatch | undefined,
): ExcerptContext {
  if (!current || current.from >= passage.to || current.to <= passage.from) return context
  const shown = shownRuns(passage, context).some(
    (run) => 'part' in run && run.part.from <= current.from && current.to <= run.part.to,
  )
  return shown ? context : 'paragraph'
}
