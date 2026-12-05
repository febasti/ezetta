import { describe, expect, it } from 'vitest'
import { buildTypstProject, TYPST_PROJECT_FILE } from './typstProject'
import type { TypstProjectInput } from './typstProject'

function input(overrides: Partial<TypstProjectInput> = {}): TypstProjectInput {
  return {
    title: 'Meine "Arbeit"',
    language: 'de-DE',
    sheets: [
      {
        path: 'einleitung/einleitung.typ',
        text: '= Einleitung <sec-einleitung>\n\nText ::mark::, siehe @sec-methoden.\n\n#divider()\n',
      },
      {
        path: 'methoden/design.typ',
        text: '= Methoden <sec-methoden>\n\n#figure(image("assets/a.png"), caption: [Bild]) <fig-a>\n\n#image("/assets/b c.png")\n',
      },
    ],
    bibliography: '@book{a, title = {A}}\n',
    marks: 'hide',
    comments: 'remove',
    citationStyle: null,
    blockQuoteMarks: false,
    defaults: '#let rules(doc) = doc\n',
    ...overrides,
  }
}

const fileOf = (project: ReturnType<typeof buildTypstProject>, path: string): string => {
  const file = project.files.find((f) => f.path === path)
  if (!file) throw new Error(`no file ${path}`)
  return file.content
}

describe('the files of a Typst project', () => {
  it('are all in the app’s folder: the project file, the rules, the sheets, the bibliography', () => {
    const project = buildTypstProject(input())
    expect(project.files.map((f) => f.path)).toEqual([
      'ezetta/project.typ',
      'ezetta/defaults.typ',
      'ezetta/content/einleitung/einleitung.typ',
      'ezetta/content/methoden/design.typ',
      'ezetta/bibliography.bib',
    ])
    expect(fileOf(project, 'ezetta/defaults.typ')).toBe('#let rules(doc) = doc\n')
  })

  it('hold the sheets as Typst reads them without the app: its own divider and references', () => {
    const project = buildTypstProject(input())
    const first = fileOf(project, 'ezetta/content/einleitung/einleitung.typ')
    expect(first).toContain('Text mark, siehe @sec-methoden.')
    expect(first).toContain('#divider()')
    expect(project.counts.highlights).toBe(1)
    expect(project.problems).toEqual([])
  })

  it('say which heading a reference does not find', () => {
    const project = buildTypstProject(
      input({ sheets: [{ path: 'a.typ', text: 'Siehe @sec-fehlt.\n' }] }),
    )
    expect(project.problems).toEqual([
      { sheet: 'a.typ', line: 1, message: { kind: 'reference', label: 'sec-fehlt' } },
    ])
  })

  it('name the pictures once each, with their place in the folder, and the sheets find them there', () => {
    const project = buildTypstProject(
      input({
        sheets: [
          ...input().sheets,
          { path: 'c.typ', text: '#image("assets/a.png")\n\n#image("https://x.org/y.png")\n' },
        ],
      }),
    )
    expect(project.assets).toEqual([
      { from: 'assets/a.png', to: 'ezetta/assets/a.png' },
      { from: 'assets/b c.png', to: 'ezetta/assets/b c.png' },
    ])
    const sheet = fileOf(project, 'ezetta/content/methoden/design.typ')
    expect(sheet).toContain('image("/ezetta/assets/a.png")')
    expect(sheet).toContain('#image("/ezetta/assets/b c.png")')
  })
})

