import { describe, expect, it } from 'vitest'
import { parseTypst } from '../typst/parser'
import { pagesOfHalves } from '../zotero/pages'
import { askedIn, noteAt } from './query'
import { chanceOf, fileVectors, nearestSentences, rankPassages, rankWorks } from './rank'
import { piecesOf, sentencesOf } from './sentences'
import { DIMENSIONS, joinParts, splitParts, toBytes } from './store'
import { rowsIn, sameWords } from './verbatim'
import { byWords, packWords, rareWords, readWords, stems } from './words'
import { isMarked, sameWorks } from './works'

const ask = (doc: string, at: string | number) => {
  const place = typeof at === 'number' ? at : doc.indexOf(at)
  return askedIn(parseTypst(doc), doc, { from: place, to: place })
}
/** Asked with the text chosen from the first words to the end of the last. */
const choose = (doc: string, first: string, last = first) =>
  askedIn(parseTypst(doc), doc, {
    from: doc.indexOf(first),
    to: doc.indexOf(last, doc.indexOf(first)) + last.length,
  })!

const long = (word: string): string => `${`${word} geht durch die alte Stadt am Fluss. `.repeat(5)}`

describe('the paragraph that is asked for', () => {
  it('is the one at the caret, as it reads, without citations and notes', () => {
    const doc = `= Wege\n\nVorher.\n\n${long('Sie')}Das _Tempo_ der Stadt @kant[S. 7].#footnote[Dazu @arendt.] Und mehr.\n\nNachher.\n`
    const asked = ask(doc, '_Tempo_')!
    expect(asked.text).toMatch(/Das Tempo der Stadt\. Und mehr\.$/)
    expect(asked.words).toBe(asked.text)
    expect(doc.slice(asked.from, asked.to)).toMatch(/^Sie geht[^]*Und mehr\.$/)
    // Also those cited in its notes need not be found.
    expect(asked.cited.sort()).toEqual(['arendt', 'kant'])
    // In the note is in the paragraph.
    expect(ask(doc, 'Dazu')!.from).toBe(asked.from)
  })

  it('has the heading and its neighbours with it when it is short', () => {
    const doc = `= Früher\n\nGanz woanders.\n\n= Wege\n\nEins vor ihm.\n\nDie Aura.\n\n${long('Hinter')}\n\n= Später\n\nAuch woanders.\n`
    const asked = ask(doc, 'Die Aura')!
    expect(asked.text).toBe('Die Aura.')
    expect(asked.words).toMatch(/^Wege\. Eins vor ihm\. Die Aura\. Hinter geht/)
    expect(asked.words).not.toContain('woanders')
  })

  it('is the nearest one from a heading, an empty line or the end', () => {
    const doc = `= Wege\n\nErster.\n\n\nZweiter.\n\n`
    expect(ask(doc, 0)!.text).toBe('Erster.')
    expect(ask(doc, doc.indexOf('Zweiter') - 1)!.text).toBe('Zweiter.')
    expect(ask(doc, doc.length)!.text).toBe('Zweiter.')
    expect(ask('', 0)).toBeNull()
    expect(ask('= Nur ein Titel\n', 0)).toBeNull()
  })

  it('stays whole when it is very long, and ends at a list', () => {
    const doc = `${long('Lang').repeat(12)}\n- Ein Punkt der Liste\n`
    expect(ask(doc, 5)!.to).toBeGreaterThan(2000)
    expect(ask(doc, 5)!.text).not.toContain('Punkt')
    expect(ask(doc, 'Punkt')!.text).toBe('Ein Punkt der Liste')
  })
})

