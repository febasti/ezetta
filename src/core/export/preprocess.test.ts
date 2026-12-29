import { describe, expect, it } from 'vitest'
import { preprocessSheet } from './preprocess'
import type { PreprocessOptions } from './preprocess'

const OPTIONS: PreprocessOptions = {
  marks: 'hide',
  comments: 'remove',
  headingText: (label) => (label === 'sec-a' ? 'Abschnitt 2.1' : null),
}
const run = (text: string, options: Partial<PreprocessOptions> = {}) =>
  preprocessSheet(text, { ...OPTIONS, ...options })
const lines = (text: string): number => text.split('\n').length

describe('what is text in the editor', () => {
  it('is text in the copy that is compiled: an e-mail address, an address with two slashes', () => {
    const source = 'Mail an name@example.com oder ftp://host/pub, siehe @kant1781.\n'
    expect(run(source).text).toBe(
      'Mail an name\\@example.com oder ftp:\\//host/pub, siehe @kant1781.\n',
    )
    // The lines keep their numbers.
    expect(lines(run(source).text)).toBe(lines(source))
  })
})

describe('highlights', () => {
  it('hide: only the marks go, and the text stays', () => {
    const { text, counts } = run('Ein ::markiertes:: Wort und ::noch eins::.\n')
    expect(text).toBe('Ein markiertes Wort und noch eins.\n')
    expect(counts.highlights).toBe(2)
  })

  it('show: they become #highlight[…]', () => {
    expect(run('Ein ::Wort:: da.', { marks: 'show' }).text).toBe('Ein #highlight[Wort] da.')
  })

  it('a highlighted term of a term list keeps its colon', () => {
    const source = '/ ::Begriff::: Erklärung'
    expect(run(source, { marks: 'show' }).text).toBe('/ #highlight[Begriff]: Erklärung')
    expect(run(source).text).toBe('/ Begriff: Erklärung')
  })

  it('are read in a caption, a cell and the source of a quote too', () => {
    const source =
      '#figure(\n  table(columns: 2, [::a::], [b]),\n  caption: [Das ::ist:: so],\n)\n\n' +
      '#quote(block: true, attribution: [::vgl.:: @k])[Text]'
    expect(run(source).text).not.toContain('::')
    const { text, counts } = run(source, { marks: 'show' })
    expect(text).toContain('[#highlight[a]], [b]')
    expect(text).toContain('caption: [Das #highlight[ist] so]')
    expect(text).toContain('attribution: [#highlight[vgl.] ')
    expect(counts.highlights).toBe(3)
  })

  it('keep the line breaks of a highlight that crosses lines', () => {
    const input = 'Ein ::langes\nWort:: da.\n'
    for (const marks of ['hide', 'show'] as const)
      expect(lines(run(input, { marks }).text)).toBe(lines(input))
  })

  it('are left alone in code, raw text, math, and strings', () => {
    const input = '`::a::` und $::b::$ und #let x = "::c::"\n'
    expect(run(input).text).toBe(input)
  })
})

