import { withTitlePlace } from '../export/template'
import { parse, stringify } from 'smol-toml'
import { put } from '../own'
import { isTable } from '../toml'
import type { TomlTable } from '../toml'
import { checkBinding, MARKS_CHOICES } from '../export/profile'
import type { ExportProfile, MarksChoice } from '../export/profile'
import { currentTemplateId } from '../export/legacy'
import { checkPageSize, PAPERS } from '../export/paper'
import type { FootnoteRestart } from '../typst/footnotes'
import { QUOTE_STYLES } from '../typst/quoteStyle'
import type { QuoteStyle } from '../typst/quoteStyle'

export type Status = 'draft' | 'revised' | 'final'
export const STATUSES: readonly Status[] = ['draft', 'revised', 'final']

/** What an icon id may look like. Which ids exist is up to the app, so one from a newer version survives. */
export const ICON_ID = /^[a-z0-9-]{1,32}$/
/** What a colour id may look like (a name like `blue`); an unknown one survives like an icon id. */
export const COLOR_ID = /^[a-z]{1,16}$/

export interface ItemSettings {
  status?: Status
  goal?: number
  /** `false` excludes the item (and everything inside it) from the export. Default: true. */
  export?: boolean
  /** Folder icon in the sidebar (an id like `book`). Default: the plain folder. */
  icon?: string
  /** Colour of the folder icon (a name like `blue`). Default: the plain grey. */
  color?: string
  /**
   * What the row that stands for all sheets says in place of the app's own name. Only the item of
   * `content/` itself (the empty key) has one: every other folder is called what it is on disk.
   */
  label?: string
  /** Keys this version does not know. They are written back unchanged. */
  extra?: TomlTable
}

/** How long the label of all sheets can be. */
export const LABEL_LENGTH = 100

/** One author of the title page. */
export interface Author {
  name: string
  affiliation: string
  /** Keys this version does not know (a later one may add some). They are written back unchanged. */
  extra?: TomlTable
}

/** The standard fields of the title page (`[titelei]`); the title itself is `project.title`. */
export interface TiteleiFields {
  subtitle: string
  authors: Author[]
  /** Empty: the day of the export. Otherwise a fixed day, `YYYY-MM-DD`. */
  date: string
  version: string
  /**
   * Lines printed above the title (an institution, a series) and at the foot of the title page
   * (the kind of work, a supervisor, a place): a few lines of plain text each, a line break
   * between two lines.
   */
  head: string
  foot: string
  /** A picture for the title page (a seal, a logo): a file of the project, `assets/…`; empty for none. */
  image: string
}

/** How many lines the text above the title and the text at the foot can have, and how long a line is. */
export const TITELEI_LINES = 8
export const TITELEI_LINE_LENGTH = 300

/**
 * A text of a few lines as the title page takes it: each line trimmed, empty lines at its ends
 * dropped, no control characters. Null for a text with too many lines or too long a line.
 */
export function titeleiLines(value: string): string | null {
  const lines = value.split(/\r\n|\r|\n/).map((line) => line.trim())
  while (lines.length > 0 && lines[0] === '') lines.shift()
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  if (lines.length > TITELEI_LINES) return null
  if (lines.some((line) => line.length > TITELEI_LINE_LENGTH)) return null
  if (lines.some((line) => [...line].some((c) => c.charCodeAt(0) < 32))) return null
  return lines.join('\n')
}

/** A picture of the project for the title page: a path under `assets/` that names an image, or null. */
export function titeleiImage(value: string): string | null {
  const path = value.trim()
  if (path === '') return ''
  if (path.length > 300 || [...path].some((c) => c.charCodeAt(0) < 32)) return null
  const parts = path.split('/')
  if (parts[0] !== 'assets' || parts.length < 2) return null
  if (parts.some((part) => part === '' || part === '.' || part === '..' || part.includes('\\')))
    return null
  return /\.(png|jpe?g|gif|svg|webp)$/i.test(path) ? path : null
}