describe('the text the writer chose', () => {
  const doc = `= Wege\n\n${long('Sie')}Das _Tempo_ der Stadt @kant[S. 7].#footnote[Dazu @arendt sagt mehr.] Und mehr.\n\n- Ein Punkt\n\nNachher.\n`

  it('is searched for as it is, with its words whole', () => {
    const asked = choose(doc, 'empo_ der Sta')
    expect(asked).toMatchObject({ chosen: true, text: 'Tempo der Stadt', words: 'Tempo der Stadt' })
    expect(doc.slice(asked.from, asked.to)).toBe('Tempo_ der Stadt')
    // The citation right behind it is its own.
    expect(asked.cited).toEqual(['kant'])
    expect(choose(doc, 'durch die alte').cited).toEqual([])
  })

  it('has its paragraph with it when it is short', () => {
    const paragraph = `${long('Sie')}Das Tempo der Stadt. Und mehr.`
    expect(choose(doc, 'Und mehr').around).toBe(paragraph)
    expect(choose(doc, 'sagt mehr').around).toBe(paragraph)
    expect(choose(doc, 'Wege').around).toBe(paragraph)
    // Not one that says enough, nor the whole paragraph itself.
    expect(choose(doc, 'Wege', 'Nachher.').around).toBe('')
    expect(choose('Ein Satz.', 'Ein Satz.').around).toBe('')
    expect(ask(doc, 'Tempo')!.around).toBe('')
  })

  it('can go over paragraphs, whose notes and citations are left out', () => {
    const asked = choose(doc, 'Wege', 'Nachher.')
    expect(asked.words).toMatch(/^Wege\n\nSie geht/)
    expect(asked.words).toMatch(/Das Tempo der Stadt\. Und mehr\.\n\nEin Punkt\n\nNachher\.$/)
    expect(asked.text).not.toContain('\n')
    expect(asked.cited.sort()).toEqual(['arendt', 'kant'])
  })

  it('can be a heading, or stand in a note', () => {
    expect(choose(doc, 'Wege').words).toBe('Wege')
    expect(choose(doc, 'sagt mehr').words).toBe('sagt mehr')
  })

  it('is noted at the end of its paragraph', () => {
    const noted = (doc: string, words: string): string => {
      const at = noteAt(parseTypst(doc), doc, doc.indexOf(words) + words.length)
      return `${doc.slice(0, at)}|${doc.slice(at)}`
    }
    expect(noted('Eins zwei\ndrei. \n\nVier.', 'Eins')).toBe('Eins zwei\ndrei.| \n\nVier.')
    expect(noted('Eins. /* da */\n', 'Eins')).toBe('Eins. /* da */|\n')
    expect(noted('- Eins zwei\n- Drei', 'Eins')).toBe('- Eins zwei|\n- Drei')
    expect(noted('Eins.#footnote[Zwei\n\ndrei.] Vier.', 'Zwei')).toBe(
      'Eins.#footnote[Zwei\n\ndrei.] Vier.|',
    )
    expect(noted('```\na\n\nb\n```\n\nZwei', 'a')).toBe('```\na\n\nb\n```|\n\nZwei')
  })

  it('without a word is none: the paragraph is asked for', () => {
    expect(choose(doc, '\n\nSie'.slice(0, 2))).toMatchObject({ chosen: false })
  })

  it('is weighed by its paragraphs, short ones together and very long ones in parts', () => {
    const words = (count: number): string => `${'Wort '.repeat(count - 1)}Ende.`
    const lengths = (text: string): number[] => piecesOf(text).map((one) => one.split(' ').length)
    expect(lengths(words(5))).toEqual([5])
    expect(lengths([words(2), words(100), words(120), words(10)].join('\n\n'))).toEqual([102, 130])
    expect(lengths(words(280))).toEqual([280])
    expect(lengths(Array.from({ length: 10 }, () => words(50)).join(' '))).toEqual([200, 200, 100])
  })
})

describe('sentences', () => {
  const split = (text: string) => sentencesOf(text).map(({ from, to }) => text.slice(from, to))

  it('end where a sentence does, and not at an abbreviation', () => {
    expect(
      split('Vgl. Assmann, S. 12. „So ist es.“ Das schrieb J. Urry (1990, pp. 3)! Und dann? ja.'),
    ).toEqual([
      'Vgl. Assmann, S. 12.',
      '„So ist es.“',
      'Das schrieb J. Urry (1990, pp. 3)!',
      'Und dann? ja.',
    ])
    expect(split('  ')).toEqual([])
  })
})

describe('rare words', () => {
  it('are found without their endings, and read back as they were kept', () => {
    expect(stems('Die Pilgerungen und der Pilgern')).toEqual(['pilger', 'pilg'])
    const words = readWords(packWords(['Varallo Varallo Berg', 'Berg', '']))!
    expect([...words.lengths]).toEqual([3, 1, 0])
    expect(readWords(new Uint8Array(3))).toBeNull()
    expect(readWords(packWords(['Varallo']).slice(1))).toBeNull()
  })

  it('count for the passage that shares them, and a common one for none', () => {
    const texts = Array.from({ length: 300 }, (_, i) =>
      i === 7 ? 'Kapellen am Berg von Varallo' : 'Kapellen am Berg',
    )
    const files = [texts.slice(0, 100), texts.slice(100)].map((own) => readWords(packWords(own))!)
    const scores = rareWords(files, 'Die Kapellen in Varallo')
    expect(scores[0]![7]).toBe(1)
    expect(scores[0]![6]).toBe(0)
    expect(scores[1]!.every((score) => score === 0)).toBe(true)
    expect(rareWords(files, 'nichts davon')[0]!.every((score) => score === 0)).toBe(true)
  })

  it('finds the passages that share the most words, common ones too', () => {
    const files = [
      ['Die Stadt am Fluss.', 'Die Stadt und ihre Kapelle.'],
      ['Eine Kapelle.', 'Nichts davon.'],
    ].map((texts) => readWords(packWords(texts))!)
    const first = { file: 0, passage: 1 }
    expect(byWords(files, 'Kapelle der Stadt', 9)).toHaveLength(3)
    expect(byWords(files, 'Kapelle der Stadt', 1)).toEqual([first])
    expect(byWords(files, 'der', 9)).toEqual([])
  })
})