describe('comments', () => {
  it('stay Typst comments when removed, and are counted; the app’s own markers are not comments', () => {
    const input =
      'Text /* prüfen */ mehr // Notiz\n@smith2020/*#check: Seite*/ und/*#cite-needed*/ ok.\n'
    const result = run(input)
    expect(result.text).toBe(input)
    expect(result.counts).toMatchObject({ comments: 2, checks: 1, missingCitations: 1 })
    // Where each of them stands, in the order of the text.
    expect(result.open).toEqual([
      { kind: 'comment', line: 1 },
      { kind: 'comment', line: 1 },
      { kind: 'check', line: 2 },
      { kind: 'missing', line: 2 },
    ])
  })

  it('become footnotes for a review, with nothing in them read as markup', () => {
    const { text } = run('Satz /* Siehe @smith2020 und #strong[x] [eckig] */ Ende.\n', {
      comments: 'footnote',
    })
    expect(text).toBe('Satz #footnote[Siehe \\@smith2020 und \\#strong\\[x\\] \\[eckig\\]] Ende.\n')
  })

  it('are words also where a line of them begins like a heading or a list', () => {
    const source = 'A /* = wichtig */ B /* + mehr\n1. erstens\n  = auch */ C // - Strich\n'
    expect(run(source, { comments: 'footnote' }).text).toBe(
      'A #footnote[\\= wichtig] B #footnote[\\+ mehr\n1\\. erstens\n  \\= auch] C #footnote[\\- Strich]\n',
    )
  })

  it('keep their line breaks as footnotes, and a line comment keeps its line', () => {
    const input = 'A /* eins\nzwei */ B // drei\nC\n'
    const { text } = run(input, { comments: 'footnote' })
    expect(lines(text)).toBe(lines(input))
    expect(text).toContain('#footnote[drei]')
    expect(text.endsWith('\nC\n')).toBe(true)
  })

  it('keep the lines their numbers when a comment opens and closes on lines of its own', () => {
    const input = 'A\n/*\neins\n*/\nB @sec-fehlt\n'
    const { text, problems } = run(input, { comments: 'footnote' })
    expect(lines(text)).toBe(lines(input))
    expect(text).toBe('A\n#footnote[eins]/*\n\n*/\nB @sec-fehlt\n')
    expect(problems).toMatchObject([{ label: 'sec-fehlt', line: 5 }])
  })

  it('do not become a footnote inside a footnote, and the markers never do', () => {
    const input = 'A #footnote[Note /* innen */ Text] B /*#cite-needed*/\n'
    expect(run(input, { comments: 'footnote' }).text).toBe(input)
  })

  it('leave an empty comment alone', () => {
    expect(run('A /**/ B', { comments: 'footnote' }).text).toBe('A /**/ B')
  })
})

describe('references to headings', () => {
  it('become links with the text the app worked out, in both forms', () => {
    const { text, problems } = run('Siehe @sec-a und #ref(<sec-a>) sowie @sec-a[dort].\n')
    expect(text).toBe(
      'Siehe #link(<sec-a>)[Abschnitt 2.1] und #link(<sec-a>)[Abschnitt 2.1] sowie #link(<sec-a>)[dort].\n',
    )
    expect(problems).toEqual([])
  })

  it('print the title of a heading as words, also where it held code or an escaped character', () => {
    const headingText = () => '„Die Direktive #include für *alle* $x$“'
    const { text } = run('Siehe @sec-a und @sec-a[den `#include`-Abschnitt].\n', { headingText })
    expect(text).toBe(
      'Siehe #link(<sec-a>)[„Die Direktive \\#include für \\*alle\\* \\$x\\$“] und #link(<sec-a>)[den `#include`-Abschnitt].\n',
    )
  })

  it('are found in a caption and in the cells of a table too', () => {
    const source = [
      '#figure(',
      '  table(',
      '    columns: 2,',
      '    table.header[Was][Wo],',
      '    [Aufbau], [@sec-a],',
      '    table.cell(colspan: 2)[siehe @fig-weg und @sec-fehlt],',
      '  ),',
      '  caption: [Wie in @sec-a[dort] und @fig-weg],',
      ') <tbl-x>',
      '',
    ].join('\n')
    const { text, problems } = run(source, {
      elsewhere: (label) => (label === 'fig-weg' ? 'Abbildung 3' : null),
    })
    expect(text).toBe(
      [
        '#figure(',
        '  table(',
        '    columns: 2,',
        '    table.header[Was][Wo],',
        '    [Aufbau], [#link(<sec-a>)[Abschnitt 2.1]],',
        '    table.cell(colspan: 2)[siehe Abbildung 3 und @sec-fehlt],',
        '  ),',
        '  caption: [Wie in #link(<sec-a>)[dort] und Abbildung 3],',
        ') <tbl-x>',
        '',
      ].join('\n'),
    )
    expect(problems).toEqual([{ kind: 'reference', label: 'sec-fehlt', line: 6 }])
  })

  it('are reported, and left as they are, when no heading has the label', () => {
    const { text, problems } = run('A\n\nSiehe @sec-fehlt.\n')
    expect(text).toContain('@sec-fehlt')
    expect(problems).toEqual([{ kind: 'reference', label: 'sec-fehlt', line: 3 }])
  })

  it('leave references to figures, tables, and equations to Typst', () => {
    const input = 'Siehe @fig-a und @tbl-b und @eq-c.\n'
    expect(run(input).text).toBe(input)
  })
})

