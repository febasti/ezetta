import { describe, expect, it } from 'vitest'
import {
  TITELEI_LINES,
  defaultManifest,
  parseManifest,
  serializeManifest,
  titeleiImage,
  titeleiLines,
} from './manifest'
import { patchItem } from './operations'
import { QUOTE_STYLES } from '../typst/quoteStyle'

const sample = `
[project]
version = 1
title = "Dissertation"
language = "de"
bibliography = "library.bib"
citation_style = "apa-7"
custom_key = "keep me"

[goals]
words = 80000

[proofing]
language = "de-DE"
level = "picky"
disabled_rules = ["RULE_A"]
disabled_categories = ["style"]
dictionary = "dictionary.txt"

[order]
"" = ["einleitung", "methoden", "notizen"]
"methoden" = ["design.typ", "daten", "auswertung.typ"]

[items."methoden/design.typ"]
status = "revised"
goal = 1200
note = "unknown item key"

[items."notizen"]
export = false

[[export]]
name = "Abgabe"
template = "monographie"

  [export.options]
  paper = "a4"
`

function parseOk(text: string) {
  const result = parseManifest(text)
  if (!result.ok) throw new Error(JSON.stringify(result.error))
  return result.value
}

describe('parseManifest', () => {
  it('reads the documented structure', () => {
    const { manifest, warnings } = parseOk(sample)
    expect(warnings).toEqual([])
    expect(manifest.project.title).toBe('Dissertation')
    expect(manifest.goals.words).toBe(80000)
    expect(manifest.proofing).toMatchObject({
      language: 'de-DE',
      level: 'picky',
      disabledRules: ['RULE_A'],
      disabledCategories: ['style'],
    })
    expect(manifest.order['methoden']).toEqual(['design.typ', 'daten', 'auswertung.typ'])
    expect(manifest.items['methoden/design.typ']).toMatchObject({ status: 'revised', goal: 1200 })
    expect(manifest.items['notizen']).toEqual({ export: false })
  })

  it('fills defaults for a minimal file', () => {
    const { manifest } = parseOk('[project]\nversion = 1\ntitle = "X"\n')
    expect(manifest.project).toMatchObject({
      language: 'de',
      bibliography: ['library.bib'],
      citationStyle: 'apa-7',
    })
    expect(manifest.order).toEqual({})
  })

  it('reads the literature files as one path or a list, and writes one path as it always was', () => {
    const one = parseOk('[project]\nversion = 1\ntitle = "X"\nbibliography = "refs/a.bib"\n')
    expect(one.manifest.project.bibliography).toEqual(['refs/a.bib'])
    expect(serializeManifest(one.manifest)).toContain('bibliography = "refs/a.bib"')

    const several = parseOk(
      '[project]\nversion = 1\ntitle = "X"\nbibliography = ["a.bib", "/home/me/b.bib", "a.bib", 3, ""]\n',
    )
    expect(several.manifest.project.bibliography).toEqual(['a.bib', '/home/me/b.bib'])
    expect(parseOk(serializeManifest(several.manifest)).manifest.project.bibliography).toEqual([
      'a.bib',
      '/home/me/b.bib',
    ])

    // A project file from before the entry was always written means the project's `library.bib`;
    // a new project has a file of CSL data, and says so.
    const old = parseOk('[project]\nversion = 1\ntitle = "X"\n')
    expect(old.manifest.project.bibliography).toEqual(['library.bib'])
    expect(defaultManifest('Neu').project.bibliography).toEqual(['library.json'])
    expect(serializeManifest(defaultManifest('Neu'))).toContain('bibliography = "library.json"')

    // None at all is kept as none: the project's own file does not come back by itself.
    const none = parseOk('[project]\nversion = 1\ntitle = "X"\nbibliography = []\n')
    expect(none.manifest.project.bibliography).toEqual([])
    expect(parseOk(serializeManifest(none.manifest)).manifest.project.bibliography).toEqual([])
  })

  it('reads and writes the list each literature file goes into', () => {
    const read = parseOk(
      [
        '[project]',
        'version = 1',
        'title = "X"',
        'bibliography = ["library.json", "quellen.json", "/home/me/archiv.bib", "neu.json"]',
        '',
        '[bibliography_lists]',
        '"quellen.json" = "sources"',
        '"/home/me/archiv.bib" = "unprinted"',
        '"neu.json" = "letters"',
        '"weg.json" = "printed"',
        '"zahl.json" = 3',
        '',
      ].join('\n'),
    )
    // A list a later version may know stays as it is; a value that is no text is kept beside it.
    expect(read.manifest.bibliographyLists).toEqual({
      'quellen.json': 'sources',
      '/home/me/archiv.bib': 'unprinted',
      'neu.json': 'letters',
      'weg.json': 'printed',
    })
    expect(read.warnings).toContain('bibliography_lists."zahl.json"')
    const written = serializeManifest(read.manifest)
    // The lines of files the project no longer has go; the others are written sorted.
    expect(written).toContain(
      '[bibliography_lists]\n"/home/me/archiv.bib" = "unprinted"\n"neu.json" = "letters"\n"quellen.json" = "sources"\n',
    )
    expect(written).not.toContain('weg.json')
    expect(parseOk(written).manifest.bibliographyLists['quellen.json']).toBe('sources')
    // A project with no file in a list has no table.
    expect(serializeManifest(defaultManifest('Neu'))).not.toContain('bibliography_lists')
    // The table is not an unknown one: it is not written twice.
    expect(written.match(/\[bibliography_lists\]/g)).toHaveLength(1)
  })

  it('reports invalid TOML instead of throwing', () => {
    expect(parseManifest('[project\n')).toMatchObject({
      ok: false,
      error: { code: 'invalid_toml' },
    })
  })

  it('refuses a newer manifest version so it is never rewritten by an old app', () => {
    expect(parseManifest('[project]\nversion = 2\n')).toMatchObject({
      ok: false,
      error: { code: 'unsupported_version', version: 2 },
    })
  })

  it('names the entries it cannot use, by their keys', () => {
    const { manifest, warnings } = parseOk(
      '[project]\nversion = 1\n[items.a]\nstatus = 7\n[order]\nx = "not a list"\n',
    )
    expect(warnings).toEqual(['order."x"', 'items."a".status'])
    expect(manifest.items['a']).toEqual({})
  })

  it('keeps a status of a later version in the file until the writer sets another', () => {
    const text = '[project]\nversion = 1\n[items."a.typ"]\nstatus = "submitted"\ngoal = 500\n'
    const { manifest, warnings } = parseOk(text)
    // Not a status here (the sheet counts as a draft), and said so; but not lost.
    expect(manifest.items['a.typ']).toEqual({ goal: 500, extra: { status: 'submitted' } })
    expect(warnings).toEqual(['items."a.typ".status'])
    expect(serializeManifest(manifest)).toContain('status = "submitted"')
    const revised = patchItem(manifest, 'a.typ', { status: 'revised' })
    expect(revised.items['a.typ']).toEqual({ goal: 500, status: 'revised' })
    expect(serializeManifest(revised)).not.toContain('submitted')
    const draft = patchItem(manifest, 'a.typ', { status: undefined })
    expect(serializeManifest(draft)).not.toContain('status')
  })

  it('writes back what it does not know of an export profile and of an author', () => {
    const text = [
      '[project]',
      'version = 1',
      '',
      '[titelei]',
      'authors = [{ name = "A", affiliation = "B", orcid = "0000-0001" }]',
      '',
      '[[export]]',
      'name = "Abgabe"',
      'template = "monographie"',
      'paper_stock = "recycled"',
      '',
      '[export.options]',
      'title_page = true',
      'copies = 3',
      '',
      '[[export]]',
      'name = "Zweite"',
      '',
    ].join('\n')
    const { manifest, warnings } = parseOk(text)
    expect(warnings).toEqual([])
    // What the app works with has only what it knows.
    // The switch "Titelseite" of an earlier version is the choice of where the title stands.
    expect(manifest.exports[0]!.options).toEqual({ title_place: 'page' })
    expect(manifest.titelei.authors[0]).toMatchObject({ name: 'A', affiliation: 'B' })
    // A profile saved from the dialog takes the place of the first: the rest of it stays.
    manifest.exports = [{ ...manifest.exports[0]!, marks: 'show' }, ...manifest.exports.slice(1)]
    const written = serializeManifest(manifest)
    expect(written).toContain('paper_stock = "recycled"')
    expect(written).toContain('title_place = "page"')
    expect(written).not.toContain('title_page')
    expect(written).toContain('copies = 3')
    expect(written).toContain('orcid = "0000-0001"')
    const again = parseOk(written).manifest
    expect(again.exports.map((p) => p.name)).toEqual(['Abgabe', 'Zweite'])
    expect(again.exports[0]).toMatchObject({ marks: 'show', options: { title_place: 'page' } })
    expect(again.extras.exports).toEqual([{ paper_stock: 'recycled', options: { copies: 3 } }, {}])
    expect(serializeManifest(again)).toBe(written)
  })

  it('deduplicates order entries', () => {
    const { manifest } = parseOk('[project]\nversion = 1\n[order]\n"" = ["a", "b", "a"]\n')
    expect(manifest.order['']).toEqual(['a', 'b'])
  })
})

