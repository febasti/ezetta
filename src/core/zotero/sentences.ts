/** Where the sentences of a text out of a book begin and end, in German and English prose. */
export interface Span {
  from: number
  to: number
}

/**
 * Words with a point behind them that does not end a sentence, where a capital follows as well:
 * "vgl. Assmann", "Bd. IV", "z. B. Simmel", "J. Urry".
 */
const SHORT = new RegExp(
  `(?:^|[^\\p{L}])(?:${[
    '\\p{L}',
    'abb|abs|abt|anm|aufl|ausg|bd|bde|bes|bl|bspw|bzw|ca|dt|ebd|ebda|einschl|engl|erw|etc|evtl|fol',
    'frz|geb|gen|gest|ggf|griech|hg|hgg|hrsg|inkl|insb|jg|jh|jhd|jhdt|jhs|kap|lat|lfg|lit|mio|mrd|nr',
    'orig|reg|sog|sp|spez|st|tab|taf|u\\.\\s?a|übers|usw|verf|vgl|vs|zit|zt',
    'al|art|cf|ch|chap|col|cols|dr|ed|eds|esp|ff|fig|figs|gen|inc|jr|mr|mrs|ms|no|nos|op|par|pl|pp',
    'prof|repr|rev|sec|sect|ser|trans|vol|vols',
  ].join('|')})$`,
  'iu',
)
/** "am 3. Mai", "im XIX. Jahrhundert": a count, not an end. "1903." is one. */
const COUNT = /(?:^|[^\p{L}\d])(?:\d{1,2}|[IVX]{1,6})$/u

/**
 * A stop, what closes with it, the number of a note, and the beginning of the next sentence. A stop
 * with a small letter behind it is none.
 */
const END =
  /([.!?…])(["”“»«’'›‹)\]]*)(\d{0,3})(["”“»«’'›‹)\]]*)(?=\s+["“„«»‚‘›‹'([¿¡–—-]*\s?[\p{Lu}\d]|\s*$)/gu

export function sentencesOf(text: string): Span[] {
  const spans: Span[] = []
  let from = text.length - text.trimStart().length
  for (const match of text.matchAll(END)) {
    const before = text.slice(Math.max(0, match.index - 12), match.index)
    const to = match.index + match[0].length
    const last = text.slice(to).trim() === ''
    const closed = match[2] !== '' || match[3] !== ''
    if (match[1] === '.' && !last && !closed && (SHORT.test(before) || COUNT.test(before))) continue
    if (to <= from) continue
    spans.push({ from, to })
    from = to + /^\s*/.exec(text.slice(to))![0].length
  }
  const end = text.trimEnd().length
  if (end > from) spans.push({ from, to: end })
  return spans
}
