import { describe, expect, it } from 'vitest'
import { analyzeSheet, countWords, countWordsBetween } from './text'

describe('text that ends inside content that is not closed', () => {
  // These once never ended: an unclosed `#name[` at the end of an unclosed `#name[`.
  const unfinished = [
    '#a[#b[',
    'Text #footnote[Notiz #emph[',
    '#footnote[#quote[',
    '#quote[#quote(block: true)[',
    '#link("u")[#sub[#smallcaps[',
    '#a[x #b[y #c[',
    '#a[#b[\n',
    '#a(#b[',
  ]

  it('counts the words and ends', () => {
    for (const text of unfinished) expect(typeof countWords(text), text).toBe('number')
    expect(countWords('Text #footnote[Notiz #emph[')).toBe(1)
    expect(countWords('Eins #emph[zwei #strong[')).toBe(2)
  })

  it('analyzes the sheet and ends', () => {
    for (const text of unfinished) expect(analyzeSheet(text), text).toBeTruthy()
    const stats = analyzeSheet('Text #footnote[Notiz #emph[')
    expect(stats.words).toBe(1)
    expect(stats.footnoteWords).toBe(1)
  })
})

describe('text that nests without end', () => {
  it('counts code nested deeper than the stack would hold', () => {
    const nested = `Eins #f${'('.repeat(20000)}${')'.repeat(20000)} zwei`
    expect(countWords(nested)).toBe(2)
    expect(analyzeSheet(nested).words).toBe(2)
  })

  it('counts content nested in calls up to a depth, and passes over what lies deeper', () => {
    const nested = (depth: number): string =>
      `Eins ${'#f[a '.repeat(depth)}${']'.repeat(depth)} zwei`
    expect(countWords(nested(50))).toBe(52)
    expect(countWords(nested(20000))).toBe(102)
    expect(analyzeSheet(nested(5000)).words).toBe(102)
  })
})

describe('countWords', () => {
  it('counts plain prose, including umlauts and numbers', () => {
    expect(countWords('Die Größe wächst um 12 Prozent.')).toBe(6)
  })

  it('treats hyphenated and apostrophe words as one word', () => {
    expect(countWords("Hand-in-Hand don't l’art")).toBe(3)
  })

  it('ignores markup characters', () => {
    expect(countWords('= Titel <sec-intro>\n\n_betont_ und *wichtig*\n\n- Punkt\n+ eins')).toBe(6)
  })

  it('ignores block and line comments', () => {
    expect(countWords('eins /* zwei drei */ vier // fünf sechs\nsieben')).toBe(3)
  })

  it('handles nested block comments', () => {
    expect(countWords('a /* b /* c */ d */ e')).toBe(2)
  })

  it('ignores math and raw text', () => {
    expect(countWords('Die Größe $x^2 + y$ und $ E = m c^2 $ gilt `code span` ende')).toBe(5)
    expect(countWords('vor\n```\nraw block words\n```\nnach')).toBe(2)
  })

  it('counts a citation or reference as one word and drops its locator', () => {
    expect(countWords('Siehe @smith2020[S. 14] und @fig-stichprobe.')).toBe(4)
    expect(countWords('Wie #cite(<smith2020>, supplement: [S. 14]) zeigt')).toBe(3)
  })

  it('ignores labels', () => {
    expect(countWords('Text <fig-a> mehr')).toBe(2)
  })

  it('counts highlights as plain text', () => {
    expect(countWords('Die Stichprobe war ::zielgerichtet:: breit.')).toBe(5)
  })

  it('counts a bare URL as one word and does not treat // in it as a comment', () => {
    expect(countWords('Siehe https://example.org/a//b danach noch zwei')).toBe(5)
  })

  it('counts link text but not the target', () => {
    expect(countWords('Ein #link("https://example.org")[guter Link] hier')).toBe(4)
  })

  it('counts quote body text', () => {
    expect(countWords('#quote(block: true)[Zitierter Text hier.] Danach')).toBe(4)
  })

  it('skips figure and table arguments, including captions', () => {
    expect(
      countWords(
        'Vor\n#figure(\n  image("assets/a.png", width: 80%),\n  caption: [Beschriftung hier],\n) <fig-a>\nNach',
      ),
    ).toBe(2)
  })

  it('skips set, show, and let lines', () => {
    expect(countWords('#set text(size: 12pt)\n#let x = [a b c]\nEin Satz')).toBe(2)
  })

  it('is not confused by quotes and brackets inside content blocks', () => {
    expect(countWords('#quote[Er sagte "hallo] danach')).toBe(4)
  })

  it('survives unbalanced input without throwing', () => {
    for (const text of [
      '#figure(',
      '#footnote[offen',
      '/* offen',
      '$ offen',
      '`offen',
      '@',
      '#',
      '<',
      '\\',
    ]) {
      expect(() => countWords(text)).not.toThrow()
    }
  })

  it('counts the words after an address that is no web address', () => {
    // The line goes on behind the two slashes: "und mehr" are words of it.
    expect(countWords('Siehe ftp://host/pub und mehr.')).toBe(
      countWords('Siehe ftp://host/pub') + 2,
    )
    expect(countWords('Text // eine Notiz')).toBe(1)
  })

  it('does not count escaped characters as words', () => {
    expect(countWords('\\#kein \\@wort')).toBe(2)
  })
})