describe('footnote numbering setting', () => {
  it('defaults to continuous and is not written unless changed', () => {
    const { manifest } = parseOk('[project]\nversion = 1\n')
    expect(manifest.footnotes.restart).toBe('continuous')
    expect(serializeManifest(manifest)).not.toContain('footnotes')
  })

  it('reads and writes numbering per chapter, keeping unknown keys', () => {
    const { manifest } = parseOk(
      '[project]\nversion = 1\n[footnotes]\nrestart = "chapter"\nfuture = 1\n',
    )
    expect(manifest.footnotes.restart).toBe('chapter')
    const text = serializeManifest(manifest)
    expect(text).toContain('[footnotes]')
    expect(text).toContain('restart = "chapter"')
    expect(text).toContain('future = 1')
    expect(parseOk(text).manifest).toEqual(manifest)
  })

  it('warns about an invalid value and uses the default', () => {
    const { manifest, warnings } = parseOk(
      '[project]\nversion = 1\n[footnotes]\nrestart = "sometimes"\n',
    )
    expect(manifest.footnotes.restart).toBe('continuous')
    expect(warnings).toHaveLength(1)
  })
})

describe('serializeManifest', () => {
  it('round-trips and keeps unknown content', () => {
    const first = parseOk(sample).manifest
    const text = serializeManifest(first)
    const second = parseOk(text).manifest
    expect(second).toEqual(first)
    expect(text).toContain('custom_key = "keep me"')
    expect(text).toContain('note = "unknown item key"')
    expect(text).toContain('[[export]]')
    expect(text).toContain('template = "monographie"')
  })

  it('is deterministic: serializing twice gives identical text', () => {
    const manifest = parseOk(sample).manifest
    const once = serializeManifest(manifest)
    expect(serializeManifest(parseOk(once).manifest)).toBe(once)
  })

  it('is independent of the insertion order of folders and items', () => {
    const a = defaultManifest('T')
    a.order = { b: ['x.typ'], a: ['y.typ'], '': ['a', 'b'] }
    a.items = { 'b/x.typ': { status: 'final' }, 'a/y.typ': { goal: 5 } }
    const b = defaultManifest('T')
    b.order = { '': ['a', 'b'], a: ['y.typ'], b: ['x.typ'] }
    b.items = { 'a/y.typ': { goal: 5 }, 'b/x.typ': { status: 'final' } }
    expect(serializeManifest(a)).toBe(serializeManifest(b))
  })

  it('omits default item settings', () => {
    const m = defaultManifest('T')
    m.items = { 'a.typ': { status: 'draft', export: true } }
    expect(serializeManifest(m)).not.toContain('[items')
  })

  it('keeps a folder icon through a round trip, and ignores an invalid one with a warning', () => {
    const m = defaultManifest('T')
    m.items = { methoden: { icon: 'flask' } }
    const text = serializeManifest(m)
    expect(text).toContain('icon = "flask"')
    expect(parseOk(text).manifest.items['methoden']).toEqual({ icon: 'flask' })
    const bad = parseOk('[project]\nversion = 1\n[items."a"]\nicon = "Not An Icon!"\n')
    expect(bad.manifest.items['a']).toEqual({})
    expect(bad.warnings).toHaveLength(1)
  })

  it('keeps a folder colour, also one this version does not know, and ignores an invalid one', () => {
    const m = defaultManifest('T')
    m.items = { methoden: { icon: 'square-number-1', color: 'blue' } }
    const text = serializeManifest(m)
    expect(text).toContain('color = "blue"')
    expect(parseOk(text).manifest.items['methoden']).toEqual({
      icon: 'square-number-1',
      color: 'blue',
    })
    expect(
      parseOk('[project]\nversion = 1\n[items."a"]\ncolor = "ultramarine"\n').manifest.items['a'],
    ).toEqual({ color: 'ultramarine' })
    const bad = parseOk('[project]\nversion = 1\n[items."a"]\ncolor = "#ff0000"\n')
    expect(bad.manifest.items['a']).toEqual({})
    expect(bad.warnings).toHaveLength(1)
  })

  it('escapes special characters in titles and paths', () => {
    const m = defaultManifest('Titel "mit" Anführungszeichen \\ und ä')
    m.items = { 'Ordner "x"/Blatt.typ': { status: 'final' } }
    const round = parseOk(serializeManifest(m)).manifest
    expect(round.project.title).toBe(m.project.title)
    expect(round.items['Ordner "x"/Blatt.typ']).toEqual({ status: 'final' })
  })
})

