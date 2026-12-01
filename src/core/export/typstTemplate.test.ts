import { describe, expect, it } from 'vitest'
import {
  PLAIN_MAIN,
  packageName,
  packageSpec,
  parseTypstTemplate,
  proposeMain,
  starterFile,
  typstTemplateToToml,
} from './typstTemplate'

describe('what a Typst template is', () => {
  it('is read from its file and written back', () => {
    const info = {
      id: 'meine-arbeit',
      name: 'Meine Arbeit',
      source: '@preview/classicthesis:0.1.0',
    }
    expect(parseTypstTemplate(typstTemplateToToml(info))).toEqual(info)
    expect(parseTypstTemplate(typstTemplateToToml({ ...info, source: '' }))).toEqual({
      ...info,
      source: '',
    })
  })

  it('is not read from a file that is none, and a source that names no package is left out', () => {
    expect(parseTypstTemplate('not toml =')).toBeNull()
    expect(parseTypstTemplate('id = "../x"\nname = "X"')).toBeNull()
    expect(parseTypstTemplate('id = "x"\nname = " "')).toBeNull()
    expect(parseTypstTemplate('id = "x"\nname = "X"\nsource = "@local/x:1.0.0"')?.source).toBe('')
  })
})

describe('the name of a package', () => {
  it('is understood in every way a writer may give it', () => {
    for (const given of [
      'classicthesis',
      ' Classicthesis ',
      '@preview/classicthesis',
      'https://typst.app/universe/package/classicthesis',
      'https://typst.app/universe/package/classicthesis/',
    ])
      expect(packageSpec(given)).toBe('@preview/classicthesis')
    expect(packageSpec('charged-ieee:0.1.4')).toBe('@preview/charged-ieee:0.1.4')
    expect(packageName('@preview/charged-ieee:0.1.4')).toBe('charged-ieee')
  })

  it('is refused when it names no package of Typst Universe', () => {
    for (const given of [
      '',
      '@local/x',
      'a b',
      '../x',
      'x:1.0',
      'x; rm -rf',
      '--help',
      '@preview/',
    ])
      expect(packageSpec(given)).toBeNull()
  })
})

describe('the file a starter begins with', () => {
  const file = (name: string, text = ''): { name: string; text: string } => ({ name, text })
  it('is main.typ, or the only Typst file, or the one that applies a template', () => {
    expect(starterFile([file('thesis.typ'), file('main.typ'), file('logo.svg')])?.name).toBe(
      'main.typ',
    )
    expect(starterFile([file('paper.typ'), file('refs.bib')])?.name).toBe('paper.typ')
    expect(
      starterFile([file('chapter.typ', '= A'), file('thesis.typ', '#show: t.with()\n')])?.name,
    ).toBe('thesis.typ')
    expect(starterFile([file('a.typ'), file('b.typ')])).toBeNull()
    expect(starterFile([file('refs.bib')])).toBeNull()
  })
})

const IEEE = `#import "@preview/charged-ieee:0.1.4": ieee

#show: ieee.with(
  title: [A Typesetting System to Untangle the Scientific Writing Process],
  abstract: [
    The process is tangled up (really, with "quotes" and a ) bracket.
  ],
  authors: (
    (
      name: "Martin Haug",
      organization: [Typst GmbH],
    ),
  ),
  bibliography: bibliography("refs.bib"),
  figure-supplement: [Fig.],
)

= Introduction
Scientific writing is a crucial part of the research process.
`

const ILM = `#import "@preview/ilm:3.1.0": *

#set text(lang: "en")

#show: ilm.with(
  title: [The Beauty of\\ Sharing Knowledge],
  authors: (
    "Max Mustermann",
    // Add additional authors here.
  ),
  date: datetime(year: 2024, month: 03, day: 19),
  abstract: [
    'Ilm is the Urdu term for knowledge.
  ],
)

#cover-page()
#outline()

= Layout
The template uses A4.

#bibliography("refs.bib")
`

