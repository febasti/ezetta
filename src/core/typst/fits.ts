import { skipGroup } from './args'
import { parseTypst } from './parser'

/**
 * Whether the text of a field (a table cell, a caption, a note, a formula) can be put back into its
 * container and stay exactly that one container. A field writes into the sheet on every keystroke,
 * and some states the writer passes through do not fit: a lone backtick or dollar sign opens raw
 * text or a formula that a later backtick or dollar sign closes, a lone bracket ends the container
 * early or never, a trailing backslash escapes the closing bracket or dollar sign, a line comment
 * runs over it. Written as they are, they make the sheet read differently around the field, and
 * the next keystroke would write back what was misread.
 *
 * `content` asks whether `[text]` is one content block, `math` whether `$text$` is one formula. The
 * text is read as Typst reads it (raw text, formulas, strings, comments, escapes, links, embedded
 * code), and must also be read as one container by the app's own readers, the parser and the
 * argument reader, so a text on which they and Typst part is refused too. A lone `*` or `_` is
 * allowed: Typst reports it, but it stays inside the container.
 */
export function fitsIn(container: 'content' | 'math', text: string): boolean {
  const reader = new Reader(text)
  if (!(container === 'math' ? reader.math(false) : reader.markup(false))) return false
  return container === 'math' ? appReadsFormula(text) : appReadsContent(text)
}

/**
 * A text for a content block that fits (`fitsIn`), made of one that does not: what a field writes
 * when the writer leaves it while its text is held back, so that no word typed there is lost. The
 * sign that stands alone is escaped and so printed as it was typed: a dollar sign that opens no
 * formula ("5 $ je Stück"), a bracket without its partner, a backtick, a backslash at the end, the
 * start of a comment. The last such sign is tried first, since it is what was typed last; where
 * one is not enough, they are escaped from the end until the text fits, and at last every sign of
 * markup. A text that fits comes back as it is, and so does one that nothing here makes fit.
 */
