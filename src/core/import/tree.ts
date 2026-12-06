/**
 * Pandoc's document as its JSON format writes it (pandoc-types 1.23), as an import reads it: every
 * node a reader can make, not only those the export writes (`export/pandoc/ast.ts`). The tree comes
 * from another program that read a file of the writer's, so nothing in it is trusted: `readTree`
 * checks the outline, and the converter treats a node it does not know as something it reports.
 */

export type Attr = [id: string, classes: string[], attributes: [string, string][]]

export type Target = [url: string, title: string]

export interface Citation {
  citationId: string
  citationPrefix: Inline[]
  citationSuffix: Inline[]
  citationMode: { t: 'NormalCitation' | 'AuthorInText' | 'SuppressAuthor' }
  citationNoteNum: number
  citationHash: number
}

export type Inline =
  | { t: 'Str'; c: string }
  | {
      t: 'Emph' | 'Underline' | 'Strong' | 'Strikeout' | 'Superscript' | 'Subscript' | 'SmallCaps'
      c: Inline[]
    }
  | { t: 'Quoted'; c: [{ t: 'SingleQuote' | 'DoubleQuote' }, Inline[]] }
  | { t: 'Cite'; c: [Citation[], Inline[]] }
  | { t: 'Code'; c: [Attr, string] }
  | { t: 'Space' }
  | { t: 'SoftBreak' }
  | { t: 'LineBreak' }
  | { t: 'Math'; c: [{ t: 'InlineMath' | 'DisplayMath' }, string] }
  | { t: 'RawInline'; c: [format: string, text: string] }
  | { t: 'Link'; c: [Attr, Inline[], Target] }
  | { t: 'Image'; c: [Attr, Inline[], Target] }
  | { t: 'Note'; c: Block[] }
  | { t: 'Span'; c: [Attr, Inline[]] }

export type Alignment = { t: 'AlignLeft' | 'AlignRight' | 'AlignCenter' | 'AlignDefault' }

export type Caption = [short: Inline[] | null, long: Block[]]
export type ColSpec = [Alignment, unknown]
export type Cell = [Attr, Alignment, rowspan: number, colspan: number, Block[]]
export type Row = [Attr, Cell[]]
export type TableHead = [Attr, Row[]]
export type TableBody = [Attr, rowHeadColumns: number, head: Row[], body: Row[]]
export type TableFoot = [Attr, Row[]]

export type ListAttributes = [start: number, style: { t: string }, delimiter: { t: string }]

export type Block =
  | { t: 'Plain' | 'Para'; c: Inline[] }
  | { t: 'LineBlock'; c: Inline[][] }
  | { t: 'CodeBlock'; c: [Attr, string] }
  | { t: 'RawBlock'; c: [format: string, text: string] }
  | { t: 'BlockQuote'; c: Block[] }
  | { t: 'OrderedList'; c: [ListAttributes, Block[][]] }
  | { t: 'BulletList'; c: Block[][] }
  | { t: 'DefinitionList'; c: [term: Inline[], definitions: Block[][]][] }
  | { t: 'Header'; c: [level: number, Attr, Inline[]] }
  | { t: 'HorizontalRule' }
  | { t: 'Table'; c: [Attr, Caption, ColSpec[], TableHead, TableBody[], TableFoot] }
  | { t: 'Figure'; c: [Attr, Caption, Block[]] }
  | { t: 'Div'; c: [Attr, Block[]] }

export type MetaValue =
  | { t: 'MetaMap'; c: Record<string, MetaValue> }
  | { t: 'MetaList'; c: MetaValue[] }
  | { t: 'MetaBool'; c: boolean }
  | { t: 'MetaString'; c: string }
  | { t: 'MetaInlines'; c: Inline[] }
  | { t: 'MetaBlocks'; c: Block[] }

export interface Tree {
  meta: Record<string, MetaValue>
  blocks: Block[]
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The tree in Pandoc's JSON, or null when the text is not one Pandoc 3 writes (another major
 * version of the format, or no list of blocks). The nodes are not checked one by one here.
 */
export function readTree(json: string): Tree | null {
  let data: unknown
  try {
    data = JSON.parse(json)
  } catch {
    return null
  }
  if (!isObject(data)) return null
  const version = data['pandoc-api-version']
  if (!Array.isArray(version) || version[0] !== 1 || typeof version[1] !== 'number') return null
  if (version[1] < 22) return null
  if (!Array.isArray(data['blocks']) || !isObject(data['meta'])) return null
  return { meta: data['meta'] as Tree['meta'], blocks: data['blocks'] as Block[] }
}

/** The plain words of inlines (a heading's title, an image's description, a comment's words). */
export function plainOf(inlines: readonly Inline[]): string {
  let out = ''
  for (const inline of inlines) {
    switch (inline.t) {
      case 'Str':
        out += inline.c
        break
      case 'Space':
      case 'SoftBreak':
      case 'LineBreak':
        out += ' '
        break
      case 'Code':
      case 'Math':
        out += inline.c[1]
        break
      case 'Quoted':
        out += `"${plainOf(inline.c[1])}"`
        break
      case 'Link':
      case 'Image':
      case 'Span':
      case 'Cite':
        out += plainOf(inline.c[1])
        break
      case 'Note':
      case 'RawInline':
        break
      default:
        out += plainOf(inline.c)
    }
  }
  return out.replace(/\s+/g, ' ').trim()
}

/** The plain words of blocks, a space between them. */
export function plainOfBlocks(blocks: readonly Block[]): string {
  const parts: string[] = []
  for (const block of blocks) {
    switch (block.t) {
      case 'Plain':
      case 'Para':
        parts.push(plainOf(block.c))
        break
      case 'Header':
        parts.push(plainOf(block.c[2]))
        break
      case 'LineBlock':
        parts.push(block.c.map(plainOf).join(' '))
        break
      case 'BlockQuote':
        parts.push(plainOfBlocks(block.c))
        break
      case 'Div':
        parts.push(plainOfBlocks(block.c[1]))
        break
      case 'BulletList':
        parts.push(block.c.map(plainOfBlocks).join(' '))
        break
      case 'OrderedList':
        parts.push(block.c[1].map(plainOfBlocks).join(' '))
        break
      default:
        break
    }
  }
  return parts.filter((part) => part !== '').join(' ')
}

/** The text of a metadata value, as plain words. */
export function metaText(value: MetaValue | undefined): string {
  if (!value) return ''
  switch (value.t) {
    case 'MetaString':
      return value.c.trim()
    case 'MetaInlines':
      return plainOf(value.c)
    case 'MetaBlocks':
      return plainOfBlocks(value.c)
    case 'MetaList':
      return value.c.map(metaText).filter(Boolean).join(', ')
    case 'MetaBool':
      return ''
    case 'MetaMap':
      return ''
  }
}

/** The values of a metadata entry that may be one value or a list of them. */
export const metaList = (value: MetaValue | undefined): MetaValue[] =>
  value === undefined ? [] : value.t === 'MetaList' ? value.c : [value]
