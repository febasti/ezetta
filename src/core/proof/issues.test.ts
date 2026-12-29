import { describe, expect, it } from 'vitest'
import { parseTypst } from '../typst/parser'
import { quoteMarks } from '../typst/quoteStyle'
import { smartGlyph } from '../typst/smartQuotes'
import type { SmartMark } from '../typst/smartQuotes'
import { proofUnits } from './extract'
import {
  CONTEXT_CHARS,
  contextParts,
  categoryOf,
  checkerLanguage,
  ignoreKey,
  isCheckedLanguage,
  issuesOf,
  keepIssue,
  languageChoices,
  parseDictionary,
  withWord,
} from './issues'
import type { CheckerMatch, IssueFilter } from './issues'

const match = (offset: number, length: number, rule = 'R', type = 'misspelling'): CheckerMatch => ({
  offset,
  length,
  message: 'm',
  replacements: [{ value: 'x' }],
  rule: { id: rule, description: 'd', issueType: type, category: { id: 'TYPOS', name: 'Typos' } },
})
const stand = { citation: () => 'Smith 2020', reference: () => 'Abbildung 1' }
const FILTER: IssueFilter = {
  words: new Set(),
  disabledRules: new Set(),
  disabledCategories: new Set(),
  ignored: new Set(),
}

describe('issuesOf', () => {
  it('puts the checker’s offsets into the source', () => {
    const doc = 'Eins.\n\nEin Tesst und @smith2020 hier.\n'
    const unit = proofUnits(parseTypst(doc), doc, stand)[1]!
    const [issue] = issuesOf(unit, [match(4, 5)], doc)
    expect(doc.slice(issue!.from, issue!.to)).toBe('Tesst')
    expect(issue).toMatchObject({ text: 'Tesst', category: 'spelling', footnote: false })
    expect(issue!.context).toBe('Ein Tesst und Smith 2020 hier.')
  })

  it('offers a suggestion for a word with a typed apostrophe, not for one with a quotation mark', () => {
    const doc = "Qual'è il 'tema' scelto? E' vero, cosi*'* no.\n"
    const quote = (mark: SmartMark) => smartGlyph(mark, quoteMarks('en'))
    const unit = proofUnits(parseTypst(doc), doc, { ...stand, quote })[0]!
    const offered = (text: string) =>
      issuesOf(unit, [match(doc.indexOf(text), text.length)], doc)[0]!.replacements
    expect(offered("Qual'è")).toEqual(['x'])
    expect(offered("E'")).toEqual(['x'])
    expect(offered("tema'")).toEqual([])
    expect(offered("cosi*'")).toEqual([])
  })

  it('names an issue without a short message by its category', () => {
    const doc = 'Qual è?\n'
    const unit = proofUnits(parseTypst(doc), doc, stand)[0]!
    const title = (name: string, shortMessage = '') => {
      const found = match(0, 4)
      const rule = { ...found.rule, category: { id: 'X', name } }
      return issuesOf(unit, [{ ...found, shortMessage, rule }], doc)[0]!.shortMessage
    }
    expect(title('Grammatik')).toBe('Grammatik')
    expect(title('Grammatik', 'Falscher Artikel')).toBe('Falscher Artikel')
    expect(title('Grammatica - Elisioni e troncamenti')).toBe('Elisioni e troncamenti')
    expect(title('Ulteriori errori comuni - ortografia')).toBe('Ortografia')
    expect(title('Uit: Hoe bereidt je een paard? : clichés')).toBe('Clichés')
    expect(title('Herhaling van woorden.')).toBe('Herhaling van woorden')
  })

  it('does not say of a cell of a table that it is no sentence', () => {
    const doc = '#table(columns: 1, [mittelwert der Tesst])\n'
    const [unit] = proofUnits(parseTypst(doc), doc, stand)
    expect(unit).toMatchObject({ fragment: true })
    const found = issuesOf(
      unit!,
      [match(0, 10, 'UPPERCASE_SENTENCE_START', 'typographical'), match(15, 5)],
      doc,
    )
    expect(found.map((issue) => issue.text)).toEqual(['Tesst'])
    // The list shows the cell's own words around it, not the call it stands in.
    expect(found[0]!.context).toBe('mittelwert der Tesst')
    // In a paragraph the same rule counts.
    const text = 'mittelwert der Tesst.\n'
    const [paragraph] = proofUnits(parseTypst(text), text, stand)
    expect(issuesOf(paragraph!, [match(0, 10, 'UPPERCASE_SENTENCE_START')], text)).toHaveLength(1)
  })

  it('shows the words around an issue as they are read, not as they are in the source', () => {
    const doc = 'Text.#footnote[Das nannte _Knuth_ ein Tesst @knuth1984. Und $x$.]\n'
    const unit = proofUnits(parseTypst(doc), doc, stand).find((u) => u.footnote)!
    const [issue] = issuesOf(unit, [match(doc.indexOf('Tesst') - unit.from, 5)], doc)
    expect(contextParts(issue!)).toEqual(['Das nannte Knuth ein ', 'Tesst', ' Smith 2020. Und x.'])
  })

  it('drops a match that lies wholly in a stand-in', () => {
    const doc = 'Wie @smith2020 zeigt.\n'
    const unit = proofUnits(parseTypst(doc), doc, stand)[0]!
    expect(issuesOf(unit, [match(4, 10)], doc)).toEqual([])
    expect(issuesOf(unit, [match(0, 3)], doc)).toHaveLength(1)
  })

  it('ignores matches outside the unit', () => {
    const doc = 'Kurz.\n'
    const unit = proofUnits(parseTypst(doc), doc, stand)[0]!
    expect(issuesOf(unit, [match(3, 40), match(0, 0)], doc)).toEqual([])
  })
})