describe('images', () => {
  it('leaves a placeholder frame as it is: it has no file to find', () => {
    const doc = '#figure(rect(width: 100%, height: 6cm), caption: [X]) <fig-k4x9tm>\n'
    expect(run(doc).text).toContain('rect(width: 100%, height: 6cm)')
  })

  it('get a path from the root of the project, in every form', () => {
    const { text } = run(
      '#figure(image("assets/a.png", width: 80%), caption: [X]) <fig-a>\n\n#image("assets/b.png")\n\nText #box(image("assets/c.png", height: 1em))\n',
    )
    expect(text).toContain('image("/assets/a.png", width: 80%)')
    expect(text).toContain('#image("/assets/b.png")')
    expect(text).toContain('image("/assets/c.png", height: 1em)')
  })

  it('leave an absolute path and an address alone', () => {
    const input = '#image("/assets/a.png")\n\n#image("https://x.org/a.png")\n'
    expect(run(input).text).toBe(input)
  })
})

describe('everything together', () => {
  it('keeps the number of lines whatever it does', () => {
    const input = [
      '= Titel <sec-a>',
      '',
      'Ein ::Satz:: mit @sec-a und /* Notiz',
      'über zwei Zeilen */ Ende #footnote[Fuß ::x::].',
      '',
      '#image("assets/a.png")',
    ].join('\n')
    for (const marks of ['hide', 'show'] as const)
      for (const comments of ['remove', 'footnote'] as const)
        expect(lines(run(input, { marks, comments }).text)).toBe(lines(input))
  })
})

describe('dividers', () => {
  it('become the marker the template draws, on the same line', () => {
    const input = 'Davor.\n\n#divider()\n\nDanach.\n'
    const { text } = run(input)
    expect(text).toBe('Davor.\n\n#metadata("divider")<divider>\n\nDanach.\n')
    expect(lines(text)).toBe(lines(input))
  })

  it('leave a call with arguments or content, and a divider in raw text, as they are', () => {
    for (const input of ['#divider(x)\n', '#divider()[Text]\n', '`#divider()`\n'])
      expect(run(input).text).toBe(input)
  })
})