describe('the project file', () => {
  it('gives the template the title, the language and the text', () => {
    const text = fileOf(buildTypstProject(input()), TYPST_PROJECT_FILE)
    expect(text).toContain('title: "Meine \\"Arbeit\\"",')
    expect(text).toContain('lang: "de",')
    expect(text).toContain(
      '#let body = [\n#include "content/einleitung/einleitung.typ"\n#parbreak()\n#include "content/methoden/design.typ"\n]',
    )
    expect(text).toContain('#import "defaults.typ": rules')
  })

  it('has the fields of the Titelei, a fixed day as a date, and its texts as content', () => {
    const project = buildTypstProject(
      input({
        titelei: {
          subtitle: 'Ein Versuch',
          authors: [
            { name: 'Erika Muster', affiliation: 'Uni A' },
            { name: '', affiliation: 'leer' },
          ],
          date: '2026-10-31',
          version: '1.2',
          head: '',
          foot: '',
          image: '',
          parts: [{ slot: 'abstract', text: 'Kurz ::gesagt::.\n' }],
        },
      }),
    )
    const text = fileOf(project, TYPST_PROJECT_FILE)
    expect(text).toContain('subtitle: "Ein Versuch",')
    expect(text).toContain('author: "Erika Muster",')
    expect(text).toContain('authors: ((name: "Erika Muster", affiliation: "Uni A"),),')
    expect(text).toContain('version: "1.2",')
    expect(text).toContain('date: datetime(year: 2026, month: 10, day: 31),')
    expect(text).toContain('parts: (abstract: include "content/titelei/abstract.typ"),')
    expect(fileOf(project, 'ezetta/content/titelei/abstract.typ')).toBe('Kurz gesagt.\n')
  })

  it('takes the day of the compile where no day is fixed, or the fixed one is none', () => {
    const today = (date: string): boolean =>
      fileOf(
        buildTypstProject(
          input({
            titelei: {
              subtitle: '',
              authors: [],
              date,
              version: '',
              head: '',
              foot: '',
              image: '',
              parts: [],
            },
          }),
        ),
        TYPST_PROJECT_FILE,
      ).includes('date: datetime.today(),')
    expect(today('')).toBe(true)
    expect(today('2026-06-31')).toBe(true)
    expect(today('2026-13-01')).toBe(true)
    expect(today('2024-02-29')).toBe(false)
  })

  it('writes an empty dictionary for no texts, and an empty list for no authors', () => {
    const text = fileOf(buildTypstProject(input()), TYPST_PROJECT_FILE)
    expect(text).toContain('parts: (:),')
    expect(text).toContain('authors: (),')
  })

  it('leaves the citation style to the template, or names the one that was chosen', () => {
    expect(fileOf(buildTypstProject(input()), TYPST_PROJECT_FILE)).toContain(
      'bibliography: bibliography("bibliography.bib"),',
    )
    expect(
      fileOf(buildTypstProject(input({ citationStyle: 'apa-7' })), TYPST_PROJECT_FILE),
    ).toContain('bibliography: bibliography("bibliography.bib", style: "apa"),')
  })

  it('has no bibliography where nothing is cited, and writes no file for it', () => {
    const project = buildTypstProject(input({ bibliography: null }))
    expect(fileOf(project, TYPST_PROJECT_FILE)).toContain('bibliography: none,')
    expect(project.files.some((f) => f.path.endsWith('.bib'))).toBe(false)
  })

  it('passes the project’s quotation marks to the rules', () => {
    expect(fileOf(buildTypstProject(input()), TYPST_PROJECT_FILE)).toContain(
      '#let defaults = rules.with(lang: meta.lang, quotes: auto, quote-marks: auto)',
    )
    expect(
      fileOf(
        buildTypstProject(input({ quoteStyle: 'ch', blockQuoteMarks: true })),
        TYPST_PROJECT_FILE,
      ),
    ).toContain('quotes: (double: ("«", "»"), single: ("‹", "›")), quote-marks: true)')
  })

  it('keeps a title on one line, so it cannot end the comment it stands in', () => {
    const text = fileOf(buildTypstProject(input({ title: 'A\n#import "x"' })), TYPST_PROJECT_FILE)
    expect(text.split('\n').filter((line) => line.startsWith('#import'))).toEqual([
      '#import "defaults.typ": rules',
    ])
  })

  it('has an empty text for a project without sheets', () => {
    expect(fileOf(buildTypstProject(input({ sheets: [] })), TYPST_PROJECT_FILE)).toContain(
      '#let body = [\n\n]',
    )
  })
})

describe('a Typst project of a selection', () => {
  it('holds the chosen sheets, the counters moved on by those left out before them', () => {
    const project = buildTypstProject(
      input({
        sheets: [
          ...input().sheets,
          { path: 'schluss.typ', text: '= Schluss\n\nWie @sec-methoden und @fig-a zeigen.\n' },
        ],
        selection: { sheets: ['einleitung/einleitung.typ', 'schluss.typ'], titelei: false },
      }),
    )
    expect(project.files.map((f) => f.path)).not.toContain('ezetta/content/methoden/design.typ')
    expect(fileOf(project, TYPST_PROJECT_FILE)).toContain(
      [
        '#include "content/einleitung/einleitung.typ"',
        '#parbreak()',
        '#{ counter(heading).step(level: 1); counter(figure.where(kind: image)).update(n => n + 1) }',
        '#include "content/schluss.typ"',
      ].join('\n'),
    )
    // A reference into the sheet left out is text; the first sheet's to it as well.
    expect(fileOf(project, 'ezetta/content/schluss.typ')).toContain(
      'Wie Abschnitt 2 und Abbildung 1 zeigen.',
    )
    expect(fileOf(project, 'ezetta/content/einleitung/einleitung.typ')).toContain(
      'siehe Abschnitt 2.',
    )
    expect(project.problems).toEqual([])
  })
})