describe('quotation marks around block quotes', () => {
  it('is off by default and not written unless switched on', () => {
    const { manifest } = parseOk('[project]\nversion = 1\n')
    expect(manifest.quotes.blockMarks).toBe(false)
    expect(serializeManifest(manifest)).not.toContain('quotes')
  })

  it('reads and writes the setting, keeping unknown keys', () => {
    const { manifest } = parseOk(
      '[project]\nversion = 1\n[quotes]\nblock_marks = true\nfuture = 1\n',
    )
    expect(manifest.quotes.blockMarks).toBe(true)
    const text = serializeManifest(manifest)
    expect(text).toContain('[quotes]')
    expect(text).toContain('block_marks = true')
    expect(text).toContain('future = 1')
    expect(parseOk(text).manifest).toEqual(manifest)
  })

  it('reads, writes and checks the kind of quotation marks', () => {
    const { manifest } = parseOk('[project]\nversion = 1\n[quotes]\nstyle = "ch"\n')
    expect(manifest.quotes.style).toBe('ch')
    expect(serializeManifest(manifest)).toContain('style = "ch"')
    const bad = parseOk('[project]\nversion = 1\n[quotes]\nstyle = "klingon"\n')
    expect(bad.manifest.quotes.style).toBe('auto')
    expect(bad.warnings).toHaveLength(1)
    expect(serializeManifest(parseOk('[project]\nversion = 1\n').manifest)).not.toContain(
      '[quotes]',
    )
  })

  it('warns about a value that is not true or false and uses the default', () => {
    const { manifest, warnings } = parseOk(
      '[project]\nversion = 1\n[quotes]\nblock_marks = "yes"\n',
    )
    expect(manifest.quotes.blockMarks).toBe(false)
    expect(warnings).toHaveLength(1)
  })
})