const ARKHEION = `#import "@preview/arkheion:0.1.3": arkheion, arkheion-appendices

#show: arkheion.with(
  title: "Typst Template for arXiv",
  authors: (
    (name: "Author 1", email: "user@domain.com", affiliation: "Company"),
  ),
  // Example: \`abstract: [This is my abstract...]\`
  abstract: lorem(55),
  date: "May 16, 2023",
)
#set cite(style: "chicago-author-date")
#show link: underline

= Introduction
#lorem(60)

#bibliography("bibliography.bib")

#show: arkheion-appendices
= Appendix
`

const REPORT = `#import "@preview/basic-report:0.5.0": *

#show: it => basic-report(
  doc-title: "Raketenstart für Dummies",
  author: "Daniel Düsentrieb",
  logo: image("assets/aerospace-engineering.png", width: 2cm),
  language: "de",
  it
)

= Einleitung
Text.
`

describe('the main file proposed from a starter', () => {
  it('takes the project’s values where an argument says what it is, and the text in place of the starter’s', () => {
    const main = proposeMain(IEEE)
    expect(main).toBe(`#import "@preview/charged-ieee:0.1.4": ieee

#import "ezetta/project.typ": meta, body, defaults
#show: defaults

#show: ieee.with(
  title: meta.title,
  abstract: meta.parts.at("abstract", default: none),
  authors: (
    (
      name: "Martin Haug",
      organization: [Typst GmbH],
    ),
  ),
  bibliography: meta.bibliography,
  figure-supplement: [Fig.],
)

#body
`)
  })

  it('keeps what stands between the template and the text, and the language is the project’s', () => {
    const main = proposeMain(ILM)
    expect(main).toContain('#set text(lang: meta.lang)')
    expect(main).toContain('  date: meta.date,\n')
    expect(main).toContain('    "Max Mustermann",\n')
    expect(main.endsWith('#cover-page()\n#outline()\n\n#body\n\n#meta.bibliography\n')).toBe(true)
    // The app's rules come before every rule of the starter.
    expect(main.indexOf('#show: defaults')).toBeLessThan(main.indexOf('#set text'))
    expect(main).not.toContain('The template uses A4.')
  })

  it('keeps the rules that follow the text, and puts the bibliography where the starter has its own', () => {
    const main = proposeMain(ARKHEION)
    expect(main).toContain('#set cite(style: "chicago-author-date")\n#show link: underline\n')
    expect(main.endsWith('#body\n\n#meta.bibliography\n#show: arkheion-appendices\n')).toBe(true)
    expect(main).not.toContain('= Appendix')
    expect(main).toContain('  date: "May 16, 2023",')
  })

  it('reads a template applied through a function of its own, and names one author as a line', () => {
    const main = proposeMain(REPORT)
    expect(main).toContain('#show: it => basic-report(\n  doc-title: "Raketenstart für Dummies",')
    expect(main).toContain('  author: meta.author,\n')
    expect(main).toContain('  language: meta.lang,\n  it\n)')
    expect(main.endsWith('#body\n\n#meta.bibliography\n')).toBe(true)
  })

  it('leaves out what the starter says in its own words before its text: a part, a sample chapter', () => {
    const main = proposeMain(`#import "@preview/classicthesis:0.1.0": *

#show: classicthesis.with(
  title: "Your Book Title",
  author: "Your Name",
)

// Part I
#part(
  "Getting Started",
  preamble: [
    This part introduces the fundamentals.
  ]
)

= Introduction
`)
    expect(main.endsWith('  author: meta.author,\n)\n\n#body\n\n#meta.bibliography\n')).toBe(true)
    expect(main).not.toContain('Getting Started')

    // Between two things that stay, only the example goes.
    const between = proposeMain(
      '#show: t.with(title: "X")\n#include "chapters/sample.typ"\n#titlepage("Sample")\n#outline()\n\n= A\n',
    )
    expect(between).toContain('#show: t.with(title: meta.title)\n#outline()\n\n#body\n')
  })

  it('makes something of a starter that applies nothing', () => {
    expect(proposeMain('= Hello\n\nText.\n')).toBe(PLAIN_MAIN)
    expect(proposeMain('')).toBe(PLAIN_MAIN)
    expect(proposeMain('#import "lib.typ": *\r\n\r\n= A\r\n')).toBe(
      '#import "lib.typ": *\n#import "ezetta/project.typ": meta, body, defaults\n#show: defaults\n\n#body\n\n#meta.bibliography\n',
    )
  })
})