export const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export interface Manifest {
  project: {
    version: 1
    title: string
    language: string
    /**
     * The literature files, in the order they are read: each relative to the project, or absolute
     * for a file outside it. A key that two of them have is the work of the first. May be empty.
     */
    bibliography: string[]
    citationStyle: string
  }
  /**
   * The list each literature file's works go into (`bib/lists.ts`), by the file's path as
   * `bibliography` has it: `sources`, `unprinted` or `printed`. A file that is not here is
   * literature. A value this version does not know is kept as it is and read as literature.
   */
  bibliographyLists: Record<string, string>
  goals: { words?: number }
  /** The title page fields: subtitle, authors, date, version. */
  titelei: TiteleiFields
  /** Numbering of footnotes: continuous, or restarting at each level-1 heading. */
  footnotes: { restart: FootnoteRestart }
  /** Quotation marks around block quotes, and the kind of marks (by default those of the project language). */
  quotes: { blockMarks: boolean; style: QuoteStyle }
  /** Versions of the project, taken automatically. On unless the writer turned them off. */
  history: { enabled: boolean }
  /**
   * Spelling and grammar: the checker's language with its variant (for example `de-AT`;
   * the project language decides when it is missing), the level, the rules and categories turned
   * off, and the project dictionary.
   */
  proofing: {
    language?: string
    level: string
    disabledRules: string[]
    disabledCategories: string[]
    dictionary: string
  }
  /** Export profiles, as written in `[[export]]`. */
  exports: ExportProfile[]
  /** Order of the items in each folder, keyed by folder path inside content/ ("" is the root). */
  order: Record<string, string[]>
  /** Settings per item, keyed by path inside content/. Only items that differ from the defaults. */
  items: Record<string, ItemSettings>
  /** Unknown top-level tables and unknown keys inside known sections (export profiles and so on). */
  extras: {
    project: TomlTable
    goals: TomlTable
    titelei: TomlTable
    proofing: TomlTable
    footnotes: TomlTable
    quotes: TomlTable
    history: TomlTable
    /** What `[bibliography_lists]` holds that is no text: kept, and written back. */
    bibliographyLists: TomlTable
    /**
     * What this version does not know of each export profile, by its place in `exports`: unknown
     * keys, and under `options` the values that are neither text nor a switch.
     */
    exports: TomlTable[]
    rest: TomlTable
  }
}

export type ManifestError =
  { code: 'invalid_toml'; message: string } | { code: 'unsupported_version'; version: unknown }

export interface ParsedManifest {
  manifest: Manifest
  /**
   * The keys of the file whose value this version does not understand and does not use, such as
   * `footnotes.restart` or `items."a.typ".status`. The file itself is never modified by parsing.
   */
  warnings: string[]
}

/** The literature file of a new project: CSL data, the app's own model of a work. */
export const DEFAULT_BIBLIOGRAPHY = 'library.json'
/**
 * What a project file without the entry means: the file every project had before the entry was
 * always written. A project that relies on it keeps its works.
 */
export const LEGACY_BIBLIOGRAPHY = 'library.bib'
export const DEFAULT_DICTIONARY = 'dictionary.txt'

export function defaultManifest(title: string, language = 'de'): Manifest {
  return {
    project: {
      version: 1,
      title,
      language,
      bibliography: [DEFAULT_BIBLIOGRAPHY],
      citationStyle: 'apa-7',
    },
    bibliographyLists: {},
    goals: {},
    titelei: { subtitle: '', authors: [], date: '', version: '', head: '', foot: '', image: '' },
    footnotes: { restart: 'continuous' },
    quotes: { blockMarks: false, style: 'auto' },
    history: { enabled: true },
    proofing: {
      level: 'default',
      disabledRules: [],
      disabledCategories: [],
      dictionary: DEFAULT_DICTIONARY,
    },
    exports: [],
    order: {},
    items: {},
    extras: {
      project: {},
      goals: {},
      titelei: {},
      proofing: {},
      footnotes: {},
      quotes: {},
      history: {},
      bibliographyLists: {},
      exports: [],
      rest: {},
    },
  }
}

function takeKnown(table: TomlTable, known: readonly string[]): TomlTable {
  return Object.fromEntries(Object.entries(table).filter(([key]) => !known.includes(key)))
}

/**
 * The value of `key` when the file has one this version cannot read (a choice a later version of
 * the app offers): kept with what is not known of the table, so that it is written back.
 */
function unread(table: TomlTable, key: string, readable: (value: unknown) => boolean): TomlTable {
  const value = table[key]
  return value === undefined || readable(value) ? {} : Object.fromEntries([[key, value]])
}