describe('versions setting', () => {
  it('is on by default and not written while it is on', () => {
    const { manifest } = parseOk('[project]\nversion = 1\n')
    expect(manifest.history.enabled).toBe(true)
    expect(serializeManifest(manifest)).not.toContain('history')
  })

  it('reads and writes the choice to turn it off, keeping unknown keys', () => {
    const { manifest } = parseOk('[project]\nversion = 1\n[history]\nenabled = false\nfuture = 1\n')
    expect(manifest.history.enabled).toBe(false)
    const text = serializeManifest(manifest)
    expect(text).toContain('[history]')
    expect(text).toContain('enabled = false')
    expect(text).toContain('future = 1')
    expect(parseOk(text).manifest).toEqual(manifest)
  })

  it('warns about a value that is not true or false and keeps them on', () => {
    const { manifest, warnings } = parseOk('[project]\nversion = 1\n[history]\nenabled = "no"\n')
    expect(manifest.history.enabled).toBe(true)
    expect(warnings).toHaveLength(1)
  })
})

describe('proofing settings', () => {
  it('survive a round trip, and an unknown level falls back to the default', () => {
    const first = parseOk(sample).manifest
    const again = parseOk(serializeManifest(first)).manifest
    expect(again.proofing).toEqual(first.proofing)
    expect(
      parseOk('[project]\nversion = 1\ntitle = "X"\n[proofing]\nlevel = "strict"\n').manifest
        .proofing.level,
    ).toBe('default')
  })
})