describe('categoryOf', () => {
  it('sorts the checker’s types into four categories', () => {
    const type = (issueType: string, id = 'X', rule = 'R') => ({
      ...match(0, 1, rule, issueType),
      rule: { id: rule, description: '', issueType, category: { id, name: '' } },
    })
    expect(categoryOf(type('misspelling'))).toBe('spelling')
    expect(categoryOf(type('typographical'))).toBe('typography')
    expect(categoryOf(type('style'))).toBe('style')
    expect(categoryOf(type('uncategorized', 'CASING'))).toBe('grammar')
    expect(categoryOf(type('grammar'))).toBe('grammar')
    // French rules that have no type
    expect(categoryOf(type('uncategorized', 'CAT_TOURS_CRITIQUES'))).toBe('style')
    expect(categoryOf(type('uncategorized', 'MISC', 'FRENCH_WHITESPACE'))).toBe('typography')
    // and Spanish ones
    expect(categoryOf(type('uncategorized', 'REDUNDANCIES'))).toBe('style')
    // Italian categories are numbered
    expect(categoryOf(type('uncategorized', 'CAT3'))).toBe('grammar')
    expect(categoryOf(type('uncategorized', 'CAT6'))).toBe('typography')
    expect(categoryOf(type('uncategorized', 'CAT10'))).toBe('style')
  })
})

describe('keepIssue', () => {
  const doc = 'Ein Tesst.\n'
  const unit = proofUnits(parseTypst(doc), doc, stand)[0]!
  const [issue] = issuesOf(unit, [match(4, 5, 'SPELL')], doc)

  it('keeps an issue nothing speaks against', () => {
    expect(keepIssue(issue!, FILTER)).toBe(true)
  })
  it('drops words of a dictionary, in the case written or in lower case', () => {
    expect(keepIssue(issue!, { ...FILTER, words: new Set(['Tesst']) })).toBe(false)
    expect(keepIssue(issue!, { ...FILTER, words: new Set(['tesst']) })).toBe(false)
  })
  it('drops disabled rules and categories, and ignored occurrences', () => {
    expect(keepIssue(issue!, { ...FILTER, disabledRules: new Set(['SPELL']) })).toBe(false)
    expect(keepIssue(issue!, { ...FILTER, disabledCategories: new Set(['spelling']) })).toBe(false)
    expect(keepIssue(issue!, { ...FILTER, ignored: new Set([ignoreKey(issue!)]) })).toBe(false)
  })
  it('does not apply the dictionary to other categories', () => {
    const grammar = { ...issue!, category: 'grammar' as const }
    expect(keepIssue(grammar, { ...FILTER, words: new Set(['Tesst']) })).toBe(true)
  })
})

describe('dictionaries', () => {
  it('reads one word per line and leaves comments out', () => {
    expect(parseDictionary('# Begriffe\nHabitus\n\n  Feld  \r\nDoxa\n')).toEqual([
      'Habitus',
      'Feld',
      'Doxa',
    ])
  })
  it('adds a word on a line of its own, once', () => {
    expect(withWord('', 'Habitus')).toBe('Habitus\n')
    expect(withWord('Feld', 'Habitus')).toBe('Feld\nHabitus\n')
    expect(withWord('Feld\n', 'Feld')).toBeNull()
    expect(withWord('Feld\n', '  ')).toBeNull()
    expect(withWord('Feld\n', 'a\nb')).toBeNull()
  })
})