/**
 * A table as it is written: what this version sets, and what it kept of the file (`kept`: names
 * it does not know, and values it could not read). A value it could not read gives way only when
 * the writer chose another than the one it was read as (`readAs`).
 */
function tableOf(set: TomlTable, kept: TomlTable, readAs: TomlTable = {}): TomlTable {
  const out: TomlTable = { ...set }
  for (const [key, value] of Object.entries(kept))
    if (!Object.hasOwn(set, key) || (Object.hasOwn(readAs, key) && set[key] === readAs[key]))
      out[key] = value
  return out
}

/**
 * The literature files as the project file names them: one path (as every project had it), or a
 * list of paths. Without the entry it is the project's own `library.bib`, as it was before a project
 * file always had the entry; an empty list is none.
 */
function readBibliography(value: unknown, fallback: string[]): string[] {
  if (typeof value === 'string') return value === '' ? [] : [value]
  if (!Array.isArray(value)) return fallback
  const paths = value.filter((path): path is string => typeof path === 'string' && path !== '')
  return [...new Set(paths)]
}

const str = (value: unknown, fallback: string): string =>
  typeof value === 'string' && value !== '' ? value : fallback

const isStatus = (value: unknown): value is Status => STATUSES.includes(value as Status)

export function parseManifest(
  text: string,
): { ok: true; value: ParsedManifest } | { ok: false; error: ManifestError } {
  let doc: TomlTable
  try {
    doc = parse(text)
  } catch (cause) {
    return {
      ok: false,
      error: {
        code: 'invalid_toml',
        message: cause instanceof Error ? cause.message : String(cause),
      },
    }
  }
  const warnings: string[] = []
  const project = isTable(doc['project']) ? doc['project'] : {}
  if (project['version'] !== undefined && project['version'] !== 1) {
    return { ok: false, error: { code: 'unsupported_version', version: project['version'] } }
  }
  const goals = isTable(doc['goals']) ? doc['goals'] : {}
  const titelei = isTable(doc['titelei']) ? doc['titelei'] : {}
  const proofing = isTable(doc['proofing']) ? doc['proofing'] : {}
  const footnotes = isTable(doc['footnotes']) ? doc['footnotes'] : {}
  const quotes = isTable(doc['quotes']) ? doc['quotes'] : {}
  const history = isTable(doc['history']) ? doc['history'] : {}
  const base = defaultManifest(str(project['title'], 'Untitled'), str(project['language'], 'de'))
  const profiles = readProfiles(doc['export'], base.project.citationStyle)

  const manifest: Manifest = {
    project: {
      version: 1,
      title: base.project.title,
      language: base.project.language,
      bibliography: readBibliography(project['bibliography'], [LEGACY_BIBLIOGRAPHY]),
      citationStyle: str(project['citation_style'], base.project.citationStyle),
    },
    bibliographyLists: {},
    goals: {},
    titelei: readTitelei(titelei, warnings),
    footnotes: { restart: footnotes['restart'] === 'chapter' ? 'chapter' : 'continuous' },
    quotes: {
      blockMarks: quotes['block_marks'] === true,
      style: QUOTE_STYLES.find((style) => style === quotes['style']) ?? 'auto',
    },
    history: { enabled: history['enabled'] !== false },
    proofing: {
      level: proofing['level'] === 'picky' ? 'picky' : 'default',
      disabledRules: Array.isArray(proofing['disabled_rules'])
        ? proofing['disabled_rules'].filter((r): r is string => typeof r === 'string')
        : [],
      disabledCategories: Array.isArray(proofing['disabled_categories'])
        ? proofing['disabled_categories'].filter((r): r is string => typeof r === 'string')
        : [],
      dictionary: str(proofing['dictionary'], DEFAULT_DICTIONARY),
    },
    exports: profiles.map((read) => read.profile),
    order: {},
    items: {},
    extras: {
      project: takeKnown(project, [
        'version',
        'title',
        'language',
        'bibliography',
        'citation_style',
      ]),
      goals: takeKnown(goals, ['words']),
      titelei: takeKnown(titelei, [
        'subtitle',
        'authors',
        'date',
        'version',
        'head',
        'foot',
        'image',
      ]),
      proofing: {
        ...takeKnown(proofing, [
          'language',
          'level',
          'disabled_rules',
          'disabled_categories',
          'dictionary',
        ]),
        ...unread(proofing, 'level', (value) => value === 'picky' || value === 'default'),
      },
      footnotes: {
        ...takeKnown(footnotes, ['restart']),
        ...unread(footnotes, 'restart', (value) => value === 'chapter' || value === 'continuous'),
      },
      quotes: {
        ...takeKnown(quotes, ['block_marks', 'style']),
        ...unread(quotes, 'style', (value) => QUOTE_STYLES.some((style) => style === value)),
      },
      history: takeKnown(history, ['enabled']),
      bibliographyLists: {},
      exports: profiles.map((read) => read.extra),
      rest: takeKnown(doc, [
        'project',
        'goals',
        'titelei',
        'proofing',
        'footnotes',
        'quotes',
        'history',
        'bibliography_lists',
        'export',
        'order',
        'items',
      ]),
    },
  }
  if (!isTable(doc['titelei'])) adoptLegacyFields(manifest)
  if (typeof goals['words'] === 'number' && goals['words'] > 0)
    manifest.goals.words = Math.floor(goals['words'])
  if (typeof proofing['language'] === 'string') manifest.proofing.language = proofing['language']
  if (
    footnotes['restart'] !== undefined &&
    footnotes['restart'] !== 'chapter' &&
    footnotes['restart'] !== 'continuous'
  ) {
    warnings.push('footnotes.restart')
  }
  if (quotes['block_marks'] !== undefined && typeof quotes['block_marks'] !== 'boolean') {
    warnings.push('quotes.block_marks')
  }
  if (quotes['style'] !== undefined && !QUOTE_STYLES.some((style) => style === quotes['style'])) {
    warnings.push('quotes.style')
  }
  if (history['enabled'] !== undefined && typeof history['enabled'] !== 'boolean') {
    warnings.push('history.enabled')
  }

  if (isTable(doc['bibliography_lists'])) {
    for (const [path, list] of Object.entries(doc['bibliography_lists'])) {
      if (typeof list === 'string' && list !== '') put(manifest.bibliographyLists, path, list)
      else {
        warnings.push(`bibliography_lists."${path}"`)
        put(manifest.extras.bibliographyLists, path, list)
      }
    }
  }
  if (isTable(doc['order'])) {
    for (const [folder, list] of Object.entries(doc['order'])) {
      if (Array.isArray(list))
        put(manifest.order, folder, [
          ...new Set(list.filter((e): e is string => typeof e === 'string')),
        ])
      else warnings.push(`order."${folder}"`)
    }
  }
  if (isTable(doc['items'])) {
    for (const [path, raw] of Object.entries(doc['items'])) {
      if (!isTable(raw)) {
        warnings.push(`items."${path}"`)
        continue
      }
      const item: ItemSettings = {}
      // A status this version does not know (a later one may have more) is not used here, and
      // stays in the file until the writer gives the item another.
      const laterStatus = typeof raw['status'] === 'string' && !isStatus(raw['status'])
      if (isStatus(raw['status'])) item.status = raw['status']
      else if (raw['status'] !== undefined) warnings.push(`items."${path}".status`)
      if (typeof raw['goal'] === 'number' && raw['goal'] > 0) item.goal = Math.floor(raw['goal'])
      if (typeof raw['export'] === 'boolean') item.export = raw['export']
      if (typeof raw['icon'] === 'string' && ICON_ID.test(raw['icon'])) item.icon = raw['icon']
      else if (raw['icon'] !== undefined) warnings.push(`items."${path}".icon`)
      if (typeof raw['color'] === 'string' && COLOR_ID.test(raw['color'])) item.color = raw['color']
      else if (raw['color'] !== undefined) warnings.push(`items."${path}".color`)
      if (path === '' && typeof raw['label'] === 'string' && raw['label'].trim() !== '')
        item.label = raw['label'].trim().slice(0, LABEL_LENGTH)
      const extra = takeKnown(raw, [
        ...(laterStatus ? [] : ['status']),
        'goal',
        'export',
        'icon',
        'color',
        ...(path === '' ? ['label'] : []),
      ])
      if (Object.keys(extra).length > 0) item.extra = extra
      put(manifest.items, path, item)
    }
  }
  return { ok: true, value: { manifest, warnings } }
}