describe('a choice of a later version under a name this version knows', () => {
  const later = `[project]
version = 1
title = "X"

[proofing]
level = "strict"

[footnotes]
restart = "page"

[quotes]
style = "swiss-guillemets-2"

[[export]]
name = "PDF"
template = "essay"
marks = "margin"
comments = "margin"
facing = "spread"
`
  it('is read as the default and written back as it was', () => {
    const { manifest } = parseOk(later)
    expect(manifest.proofing.level).toBe('default')
    expect(manifest.footnotes.restart).toBe('continuous')
    expect(manifest.quotes.style).toBe('auto')
    expect(manifest.exports[0]).toMatchObject({ marks: 'hide', comments: 'remove' })
    expect(manifest.exports[0]!.facing).toBeUndefined()
    const text = serializeManifest(manifest)
    for (const line of [
      'level = "strict"',
      'restart = "page"',
      'style = "swiss-guillemets-2"',
      'marks = "margin"',
      'comments = "margin"',
      'facing = "spread"',
    ])
      expect(text).toContain(line)
    // And again: nothing is doubled, nothing drifts.
    expect(serializeManifest(parseOk(text).manifest)).toBe(text)
  })

  it('gives way to what the writer chooses', () => {
    const { manifest } = parseOk(later)
    manifest.proofing.level = 'picky'
    manifest.footnotes.restart = 'chapter'
    manifest.quotes.style = QUOTE_STYLES.find((style) => style !== 'auto')!
    manifest.exports[0] = { ...manifest.exports[0]!, marks: 'show', facing: 'facing' }
    const text = serializeManifest(manifest)
    expect(text).toContain('level = "picky"')
    expect(text).toContain('restart = "chapter"')
    expect(text).toContain('marks = "show"')
    expect(text).toContain('facing = "facing"')
    for (const gone of ['strict', '"page"', 'swiss-guillemets-2', 'marks = "margin"', 'spread'])
      expect(text).not.toContain(gone)
    // What was not chosen anew stays.
    expect(text).toContain('comments = "margin"')
  })
})

