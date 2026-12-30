import { Decoration } from '@codemirror/view'
import { marksOf, shownRuns } from '@core/excerpts/read'
import type { AtomicUnit } from '../atomicKeys'
import {
  chosenBlock,
  excerptConfig,
  excerptField,
  formField,
  formPassage,
  layoutOf,
  promptField,
  linksOf,
  openBlock,
} from '../excerptState'
import type { Block } from '../excerptLayout'
import { hiddenStretches, HiddenPassages } from '../excerptBeside'
import { pickedWords, shownContext } from '../excerptTaken'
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
    const worked = openBlock(state, layout)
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
    const isRightOver = (at: number, block: Block): boolean =>
      block.coverFrom > 0 && state.doc.lineAt(block.coverFrom - 1).from === at
    const isTextUnder = (block: Block): boolean =>
      block.coverTo < state.doc.length &&
      state.doc.lineAt(block.coverTo + 1).text.trim() !== '' &&
      !blocks.some((one) => one.coverFrom === block.coverTo + 1) &&
      !excerpt.passages.some((one) => one.note?.from === block.coverTo + 1)
    for (const block of blocks) {
      const unit: AtomicUnit = { from: block.from, to: block.to, block: true }
      const passage = excerpt.passages[block.passage]
      let widget
      if (passage) {
        const inside = matches.filter((m) => m.from < passage.to && m.to > passage.from)
        const context = shownContext(state, passage)
        const form = atForm === passage ? open!.form : null
        const isChosen = chosen === block || form !== null || b.selected(block.from, block.to)
        const writing = chosen === block && state.field(promptField)
        const keys = marksOf(passage)
        const { sheet, tools } = config
        if (passage.note) this.describe(passage.note, isChosen, worked === block && !isChosen)
        widget = new PassageWidget(
          {
            words: wordsOf(doc, shownRuns(passage, context), inside, current),
            place: passage.place,
            author: sheet?.author(passage.work) ?? null,
            label: config.labels.passage(passage.place),
            chosen: isChosen,
            above: slots.some((one) => one.kind === 'describe' && isRightOver(one.from, block))
              ? 'slot'
              : 'text',
            beforeText: !sheet && isTextUnder(block),
            described: passage.note !== null,
            hint: chosen === block && !readOnly && !passage.note ? config.labels.describe : null,
            writing,
            readOnly,
            corrected: passage.corrected && !sheet,
            links: linksOf(config, passage, block.passage).map(({ said, name, cited }) => ({
              said,
              name,
              cited,
            })),
            picked: chosen === block ? pickedWords(state, passage) : null,
            hasPage:
              tools?.workOf(passage.work)?.marks.some((mark) => keys.includes(mark.key)) ?? false,
            // They would lie over the line that is written on.
            tools:
              chosen === block && !writing && (form === null || form.kind === 'page')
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
    if (config.sheet) this.gaps(blocks)
    for (const { from, kind } of slots)
      b.ranges.push(
        Decoration.line({
          class:
            (kind === 'note' ? 'cm-note-slot' : `cm-note-slot cm-note-${kind}`) +
            (head === from ? ' cm-note-here' : ''),
          attributes: { 'data-hint': config.labels[kind] },
        }).range(from),
      )
  }

  /** The empty line under a passage of a sheet is a gap, as that under a paragraph. */
  private gaps(blocks: readonly Block[]): void {
    const { doc } = this.b.state
    for (const { coverTo } of blocks) {
      if (coverTo === doc.length) continue
      const { from, text } = doc.lineAt(coverTo + 1)
      // As high with the caret as without it, or everything under it would move with a press.
      if (text.trim() !== '' || from + text.length === doc.length) continue
      this.b.ranges.push(Decoration.line({ class: 'cm-gap' }).range(from))
    }
  }

  /** The lines of a description: the rule of the passage under them goes on beside them. */
  private describe(
    { from, to }: { from: number; to: number },
    chosen: boolean,
    writing: boolean,
  ): void {
    const { doc } = this.b.state
    const first = doc.lineAt(from)
    for (let line = first; ; line = doc.line(line.number + 1)) {
      const names = ['cm-passage-note', chosen && 'chosen', writing && 'writing']
      if (line.number === first.number) names.push('first')
      const deco = Decoration.line({ class: names.filter(Boolean).join(' ') })
      this.b.ranges.push(deco.range(line.from))
      if (line.to >= to) return
    }
  }
}