const sortedEntries = <T>(record: Record<string, T>): [string, T][] =>
  Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))

/** Deterministic output: fixed section order, fixed key order, sorted folder and item keys, so
 * merges in git stay clean. Unknown content is preserved. Comments in the file are not. */
export function serializeManifest(manifest: Manifest): string {
  const { project, goals, proofing, extras } = manifest
  const footnotesTable = tableOf(
    manifest.footnotes.restart === 'chapter' ? { restart: 'chapter' } : {},
    extras.footnotes,
  )
  const quotesTable = tableOf(
    {
      ...(manifest.quotes.blockMarks ? { block_marks: true } : {}),
      ...(manifest.quotes.style !== 'auto' ? { style: manifest.quotes.style } : {}),
    },
    extras.quotes,
  )
  const historyTable: TomlTable = {
    ...(manifest.history.enabled ? {} : { enabled: false }),
    ...extras.history,
  }
  const doc: TomlTable = {
    project: {
      version: project.version,
      title: project.title,
      language: project.language,
      // One file is written as it always was, so a project with one reads the same in an older app.
      bibliography:
        project.bibliography.length === 1 ? project.bibliography[0]! : project.bibliography,
      citation_style: project.citationStyle,
      ...extras.project,
    },
  }
  // Only the lists of the files the project has: a file taken out of the list takes its line along.
  const lists = sortedEntries({
    ...manifest.bibliographyLists,
    ...extras.bibliographyLists,
  }).filter(([path]) => project.bibliography.includes(path))
  if (lists.length > 0) doc['bibliography_lists'] = Object.fromEntries(lists)
  const goalsTable: TomlTable = {
    ...(goals.words !== undefined ? { words: goals.words } : {}),
    ...extras.goals,
  }
  if (Object.keys(goalsTable).length > 0) doc['goals'] = goalsTable
  const titeleiTable = titeleiToml(manifest.titelei, extras.titelei)
  if (Object.keys(titeleiTable).length > 0) doc['titelei'] = titeleiTable
  doc['proofing'] = tableOf(
    {
      ...(proofing.language !== undefined ? { language: proofing.language } : {}),
      level: proofing.level,
      disabled_rules: proofing.disabledRules,
      ...(proofing.disabledCategories.length > 0
        ? { disabled_categories: proofing.disabledCategories }
        : {}),
      dictionary: proofing.dictionary,
    },
    extras.proofing,
    { level: 'default' },
  )
  if (Object.keys(footnotesTable).length > 0) doc['footnotes'] = footnotesTable
  if (Object.keys(quotesTable).length > 0) doc['quotes'] = quotesTable
  if (Object.keys(historyTable).length > 0) doc['history'] = historyTable
  doc['order'] = Object.fromEntries(sortedEntries(manifest.order))
  const items = sortedEntries(manifest.items).filter(
    ([, item]) => Object.keys(itemTable(item)).length > 0,
  )
  if (items.length > 0)
    doc['items'] = Object.fromEntries(items.map(([path, item]) => [path, itemTable(item)]))
  if (manifest.exports.length > 0)
    doc['export'] = manifest.exports.map((profile, i) =>
      profileTable(profile, extras.exports[i] ?? {}),
    )
  Object.assign(doc, extras.rest)
  return `${stringify(doc)}\n`
}