describe('figures with a role', () => {
  const OPEN = (role: string, focus = '50%, 50%'): string =>
    `#metadata((role: "${role}", focus: (${focus}), body: [`
  const CLOSE = '])) <ezetta-placed>'
  const GRID = (role: string, level = false): string =>
    `#metadata((role: "${role}", focus: (50%, 50%), level: ${level}, body: [`

  it('are put into the marker the template sets, with their label inside it', () => {
    const figure = '#figure(\n  image("/a.png"),\n  caption: [Ein Bild],\n) <fig-a>'
    const input = `Davor.\n\n${figure} /* #layout: text-and-margin */\n\nDanach.\n`
    const { text, counts } = run(input)
    expect(text).toBe(
      `Davor.\n\n${OPEN('text-and-margin')}${figure}${CLOSE} /* #layout: text-and-margin */\n\nDanach.\n`,
    )
    expect(lines(text)).toBe(lines(input))
    // The comment is the figure's: it is no comment of the writer's, and never a footnote.
    expect(counts.comments).toBe(0)
    expect(run(input, { comments: 'footnote' }).text).toBe(text)
  })

  it('carry the part of the picture that stays', () => {
    expect(
      run('#figure(image("/a.png"), caption: [A]) /* #layout: full-page 30% 60% */').text,
    ).toBe(
      `${OPEN('full-page', '30%, 60%')}#figure(image("/a.png"), caption: [A])${CLOSE} /* #layout: full-page 30% 60% */`,
    )
  })

  it('are a picture by itself, a table or a listing too, with what else the export changes', () => {
    expect(run('#image("a.png") /* #layout: page-width */').text).toBe(
      `${OPEN('page-width')}#image("/a.png")${CLOSE} /* #layout: page-width */`,
    )
    expect(run('#figure(table(columns: 1, [a])) <tbl-a> /* #layout: own-page */').text).toBe(
      `${OPEN('own-page')}#figure(numbering: none, table(columns: 1, [a])) <tbl-a>${CLOSE} /* #layout: own-page */`,
    )
    const listing = '#figure(caption: [Code])[\n```\nx\n```\n] <lst-a>'
    expect(run(`${listing} /* #layout: text-and-margin */`).text).toBe(
      `${OPEN('text-and-margin')}${listing}${CLOSE} /* #layout: text-and-margin */`,
    )
  })

  it('are a grid of figures in every case, which the template makes: with the role "standard" without one', () => {
    const grid = (second: string, columns = '2'): string =>
      `#grid(\n  columns: ${columns},\n  [#figure(image("/a.png"), caption: [A]) <fig-a>],\n  [${second}],\n)`
    const input = `Davor.\n\n${grid('#figure(image("/b.png"), caption: []) <fig-b>')}\n\nDanach.\n`
    const { text } = run(input)
    // A figure in a cell whose caption has no words has no number, as anywhere.
    expect(text).toBe(
      `Davor.\n\n${GRID('standard')}${grid('#figure(image("/b.png"), numbering: none) <fig-b>')}${CLOSE}\n\nDanach.\n`,
    )
    expect(lines(text)).toBe(lines(input))
    expect(run(`${grid('#image("b.png")')} /* #layout: page-width */`).text).toBe(
      `${GRID('page-width')}${grid('#image("/b.png")')}${CLOSE} /* #layout: page-width */`,
    )
    // With `auto` columns the pictures of a row are equally high: the marker says so, since the
    // compiler holds a number of columns as so many `auto` columns too.
    expect(run(grid('#image("b.png")', '(auto, auto)')).text).toBe(
      `${GRID('standard', true)}${grid('#image("/b.png")', '(auto, auto)')}${CLOSE}`,
    )
  })

  it('are a figure in parts once, with its label inside the marker, and its parts keep their captions', () => {
    const parts =
      '#figure(caption: [Beide])[#grid(\n  columns: 2,\n  [#figure(image("/a.png"), caption: [A]) <fig-a>],\n  [#figure(image("/b.png"), caption: []) <fig-b>],\n)] <fig-ab>'
    // A part has its letter without words too: its empty caption stays for the template.
    expect(run(`${parts} /* #layout: own-page */`).text).toBe(
      `${GRID('own-page')}${parts}${CLOSE} /* #layout: own-page */`,
    )
    expect(run(parts).text).toBe(`${GRID('standard')}${parts}${CLOSE}`)
    // Without words in the caption of the whole the cells are figures by themselves.
    expect(run(parts.replace('[Beide]', '[]')).text).toBe(
      `${GRID('standard')}${parts.replace('caption: [Beide]', 'numbering: none').replace('caption: []) <fig-b>', 'numbering: none) <fig-b>')}${CLOSE}`,
    )
    // A template that is not the app's gets the grid as the sheet has it.
    expect(run(parts, { standard: { root: '/ezetta' } }).text).toBe(
      parts.replaceAll('image("/', 'image("/ezetta/'),
    )
  })

  it('stay as they are beside text, with a role that is not known, and with another comment', () => {
    for (const input of [
      'Text #image("/a.png") /* #layout: margin */',
      '#image("/a.png") /* #layout: margin */ und Text',
      '#image("/a.png") /* #layout: across-the-spread */',
      '#image("/a.png") /* später größer */',
      '#image("/a.png")\n/* #layout: margin */',
      '/* #layout: margin */',
    ])
      expect(run(input).text, input).toBe(input)
  })

  it('are set as any other for a template that is not the app’s', () => {
    const { text } = run('#image("a.png") /* #layout: margin */', { standard: { root: '/ezetta' } })
    expect(text).toBe('#image("/ezetta/a.png") /* #layout: margin */')
  })
})