describe('footnotes', () => {
  it('counts footnote text separately from the body', () => {
    const stats = analyzeSheet('Text im Absatz.#footnote[Eine Notiz mit @smith2020.] Weiter.')
    expect(stats.words).toBe(4)
    expect(stats.footnoteWords).toBe(4)
  })

  it('handles nested brackets and citations inside footnotes', () => {
    const stats = analyzeSheet('A#footnote[Siehe [Anhang] und #link("x")[Link] hier] B')
    expect(stats.words).toBe(2)
    expect(stats.footnoteWords).toBe(5)
  })

  it('does not count comments inside footnotes', () => {
    expect(analyzeSheet('A#footnote[eins /* zwei */ drei]').footnoteWords).toBe(2)
  })
})

describe('characters', () => {
  const chars = (text: string): number => analyzeSheet(text).chars

  it('counts letters, punctuation and the spaces between words', () => {
    const stats = analyzeSheet('Die Größe wächst um 12 Prozent.')
    expect(stats.chars).toBe(31)
    expect(stats.spaces).toBe(5)
  })

  it('counts a run of spaces and a single line break as one space', () => {
    expect(chars('eins   zwei\ndrei')).toBe(14)
    expect(chars('eins \\\nzwei')).toBe(9)
  })

  it('counts nothing between paragraphs, headings and list items', () => {
    expect(chars('= Titel\nText\n\n  \nMehr')).toBe(13)
    expect(chars('- eins\n- zwei\n+ drei\n/ Begriff: vier\n1. fünf')).toBe(29)
  })

  it('leaves out markup, comments, labels, math and raw text', () => {
    expect(chars('_betont_ und *wichtig* <sec-x>')).toBe(18)
    expect(chars('a /* b */ c // d\ne')).toBe(5)
    expect(chars('Wert $x^2$ und `code` ende')).toBe(13)
    expect(chars('a ::b:: c')).toBe(5)
  })

  it('counts dashes, ellipses, escapes and a non-breaking space as one character', () => {
    expect(chars('a--b---c...')).toBe(6)
    const stats = analyzeSheet('S.~5 \\* \\u{1F600}')
    expect(stats.chars).toBe(8)
    expect(stats.spaces).toBe(3)
    expect(chars('Silben-?trennung')).toBe(14)
  })

  it('counts a citation or reference as long as its key, without its locator', () => {
    expect(chars('Siehe @kant[S. 14].')).toBe(11)
    expect(chars('Wie #cite(<kant>, supplement: [S. 14]) zeigt')).toBe(14)
  })

  it('counts a character with a combining mark, and one outside the basic plane, once', () => {
    expect(chars('a\u0308b 😀')).toBe(4)
  })

  it('counts the characters of footnotes apart from the body', () => {
    const stats = analyzeSheet('Text.#footnote[Eine Notiz.] Weiter.')
    expect(stats.chars).toBe(13)
    expect(stats.footnoteChars).toBe(11)
    expect(stats.spaces).toBe(2)
  })

  it('leaves out the arguments of a figure, as the words do', () => {
    expect(chars('Vor\n\n#figure(image("a.png"), caption: [Ein Bild])\n\nNach')).toBe(7)
  })
})