/** `[titelei]`: wrong types are ignored with a warning; an author without a name stays (the row may be new). */
function readTitelei(table: TomlTable, warnings: string[]): TiteleiFields {
  const text = (key: string): string => {
    const value = table[key]
    if (value === undefined) return ''
    if (typeof value !== 'string') {
      warnings.push(`titelei.${key}`)
      return ''
    }
    return value.replace(/[\r\n]+/g, ' ').trim()
  }
  const authors: Author[] = []
  if (Array.isArray(table['authors']))
    for (const raw of table['authors']) {
      if (!isTable(raw)) continue
      const extra = takeKnown(raw, ['name', 'affiliation'])
      authors.push({
        name: typeof raw['name'] === 'string' ? raw['name'].replace(/[\r\n]+/g, ' ').trim() : '',
        affiliation:
          typeof raw['affiliation'] === 'string'
            ? raw['affiliation'].replace(/[\r\n]+/g, ' ').trim()
            : '',
        ...(Object.keys(extra).length > 0 ? { extra } : {}),
      })
    }
  else if (table['authors'] !== undefined) warnings.push('titelei.authors')
  const date = text('date')
  if (date !== '' && !DATE_PATTERN.test(date)) warnings.push('titelei.date')
  // A text of a few lines, and the picture: what is not one is left out with a warning.
  const lines = (key: string): string => {
    const value = table[key]
    if (value === undefined) return ''
    const read = typeof value === 'string' ? titeleiLines(value) : null
    if (read === null) warnings.push(`titelei.${key}`)
    return read ?? ''
  }
  const image = typeof table['image'] === 'string' ? titeleiImage(table['image']) : null
  if (table['image'] !== undefined && image === null) warnings.push('titelei.image')
  return {
    subtitle: text('subtitle'),
    authors,
    date: DATE_PATTERN.test(date) ? date : '',
    version: text('version'),
    head: lines('head'),
    foot: lines('foot'),
    image: image ?? '',
  }
}

