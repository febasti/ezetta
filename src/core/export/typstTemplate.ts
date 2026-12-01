import { parse, stringify } from 'smol-toml'
import { isTable } from '../toml'

/**
 * A Typst template among the writer's templates: one that is not made for the app (from Typst
 * Universe, a university's, a journal's). Its folder in the app's data holds `typst-template.toml`
 * (what it is), `main.typ` (the template's own start, which the writer edits in the export dialog),
 * `main.starter.typ` (that start as the template came with it), and whatever else the template's
 * starter brings. The project reaches it as a plain Typst project (`typstProject.ts`).
 */

/** The file that makes a folder a Typst template. */
export const TYPST_TEMPLATE_FILE = 'typst-template.toml'
/** The main file as the writer has it, and as the template came with it. */
export const TYPST_MAIN_FILE = 'main.typ'
export const TYPST_STARTER_FILE = 'main.starter.typ'
/** The longest main file the app keeps. */
export const MAX_MAIN_LENGTH = 200_000

export interface TypstTemplateInfo {
  id: string
  name: string
  /** The package it was made from (`@preview/classicthesis:0.1.0`), or empty for none. */
  source: string
}

const ID = /^[a-z][a-z0-9-]{0,59}$/
const PACKAGE = /^@preview\/[a-z0-9][a-z0-9-]{0,63}(:\d{1,5}\.\d{1,5}\.\d{1,5})?$/

/** Reads `typst-template.toml`; null when it is not a Typst template's. */
export function parseTypstTemplate(text: string): TypstTemplateInfo | null {
  let doc: unknown
  try {
    doc = parse(text)
  } catch {
    return null
  }
  if (!isTable(doc)) return null
  const { id, name, source } = doc
  if (typeof id !== 'string' || !ID.test(id)) return null
  if (typeof name !== 'string' || name.trim() === '') return null
  return {
    id,
    name: name.trim().slice(0, 80),
    source: typeof source === 'string' && PACKAGE.test(source) ? source : '',
  }
}

export const typstTemplateToToml = (info: TypstTemplateInfo): string =>
  stringify({ id: info.id, name: info.name, ...(info.source ? { source: info.source } : {}) })

/**
 * The package a writer means, as the compiler names it: `classicthesis`, `classicthesis:0.1.0`,
 * `@preview/classicthesis` and the address of its page at Typst Universe all name
 * `@preview/classicthesis`. Null for anything that names no package.
 */