describe('footnote summary', () => {
  it('counts notes, and the notes after the last level-1 heading', () => {
    const stats = analyzeSheet('A#footnote[a]\n\n= H\n\nB#footnote[b] C#footnote[c]')
    expect(stats.footnotes).toBe(3)
    expect(stats.footnotesAfterChapter).toBe(2)
    const plain = analyzeSheet('A#footnote[a]')
    expect(plain.footnotes).toBe(1)
    expect(plain.footnotesAfterChapter).toBeNull()
    expect(analyzeSheet('Kein Hinweis').footnotes).toBe(0)
  })
})

describe('figure count', () => {
  it('counts figures with an image and a caption that has words, not bare or inline images or tables', () => {
    const text =
      '#figure(image("a.png"), caption: [x])\n\n#image("b.png")\n\nText #box(image("c.png"))\n\n#figure(table([a]), caption: [t])\n\n#figure(image("d.png"))\n\n#figure(image("e.png"), caption: [ ])'
    expect(analyzeSheet(text).figures).toBe(1)
    expect(analyzeSheet('Kein Bild').figures).toBe(0)
  })
})

describe('title and preview', () => {
  it('are carried in the statistics', () => {
    const stats = analyzeSheet('= Einleitung <sec-a>\n\nDer erste Absatz beginnt hier.\n')
    expect(stats.title).toBe('Einleitung')
    expect(stats.preview).toEqual([
      [1, 'Einleitung'],
      [0, 'Der erste Absatz beginnt hier.'],
    ])
  })

  it('are empty for an empty sheet', () => {
    expect(analyzeSheet('')).toMatchObject({ title: '', preview: [] })
  })
})

describe('analyzeSheet: tables', () => {
  it('counts the tables that are numbered: those in a figure whose caption has words', () => {
    const stats = analyzeSheet(
      '#figure(table(columns: 1, [a]), caption: [C]) <tbl-a>\n\n#table(columns: 1, [b])\n\n#figure(table(columns: 1, [c])) <tbl-b>\n',
    )
    expect(stats.tables).toBe(1)
    expect(stats.targets.map(([kind, label]) => [kind, label])).toEqual([['tbl', 'tbl-a']])
  })
})

describe('analyzeSheet: citations', () => {
  it('reports every citation and the markers, for the list of works', () => {
    const stats = analyzeSheet(
      'Erst @a und @b[S. 1]. #footnote[Mit @c.] /*#cite-needed*/ und @a/*#check*/.',
    )
    expect(stats.citations.map(([key]) => key)).toEqual(['a', 'b', 'c', 'a'])
    expect(stats.missingCitations).toHaveLength(1)
    expect(stats.citationChecks).toHaveLength(1)
  })

  it('has none for a sheet without any', () => {
    const stats = analyzeSheet('Nur Text mit mail@example.org.')
    expect(stats.citations).toEqual([])
    expect(stats.missingCitations).toEqual([])
  })
})

describe('countWordsBetween', () => {
  /** The words of the part between the two bars. */
  const selected = (marked: string): number => {
    const from = marked.indexOf('|')
    const to = marked.indexOf('|', from + 1) - 1
    return countWordsBetween(marked.replaceAll('|', ''), from, to)
  }

  it('counts the words of the part, also those it only touches', () => {
    expect(selected('eins |zwei drei| vier')).toBe(2)
    expect(selected('eins zw|ei dr|ei vier')).toBe(2)
    expect(selected('eins| |zwei')).toBe(0)
    expect(selected('eins ||zwei')).toBe(0)
  })

  it('counts the whole text as countWords does', () => {
    const text =
      '= Titel <sec-a>\n\n_Eins_ @kant[S. 7] #cite(<b>)#footnote[Zwei drei.] /* vier */ fünf\n'
    expect(countWordsBetween(text, 0, text.length)).toBe(countWords(text))
  })

  it('reads a part as what it is in the text, wherever it begins', () => {
    expect(selected('eins /* zwei |drei vier */ fünf| sechs')).toBe(1)
    expect(selected('#link("https://a.b/|c d")[ein Wort]| mehr')).toBe(2)
    expect(selected('Siehe @smith2020[S. |14] und| mehr')).toBe(1)
    expect(selected('$a + |b$ gilt| hier')).toBe(1)
  })

  it('leaves notes out of the text around them, and counts them on their own', () => {
    expect(selected('|Wort#footnote[Eine Notiz.] und| mehr')).toBe(2)
    expect(selected('Wort#footnote[|Eine kleine| Notiz.]')).toBe(2)
  })
})
