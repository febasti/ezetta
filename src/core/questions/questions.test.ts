import { describe, expect, it } from 'vitest'
import { parseTypst } from '../typst/parser'
import { scanAnnotations } from '../typst/annotations'
import { scanComments } from '../typst/comments'
import { preprocessSheet } from '../export/preprocess'
import {
  answerChange,
  askInputRule,
  insertAsk,
  askSource,
  askWords,
  sameQuestion,
  scanAsks,
} from './ask'
import {
  authorsIn,
  nameStands,
  namesIn,
  numbersStand,
  passageOf,
  saidIn,
  saysNothing,
  startOf,
  withTypedNames,
} from './check'
import { agreedFirst, groupAnswers, outcomeOf, sameAnswer } from './merge'
import { inReadingOrder, portionsOf } from './portions'
import { findPrompt, judgePrompt, sayPrompt } from './prompt'
import { agreed, askedFor, fitsKind, nearerBy, yearsOf } from './rules'

const asksOf = (doc: string) => scanAsks(parseTypst(doc), doc)

describe('a question in the text', () => {
  it('is a comment with a mark, whatever its words are', () => {
    for (const words of ['wann war das', 'a*/b', 'a/*b', 'ends in /', 'ends in *', '*/*/', '']) {
      const doc = `Vor ${askSource(words)} nach.`
      expect(asksOf(doc)).toHaveLength(1)
      expect(doc.slice(asksOf(doc)[0]!.to)).toBe(' nach.')
    }
    expect(askWords(askSource('  wann\nwar   das '))).toBe('wann war das')
    expect(askWords('/* ask: nein */')).toBeNull()
    expect(askWords('/*#check: x*/')).toBeNull()
  })

  it('is not one of the comments, and does not print where they do', () => {
    const doc = `Gegraben wurde /*#ask: wann war das*/ dort. /* ein Kommentar */`
    const tree = parseTypst(doc)
    expect(scanComments(tree, doc).map((c) => c.text)).toEqual(['ein Kommentar'])
    expect(scanAnnotations(tree, doc)).toHaveLength(1)
    const printed = preprocessSheet(doc, {
      marks: 'hide',
      comments: 'footnote',
      headingText: () => null,
    })
    expect(printed.text).not.toMatch(/footnote\[.*ask/)
    expect(printed.counts.comments).toBe(1)
  })

  it('is found in a note too, and not in raw text', () => {
    expect(asksOf('Text#footnote[Siehe /*#ask: wer*/.] und `/*#ask: nein*/`')).toMatchObject([
      { question: 'wer' },
    ])
  })
})

describe('typing ??…??', () => {
  const typed = (before: string, after = '') =>
    askInputRule(before + after, before.length, '?', parseTypst(before + after))

  it('makes a question of what stands between the signs', () => {
    expect(typed('Im Jahr ??wann war das?')).toEqual({
      from: 8,
      to: 23,
      insert: '/*#ask: wann war das*/',
    })
    expect(typed('??wer?', ' weiter')?.insert).toBe('/*#ask: wer*/')
    expect(typed('Zeile\n??wann? und wo?')?.insert).toBe('/*#ask: wann? und wo*/')
  })

  it('leaves everything else as typed', () => {
    for (const text of ['Wirklich??', 'Was???', '?? ?', '??wer ?', '?? wer?', '??wer', 'a??b\nc?'])
      expect(typed(text)).toBeNull()
    expect(typed('`??wer?', '`')).toBeNull()
  })
})

describe('the answer in the place of the question', () => {
  const doc = 'Gegraben wurde /*#ask: wann*/, unter Kellern.'
  const written = (answer: Parameters<typeof answerChange>[2], text = doc) => {
    const change = answerChange(text, asksOf(text)[0]!, answer)
    return change && text.slice(0, change.from) + change.insert + text.slice(change.to)
  }

  it('is the words with the citation, or one of them', () => {
    const place = 'S. 257'
    expect(written({ words: ' 1976 bis  1981 ', work: 'addyman2003', place })).toBe(
      'Gegraben wurde 1976 bis 1981 @addyman2003[S. 257], unter Kellern.',
    )
    expect(written({ words: null, work: 'addyman2003', place: null })).toBe(
      'Gegraben wurde @addyman2003, unter Kellern.',
    )
    expect(written({ words: 'über #3', work: null, place })).toBe(
      'Gegraben wurde über \\#3, unter Kellern.',
    )
    expect(written({ words: ' ', work: null, place: null })).toBeNull()
  })

  it('does not join the word behind it', () => {
    expect(
      written({ words: '3', work: 'a2003', place: null }, 'Es sind /*#ask: wie viele*/Menschen.'),
    ).toBe('Es sind 3 #cite(<a2003>)Menschen.')
  })
})

describe('a question from the menu', () => {
  const made = (doc: string, from: number, to = from) => {
    const change = insertAsk({ doc, tree: parseTypst(doc), from, to })
    return change && doc.slice(0, change.from) + change.insert + doc.slice(change.to)
  }
  it('is empty, or has the words that were chosen', () => {
    expect(made('Im Jahr ', 8)).toBe('Im Jahr /*#ask: */')
    expect(made('Im Jahr', 7)).toBe('Im Jahr /*#ask: */')
    expect(made('Im wann war das dort.', 3, 15)).toBe('Im /*#ask: wann war das*/ dort.')
    expect(made('Im Jahr und', 2, 8)).toBe('Im /*#ask: Jahr*/ und')
  })
  it('is not made in code, over a line, or of another question', () => {
    expect(made('`code`', 3)).toBeNull()
    expect(made('eins\n\nzwei', 2, 8)).toBeNull()
    expect(made('a /*#ask: b*/ c', 0, 15)).toBeNull()
  })
})

it('takes two questions with the same words for one', () => {
  expect(sameQuestion('Wann  war das?')).toBe(sameQuestion('wann war das'))
  expect(sameQuestion('wann war dies')).not.toBe(sameQuestion('wann war das'))
})

describe('what the program checks itself', () => {
  const passages = [
    { text: 'Etwas anderes steht hier.' },
    { text: 'The excavation, held be-\ntween 1976 and 1981, drew crowds.' },
  ]

  it('finds a sentence word for word, also in another passage than was named', () => {
    const sentence = 'The excavation, held between 1976 and 1981'
    expect(passageOf(sentence, 1, passages)).toBe(1)
    expect(passageOf(sentence, 0, passages)).toBe(1)
    expect(passageOf(sentence, 77, passages)).toBe(1)
    expect(passageOf('The excavation was held in 1976', 1, passages)).toBe(-1)
    expect(passageOf('1976', 1, passages)).toBe(-1)
  })

  it('wants every number of the answer in the sentence', () => {
    expect(numbersStand('889.056', 'people (889056 in its first year)')).toBe(true)
    expect(numbersStand('1976 bis 1982', 'between 1976 and 1981')).toBe(false)
    expect(numbersStand('Artur Hazelius', 'founded by Artur Hazelius')).toBe(true)
  })

  it('takes only names that stand in the question', () => {
    expect(
      namesIn('wer schrieb über Troja und die Helena', [
        'Troja',
        'Troy',
        'Erving Goffman',
        'Troja',
      ]),
    ).toEqual(['Troja'])
  })

  it('finds a name in another language, and the name in a compound', () => {
    const text = 'Lord Eglinton held a tournament; Helen of Troy was not there.'
    const stands = (...names: string[]) =>
      nameStands(names, { title: 'Ein Buch', names: ['Turner'], text })
    expect(stands('Eglinton-Turnier')).toBe(true)
    expect(stands('Helena')).toBe(true)
    expect(stands('Astley-Turnier')).toBe(false)
    expect(stands('Buch')).toBe(true)
    expect(stands('Turner')).toBe(true)
    expect(stands()).toBe(true)
  })

  it('knows an author with a slip of the keys, but no short name so', () => {
    const authors = ['MacCannell', 'Müller', 'Lash', 'Hachtmann', 'Urry', 'MacCannell']
    expect(authorsIn('was sagt McCannel dazu', authors)).toEqual(['MacCannell'])
    expect(authorsIn('muller über hachtman', authors)).toEqual(['Müller', 'Hachtmann'])
    expect(authorsIn('Mühler und Urri', authors)).toEqual([])
  })

  it('takes an answer that says there is none for none', () => {
    for (const none of [' – ', 'nicht angegeben', 'Keine', 'none'])
      expect(saysNothing(none)).toBe(true)
    for (const some of ['Nichterfüllung', '1976', 'Noneman']) expect(saysNothing(some)).toBe(false)
  })

  it('knows where in a passage a sentence begins', () => {
    const { text } = passages[1]!
    expect(startOf('be-tween 1976 and 1981', text)).toBe(text.indexOf('be-'))
    expect(startOf('The excavation', text)).toBe(0)
    expect(startOf('not in it', text)).toBe(0)
  })
})

it('marks where a sentence says the answer', () => {
  const marked = (answer: string, sentence: string) =>
    saidIn(answer, sentence).map(({ from, to }) => sentence.slice(from, to))
  expect(marked('artur hazelius', 'Founded by Artur Hazelius.')).toEqual(['Artur Hazelius'])
  expect(marked('1976 bis 1981', 'held between 1976 and 1981')).toEqual(['1976', '1981'])
  expect(marked('889.056', 'people (889056 in its first year)')).toEqual(['889056'])
  expect(marked('vier', 'four of them')).toEqual([])
})

describe('answers that say the same', () => {
  it('are one, however a span or a number is written', () => {
    expect(sameAnswer('1976 bis 1981', 'between 1976 and 1981')).toBe(true)
    expect(sameAnswer('1976–1981', '1976 bis 1981')).toBe(true)
    expect(sameAnswer('889.056', '889056')).toBe(true)
    expect(sameAnswer('Hazelius', 'Artur Hazelius')).toBe(true)
    expect(sameAnswer('1891', '1891, Artur Hazelius')).toBe(true)
  })
  it('are two when a word or a number parts them', () => {
    expect(sameAnswer('knapp 900.000', 'über 900.000')).toBe(false)
    expect(sameAnswer('900.000', 'über 900.000')).toBe(false)
    expect(sameAnswer('1976', '1976 bis 1981')).toBe(false)
    expect(sameAnswer('William Harvey', 'Edward Lane')).toBe(false)
  })

  const find = (answer: string, sure = true) => ({ answer, sentence: '', sure })
  it('make the sign of the question', () => {
    expect(outcomeOf([])).toBe('none')
    expect(outcomeOf([find('1976', false)])).toBe('unsure')
    expect(outcomeOf([find('1976'), find('1976'), find('1980', false)])).toBe('found')
    expect(outcomeOf([find('1976'), find('1980')])).toBe('several')
    expect(groupAnswers([find('a b'), find('c'), find('b')])).toHaveLength(2)
  })
  it('begin with the one most works give', () => {
    const by = (answer: string, item: string) => ({ ...find(answer), item })
    const finds = [by('1845', 'A'), by('1845', 'A'), by('1844', 'B'), by('1841', 'B')]
    const groups = agreedFirst(groupAnswers([...finds, by('1841', 'C')]))
    expect(groups.map(([first]) => first!.answer)).toEqual(['1841', '1845', '1844'])
  })
})

describe('what is read', () => {
  it('is ordered by work, the nearest first, and as in the book', () => {
    const place = (work: string, file: string, passage: number, score: number) => ({
      ...{ work, file, passage, score },
    })
    const all = [place('a', 'A', 9, 0.8), place('b', 'B', 7, 0.9), place('a', 'A', 2, 0.7)]
    all.push(place('b', 'A2', 8, 0.1))
    expect(inReadingOrder(all).map(({ passage }) => passage)).toEqual([8, 7, 2, 9])
  })
  it('is in portions of nearly the same size', () => {
    const sizes = (count: number) =>
      portionsOf(
        Array.from({ length: count }, (_, i) => i),
        6,
      ).map((one) => one.length)
    expect(sizes(62)).toEqual([11, 10, 10, 11, 10, 10])
    expect(sizes(2)).toEqual([1, 1])
    expect(portionsOf([1, 2, 3, 4], 3).flat()).toEqual([1, 2, 3, 4])
  })
})

describe('what the model is told', () => {
  it('numbers the passages from 1, each on one line', () => {
    const { user } = findPrompt('wann', [
      { title: 'Ein Buch', names: ['Urry', 'Larsen'], year: null, text: 'Zwei\nZeilen' },
      { title: 'x'.repeat(100), names: [], year: '1999', text: 'b' },
    ])
    expect(user).toContain('[1] (Urry, Larsen: Ein Buch, o. J.)\nZwei Zeilen')
    expect(user).toContain(`[2] (o. A.: ${'x'.repeat(70)}, 1999)\nb`)
    expect(user.endsWith('Frage: wann')).toBe(true)
  })
  it('shows the second look what stands around the sentence', () => {
    const text = `${'a '.repeat(600)}Der Satz steht hier.${' z'.repeat(600)}`
    const { user } = judgePrompt(
      'wer',
      { answer: 'x', sentence: 'Der Satz steht hier.' },
      { title: 'B', names: [], year: null, text },
    )
    expect(user).toContain('a Der Satz steht hier. z')
    expect(user.length).toBeLessThan(1000)
  })
})

describe('the wordings of a question', () => {
  it('keep a name that was typed', () => {
    expect(
      withTypedNames('was meint eco mit hyperrealität', [
        'Was meint Jean Baudrillard mit Hyperrealität?',
        'What does Jean Baudrillard mean by hyperreality?',
      ]),
    ).toEqual(['Was meint eco mit Hyperrealität?', 'What does eco mean by hyperreality?'])
  })

  it('are left alone where no name gave way', () => {
    const same = (question: string, ...wordings: string[]) =>
      expect(withTypedNames(question, wordings)).toEqual(wordings)
    // Its spelling, a first name, and words in the other language are what the model is asked for.
    same(
      'wann fand schliemann den schatz des priamos',
      'Wann fand Heinrich Schliemann den Schatz von Priamus?',
      'When did Heinrich Schliemann find the Treasure of Priam?',
    )
    same(
      'was versteht urry unter dem tourist gaze',
      'Was versteht Urry unter dem touristischen Blick?',
      'What does Urry mean by the tourist gaze?',
    )
    same(
      'when was the theme park opened by walt',
      'Wann wurde der Themenpark von Walt Disney eröffnet?',
      'When did Walt Disney open the theme park?',
    )
  })
})

describe('what an answer is by rule', () => {
  it('names years, spans and centuries', () => {
    expect(yearsOf('1963–68')).toEqual([[1963, 1968]])
    expect(yearsOf('zwischen 1963 und 1968')).toEqual([[1963, 1968]])
    expect(yearsOf('um 1300')).toEqual([[1295, 1305]])
    expect(yearsOf('in the 1830s')).toEqual([[1830, 1839]])
    expect(yearsOf('im 19. Jahrhundert')).toEqual([[1800, 1900]])
    expect(yearsOf('480 v. Chr.')).toEqual([[-480, -480]])
    expect(yearsOf('1000 Jahre')).toEqual([])
    expect(yearsOf('12.000')).toEqual([])
  })

  it('has to be of the kind that is asked for', () => {
    expect(askedFor('wann wurde das eröffnet')).toBe('time')
    expect(askedFor('In which year was it?')).toBe('time')
    expect(askedFor('in welchen Jahren reiste er')).toBe('time')
    expect(nearerBy('time', 'Es war 1976 so.')).toBeGreaterThan(0)
    expect(nearerBy('time', 'Es kamen 40 Leute.')).toBe(0)
    expect(nearerBy('number', 'Es kamen 40 Leute.')).toBeGreaterThan(0)
    expect(nearerBy('other', 'Es war 1976 so.')).toBe(0)
    expect(askedFor('wie viele kamen')).toBe('number')
    expect(askedFor('wer war das')).toBe('other')
    expect(fitsKind('time', 'recently')).toBe(false)
    expect(fitsKind('time', '3. Mai')).toBe(true)
    expect(fitsKind('time', 'unter der Herrschaft Senwosrets')).toBe(true)
    expect(fitsKind('number', 'sehr viele')).toBe(false)
    expect(fitsKind('other', 'sehr viele')).toBe(true)
  })

  it('is no longer sure alone, where two works agree on another', () => {
    const find = (item: string, answer: string, sure = true) => ({ item, answer, sure })
    const sure = (...finds: ReturnType<typeof find>[]) => agreed(finds).map((one) => one.sure)
    expect(sure(find('a', '1836'), find('b', 'um 1836'), find('c', '1873'))).toEqual([
      true,
      true,
      false,
    ])
    expect(sure(find('a', '1836'), find('b', '1873'))).toEqual([true, true])
    // Twice in one work is one work; a reign has no year to be measured by.
    expect(sure(find('a', '1836'), find('a', '1836'), find('b', '1873'))).toEqual([
      true,
      true,
      true,
    ])
    expect(sure(find('a', '1836'), find('b', '1836'), find('c', 'zur Regierungszeit'))).toEqual([
      true,
      true,
      true,
    ])
  })
})

describe('what is said of a find', () => {
  it('is asked for with the text around it, over the ends of its passage', () => {
    const passage = {
      title: 'Uhren',
      names: ['Koch'],
      year: '1999',
      text: 'Sie\nkam 1870 dazu. Mehr.',
    }
    const { user } = sayPrompt(
      { answer: '1870', sentence: 'Sie kam 1870 dazu.' },
      { ...passage, before: 'Eine Uhr am Bahnhof.', after: 'Ende.' },
    )
    expect(user).toContain('Eine Uhr am Bahnhof. ⟦Sie kam 1870 dazu.⟧ Mehr. Ende.')
    expect(user).not.toContain('Frage')
  })
})