/**
 * A project from before the Titelei had author and subtitle as options of an export profile. The
 * first profile that has them gives them to the project's fields, once, so they show on the page.
 * The profile's options stay as they are.
 */
function adoptLegacyFields(manifest: Manifest): void {
  for (const profile of manifest.exports) {
    const author = profile.options['author']
    const subtitle = profile.options['subtitle']
    if (typeof author === 'string' && author.trim() !== '' && manifest.titelei.authors.length === 0)
      manifest.titelei.authors = [{ name: author.trim(), affiliation: '' }]
    if (typeof subtitle === 'string' && subtitle.trim() !== '' && manifest.titelei.subtitle === '')
      manifest.titelei.subtitle = subtitle.trim()
    delete profile.options['author']
    delete profile.options['subtitle']
  }
}

function titeleiToml(fields: TiteleiFields, extras: TomlTable): TomlTable {
  return {
    ...(fields.subtitle !== '' ? { subtitle: fields.subtitle } : {}),
    ...(fields.date !== '' ? { date: fields.date } : {}),
    ...(fields.version !== '' ? { version: fields.version } : {}),
    ...(fields.head !== '' ? { head: fields.head } : {}),
    ...(fields.foot !== '' ? { foot: fields.foot } : {}),
    ...(fields.image !== '' ? { image: fields.image } : {}),
    ...(fields.authors.length > 0
      ? {
          authors: fields.authors.map((a) => ({
            name: a.name,
            affiliation: a.affiliation,
            ...a.extra,
          })),
        }
      : {}),
    ...extras,
  }
}

const PROFILE_KEYS = [
  'name',
  'template',
  'citation_style',
  'marks',
  'comments',
  'hyphenate',
  'binding',
  'paper',
  'orientation',
  'page_width',
  'page_height',
  'facing',
  'options',
]

/**
 * `[[export]]`: a profile each, with what this version does not know of it (`extra`: unknown keys,
 * and under `options` the values that are neither text nor a switch), which is written back as it
 * was. An entry that is not a table is ignored.
 */
function readProfiles(
  value: unknown,
  citationStyle: string,
): { profile: ExportProfile; extra: TomlTable }[] {
  if (!Array.isArray(value)) return []
  const out: { profile: ExportProfile; extra: TomlTable }[] = []
  for (const raw of value) {
    if (!isTable(raw)) continue
    const options: ExportProfile['options'] = {}
    const otherOptions: TomlTable = {}
    if (isTable(raw['options']))
      for (const [key, v] of Object.entries(raw['options'])) {
        if (typeof v === 'string' || typeof v === 'boolean') options[key] = v
        else otherOptions[key] = v
      }
    // The switch "Titelseite" (and, for a short while, "Titel über dem Text") became one choice of
    // where the title stands.
    if ('title_page' in options || 'title_head' in options) {
      const placed = withTitlePlace(options)
      for (const key of Object.keys(options)) delete options[key]
      Object.assign(options, placed)
    }
    // The templates' option "Zeilenabstand: Normal / Weit" became the option "Zeilenabstand", a
    // factor of single spacing: "Weit" was one and a half, "Normal" the template's.
    const oldSpacing = options['line_spacing']
    delete options['line_spacing']
    if (oldSpacing === 'wide' && options['line_height'] === undefined)
      options['line_height'] = '1.5'
    out.push({
      profile: {
        name: str(raw['name'], 'Export'),
        template: currentTemplateId(str(raw['template'], 'monographie')),
        citationStyle: str(raw['citation_style'], citationStyle),
        marks: isMarksChoice(raw['marks']) ? raw['marks'] : 'hide',
        comments: raw['comments'] === 'footnote' ? 'footnote' : 'remove',
        ...(typeof raw['hyphenate'] === 'boolean' ? { hyphenate: raw['hyphenate'] } : {}),
        ...bindingOf(raw['binding']),
        ...pageOf(raw),
        options,
      },
      extra: {
        ...takeKnown(raw, PROFILE_KEYS),
        ...unread(raw, 'marks', isMarksChoice),
        ...unread(raw, 'comments', (value) => value === 'footnote' || value === 'remove'),
        ...unread(raw, 'facing', (value) => value === 'facing' || value === 'single'),
        ...(Object.keys(otherOptions).length > 0 ? { options: otherOptions } : {}),
      },
    })
  }
  return out
}

