import { metaList, metaText, plainOf } from './tree'
import type { Block, Inline, MetaValue, Tree } from './tree'

/**
 * What a document says about itself (Pandoc's metadata): title, subtitle, authors, date and
 * abstract for the Titelei, and the literature files it names. LaTeX's `\title`, `\author`,
 * `\date`, `abstract` and `\addbibresource`, a Markdown file's front matter and Word's paragraph
 * styles Title, Subtitle, Author, Date and Abstract all end up here.
 */

export interface ImportAuthor {
  name: string
  affiliation: string
}

export interface DocumentMeta {
  title: string
  subtitle: string
  authors: ImportAuthor[]
  /** A day, `YYYY-MM-DD`, or empty when the document names none (the Titelei holds only days). */
  date: string
  abstract: Block[]
  /** The literature files the document names, as it writes them. */
  bibliography: string[]
  /** The document has works of its own (Markdown's `references`, Word's citation fields). */
  references: boolean
}

const MAX_AUTHORS = 30
const MAX_FIELD = 300

const field = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, MAX_FIELD)

/** Inlines cut at their first line break: LaTeX writes `\author{Name \\ Institut}`. */
function lines(inlines: readonly Inline[]): string[] {
  const out: Inline[][] = [[]]
  for (const inline of inlines)
    if (inline.t === 'LineBreak') out.push([])
    else out[out.length - 1]!.push(inline)
  return out.map(plainOf).filter((line) => line !== '')
}

function author(value: MetaValue): ImportAuthor | null {
  if (value.t === 'MetaMap') {
    const name = field(metaText(value.c['name']))
    const affiliation = field(
      metaList(value.c['affiliation'] ?? value.c['affiliations'])
        .map((entry) => (entry.t === 'MetaMap' ? metaText(entry.c['name']) : metaText(entry)))
        .filter(Boolean)
        .join(', '),
    )
    return name === '' ? null : { name, affiliation }
  }
  if (value.t === 'MetaInlines') {
    const [name = '', ...rest] = lines(value.c)
    return name === '' ? null : { name: field(name), affiliation: field(rest.join(', ')) }
  }
  const name = field(metaText(value))
  return name === '' ? null : { name, affiliation: '' }
}

/** A day the text starts with, as the Titelei writes it. */
function day(text: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text.trim())
  if (!match) return ''
  const [, year, month, date] = match
  const valid = Number(month) >= 1 && Number(month) <= 12 && Number(date) >= 1
  return valid && Number(date) <= 31 ? `${year}-${month}-${date}` : ''
}

function abstractOf(value: MetaValue | undefined): Block[] {
  if (!value) return []
  if (value.t === 'MetaBlocks') return value.c
  if (value.t === 'MetaInlines') return value.c.length > 0 ? [{ t: 'Para', c: value.c }] : []
  const text = metaText(value)
  return text === '' ? [] : [{ t: 'Para', c: [{ t: 'Str', c: text }] }]
}

export function documentMeta(tree: Tree): DocumentMeta {
  const { meta } = tree
  return {
    title: field(metaText(meta['title'])),
    subtitle: field(metaText(meta['subtitle'])),
    authors: metaList(meta['author'])
      .map(author)
      .filter((a): a is ImportAuthor => a !== null)
      .slice(0, MAX_AUTHORS),
    date: day(metaText(meta['date'])),
    abstract: abstractOf(meta['abstract']),
    bibliography: metaList(meta['bibliography'])
      .map(metaText)
      .filter((path) => path !== ''),
    references: metaList(meta['references']).length > 0,
  }
}
