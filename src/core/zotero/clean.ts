/**
 * Makes the words of a mark fit to be read and quoted. A PDF knows lines and no sentences: words
 * are divided where a line of the page ended, spaces stand double, and the number of a footnote
 * sticks to the word before it. What is certainly the page's and not the text's is put right.
 * Where it is not certain nothing is taken away without a word: the places are told, so that the
 * writer can look at them before the passage is quoted.
 */

export interface CleanedText {
  text: string
  /** Words that were put together where a line had divided them, as they stand in `text` now. */
  joined: string[]
  /** Numbers that stick to a word, most often the mark of a note: where in `text`, and how long. */
  digits: { at: number; length: number }[]
}

/**
 * Words after a hyphen and a space that show the hyphen stands for a part that follows: "Vor- und
 * Nachteile", "two- or threefold", "Ein- bis Zweitausend".
 */
const FOLLOWS_A_PART =
  /^(?:und|u\.|oder|bzw\.|beziehungsweise|sowie|wie|als|noch|statt|bis|and|or|to|versus|vs\.|nor|et|ou|e|o)(?![\p{L}])/u

/** What stands for a hyphen at the end of a line. */
const HYPHENS = '-\u2010\u00ac'
/** Zero-width signs, which only a machine sees. */
const INVISIBLE = /\u200b|\u200c|\u200d|\u2060|\ufeff/g

/** Short words with a point that a number belongs to ("Abb.3", "pp.12"). */
const BEFORE_A_NUMBER =
  /(?:^|[^\p{L}])(?:abb|abs|anm|art|bd|bde|bl|cf|ch|chap|fig|fol|jg|kap|lib|nr|no|op|par|pp?|sp?|sec|st|str|tab|taf|vgl|vol|vv?|z)\.$/iu

export function cleanText(raw: string): CleanedText {
  const joined: string[] = []
  let text = raw
    .normalize('NFC')
    .replace(INVISIBLE, '')
    .replace(/\r\n?/g, '\n')
    // A soft hyphen says itself that the word goes on; whatever the page put behind it is no space.
    .replace(/\u00ad\s*/g, '')

  // A divided word goes on in a small letter. "Nord- Süd" is a compound: only the space goes.
  text = text.replace(
    new RegExp(`(\\p{L}+)[${HYPHENS}]\\s+(\\p{L}[\\p{L}.]*)`, 'gu'),
    (whole, before: string, after: string, at: number, all: string) => {
      const rest = all.slice(at + whole.length - after.length)
      if (FOLLOWS_A_PART.test(rest)) return `${before}- ${after}`
      if (!/^\p{Ll}/u.test(after)) return `${before}-${after}`
      joined.push(before + /^\p{L}+/u.exec(after)![0])
      return before + after
    },
  )

  // An empty line parts two paragraphs; any other line break was the page's.
  text = text
    .split(/\n[^\S\n]*\n\s*/)
    .map((paragraph) => paragraph.replace(/\s+/g, ' ').trim())
    .filter((paragraph) => paragraph !== '')
    .join('\n\n')

  const digits: CleanedText['digits'] = []
  const stuck = /(\p{Ll}{3}|[\p{L}\d][.,;:!?]|[”“"»«’)\]])(\d{1,3})(?=$|[\s.,;:!?)\]”“"»«])/gu
  for (const match of text.matchAll(stuck)) {
    const at = match.index + match[1]!.length
    const before = text.slice(0, at)
    // "1,5", "3.14" and "Abb.3" are numbers of the text.
    if (/\d[.,:]$/.test(before) || BEFORE_A_NUMBER.test(before)) continue
    digits.push({ at, length: match[2]!.length })
  }
  return { text, joined, digits }
}
