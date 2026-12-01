/**
 * The colours of the main file of a Typst template: a few kinds of word, in the classes the code
 * blocks of the text have (`ui/code.css`). Read with one pattern, not Typst's grammar: enough to
 * tell a comment, a text, a rule and the name of an argument apart in the few lines such a file has.
 */

export interface MainToken {
  from: number
  to: number
  className: string
}

/** What begins a statement of Typst's own after `#`, as opposed to a call of a function. */
const KEYWORDS = new Set([
  'import',
  'include',
  'show',
  'set',
  'let',
  'if',
  'else',
  'for',
  'while',
  'return',
  'context',
])

// In this order: a comment (not the `//` of an address), a text in quotation marks, a word after
// `#`, a number with its unit, the name of an argument before its colon.
const TOKEN =
  /(?<comment>(?<!:)\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|(?<string>"(?:\\.|[^"\\\n])*"?)|(?<hash>#[a-zA-Z][\w-]*)|(?<number>\b\d+(?:\.\d+)?(?:pt|em|cm|mm|in|fr|deg|%)?)|(?<argument>\b[a-zA-Z][\w-]*(?=\s*:(?![:/])))/g

export function mainTokens(text: string): MainToken[] {
  const out: MainToken[] = []
  for (const match of text.matchAll(TOKEN)) {
    const groups = match.groups ?? {}
    const from = match.index
    const to = from + match[0].length
    const className =
      groups['comment'] !== undefined
        ? 'cm-code-comment'
        : groups['string'] !== undefined
          ? 'cm-code-string'
          : groups['hash'] !== undefined
            ? KEYWORDS.has(match[0].slice(1))
              ? 'cm-code-keyword'
              : 'cm-code-name'
            : groups['number'] !== undefined
              ? 'cm-code-number'
              : 'cm-code-type'
    out.push({ from, to, className })
  }
  return out
}