const isMarksChoice = (value: unknown): value is MarksChoice =>
  (MARKS_CHOICES as readonly unknown[]).includes(value)

/** A binding offset from the file, kept only when it is one. */
function bindingOf(value: unknown): { binding?: string } {
  const binding = typeof value === 'string' ? checkBinding(value) : null
  return binding === null ? {} : { binding }
}

/**
 * The paper of a profile from the file: a named one with its orientation, or one of its own size
 * when its width and height are both lengths a page can have; and single or facing pages.
 */
function pageOf(
  raw: TomlTable,
): Pick<ExportProfile, 'paper' | 'orientation' | 'pageWidth' | 'pageHeight' | 'facing'> {
  const out: ReturnType<typeof pageOf> = {}
  const paper = raw['paper']
  if (typeof paper === 'string' && paper in PAPERS) {
    out.paper = paper
    if (raw['orientation'] === 'landscape') out.orientation = 'landscape'
  } else if (paper === 'custom') {
    const width = typeof raw['page_width'] === 'string' ? checkPageSize(raw['page_width']) : null
    const height = typeof raw['page_height'] === 'string' ? checkPageSize(raw['page_height']) : null
    if (width !== null && height !== null) {
      out.paper = 'custom'
      out.pageWidth = width
      out.pageHeight = height
    }
  }
  if (raw['facing'] === 'facing' || raw['facing'] === 'single') out.facing = raw['facing']
  return out
}

function profileTable(profile: ExportProfile, extra: TomlTable): TomlTable {
  // An option this version sets takes the place of a value it could not read under the same name.
  const options = { ...(isTable(extra['options']) ? extra['options'] : {}), ...profile.options }
  return tableOf(
    {
      name: profile.name,
      template: profile.template,
      citation_style: profile.citationStyle,
      marks: profile.marks,
      comments: profile.comments,
      ...(profile.hyphenate !== undefined ? { hyphenate: profile.hyphenate } : {}),
      ...(profile.binding !== undefined ? { binding: profile.binding } : {}),
      ...(profile.paper !== undefined ? { paper: profile.paper } : {}),
      ...(profile.orientation !== undefined ? { orientation: profile.orientation } : {}),
      ...(profile.pageWidth !== undefined ? { page_width: profile.pageWidth } : {}),
      ...(profile.pageHeight !== undefined ? { page_height: profile.pageHeight } : {}),
      ...(profile.facing !== undefined ? { facing: profile.facing } : {}),
      ...(Object.keys(options).length > 0 ? { options } : {}),
    },
    takeKnown(extra, ['options']),
    { marks: 'hide', comments: 'remove' },
  )
}

function itemTable(item: ItemSettings): TomlTable {
  return {
    ...(item.status !== undefined && item.status !== 'draft' ? { status: item.status } : {}),
    ...(item.goal !== undefined ? { goal: item.goal } : {}),
    ...(item.export === false ? { export: false } : {}),
    ...(item.icon !== undefined ? { icon: item.icon } : {}),
    ...(item.color !== undefined ? { color: item.color } : {}),
    ...(item.label !== undefined ? { label: item.label } : {}),
    ...item.extra,
  }
}
