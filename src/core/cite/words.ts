/**
 * The words of a citation as a sheet has them (its place, the words before and after it) are
 * Typst's markup: `S. 5--7`, `S.~5`, `_passim_`, `\@`. The compiler read them as such while it set
 * the citations. A citation style gets them as what they print: the signs the shorthands stand
 * for, the escaped character without its backslash, and what is emphasised as that look.
 *
 * Only what a place and a few words hold is read. Anything else (a function, a formula) stays as
 * it is written.
 */

export interface Piece {
  t: string
  i?: true
  b?: true
  sc?: true
  sup?: true
  sub?: true
}

type Look = Omit<Piece, 't'>

/** The functions that give their content a look, by the look. */
const CALLS: Record<string, keyof Look> = {
  emph: 'i',
  strong: 'b',
  smallcaps: 'sc',
  super: 'sup',
  sub: 'sub',
}
const CALL = /^#(emph|strong|smallcaps|super|sub)\[/

const SHORTHANDS: [written: string, printed: string][] = [
  ['---', '—'],
  ['--', '–'],
  ['...', '…'],
  ['-?', '\u00AD'],
  ['~', '\u00A0'],
]

const isWord = (ch: string | undefined): boolean => ch !== undefined && /[\p{L}\p{N}]/u.test(ch)

/** Where the bracket that opens before `from` closes; -1 if it does not. */
function closing(text: string, from: number): number {
  let depth = 1
  for (let i = from; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '\\') i += 1
    else if (ch === '[') depth += 1
    else if (ch === ']' && --depth === 0) return i
  }
  return -1
}

/** The next `mark` that is not escaped, from `from` on; -1 if there is none. */
function next(text: string, mark: string, from: number): number {
  for (let i = from; i < text.length; i += 1) {
    if (text[i] === '\\') i += 1
    else if (text[i] === mark) return i
  }
  return -1
}

export function typstPieces(source: string): Piece[] {
  const out: Piece[] = []
  const push = (t: string, look: Look): void => {
    const last = out.at(-1)
    if (last && JSON.stringify((({ t: _, ...rest }) => rest)(last)) === JSON.stringify(look))
      last.t += t
    else out.push({ t, ...look })
  }
  const read = (text: string, look: Look): void => {
    let i = 0
    while (i < text.length) {
      const ch = text[i]!
      if (ch === '\\') {
        const code = /^\\u\{([0-9a-fA-F]{1,6})\}/.exec(text.slice(i))
        const after = text[i + 1]
        if (code) {
          push(String.fromCodePoint(parseInt(code[1]!, 16)), look)
          i += code[0].length
        } else if (after !== undefined && !/\s/.test(after)) {
          push(after, look)
          i += 2
        } else {
          // A backslash before a space is a line break, which a citation has none of.
          i += 1
        }
        continue
      }
      const shorthand = SHORTHANDS.find(([written]) => text.startsWith(written, i))
      if (shorthand) {
        push(shorthand[1], look)
        i += shorthand[0].length
        continue
      }
      // Strong and emphasised text, when it is closed; an underscore in a word is a letter.
      if (ch === '*' || (ch === '_' && !(isWord(text[i - 1]) && isWord(text[i + 1])))) {
        let end = next(text, ch, i + 1)
        while (ch === '_' && end > 0 && isWord(text[end - 1]) && isWord(text[end + 1]))
          end = next(text, ch, end + 1)
        if (end > i + 1) {
          read(text.slice(i + 1, end), { ...look, [ch === '*' ? 'b' : 'i']: true })
          i = end + 1
          continue
        }
      }
      const call = ch === '#' ? CALL.exec(text.slice(i)) : null
      if (call) {
        const end = closing(text, i + call[0].length)
        if (end > 0) {
          read(text.slice(i + call[0].length, end), { ...look, [CALLS[call[1]!]!]: true })
          i = end + 1
          continue
        }
      }
      push(ch, look)
      i += 1
    }
  }
  read(source, {})
  return out
}

/** The words as text alone. */
export const plainWords = (source: string): string =>
  typstPieces(source)
    .map((piece) => piece.t)
    .join('')

const TAGS: [look: keyof Look, tag: string][] = [
  ['i', 'i'],
  ['b', 'b'],
  ['sc', 'sc'],
  ['sup', 'sup'],
  ['sub', 'sub'],
]

/** The words as a citation processor reads them: text, with its looks as the tags CSL data has. */
export const cslWords = (source: string): string =>
  typstPieces(source)
    .map((piece) =>
      TAGS.reduce(
        (text, [look, tag]) => (piece[look] ? `<${tag}>${text}</${tag}>` : text),
        piece.t,
      ),
    )
    .join('')