export function madeToFit(text: string): string {
  if (fitsIn('content', text)) return text
  const places = loneCandidates(text)
  for (let i = places.length - 1; i >= 0; i -= 1) {
    const tried = escapedAt(text, [places[i]!])
    if (fitsIn('content', tried)) return tried
  }
  for (let i = places.length - 2; i >= 0; i -= 1) {
    const tried = escapedAt(text, places.slice(i))
    if (fitsIn('content', tried)) return tried
  }
  const all = text.replace(/\\?([\\#$@<`[\]/])/g, (found, sign: string) =>
    found.length === 2 ? found : `\\${sign}`,
  )
  return fitsIn('content', all) ? all : text
}

/** Where a sign stands that can leave a content block open or end it early, unless it is escaped. */
function loneCandidates(text: string): number[] {
  const places: number[] = []
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!
    if (char === '\\') {
      // An escape takes the next sign with it; a backslash at the very end escapes the bracket.
      if (at === text.length - 1) places.push(at)
      at += 1
      continue
    }
    if ('[]$`'.includes(char)) places.push(at)
    else if (char === '/' && (text[at + 1] === '/' || text[at + 1] === '*')) places.push(at)
  }
  return places
}

/** The text with a backslash before each of the places (in rising order). */
function escapedAt(text: string, places: readonly number[]): string {
  let out = ''
  let from = 0
  for (const place of places) {
    out += `${text.slice(from, place)}\\`
    from = place
  }
  return out + text.slice(from)
}

/** The app reads `#f[text]` as one call with one content block, and the argument reader agrees. */
function appReadsContent(text: string): boolean {
  const source = `#f[${text}] Z`
  const end = 3 + text.length + 1
  if (skipGroup(source, 2, source.length) !== end) return false
  const top = parseTypst(source).topNode.firstChild
  if (!top || top.name !== 'Expression' || top.from !== 0 || top.to !== end) return false
  const content = top.getChild('Content')
  return content !== null && content.from === 2 && content.to === end
}

/** The app reads `$text$` as one formula, from the first dollar sign to the last. */
function appReadsFormula(text: string): boolean {
  const source = `$${text}$ Z`
  const top = parseTypst(source).topNode.firstChild
  return top !== null && top.name === 'Math' && top.from === 0 && top.to === text.length + 2
}

const IDENT_START = /[\p{L}_]/u
const IDENT_CHAR = /[\p{L}\p{N}_-]/u
/** Keywords that start a statement after `#`; it runs to the end of the line or a semicolon. */
const STATEMENT = new Set([
  'let',
  'set',
  'show',
  'import',
  'include',
  'if',
  'for',
  'while',
  'context',
  'return',
])
/** What Typst takes into an automatic link besides brackets (`link_prefix` in its lexer). */
const LINK_CHAR = /[0-9a-zA-Z!#$%&*+,\-./:;=?@_~']/
const LINK_TAIL = /[!,.:;?']/
/** What a reference's or a label's name holds: a colon too, so `@kanthttps://…` is no link. */
const LABEL_CHAR = /[\p{L}\p{N}_\-:.]/u

/**
 * A reader of the field's text alone, after Typst's lexer: each method reads one mode from `pos`
 * and returns false when the text opens something it does not close, or closes something it did
 * not open. With `nested`, the method stops after the closer of its group; without, at the end of
 * the text, where the container's own closer would follow.
 */
class Reader {
  pos = 0
  private depth = 0

  constructor(private readonly text: string) {}

  private at(word: string): boolean {
    return this.text.startsWith(word, this.pos)
  }

  /** Markup up to the `]` of a group (`nested`) or to the end of the text. */
  markup(nested: boolean): boolean {
    const { text } = this
    if (++this.depth > 100) return false
    try {
      while (this.pos < text.length) {
        const c = text[this.pos]!
        if (this.comment()) continue
        if (this.at('*/')) return false
        if (c === '\\') {
          if (!this.escape()) return false
        } else if (c === '`') {
          if (!this.raw()) return false
        } else if (c === '$') {
          this.pos += 1
          if (!this.math(true)) return false
        } else if (c === '#') {
          if (!this.embedded()) return false
        } else if ((c === '@' || c === '<') && LABEL_CHAR.test(text[this.pos + 1] ?? '')) {
          this.name(c === '@')
        } else if (this.at('http://') || this.at('https://')) {
          if (!this.link()) return false
        } else if (c === '[') {
          this.pos += 1
          if (!this.markup(true)) return false
        } else if (c === ']') {
          this.pos += 1
          return nested
        } else this.pos += 1
      }
      return !nested && !this.inComment
    } finally {
      this.depth -= 1
    }
  }

  /** A formula up to its `$` (`nested`) or to the end of the text. */
  math(nested: boolean): boolean {
    const { text } = this
    while (this.pos < text.length) {
      const c = text[this.pos]!
      if (this.comment()) continue
      if (this.at('*/')) return false
      if (c === '\\') {
        if (!this.escape()) return false
      } else if (c === '"') {
        if (!this.string()) return false
      } else if (c === '#') {
        if (!this.embedded()) return false
      } else if (c === '$') {
        this.pos += 1
        return nested
      } else this.pos += 1
    }
    return !nested && !this.inComment
  }

  /** Code up to the closer of the group whose opener is at `pos`. */
  private code(): boolean {
    const { text } = this
    const close = text[this.pos] === '(' ? ')' : '}'
    this.pos += 1
    if (++this.depth > 100) return false
    try {
      while (this.pos < text.length) {
        const c = text[this.pos]!
        if (this.comment()) continue
        if (this.at('*/')) return false
        if (c === close) {
          this.pos += 1
          return true
        }
        if (!this.codeToken(c)) return false
      }
      return false
    } finally {
      this.depth -= 1
    }
  }

  /** One token of code that is no closer of the group around it; false where it breaks. */
  private codeToken(c: string): boolean {
    if (c === '"') return this.string()
    if (c === '`') return this.raw()
    if (c === '$') {
      this.pos += 1
      return this.math(true)
    }
    if (c === '[') {
      this.pos += 1
      return this.markup(true)
    }
    if (c === '(' || c === '{') return this.code()
    if (c === ')' || c === ']' || c === '}') return false
    this.pos += 1
    return true
  }

  /**
   * What follows a `#`: an expression of code. A `#` that starts none is refused: Typst reports it,
   * and at the end of the text it takes the container's closer.
   */
  private embedded(): boolean {
    const { text } = this
    this.pos += 1
    const c = text[this.pos]
    if (c === undefined) return false
    if (/\p{N}/u.test(c)) {
      while (/[\p{L}\p{N}.%]/u.test(text[this.pos] ?? '')) this.pos += 1
    } else if (c === '(' || c === '{') {
      if (!this.code()) return false
    } else if (c === '[') {
      this.pos += 1
      if (!this.markup(true)) return false
    } else if (c === '"') return this.string()
    else if (IDENT_START.test(c)) {
      const word = this.ident()
      if (STATEMENT.has(word)) return this.statement()
    } else return false
    // Postfix: fields, arguments and trailing content blocks, with nothing between them.
    for (;;) {
      const next = text[this.pos]
      if (next === '.' && IDENT_START.test(text[this.pos + 1] ?? '')) {
        this.pos += 1
        this.ident()
      } else if (next === '(') {
        if (!this.code()) return false
      } else if (next === '[') {
        this.pos += 1
        if (!this.markup(true)) return false
      } else return true
    }
  }

  /** A statement after `#let`, `#if` …: code to the end of its line or a semicolon. */
  private statement(): boolean {
    const { text } = this
    while (this.pos < text.length) {
      const c = text[this.pos]!
      if (c === '\n' || c === ';') return true
      if (this.comment()) continue
      if (!this.codeToken(c)) return false
    }
    return true
  }

  /**
   * The name of a reference (`@kant`) or a label (`<kant>`). A reference leaves a full stop or a
   * colon at its end to the text; a label takes its `>`. An unclosed label is reported by Typst but
   * stays where it is.
   */
  private name(reference: boolean): void {
    const { text } = this
    this.pos += 1
    while (this.pos < text.length && LABEL_CHAR.test(text[this.pos]!)) this.pos += 1
    if (reference) while (/[.:]/.test(text[this.pos - 1]!)) this.pos -= 1
    else if (text[this.pos] === '>') this.pos += 1
  }

  private ident(): string {
    const start = this.pos
    this.pos += 1
    while (this.pos < this.text.length && IDENT_CHAR.test(this.text[this.pos]!)) this.pos += 1
    return this.text.slice(start, this.pos)
  }

  /** A comment at `pos`, read whole. True if there was one. */
  private inComment = false
  private comment(): boolean {
    const { text } = this
    if (this.at('//')) {
      const end = text.indexOf('\n', this.pos)
      // A line comment that runs to the end of the text would run over the container's closer.
      if (end < 0) {
        this.inComment = true
        this.pos = text.length
      } else this.pos = end
      return true
    }
    if (!this.at('/*')) return false
    let depth = 0
    while (this.pos < text.length) {
      if (this.at('/*')) {
        depth += 1
        this.pos += 2
      } else if (this.at('*/')) {
        depth -= 1
        this.pos += 2
        if (depth === 0) return true
      } else this.pos += 1
    }
    this.inComment = true
    return true
  }

  /** `\` and what it escapes; at the end of the text it would escape the container's closer. */
  private escape(): boolean {
    const { text } = this
    if (this.pos + 1 >= text.length) return false
    if (this.at('\\u{')) {
      const end = text.indexOf('}', this.pos)
      if (end < 0) return false
      this.pos = end + 1
    } else this.pos += 2
    return true
  }

  /** Raw text: closed by as many backticks in a row as opened it; two are empty raw text. */
  private raw(): boolean {
    const { text } = this
    let ticks = 0
    while (text[this.pos] === '`') {
      ticks += 1
      this.pos += 1
    }
    if (ticks === 2) return true
    let found = 0
    while (found < ticks) {
      const c = text[this.pos]
      if (c === undefined) return false
      found = c === '`' ? found + 1 : 0
      this.pos += 1
    }
    return true
  }

  /** A string in code or a formula, with its escapes. */
  private string(): boolean {
    const { text } = this
    for (this.pos += 1; this.pos < text.length; this.pos += 1) {
      if (text[this.pos] === '\\') this.pos += 1
      else if (text[this.pos] === '"') {
        this.pos += 1
        return true
      }
    }
    return false
  }

  /** An automatic link, read as Typst reads it: its brackets must pair up within it. */
  private link(): boolean {
    const { text } = this
    const brackets: string[] = []
    let end = this.pos
    while (end < text.length) {
      const c = text[end]!
      if (c === '[' || c === '(') brackets.push(c)
      else if (c === ']' || c === ')') {
        if (brackets.pop() !== (c === ']' ? '[' : '(')) break
      } else if (!LINK_CHAR.test(c)) break
      end += 1
    }
    while (end > this.pos && LINK_TAIL.test(text[end - 1]!)) end -= 1
    this.pos = end
    return brackets.length === 0
  }
}