describe('translations', () => {
  const ORIGINAL = '#quote(block: true)[Original]'
  const TRANSLATION = '#quote(block: true)[Übersetzung] <translation>'

  it('keep their label right behind a block quote', () => {
    const text = `${ORIGINAL}\n\n${TRANSLATION}\n`
    expect(run(text).text).toBe(text)
  })

  it('lose it with no block quote right before them, and print as one', () => {
    expect(run(`Text.\n\n${TRANSLATION}\n`).text).toBe(
      'Text.\n\n#quote(block: true)[Übersetzung]\n',
    )
    expect(run(`${ORIGINAL} <epigraph>\n\n${TRANSLATION}`).text).toBe(
      `${ORIGINAL} <epigraph>\n\n#quote(block: true)[Übersetzung]`,
    )
  })
})

describe('figures without a caption', () => {
  it('are not numbered: an empty caption is taken out, and one that is missing is said so', () => {
    expect(run('#figure(\n  image("/a.png"),\n  caption: [],\n) <fig-a>\n').text).toBe(
      '#figure(\n  image("/a.png"),\n  numbering: none,\n) <fig-a>\n',
    )
    expect(run('#figure(table(columns: 1, [a])) <tbl-a>').text).toBe(
      '#figure(numbering: none, table(columns: 1, [a])) <tbl-a>',
    )
    expect(run('#figure(caption: [ ])[\n```\nx\n```\n] <lst-a>').text).toBe(
      '#figure(numbering: none)[\n```\nx\n```\n] <lst-a>',
    )
  })

  it('keep the lines of a caption that held only line breaks', () => {
    const input = '#figure(\n  image("/a.png"),\n  caption: [\n  ],\n)\nText\n'
    const { text } = run(input)
    expect(text).toContain('numbering: none')
    expect(text).not.toContain('caption')
    expect(lines(text)).toBe(lines(input))
  })

  it('leave a figure whose caption has words, and one that says its numbering, as they are', () => {
    for (const input of [
      '#figure(\n  image("/a.png"),\n  caption: [Ein Bild],\n) <fig-a>',
      '#figure(image("/a.png"), caption: [$x$])',
      '#figure(image("/a.png"), caption: titel)',
      '#figure(image("/a.png"), numbering: "I")',
    ])
      expect(run(input).text).toBe(input)
  })

  it('cannot be referred to: the reference is a problem, and prints as its label with a question mark', () => {
    const { text, problems } = run('Text\nSiehe @fig-a und @fig-b.', {
      unnumbered: (label) => label === 'fig-a',
    })
    expect(problems).toEqual([{ kind: 'reference', label: 'fig-a', line: 2 }])
    expect(text).toContain('[\\[fig\\-a?\\]]')
    expect(text).toContain('und @fig-b.')
  })
})

describe('a reference to a label that nothing has', () => {
  it('is a problem, in the text and in a caption, and stays as it is written', () => {
    const input =
      'Siehe @fig-weg und @fig-da.\n\n#figure(image("/a.png"), caption: [Wie @tbl-weg zeigt]) <fig-da>\n'
    const { text, problems } = run(input, { missing: (label) => label.endsWith('-weg') })
    expect(problems).toEqual([
      { kind: 'reference', label: 'fig-weg', line: 1 },
      { kind: 'reference', label: 'tbl-weg', line: 3 },
    ])
    expect(text).toBe(input)
  })

  it('is said once for a heading, and what leads into a sheet that is left out is no such reference', () => {
    const { text, problems } = run('Siehe @sec-weg, @fig-dort und @fig-weg.', {
      missing: () => true,
      elsewhere: (label) => (label === 'fig-dort' ? 'Abbildung 2' : null),
    })
    expect(problems).toEqual([
      { kind: 'reference', label: 'sec-weg', line: 1 },
      { kind: 'reference', label: 'fig-weg', line: 1 },
    ])
    expect(text).toContain('Abbildung 2 und @fig-weg.')
  })
})