describe('ranking', () => {
  /** Vectors that point the way of single numbers. */
  const vector = (...parts: [at: number, value: number][]): Float32Array => {
    const out = new Float32Array(DIMENSIONS)
    for (const [at, value] of parts) out[at] = value
    const length = Math.hypot(...out)
    return out.map((n) => n / length)
  }
  const file = (...vectors: Float32Array[]) =>
    fileVectors(
      toBytes(Float32Array.from(vectors.flatMap((one) => [...one]))),
      readWords(packWords(vectors.map(() => 'Wort')))!,
    )

  it('puts the work first whose passages are nearest, and shows these', () => {
    const files = [
      file(vector([1, 1]), vector([0, 1], [1, 1]), vector([2, 1]), vector([0, 1])),
      file(vector([3, 1]), vector([0, 1], [3, 2])),
    ]
    const works = new Map([
      ['eins', [0]],
      ['zwei', [1]],
    ])
    const query = { paragraph: vector([0, 1]), sentences: new Float32Array(), words: '' }
    const ranked = rankWorks(files, works, new Map(), query, 8)
    expect(ranked.map(({ work }) => work)).toEqual(['eins', 'zwei'])
    expect(ranked[0]!.places.map(({ passage }) => passage).slice(0, 2)).toEqual([3, 1])
    expect(rankWorks(files, works, new Map(), query, 1)).toHaveLength(1)
    // A sentence of the paragraph can be what is near.
    const other = { ...query, sentences: vector([3, 1]) }
    expect(rankWorks(files, works, new Map(), other, 8)[0]!.places[0]).toEqual({
      file: 1,
      passage: 1,
    })
  })

  it('takes off what a work is near to by chance', () => {
    const general = file(...Array.from({ length: 3 }, () => vector([0, 1], [1, 1], [2, 1], [3, 1])))
    const own = [1, 2, 3].map((at) => file(...Array.from({ length: 3 }, () => vector([at, 1]))))
    const special = file(...Array.from({ length: 3 }, () => vector([0, 1], [9, 1.8])))
    const files = [general, special, ...own]
    const works = new Map(files.map((_, i) => [String(i), [i]]))
    const query = { paragraph: vector([0, 1]), sentences: new Float32Array(), words: '' }
    expect(rankWorks(files, works, new Map(), query, 1)[0]!.work).toBe('0')
    expect(rankWorks(files, works, chanceOf(files, works), query, 1)[0]!.work).toBe('1')
  })

  it('shows the nearest sentence, with those beside it that say it too', () => {
    const sentences = [
      'of the end.',
      'One two three four five six seven.',
      'Two and more words that say the same.',
      'Nothing near in this one at all.',
    ]
    expect(nearestSentences(sentences, [0.8, 0.7, 0.75, 0.3])).toEqual([0, 2])
    expect(nearestSentences(sentences, [0.2, 0.75, 0.4, 0.3])).toEqual([1, 1])
    expect(nearestSentences(['One.'], [0.1])).toEqual([0, 0])
    const wide = Array.from({ length: 3 }, () => 'word '.repeat(40).trim())
    expect(nearestSentences(wide, [0.5, 0.5, 0.5])).toEqual([1, 1])
  })
})

describe('the passages for a question', () => {
  const at = (...places: number[]): Float32Array => {
    const out = new Float32Array(DIMENSIONS)
    for (const one of places) out[one] = 1 / Math.sqrt(places.length)
    return out
  }
  /** Files with a word of their own in each passage, near to the axes that are given. */
  const files = [[at(0), at(5), at(0, 1)], [at(1), at(1, 2)], [at(3)]].map((vectors) =>
    fileVectors(
      Int8Array.from(vectors.flatMap((one) => [...one].map((x) => Math.round(x * 127)))),
      readWords(
        packWords(vectors.map((_, i) => `${['Anker', 'Birke', 'Climax'][i]!} steht dort`)),
      )!,
    ),
  )
  const works = new Map([
    ['a', [0]],
    ['b', [1]],
    ['c', [2]],
  ])
  const found = (
    words: string,
    vectors: Float32Array[],
    depth: Parameters<typeof rankPassages>[4],
  ) =>
    rankPassages(
      files,
      works,
      new Map(),
      vectors.map((vector) => ({ vector, words })),
      depth,
    ).map(({ file, passage }) => `${file}.${passage}`)

  it('are many of the nearest works, and the nearest of all', () => {
    expect(found('', [at(0)], { works: 1, each: 2, anywhere: 0 })).toEqual(['0.0', '0.2'])
    expect(found('', [at(0)], { works: 1, each: 9, anywhere: 0 })).toHaveLength(3)
    // One that is in both lists is there once.
    expect(found('', [at(3)], { works: 1, each: 5, anywhere: 1 })).toEqual(['2.0'])
  })

  it('are near to any wording, and nearer with a rare word of it', () => {
    const both = found('', [at(0), at(1)], { works: 2, each: 1, anywhere: 0 })
    expect(both.sort()).toEqual(['0.0', '1.0'])
    expect(found('', [at(4)], { works: 0, each: 0, anywhere: 6 })).toHaveLength(6)
    expect(found('Climax', [at(4)], { works: 0, each: 0, anywhere: 1 })).toEqual(['0.2'])
  })
})

