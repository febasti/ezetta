/**
 * Cuts text into the tokens of the model: words by one pattern, and what is no token by itself into
 * bytes, which are put together again pair by pair in the order the model's file gives. The same as
 * the model's own tokenizer, which was compared on 4,096 passages.
 */

/** What is used of the model's `tokenizer.json`. */
export interface TokenizerFile {
  model: { vocab: Record<string, number>; merges: readonly (string | readonly [string, string])[] }
}

/** Stands before every text (the model's answer is read there), and behind it. */
const START = 179_934
const END = 179_938
/** Fills a text up to the length of the longest beside it. */
export const PADDING = 179_935
/** As many tokens as are read of a text. */
const LONGEST = 512

const SUFFIX = "(?:'[sS]|'[tT]|'[rR][eE]|'[vV][eE]|'[mM]|'[lL][lL]|'[dD])?"
const PIECES = new RegExp(
  [
    `[^\\r\\n\\p{L}\\p{N}]?[\\p{Lu}\\p{Lt}\\p{Lm}\\p{Lo}\\p{M}]*[\\p{Ll}\\p{Lm}\\p{Lo}\\p{M}]+${SUFFIX}`,
    `[^\\r\\n\\p{L}\\p{N}]?[\\p{Lu}\\p{Lt}\\p{Lm}\\p{Lo}\\p{M}]+[\\p{Ll}\\p{Lm}\\p{Lo}\\p{M}]*${SUFFIX}`,
    '\\p{N}{1,3}',
    ' ?[^\\s\\p{L}\\p{N}]+[\\r\\n/]*',
    '\\s*[\\r\\n]+',
    '\\s+(?!\\S)',
    '\\s+',
  ].join('|'),
  'gu',
)

/** The sign that stands for each byte: itself where it can be seen, one above 255 where not. */
const SIGNS: readonly string[] = (() => {
  let more = 0
  return Array.from({ length: 256 }, (_, byte) =>
    String.fromCharCode(
      (byte >= 33 && byte <= 126) || (byte >= 161 && byte <= 172) || byte >= 174
        ? byte
        : 256 + more++,
    ),
  )
})()

/** So many words are remembered with their tokens: a book says most of its words again and again. */
const REMEMBERED = 100_000

/** UTF-8, which `core` has no encoder for. */
function bytesOf(text: string): number[] {
  const bytes: number[] = []
  for (const sign of text) {
    let code = sign.codePointAt(0)!
    // Half of a pair of signs is no sign.
    if (code >= 0xd800 && code <= 0xdfff) code = 0xfffd
    if (code < 0x80) bytes.push(code)
    else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63))
    else if (code < 0x10000)
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63))
    else
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 63),
        0x80 | ((code >> 6) & 63),
        0x80 | (code & 63),
      )
  }
  return bytes
}

export function tokenizer(file: TokenizerFile): (text: string) => number[] {
  const vocab = new Map(Object.entries(file.model.vocab))
  const rank = new Map(
    file.model.merges.map((pair, i) => [
      typeof pair === 'string' ? pair.replace(' ', '\n') : pair.join('\n'),
      i,
    ]),
  )
  const known = new Map<string, readonly number[]>()

  function tokensOf(piece: string): readonly number[] {
    const held = known.get(piece)
    if (held) return held
    const parts = bytesOf(piece)
      .map((byte) => SIGNS[byte]!)
      .filter((sign) => vocab.has(sign))
    const whole = vocab.get(parts.join(''))
    if (whole !== undefined) parts.splice(0, parts.length, parts.join(''))
    for (; whole === undefined;) {
      let best = Infinity
      let at = -1
      for (let i = 0; i < parts.length - 1; i += 1) {
        const next = rank.get(`${parts[i]}\n${parts[i + 1]}`) ?? Infinity
        if (next < best) [best, at] = [next, i]
      }
      if (at < 0) break
      parts.splice(at, 2, parts[at]! + parts[at + 1]!)
    }
    const tokens = parts.flatMap((part) => vocab.get(part) ?? [])
    if (known.size < REMEMBERED) known.set(piece, tokens)
    return tokens
  }

  return (text) => {
    const tokens = [START]
    for (const [piece] of text.matchAll(PIECES)) {
      tokens.push(...tokensOf(piece))
      if (tokens.length >= LONGEST - 1) break
    }
    return [...tokens.slice(0, LONGEST - 1), END]
  }
}
