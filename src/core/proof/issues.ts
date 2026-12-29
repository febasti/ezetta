import type { ProofUnit } from './extract'

/**
 * What the checker found, turned into issues in the source, and the rules that keep some
 * of them out: words of the dictionaries, rules and categories the writer turned off, and
 * occurrences the writer chose to ignore.
 */

export type ProofCategory = 'spelling' | 'grammar' | 'style' | 'typography'

/** One match of the checker, named as LanguageTool names it, as far as the app reads it. */
export interface CheckerMatch {
  offset: number
  length: number
  message: string
  shortMessage?: string
  replacements: { value: string }[]
  rule: {
    id: string
    description: string
    issueType?: string
    category: { id: string; name: string }
  }
}

/** How much text on each side of an issue its `context` holds, at most. */
export const CONTEXT_CHARS = 40

export interface ProofIssue {
  /** Where the issue is in the source. */
  from: number
  to: number
  message: string
  shortMessage: string
  replacements: string[]
  ruleId: string
  ruleDescription: string
  categoryId: string
  category: ProofCategory
  /** The text the issue covers, as it is in the source. */
  text: string
  /**
   * The words around it in its paragraph, for the list of issues, as they are read: without the
   * signs of the markup, a citation or a formula as what it stands for.
   */
  context: string
  /** Where the covered words start in `context`, and the words as they are read. */
  at: number
  words: string
  footnote: boolean
}

/**
 * The context of an issue split around the words it covers, for the list. The context is cut after
 * a fixed number of characters, which may be in the middle of a word: a cut end loses its partial
 * word and gets an ellipsis.
 */
export function contextParts(
  issue: Pick<ProofIssue, 'context' | 'at' | 'words'>,
): [string, string, string] {
  let before = issue.context.slice(0, issue.at)
  let after = issue.context.slice(issue.at + issue.words.length)
  if (before.length >= CONTEXT_CHARS) {
    const space = before.search(/\s/)
    before = space < 0 ? '… ' : `… ${before.slice(space).trimStart()}`
  }
  if (after.length >= CONTEXT_CHARS) {
    const space = after.search(/\s\S*$/)
    after = space < 0 ? ' …' : `${after.slice(0, space).trimEnd()} …`
  }
  return [before, issue.words, after]
}

const STYLE_TYPES = new Set(['style', 'register', 'locale-violation', 'hint'])
const TYPOGRAPHY_TYPES = new Set(['typographical', 'whitespace'])
/** Categories and rules that the checker gives no type, or another one than what they are about. */
const STYLE_CATEGORIES = new Set([
  'STYLE',
  'REDUNDANCY',
  'REDUNDANCIES',
  'COLLOQUIALISMS',
  'CAT_TOURS_CRITIQUES',
  // the Italian categories are only numbered: expressions, sentences, readability, numbers
  'CAT8',
  'CAT9',
  'CAT10',
  'CAT11',
])
/** "CAT6" is the Italian category of punctuation. */
const TYPOGRAPHY_CATEGORIES = new Set(['TYPOGRAPHY', 'CAT6'])
const TYPOGRAPHY_RULES = new Set(['FRENCH_WHITESPACE', 'FRENCH_WHITESPACE_STRICT'])

export function categoryOf(match: CheckerMatch): ProofCategory {
  const type = match.rule.issueType ?? ''
  if (type === 'misspelling' || match.rule.category.id === 'TYPOS') return 'spelling'
  if (
    TYPOGRAPHY_TYPES.has(type) ||
    TYPOGRAPHY_CATEGORIES.has(match.rule.category.id) ||
    TYPOGRAPHY_RULES.has(match.rule.id)
  )
    return 'typography'
  if (STYLE_TYPES.has(type) || STYLE_CATEGORIES.has(match.rule.category.id)) return 'style'
  return 'grammar'
}