describe('the title page fields', () => {
  const titelei = `
[project]
version = 1
title = "Arbeit"

[titelei]
subtitle = "Studien"
date = "2026-10-31"
version = "1.0"
mood = "unknown key"

[[titelei.authors]]
name = "Felix Schorn"
affiliation = "Universität Hamburg"

[[titelei.authors]]
name = "Anna Beck"
`

  it('reads subtitle, authors, date and version, and keeps unknown keys', () => {
    const { manifest, warnings } = parseOk(titelei)
    expect(warnings).toEqual([])
    expect(manifest.titelei).toEqual({
      subtitle: 'Studien',
      date: '2026-10-31',
      version: '1.0',
      authors: [
        { name: 'Felix Schorn', affiliation: 'Universität Hamburg' },
        { name: 'Anna Beck', affiliation: '' },
      ],
      head: '',
      foot: '',
      image: '',
    })
    expect(serializeManifest(manifest)).toContain('mood = "unknown key"')
  })

  it('reads the lines above the title and at the foot, and the picture, and writes them back', () => {
    const more = titelei.replace(
      'mood = "unknown key"',
      'head = "Universität Hamburg\\n  Institut für Proben  \\n"\nfoot = "Dissertation"\nimage = "assets/siegel.png"',
    )
    const { manifest, warnings } = parseOk(more)
    expect(warnings).toEqual([])
    expect(manifest.titelei).toMatchObject({
      head: 'Universität Hamburg\nInstitut für Proben',
      foot: 'Dissertation',
      image: 'assets/siegel.png',
    })
    expect(parseOk(serializeManifest(manifest)).manifest.titelei).toEqual(manifest.titelei)
  })

  it('leaves out, with a warning, a text of too many lines and a picture that is no file of the project', () => {
    const lines = Array.from({ length: TITELEI_LINES + 1 }, (_, i) => `Zeile ${i}`).join('\\n')
    const { manifest, warnings } = parseOk(
      titelei.replace(
        'mood = "unknown key"',
        `head = "${lines}"\nfoot = 3\nimage = "../anderswo/bild.png"`,
      ),
    )
    expect(manifest.titelei).toMatchObject({ head: '', foot: '', image: '' })
    expect(warnings).toEqual(
      expect.arrayContaining(['titelei.head', 'titelei.foot', 'titelei.image']),
    )
    // A picture is a file under `assets/` that names an image.
    expect(titeleiImage('assets/a/b.SVG')).toBe('assets/a/b.SVG')
    expect(titeleiImage('')).toBe('')
    for (const bad of ['bild.png', 'assets/', 'assets/../x.png', 'assets/text.txt', '/etc/x.png'])
      expect(titeleiImage(bad), bad).toBeNull()
    expect(titeleiLines('  a  \r\n\r\n b \n\n')).toBe('a\n\nb')
  })

  it('round-trips and writes nothing for an empty page', () => {
    const { manifest } = parseOk(titelei)
    expect(parseOk(serializeManifest(manifest)).manifest.titelei).toEqual(manifest.titelei)
    expect(serializeManifest(defaultManifest('Leer'))).not.toContain('[titelei]')
  })

  it('reads the switches of the title of an earlier version as where the title stands', () => {
    const profile = (options: string) =>
      parseOk(
        `[project]\nversion = 1\ntitle = "Alt"\n\n[[export]]\nname = "PDF"\n\n[export.options]\n${options}\n`,
      ).manifest.exports[0]!.options
    expect(profile('title_page = true\ncontents = true')).toEqual({
      title_place: 'page',
      contents: true,
    })
    // Without a title page the title stands above the text, unless that was switched off too.
    expect(profile('title_page = false')).toEqual({ title_place: 'head' })
    expect(profile('title_page = false\ntitle_head = false')).toEqual({ title_place: 'none' })
    // A profile that already says where the title stands keeps that.
    expect(profile('title_page = true\ntitle_place = "none"')).toEqual({ title_place: 'none' })
    expect(profile('contents = false')).toEqual({ contents: false })
  })

  it('ignores a date that is not a day, with a warning', () => {
    const { manifest, warnings } = parseOk(`${titelei}\n`.replace('2026-10-31', 'gestern'))
    expect(manifest.titelei.date).toBe('')
    expect(warnings).toContain('titelei.date')
  })

  it('takes author and subtitle from an export profile of an older project, once', () => {
    const old = `
[project]
version = 1
title = "Alt"

[[export]]
name = "Abgabe"
template = "monographie"

  [export.options]
  author = "A. Autor"
  subtitle = "Eine Untersuchung"
  contents = true
`
    const { manifest } = parseOk(old)
    expect(manifest.titelei.authors).toEqual([{ name: 'A. Autor', affiliation: '' }])
    expect(manifest.titelei.subtitle).toBe('Eine Untersuchung')
    expect(manifest.exports[0]?.options).toEqual({ contents: true })
    // Cleared later, it stays cleared: the profile no longer has the option.
    const saved = parseOk(serializeManifest({ ...manifest, titelei: defaultManifest('x').titelei }))
    expect(saved.manifest.titelei.authors).toEqual([])
  })

  it('keeps the paper of an export profile, and none that is not one', () => {
    const base = defaultManifest('x')
    const profile = {
      name: 'Abgabe',
      template: 'monographie',
      citationStyle: 'apa-7',
      marks: 'hide' as const,
      comments: 'remove' as const,
      options: {},
    }
    const first = (text: string) => parseOk(text).manifest.exports[0]!
    const none = serializeManifest({ ...base, exports: [profile] })
    for (const key of ['paper', 'orientation', 'page_width', 'page_height', 'facing'])
      expect(none).not.toContain(key)
    const named = serializeManifest({
      ...base,
      exports: [{ ...profile, paper: 'a5', orientation: 'landscape', facing: 'single' }],
    })
    expect(named).toContain('paper = "a5"')
    expect(first(named)).toMatchObject({ paper: 'a5', orientation: 'landscape', facing: 'single' })
    // A paper this version does not know, and a way to lie that is none, are left out.
    expect(first(named.replace('paper = "a5"', 'paper = "a9"')).paper).toBeUndefined()
    expect(first(named.replace('"landscape"', '"sideways"')).orientation).toBeUndefined()
    expect(first(named.replace('facing = "single"', 'facing = "triple"')).facing).toBeUndefined()
    const own = serializeManifest({
      ...base,
      exports: [{ ...profile, paper: 'custom', pageWidth: '12.5cm', pageHeight: '205mm' }],
    })
    expect(first(own)).toMatchObject({ paper: 'custom', pageWidth: '12.5cm', pageHeight: '205mm' })
    // A paper of its own needs both its sizes, each one a page can have.
    expect(first(own.replace('page_height = "205mm"', 'page_height = "2mm"')).paper).toBeUndefined()
    expect(first(own.replace('page_width = "12.5cm"', 'page_width = "12em"')).paper).toBeUndefined()
  })

  it('keeps the hyphenation and the binding offset of an export profile, and writes none it does not choose', () => {
    const base = defaultManifest('x')
    const profile = base.exports[0] ?? {
      name: 'Abgabe',
      template: 'monographie',
      citationStyle: 'apa-7',
      marks: 'hide' as const,
      comments: 'remove' as const,
      options: {},
    }
    const off = serializeManifest({ ...base, exports: [{ ...profile, hyphenate: false }] })
    expect(off).toContain('hyphenate = false')
    expect(parseOk(off).manifest.exports[0]?.hyphenate).toBe(false)
    const none = serializeManifest({ ...base, exports: [profile] })
    expect(none).not.toContain('hyphenate')
    expect(none).not.toContain('binding')
    const bound = serializeManifest({ ...base, exports: [{ ...profile, binding: '1cm' }] })
    expect(parseOk(bound).manifest.exports[0]?.binding).toBe('1cm')
    // A value in the file that is not a binding offset is left out.
    expect(
      parseOk(bound.replace('binding = "1cm"', 'binding = "9cm"')).manifest.exports[0]?.binding,
    ).toBeUndefined()
    expect(parseOk(none).manifest.exports[0]?.hyphenate).toBeUndefined()
  })

  it('reads the old option "Zeilenabstand: Weit" as one and a half, and "Normal" as the template’s', () => {
    const old = (value: string) =>
      parseOk(
        `[project]\nversion = 1\ntitle = "Alt"\n\n[[export]]\nname = "A"\ntemplate = "essay"\n\n  [export.options]\n  line_spacing = "${value}"\n  contents = true\n`,
      ).manifest.exports[0]!
    expect(old('wide').options).toEqual({ line_height: '1.5', contents: true })
    expect(old('normal').options).toEqual({ contents: true })
  })
})