export function packageSpec(text: string): string | null {
  const page = /^https?:\/\/typst\.app\/universe\/package\/([^/?#\s]+)/.exec(text.trim())
  const given = (page ? page[1]! : text.trim()).toLowerCase()
  const spec = given.startsWith('@') ? given : `@preview/${given}`
  return PACKAGE.test(spec) ? spec : null
}

/** The name of a package without its place and its version: `classicthesis`. */
export const packageName = (spec: string): string =>
  spec.replace(/^@preview\//, '').replace(/:.*$/, '')

/**
 * The file a template's starter begins with, among the Typst files at the top of its folder:
 * `main.typ`, or the only one, or the first that applies a template (`show`); null for none.
 */
export function starterFile(
  files: readonly { name: string; text: string }[],
): { name: string; text: string } | null {
  const typst = files.filter((file) => file.name.toLowerCase().endsWith('.typ'))
  return (
    typst.find((file) => file.name === TYPST_MAIN_FILE) ??
    (typst.length === 1 ? typst[0]! : null) ??
    typst.find((file) => /^#show\s*:/m.test(file.text)) ??
    null
  )
}

/** What the main file takes from the project. */
const IMPORT = '#import "ezetta/project.typ": meta, body, defaults'
const DEFAULTS = '#show: defaults'
const BIBLIOGRAPHY = '#meta.bibliography'

/** Where the piece of code that opens at `from` (a bracket of any kind) closes: the place after its last bracket. */
function closeOf(text: string, from: number): number {
  const stack: string[] = []
  const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' }
  let i = from
  while (i < text.length) {
    const c = text[i]!
    const inContent = stack.at(-1) === ']'
    if (c === '\\') {
      i += 2
      continue
    }
    if (!inContent && c === '"') {
      // A string: to its closing mark, over escaped ones.
      i += 1
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1
      i += 1
      continue
    }
    if (!inContent && c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1
      continue
    }
    // In content only square brackets count: a bracket of another kind there is a letter of the text.
    if (c === '[' || (!inContent && (c === '(' || c === '{'))) stack.push(pairs[c]!)
    else if (c === stack.at(-1)) {
      stack.pop()
      if (stack.length === 0) return i + 1
    }
    i += 1
  }
  return text.length
}

/** The arguments of a call, whose parenthesis opens at `open`: each with its name (if it has one) and where its value stands. */
function argumentsOf(
  text: string,
  open: number,
): { name: string | null; from: number; to: number }[] {
  const end = closeOf(text, open) - 1
  const out: { name: string | null; from: number; to: number }[] = []
  let start = open + 1
  let i = start
  const push = (to: number): void => {
    const raw = text.slice(start, to)
    if (raw.trim() === '') return
    const named = /^(\s*(?:\/\/[^\n]*\n\s*)*)([a-z][a-z0-9-]*)\s*:\s*/i.exec(raw)
    const from = start + (named ? named[0].length : raw.length - raw.trimStart().length)
    out.push({ name: named ? named[2]! : null, from, to: start + raw.trimEnd().length })
  }
  while (i < end) {
    const c = text[i]!
    if (c === '(' || c === '[' || c === '{') {
      i = closeOf(text, i)
      continue
    }
    if (c === '"') {
      // A string outside any bracket: to its closing mark.
      i += 1
      while (i < end && text[i] !== '"') i += text[i] === '\\' ? 2 : 1
      i += 1
      continue
    }
    if (c === '/' && text[i + 1] === '/') {
      while (i < end && text[i] !== '\n') i += 1
      continue
    }
    if (c === ',') {
      push(i)
      start = i + 1
    }
    i += 1
  }
  push(end)
  return out
}

/** What an argument of a template gets from the project, by its name and the value the starter gives it. */
function valueFor(name: string, sample: string): string | null {
  if (name === 'title') return 'meta.title'
  if (name === 'subtitle') return 'meta.subtitle'
  if (name === 'abstract') return 'meta.parts.at("abstract", default: none)'
  if (name === 'lang' || name === 'language') return 'meta.lang'
  // The names in one line, where the template takes a text; a list of authors has many shapes.
  if (name === 'author' && /^["[]/.test(sample)) return 'meta.author'
  if (name === 'date' && /^datetime\b/.test(sample)) return 'meta.date'
  if (name === 'bibliography' && /^bibliography\s*\(/.test(sample)) return 'meta.bibliography'
  return null
}

/** The statements of a starter that begin a line with `#`, each with where it starts and ends. */
function statements(text: string): { from: number; to: number; code: string }[] {
  const out: { from: number; to: number; code: string }[] = []
  const line = /^#[a-z]/gm
  let match: RegExpExecArray | null
  let done = 0
  while ((match = line.exec(text)) !== null) {
    if (match.index < done) continue
    // To the end of its line, or of the brackets it opens on that line.
    let to = match.index
    while (to < text.length && text[to] !== '\n') {
      const c = text[to]!
      if (c === '(' || c === '[' || c === '{') to = closeOf(text, to)
      else if (c === '"') {
        to += 1
        while (to < text.length && text[to] !== '"' && text[to] !== '\n')
          to += text[to] === '\\' ? 2 : 1
        to += 1
      } else to += 1
    }
    out.push({ from: match.index, to, code: text.slice(match.index, to) })
    done = to
  }
  return out
}

/**
 * A main file for the project, proposed from the one a template comes with: its lines up to where
 * the template is applied, with the project's values where an argument's name says what it is
 * (`title`, `abstract`, `lang`, …); then the text; then what the starter does after its own text
 * (rules, the bibliography). Every other argument keeps the starter's example, for the writer to
 * change. A best guess: the starter is kept beside it.
 */
export function proposeMain(starter: string): string {
  const text = starter.replace(/\r\n?/g, '\n')
  const all = statements(text)
  const isShow = (code: string): boolean => /^#show\b/.test(code)
  const applies = (code: string): boolean => /^#show\s*:/.test(code)
  // The text of the starter begins at the first line of words that no statement holds.
  let firstText = text.length
  for (let at = 0; at < text.length;) {
    const end = text.indexOf('\n', at) === -1 ? text.length : text.indexOf('\n', at)
    const inside = all.find((s) => s.from <= at && at < s.to)
    if (inside) {
      at =
        Math.max(
          end,
          text.indexOf('\n', inside.to - 1) === -1
            ? text.length
            : text.indexOf('\n', inside.to - 1),
        ) + 1
      continue
    }
    const line = text.slice(at, end).trim()
    if (line !== '' && !line.startsWith('//')) {
      firstText = at
      break
    }
    at = end + 1
  }
  // The template is applied by the last `#show:` before that text. What else stands before the
  // text belongs to the start too: rules, and calls that make a cover or the contents. A call with
  // words of its own (a part's title, a sample chapter) is the starter's example, and is left out.
  const shows = all.filter((s) => applies(s.code))
  const applied = shows.filter((s) => s.from < firstText).at(-1) ?? shows[0]
  const isRule = (code: string): boolean => /^#(?:import|set|show|let)\b/.test(code)
  const stays = (code: string): boolean =>
    isRule(code) || (!/^#include\b/.test(code) && !/["[]/.test(code))
  const before = all.filter((s) => s.from < firstText)
  const openingEnd = Math.max(applied?.to ?? 0, before.filter((s) => stays(s.code)).at(-1)?.to ?? 0)

  // The values of the project, in the call that applies the template and in a language set before it.
  const edits: { from: number; to: number; insert: string }[] = []
  for (const s of before)
    if (s.to <= openingEnd && s !== applied && !stays(s.code))
      edits.push({ from: s.from, to: text[s.to] === '\n' ? s.to + 1 : s.to, insert: '' })
  if (applied) {
    const open = text.indexOf('(', applied.from)
    if (open !== -1 && open < applied.to)
      for (const arg of argumentsOf(text, open)) {
        if (arg.name === null) continue
        const value = valueFor(arg.name.toLowerCase(), text.slice(arg.from, arg.to))
        if (value !== null) edits.push({ from: arg.from, to: arg.to, insert: value })
      }
  }
  for (const s of all) {
    if (s.to > openingEnd) break
    const lang = /^#set\s+text\s*\(/.test(s.code)
      ? argumentsOf(text, text.indexOf('(', s.from)).find((arg) => arg.name === 'lang')
      : undefined
    if (lang) edits.push({ from: lang.from, to: lang.to, insert: 'meta.lang' })
  }
  // The app's own lines stand before the first rule, so that the template's rules come after them.
  const firstRule = all.find((s) => s.to <= openingEnd && /^#(?:show|set)\b/.test(s.code))
  const importAt = firstRule ? firstRule.from : openingEnd
  edits.push({
    from: importAt,
    to: importAt,
    insert: firstRule ? `${IMPORT}\n${DEFAULTS}\n\n` : `\n${IMPORT}\n${DEFAULTS}\n`,
  })
  edits.sort((a, b) => a.from - b.from || a.to - b.to)
  let opening = ''
  let at = 0
  for (const edit of edits) {
    if (edit.from < at) continue
    opening += text.slice(at, edit.from) + edit.insert
    at = edit.to
  }
  opening += text.slice(at, openingEnd)

  // After the starter's own text: its rules, and its bibliography, which is the project's here.
  const after = all
    .filter((s) => s.from >= openingEnd)
    .flatMap((s) =>
      isShow(s.code) ? [s.code] : /^#bibliography\s*\(/.test(s.code) ? [BIBLIOGRAPHY] : [],
    )
  const hasBibliography = opening.includes('meta.bibliography') || after.includes(BIBLIOGRAPHY)
  return [
    opening.trim(),
    '',
    '#body',
    ...(after.length > 0 ? ['', ...after] : []),
    ...(hasBibliography ? [] : ['', BIBLIOGRAPHY]),
    '',
  ].join('\n')
}

/** A main file for a template whose starter cannot be read: the project's text with the app's rules, and nothing of a template. */
export const PLAIN_MAIN = [IMPORT, DEFAULTS, '', '#body', '', BIBLIOGRAPHY, ''].join('\n')