describe('checkerLanguage', () => {
  it('uses the setting, or the usual variant of the project language', () => {
    expect(checkerLanguage('de')).toBe('de-DE')
    expect(checkerLanguage('en')).toBe('en-GB')
    expect(checkerLanguage('de', 'de-AT')).toBe('de-AT')
    expect(checkerLanguage('de-ch')).toBe('de-CH')
    expect(checkerLanguage('de', 'nonsense!')).toBe('de-DE')
    expect(checkerLanguage('sv-fi')).toBe('sv-FI')
    expect(checkerLanguage('sv')).toBe('sv')
  })

  it('takes the usual variant for one the checker does not know', () => {
    expect(checkerLanguage('en-nz')).toBe('en-GB')
    expect(checkerLanguage('de', 'de-LU')).toBe('de-DE')
    expect(checkerLanguage('en', 'en')).toBe('en-GB')
    expect(checkerLanguage('fr-ca')).toBe('fr')
    expect(checkerLanguage('de', 'fr')).toBe('fr')
    expect(checkerLanguage('es-mx')).toBe('es')
    expect(checkerLanguage('es')).toBe('es')
    expect(checkerLanguage('it-ch')).toBe('it')
    expect(checkerLanguage('pl')).toBe('pl')
    expect(checkerLanguage('nl')).toBe('nl-NL')
    expect(checkerLanguage('nl-be')).toBe('nl-BE')
    expect(checkerLanguage('de', 'nl-SR')).toBe('nl-NL')
  })
})

describe('languageChoices', () => {
  it('offers every language, those of the project first', () => {
    expect(languageChoices('en-US').slice(0, 5)).toEqual([
      'en-GB',
      'en-US',
      'en-AU',
      'en-CA',
      'de-DE',
    ])
    expect(languageChoices('de')[0]).toBe('de-DE')
    expect(languageChoices('fr')[0]).toBe('fr')
    expect(languageChoices('es')[0]).toBe('es')
    expect(languageChoices('it')[0]).toBe('it')
    expect(languageChoices('nl').slice(0, 2)).toEqual(['nl-NL', 'nl-BE'])
    expect(languageChoices('pl')[0]).toBe('pl')
    expect(languageChoices('sv')).toHaveLength(languageChoices('de').length)
    expect(languageChoices('de').every(isCheckedLanguage)).toBe(true)
  })

  it('knows a language that is not checked', () => {
    expect(isCheckedLanguage(checkerLanguage('sv'))).toBe(false)
    expect(isCheckedLanguage(checkerLanguage('sv', 'en-GB'))).toBe(true)
  })
})

describe('suggestions', () => {
  const stand2 = { citation: () => 'Smith 2020', reference: () => 'Abbildung 1' }
  it('are left out where they would touch markup or add some', () => {
    const doc = 'Ein Tesst @smith2020 hier.\n'
    const unit = proofUnits(parseTypst(doc), doc, stand2)[0]!
    const withSpecial: CheckerMatch = {
      ...match(4, 5),
      replacements: [{ value: 'Test' }, { value: '*Test*' }, { value: 'a#b' }],
    }
    expect(issuesOf(unit, [withSpecial], doc)[0]!.replacements).toEqual(['Test'])
    // A match that runs into the citation keeps its message but offers nothing to apply.
    const across: CheckerMatch = { ...match(8, 4), replacements: [{ value: 'Foo' }] }
    expect(issuesOf(unit, [across], doc)[0]!.replacements).toEqual([])
  })
})

describe('contextParts', () => {
  it('splits the context around the covered words', () => {
    expect(
      contextParts({ context: 'Das ist ein Tesst mit Text.', at: 12, words: 'Tesst' }),
    ).toEqual(['Das ist ein ', 'Tesst', ' mit Text.'])
    // The same word twice: the one that is meant.
    expect(contextParts({ context: 'Tesst und Tesst', at: 10, words: 'Tesst' })).toEqual([
      'Tesst und ',
      'Tesst',
      '',
    ])
  })

  it('drops the partial word at a cut end and marks it with an ellipsis', () => {
    const before = 'xt2020. Er gehen nach Hause. Das ist ein '.slice(-CONTEXT_CHARS)
    const after = ' langer Satz mit Fehlern in der Rechtschreibung'.slice(0, CONTEXT_CHARS)
    expect(before).toHaveLength(CONTEXT_CHARS)
    expect(after).toHaveLength(CONTEXT_CHARS)
    const [b, covered, a] = contextParts({
      context: `${before}sehr sehr${after}`,
      at: before.length,
      words: 'sehr sehr',
    })
    expect(covered).toBe('sehr sehr')
    expect(b).toBe('… Er gehen nach Hause. Das ist ein ')
    expect(a).toBe(' langer Satz mit Fehlern in der …')
  })
})