describe('for a template that is not the app’s', () => {
  const standard = { standard: { root: '/ezetta' } }

  it('leaves a divider Typst’s own', () => {
    const input = 'Davor.\n\n#divider()\n\nDanach.\n'
    expect(run(input, standard).text).toBe(input)
  })

  it('leaves a reference to a heading Typst’s own, and makes a link of one with words of its own', () => {
    const { text, problems } = run('Siehe @sec-a und #ref(<sec-a>) sowie @sec-a[dort].\n', standard)
    expect(text).toBe('Siehe @sec-a und #ref(<sec-a>) sowie #link(<sec-a>)[dort].\n')
    expect(problems).toEqual([])
  })

  it('still reports a reference to a heading that is not there', () => {
    const { problems } = run('Siehe @sec-fehlt.\n', standard)
    expect(problems).toEqual([{ kind: 'reference', label: 'sec-fehlt', line: 1 }])
  })

  it('finds the pictures in their folder, however the sheet names them', () => {
    const { text } = run(
      '#image("assets/a.png")\n\n#image("/assets/b.png")\n\n#image("./assets//c d.png")\n',
      standard,
    )
    expect(text).toContain('#image("/ezetta/assets/a.png")')
    expect(text).toContain('#image("/ezetta/assets/b.png")')
    expect(text).toContain('#image("/ezetta/assets/c d.png")')
  })

  it('leaves an address and a path out of the project alone', () => {
    const input = '#image("https://x.org/a.png")\n\n#image("../other/a.png")\n'
    expect(run(input, standard).text).toBe(input)
  })

  it('does everything else as always', () => {
    const { text } = run('Ein ::Wort:: /* weg */ und @fehlt.\n', {
      ...standard,
      unknownWork: (key) => key === 'fehlt',
    })
    expect(text).toContain('Ein Wort')
    expect(text).toContain('[\\[fehlt?\\]]')
  })
})

describe('citations the app formatted itself', () => {
  it('puts a mark in place of each, and a label behind a note that holds one', () => {
    const input = 'Eins @kant[S. 5] und #cite(<a>,\n  form: none).#footnote[Vgl. @kant.] Ende.\n'
    const note = input.indexOf('#footnote')
    const { text } = run(input, {
      cited: {
        cites: [
          { from: input.indexOf('@kant'), to: input.indexOf(' und'), index: 0 },
          { from: input.indexOf('#cite'), to: input.indexOf('.#footnote'), index: null },
          { from: input.lastIndexOf('@kant'), to: input.lastIndexOf('@kant') + 5, index: 1 },
        ],
        notes: [{ at: input.indexOf(' Ende'), unit: 2 }],
      },
    })
    expect(text).toBe(
      'Eins #metadata(0)<ezetta-cite> und \n.#footnote[Vgl. #metadata(1)<ezetta-cite>.]<ezetta-fn-2> Ende.\n',
    )
    expect(note).toBeGreaterThan(0)
    expect(lines(text)).toBe(lines(input))
  })

  it('keeps a citation as it is written for a template that is not the app’s, in a box', () => {
    const input = 'Eins #[vgl. @kant[S. 5]] und #cite(<a>, form: none).\n'
    const { text } = run(input, {
      standard: { root: '/ezetta' },
      cited: {
        cites: [
          { from: input.indexOf('#[vgl.'), to: input.indexOf(' und'), index: 0 },
          { from: input.indexOf('#cite'), to: input.lastIndexOf('.'), index: null },
        ],
        notes: [],
      },
    })
    expect(text).toBe(
      'Eins #box[#metadata(0)#[vgl. @kant[S. 5]]]<ezetta-cited> und #box[#metadata(none)#cite(<a>, form: none)]<ezetta-cited>.\n',
    )
  })

  it('writes a work’s bare label as content in brackets', () => {
    const input = '#quote(block: true, attribution: <kant>)[Zitat.]\n'
    const cited = {
      cites: [{ from: input.indexOf('<kant>'), to: input.indexOf(')['), index: 0, label: 'kant' }],
      notes: [],
    }
    expect(run(input, { cited }).text).toBe(
      '#quote(block: true, attribution: [#metadata(0)<ezetta-cite>])[Zitat.]\n',
    )
    expect(run(input, { cited, standard: { root: '/ezetta' } }).text).toBe(
      '#quote(block: true, attribution: [#box[#metadata(0)#cite(<kant>)]<ezetta-cited>])[Zitat.]\n',
    )
  })
})