const MAX_REPLACEMENTS = 8
/** Characters that would start markup if a suggestion put them into the text. */
const TYPST_SPECIAL = /[#*_$@\\`<>[\]]/

/** The runs of a unit that are markup, as offsets from the start of the unit. */
function markupRanges(unit: ProofUnit): [number, number][] {
  const out: [number, number][] = []
  let at = 0
  for (const part of unit.annotation) {
    const text = 'text' in part ? part.text : part.markup
    if ('markup' in part) out.push([at, at + text.length])
    at += text.length
  }
  return out
}

/**
 * A stretch of a unit as it is read: its text, what its citations and formulas stand for, and
 * nothing for the signs of its markup. The offsets are from the start of the unit.
 */
function asRead(unit: ProofUnit, from: number, to: number): string {
  let out = ''
  let at = 0
  for (const part of unit.annotation) {
    const length = 'text' in part ? part.text.length : part.markup.length
    const [a, b] = [Math.max(from, at), Math.min(to, at + length)]
    if (a < b) out += 'text' in part ? part.text.slice(a - at, b - at) : (part.interpretAs ?? '')
    at += length
  }
  return out.replace(/\s+/g, ' ')
}

/**
 * What the checker says about the start and the end of a sentence. A cell of a table is often a
 * word or two and no sentence, so these do not count there.
 */
const SENTENCE_RULES: ReadonlySet<string> = new Set([
  'UPPERCASE_SENTENCE_START',
  'PUNCTUATION_PARAGRAPH_END',
  'PUNCTUATION_PARAGRAPH_END2',
])

/**
 * "Grammatica - Articoli" is "Articoli": what the Italian categories are a part of is said already.
 * Some of the Dutch ones are sentences, and one names the book it is taken from.
 */
function categoryTitle(name: string): string {
  const title = name
    .replace(/^(?:(?:Grammatica|Stile|Ulteriori errori comuni) - |Uit: .* : )/, '')
    .replace(/\.$/, '')
  return title.charAt(0).toUpperCase() + title.slice(1)
}

/** The issues of one unit, with positions in the source. */
export function issuesOf(
  unit: ProofUnit,
  matches: readonly CheckerMatch[],
  doc: string,
): ProofIssue[] {
  const markup = markupRanges(unit)
  const isApostrophe = (at: number): boolean => unit.apostrophes.includes(unit.from + at)
  const out: ProofIssue[] = []
  for (const match of matches) {
    if (unit.fragment && SENTENCE_RULES.has(match.rule.id)) continue
    const start = match.offset
    const end = match.offset + match.length
    if (match.length <= 0 || end > unit.to - unit.from) continue
    // A match that lies wholly in a stand-in (a citation, a formula) is about the stand-in.
    if (markup.some(([a, b]) => a <= start && end <= b)) continue
    const from = unit.from + start
    const to = unit.from + end
    const words = asRead(unit, start, end)
    const before = asRead(unit, 0, start).trimStart().slice(-CONTEXT_CHARS)
    const after = asRead(unit, end, unit.to - unit.from)
      .trimEnd()
      .slice(0, CONTEXT_CHARS)
    out.push({
      from,
      to,
      message: match.message,
      shortMessage: match.shortMessage || categoryTitle(match.rule.category.name),
      // A suggestion would replace the markup the issue covers (not an apostrophe, which is a part
      // of the word), or add markup of its own.
      replacements: markup.some(([a, b]) => a < end && start < b && !isApostrophe(a))
        ? []
        : match.replacements
            .map((r) => r.value)
            .filter((value) => !TYPST_SPECIAL.test(value))
            .slice(0, MAX_REPLACEMENTS),
      ruleId: match.rule.id,
      ruleDescription: match.rule.description,
      categoryId: match.rule.category.id,
      category: categoryOf(match),
      text: doc.slice(from, to),
      context: before + words + after,
      at: before.length,
      words,
      footnote: unit.footnote,
    })
  }
  return out
}

export interface IssueFilter {
  /** Words of the personal and the project dictionary. */
  words: ReadonlySet<string>
  disabledRules: ReadonlySet<string>
  disabledCategories: ReadonlySet<ProofCategory>
  /** Occurrences ignored for this session, by `ignoreKey`. */
  ignored: ReadonlySet<string>
}

/** What identifies an occurrence that was ignored: the rule, the words, and what is around them. */
export const ignoreKey = (issue: Pick<ProofIssue, 'ruleId' | 'text' | 'context'>): string =>
  `${issue.ruleId}\u0000${issue.text}\u0000${issue.context}`

export function keepIssue(issue: ProofIssue, filter: IssueFilter): boolean {
  if (filter.disabledRules.has(issue.ruleId)) return false
  if (filter.disabledCategories.has(issue.category)) return false
  if (filter.ignored.has(ignoreKey(issue))) return false
  if (issue.category === 'spelling') {
    const word = issue.text.trim()
    if (filter.words.has(word) || filter.words.has(word.toLowerCase())) return false
  }
  return true
}

// --- dictionaries ---------------------------------------------------------------------------------

/** The words of a dictionary file: one per line, blank lines and `#` comments left out. */
export function parseDictionary(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
}

/** The dictionary file with a word added (sorted lines stay as they are), or null if it is there already. */
export function withWord(text: string, word: string): string | null {
  const clean = word.trim()
  if (clean === '' || /[\r\n]/.test(clean) || clean.startsWith('#')) return null
  if (parseDictionary(text).includes(clean)) return null
  const body = text === '' || text.endsWith('\n') ? text : `${text}\n`
  return `${body}${clean}\n`
}

// --- language -------------------------------------------------------------------------------------

export const LANGUAGE_VARIANTS = [
  'de-DE',
  'de-AT',
  'de-CH',
  'en-GB',
  'en-US',
  'en-AU',
  'en-CA',
  'fr',
  'es',
  'it',
  'nl-NL',
  'nl-BE',
  'pl',
] as const

/** The usual variant of a language that has several, or the only one. */
const USUAL_VARIANTS = new Map([
  ['de', 'de-DE'],
  ['en', 'en-GB'],
  ['nl', 'nl-NL'],
  ...['fr', 'es', 'it', 'pl'].map((code) => [code, code] as const),
])

/**
 * The checker's language: the proofing setting, or the project language. A variant the checker does
 * not know ("en-NZ", "nl", "es-MX") gets the usual one, and is so checked all the same.
 */
export function checkerLanguage(projectLanguage: string, override?: string): string {
  const [language, region] = (
    override && /^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(override) ? override : projectLanguage
  )
    .toLowerCase()
    .split('-')
  const code = region ? `${language}-${region.toUpperCase()}` : language!
  return isCheckedLanguage(code) ? code : (USUAL_VARIANTS.get(language!) ?? code)
}

/** Whether the checker knows a language (as `checkerLanguage` names it). */
export const isCheckedLanguage = (code: string): boolean =>
  (LANGUAGE_VARIANTS as readonly string[]).includes(code)

/** The languages a text can be checked in: those of the project's own language first. */
export function languageChoices(projectLanguage: string): string[] {
  const family = projectLanguage.toLowerCase().split('-')[0]
  const own = LANGUAGE_VARIANTS.filter((code) => code.split('-')[0] === family)
  return [...own, ...LANGUAGE_VARIANTS.filter((code) => !own.includes(code))]
}