describe('the same words', () => {
  const quoted = 'The Gaze is constructed through signs, and tourism involves'
  const passage = `Before. When tourists see the city, the gaze is constructed through signs and tourism in-volves the collection of signs. After.`

  it('are found as they stand, whatever the marks between them', () => {
    const found = sameWords(`Urry says "${quoted}" more.`, passage)!
    expect(passage.slice(found.from, found.to)).toBe(
      'the gaze is constructed through signs and tourism',
    )
    expect(found.words).toBe(8)
    // All of a few words, but not a part of a longer text.
    expect(sameWords('the collection of signs', passage)).toMatchObject({ words: 4 })
    expect(sameWords('Here is the collection of signs again', passage)).toBeNull()
    expect(sameWords('of the', passage)).toBeNull()
  })

  it('that say nothing are none', () => {
    const empty = 'and so it is not only that we have been in the'
    expect(sameWords(`Aber ${empty} Stadt`, `Dass ${empty} Dorf`)).toBeNull()
  })

  it('are in the passages that have a long row of the telling ones', () => {
    const words = readWords(packWords(['Signs and tourism, but of a city.', passage]))!
    const [rows] = rowsIn([words], quoted)
    expect(rows![1]).toBeGreaterThanOrEqual(4)
    expect(rows![0]).toBe(2)
  })
})

describe('works', () => {
  it('that are in the library twice are one, unless the title says too little', () => {
    const names = sameWorks([
      { key: 'A', title: 'The Tourist Gaze' },
      { key: 'B', title: 'The tourist gaze.' },
      { key: 'C', title: 'Ritual' },
      { key: 'D', title: 'Ritual' },
    ])
    expect(names.get('A')).toBe(names.get('B'))
    expect(names.get('C')).not.toBe(names.get('D'))
  })

  it('know a mark by six words of it in a row', () => {
    const text = 'Wer reist, sucht das Heilige an einem Ort, den er nicht kennt.'
    expect(isMarked(text, ['und sucht das Heilige an einem Ort hier'])).toBe(true)
    expect(isMarked(text, ['sucht das Heilige und einem Ort'])).toBe(false)
    expect(isMarked(text, ['Heilige an einem'])).toBe(true)
    expect(isMarked(text, ['Heilige'])).toBe(false)
  })
})

describe('the file of a PDF', () => {
  it('is put together and taken apart again', () => {
    const vectors = new Int8Array(DIMENSIONS).fill(-3)
    const file = joinParts(Uint8Array.of(1, 2, 3), Uint8Array.of(4, 5), vectors)
    expect(splitParts(file)).toEqual({
      texts: Uint8Array.of(1, 2, 3),
      words: Uint8Array.of(4, 5),
      vectors,
    })
    expect(splitParts(file.slice(0, 100))).toBeNull()
    expect(splitParts(new Uint8Array(2))).toBeNull()
  })
})

describe('the printed page of a passage', () => {
  it('is what the PDF names it, or what follows from the numbers and the work, or not known', () => {
    const survey = { total: 22, numbers: new Map(), wide: new Map() }
    const labels = Array.from({ length: 22 }, (_, i) => (i < 2 ? ['i', 'ii'][i]! : `${i + 99}`))
    const asked = (labels: string[] | null, range: { from: number; to: number } | null) =>
      pagesOfHalves([2, 8], labels, { survey, range })
    expect(asked(labels, null).get(2)).toMatchObject({ page: 'ii' })
    expect(asked(labels, null).get(8)).toMatchObject({ page: '103' })
    expect(asked(null, { from: 185, to: 206 }).get(8)).toMatchObject({ page: '189' })
    expect(asked(null, null).get(8)).toEqual({ state: 'unknown', count: 5 })
  })
})
