import { Decoration } from '@codemirror/view'
import { longPair, pairAround } from '@core/typst/quoteTyping'
import { smartGlyph } from '@core/typst/smartQuotes'
import { quoteConfig, smartQuoteField } from '../quoteState'
import { QuoteHint, SmartQuote } from '../quoteWidgets'
import type { Builder } from './builder'

/**
 * Quotation marks typed as `"` and `'`, drawn as the PDF prints them: in the marks of the project's
 * kind, opening or closing as Typst reads them, an apostrophe or a prime (`smartQuotes.ts`). The
 * file keeps the straight mark; each is a character of the text, typed, deleted and selected as one.
 * With the caret right beside a mark of a pair, both marks of the pair are in the accent. A long
 * quotation (as many words as the citation style sets a block quote from) offers a block quote
 * while the caret is in it.
 */
export class SmartQuoteMarkup {
  constructor(private readonly b: Builder) {}

  /** Called after every other part has drawn, so it can leave what they replaced. */
  draw(): void {
    const { b } = this
    if (b.showSource) return
    const marks = b.state.field(smartQuoteField, false)
    if (!marks || marks.length === 0) return
    const settings = b.state.facet(quoteConfig)
    const zones: { from: number; to: number }[] = []
    for (const { from, to, value } of b.ranges)
      if (value.point && to > from) zones.push({ from, to })
    zones.sort((x, y) => x.from - y.from)

    const { caret } = b
    const paired = new Set<number>()
    if (caret.empty)
      for (const mark of marks) {
        if (mark.at > caret.head) break
        if ((mark.at === caret.head || mark.at + 1 === caret.head) && mark.partner !== null) {
          paired.add(mark.at).add(mark.partner)
          if (mark.at + 1 === caret.head) break
        }
      }

    let zone = 0
    for (const mark of marks) {
      while (zone < zones.length && zones[zone]!.to <= mark.at) zone += 1
      const z = zones[zone]
      if (z && z.from <= mark.at && mark.at < z.to) continue
      b.ranges.push(
        Decoration.replace({
          widget: new SmartQuote(smartGlyph(mark, settings.marks), paired.has(mark.at)),
        }).range(mark.at, mark.at + 1),
      )
    }

    // A long quotation can become a block quote.
    if (b.state.readOnly || !caret.empty) return
    const pair = pairAround(marks, caret.head)
    if (!pair || !isFinite(settings.blockFromWords)) return
    const words = longPair(b.state.doc, pair, settings.blockFromWords)
    if (words !== null)
      b.ranges.push(
        Decoration.widget({
          widget: new QuoteHint(words, settings.labels.hint(words)),
          side: 1,
        }).range(pair.partner! + 1),
      )
  }
}
