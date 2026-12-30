import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Reader } from './reader'
import type { QuestionEntry } from '@shared/questions'
import type { AskedPassage, AskedPassages, NearestPassages } from './passageSearch'
import { createQuestions, readFor } from './questions'
import type { QuestionsDeps } from './questions'

const passage = (n: number, text: string, more: Partial<AskedPassage> = {}): AskedPassage => ({
  item: `WORK000${n}`,
  key: `work${n}`,
  title: `Buch ${n}`,
  names: ['Muster'],
  year: '2001',
  file: `FILE000${n}`,
  text,
  before: '',
  after: '',
  score: 1 - n / 10,
  pages: [
    { at: 0, count: 2, page: '42' },
    { at: 20, count: 3, page: '43' },
  ],
  ...more,
})
const PASSAGES = [
  passage(1, 'Eine Stadt am Fluss. Die Grabung in York begann 1976 und endete 1981.'),
  passage(2, 'Im Wald wächst 1990 fast nichts.'),
]
const FOUND: AskedPassages = {
  searched: 4,
  named: [],
  passages: PASSAGES,
  worded: [],
}
const NEAREST: NearestPassages = {
  searched: 4,
  passages: PASSAGES.map((one) => ({ ...one, from: 21, to: 32 })),
}

/** Answers each of the prompts as it is told to; a passage by its number in its portion. */
function reader(says: {
  finds?: { stelle: number; satz: string; antwort: string }[]
  names?: string[]
  judge?: (user: string) => string
  /** What the two other looks at a find say; as the first, unless told. */
  match?: string
  compare?: string
}): Reader & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    ask(prompt, signal) {
      signal.throwIfAborted()
      const kind = Object.keys((prompt.schema as { properties: object }).properties)[0]!
      asked.push(kind)
      if (kind === 'deutsch') return Promise.resolve({ deutsch: 'Wann?', englisch: 'When?' })
      if (kind === 'funde')
        return Promise.resolve({
          funde: (says.finds ?? []).filter(({ satz }) =>
            satz.includes('Wald') ? prompt.user.includes('Wald') : prompt.user.includes('York'),
          ),
        })
      if (kind === 'namen') return Promise.resolve({ namen: says.names ?? [] })
      if (kind === 'satz')
        return Promise.resolve({ satz: prompt.user.slice(prompt.user.indexOf('Angabe: ')) })
      const judged = says.judge?.(prompt.user) ?? 'ja'
      if (says.compare === 'broken' && prompt.user.includes('1. ')) throw new Error('cut off')
      const { properties } = prompt.schema as { properties: Record<string, { minItems?: number }> }
      if (properties.urteile)
        return Promise.resolve({
          urteile: Array.from({ length: properties.urteile.minItems! }, (_, i) => ({
            nr: i + 1,
            urteil: says.compare ?? judged,
          })),
        })
      const other = properties.gesagt ? says.match : undefined
      return Promise.resolve({ thema: 'x', urteil: other ?? judged })
    },
    stop: vi.fn(),
  }
}
const DIG = {
  stelle: 1,
  satz: 'Die Grabung in York begann 1976 und endete 1981.',
  antwort: '1976 bis 1981',
}
const never = (): AbortSignal => new AbortController().signal

describe('reading for an answer', () => {
  const read = (question: string, says: Parameters<typeof reader>[0], found = FOUND) =>
    readFor(question, found, reader(says), never())

  it('shows what stands in a source, with its page', async () => {
    const finds = await read('wann war die Grabung in York', { finds: [DIG], names: ['York'] })
    expect(finds).toMatchObject([
      { answer: '1976 bis 1981', sure: true, key: 'work1', page: '43', file: 'FILE0001', count: 3 },
    ])
  })

  it('leaves out a sentence that is made up, and a number that is not in it', async () => {
    const finds = [
      { ...DIG, satz: 'Die Grabung in York fand 1976 statt.' },
      { ...DIG, antwort: '1976 bis 1982' },
      { ...DIG, antwort: ' – ' },
    ]
    expect(await read('wann', { finds })).toEqual([])
  })

  it('takes the passage the sentence stands in, and the same find once', async () => {
    const finds = [{ ...DIG, stelle: 2 }, DIG, { ...DIG, stelle: 40 }]
    expect(await read('wann', { finds })).toMatchObject([{ item: 'WORK0001' }])
  })

  it('has the nearest first, and goes on without a portion that was not read', async () => {
    const passages = [passage(5, 'Im Wald wächst 1990 fast nichts.'), PASSAGES[0]!]
    const wood = { stelle: 1, satz: 'Im Wald wächst 1990 fast nichts.', antwort: '1990' }
    const all = { ...FOUND, passages }
    const items = async (one: Reader) =>
      (await readFor('wann', all, one, never())).map(({ item }) => item)
    const good = reader({ finds: [DIG, wood] })
    expect(await items(good)).toEqual(['WORK0001', 'WORK0005'])
    const half: Reader = {
      ...good,
      ask: (prompt, signal) =>
        prompt.user.startsWith('Textstellen') && prompt.user.includes('Wald')
          ? Promise.reject(new Error('cut off'))
          : good.ask(prompt, signal),
    }
    expect(await items(half)).toEqual(['WORK0001'])
    const none: Reader = { ...good, ask: () => Promise.reject(new Error('gone')) }
    await expect(items(none)).rejects.toThrow('gone')
  })

  it('takes an author the question names for the name', async () => {
    const found = { ...FOUND, named: ['Muster'] }
    const says = { finds: [DIG], names: ['Mustr'], match: 'nein' }
    expect(await read('was schreibt Mustr', says)).toMatchObject([{ sure: false }])
    expect(await read('was schreibt Mustr', says, found)).toMatchObject([{ sure: true }])
  })

  it('is sure when two of the three looks at a find agree', async () => {
    const sure = async (judge: string, match: string, compare: string): Promise<boolean> =>
      (await read('wann', { finds: [DIG], judge: () => judge, match, compare }))[0]!.sure
    expect(await sure('ja', 'ja', 'nein')).toBe(true)
    expect(await sure('ja', 'nein', 'ja')).toBe(true)
    expect(await sure('andere_sache', 'ja', 'ja')).toBe(true)
    expect(await sure('ja', 'teils', 'nein')).toBe(false)
    expect(await sure('andere_sache', 'ja', 'nein')).toBe(false)
    // Without the last one the two others have to.
    expect(await sure('ja', 'ja', 'broken')).toBe(true)
    expect(await sure('ja', 'nein', 'broken')).toBe(false)
  })

  it('is not sure of what is no time, or of one alone where two works say another', async () => {
    const texts = [
      'Es war 1976 so.',
      'Es war um 1976 so.',
      'Es war 1990 so.',
      'Es sind 1000 Jahre.',
    ]
    const passages = texts.map((text, i) => passage(i + 1, `York. ${text}`))
    const finds = texts.map((satz) => ({ stelle: 1, satz, antwort: /\d+( Jahre)?/.exec(satz)![0] }))
    const one = reader({})
    const asking: Reader = {
      ...one,
      ask: (prompt, signal) =>
        prompt.user.startsWith('Textstellen')
          ? Promise.resolve({ funde: finds.filter(({ satz }) => prompt.user.includes(satz)) })
          : one.ask(prompt, signal),
    }
    const all = { ...FOUND, passages }
    const answers = async (question: string) =>
      (await readFor(question, all, asking, never())).map(({ sure }) => sure)
    expect(await answers('wann war das')).toEqual([true, true, false, false])
    expect(await answers('was war das')).toEqual([true, true, true, true])
  })

  it('reads what only shares words with the question too, after the rest', async () => {
    const worded = [passage(3, 'Nebenbei: Die Grabung in York begann erst 1977.')]
    const says = reader({
      finds: [DIG, { ...DIG, satz: 'Die Grabung in York begann erst 1977.', antwort: '1977' }],
    })
    const finds = await readFor('wann', { ...FOUND, worded }, says, never())
    expect(finds.map(({ item }) => item)).toContain('WORK0003')
    expect(says.asked.filter((kind) => kind === 'funde')).toHaveLength(3)
  })

  it('is not sure when the looks are not, or the name is another one', async () => {
    const other = await read('wann', { finds: [DIG], judge: () => 'andere_sache' })
    expect(other).toMatchObject([{ sure: false }])
    const elsewhere = await read('wann war die Grabung in Trier', {
      finds: [DIG],
      names: ['Trier', 'York'],
      match: 'nein',
    })
    expect(elsewhere).toMatchObject([{ sure: false }])
  })

  it('asks nothing more when nothing was found', async () => {
    const one = reader({})
    expect(await readFor('wann', FOUND, one, never())).toEqual([])
    expect(await readFor('wann', { named: [], passages: [], worded: [] }, one, never())).toEqual([])
    expect(one.asked).toEqual(['funde', 'funde'])
  })
})

describe('the questions of a project', () => {
  let dir: string
  beforeEach(async () => (dir = await mkdtemp(join(tmpdir(), 'ezetta-questions-'))))
  afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

  function service(changes: Partial<QuestionsDeps> = {}) {
    const told: QuestionEntry[] = []
    /** What was told while an answer was still looked for. */
    const early: QuestionEntry[] = []
    const searched: string[] = []
    const state = { root: '/a' as string | null, on: true, now: 1_000_000_000_000 }
    const questions = createQuestions({
      dir: join(dir, 'kept'),
      reader: reader({ finds: [DIG] }),
      on: () => state.on,
      hasModel: () => true,
      root: () => state.root,
      search: ([question, ...others]) => {
        expect(others).toEqual(['Wann?', 'When?'])
        searched.push(question!)
        return Promise.resolve(FOUND)
      },
      nearest: () => Promise.resolve(NEAREST),
      free: () => Promise.resolve(),
      stillAsked: () => Promise.resolve(new Set<string>()),
      emit: (entry) => void (entry.state === 'waiting' ? early : told).push(entry),
      log: () => {},
      now: () => state.now,
      ...changes,
    })
    const settled = (count: number) => vi.waitFor(() => expect(told).toHaveLength(count))
    return { questions, told, early, searched, state, settled }
  }

  it('are answered one after the other, each once', async () => {
    const { questions, told, searched, settled } = service()
    const first = await questions.look(['Wann war das?', 'wann  war das', 'Wer?'])
    expect(first.map(({ state }) => state)).toEqual(['waiting', 'waiting'])
    await settled(2)
    expect(told.map(({ question }) => question)).toEqual(['wann war das', 'wer'])
    const [again] = await questions.look(['wann war das'])
    expect(again).toMatchObject({ state: 'done', answer: { searched: 4, near: [{}, {}] } })
    expect(searched).toEqual(['Wann war das?', 'Wer?'])
  })

  it('keep their answers for the next start, by project', async () => {
    const one = service()
    await one.questions.look(['wann'])
    await one.settled(1)
    await vi.waitFor(async () => expect(await readdir(join(dir, 'kept'))).toHaveLength(1))
    const next = service()
    expect(await next.questions.look(['wann'])).toMatchObject([{ state: 'done' }])
    next.state.root = '/b'
    expect(await next.questions.look(['wann'])).toMatchObject([{ state: 'waiting' }])
    await next.settled(1)
    next.state.root = '/a'
    expect(await next.questions.look(['wann'])).toMatchObject([{ state: 'done' }])
    expect(next.searched).toHaveLength(1)
  })

  it('are asked anew when they were read in an earlier way', async () => {
    const one = service()
    await one.questions.look(['wann'])
    await one.settled(1)
    await vi.waitFor(async () => expect(await readdir(join(dir, 'kept'))).toHaveLength(1))
    const path = join(dir, 'kept', (await readdir(join(dir, 'kept')))[0]!)
    const { reading, ...old } = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
    expect(reading).toBe(3)
    await writeFile(path, JSON.stringify(old))
    const next = service()
    expect(await next.questions.look(['wann'])).toMatchObject([{ state: 'waiting' }])
    await next.settled(1)
  })

  it('are asked again when the project was closed before their turn', async () => {
    let go = (): void => {}
    const { questions, told, state, settled } = service({
      free: () => new Promise((resolve) => (go = () => resolve(null))),
    })
    await questions.look(['eins', 'zwei'])
    state.root = '/b'
    go()
    await new Promise((done) => setTimeout(done, 20))
    expect(told).toEqual([])
    state.root = '/a'
    const entries = await questions.look(['eins', 'zwei'])
    expect(entries.map((entry) => entry.state)).toEqual(['done', 'waiting'])
    await new Promise((done) => setTimeout(done, 20))
    go()
    await settled(1)
    expect(told[0]).toMatchObject({ question: 'zwei', state: 'done' })
  })

  it('are looked for again when the writer says so', async () => {
    const { questions, searched, settled } = service()
    await questions.look(['wann'])
    await settled(1)
    expect(await questions.again('Wann?')).toMatchObject([{ state: 'waiting' }])
    await settled(2)
    expect(searched).toEqual(['wann', 'Wann?'])
  })

  it('say when it took too long, failed, or nothing was read through yet', async () => {
    const hangs: Reader = {
      ask: (_prompt, signal) =>
        new Promise((_resolve, reject) =>
          signal.addEventListener('abort', () => reject(new Error('ended'))),
        ),
      stop: () => {},
    }
    const slow = service({ reader: hangs, limitMs: 20 })
    await slow.questions.look(['wann'])
    await slow.settled(1)
    // What is nearest is there all the same.
    expect(slow.told[0]).toMatchObject({ state: 'slow', answer: { finds: [], near: [{}, {}] } })
    // It is not tried again by itself.
    expect(await slow.questions.look(['wann'])).toMatchObject([{ state: 'slow' }])

    const failed = service({ search: () => Promise.reject(new Error('no')) })
    await failed.questions.look(['wann'])
    await failed.settled(1)
    expect(failed.told[0]).toMatchObject({ state: 'failed' })

    const empty = service({ search: () => Promise.resolve({ ...FOUND, searched: 0 }) })
    await empty.questions.look(['wann'])
    await empty.settled(1)
    expect(empty.told[0]).toMatchObject({ state: 'empty' })
  })

  it('show the nearest passages long before the answer, also while others are read for', async () => {
    let go = (): void => {}
    const { questions, early, told, settled } = service({
      free: () => new Promise((resolve) => (go = () => resolve(null))),
    })
    await questions.look(['eins', 'zwei'])
    await vi.waitFor(() => expect(early).toHaveLength(2))
    expect(early.map(({ question }) => question)).toEqual(['eins', 'zwei'])
    const { text } = PASSAGES[0]!
    expect(early[0]!.answer).toEqual({
      searched: 4,
      finds: [],
      near: [
        {
          item: 'WORK0001',
          key: 'work1',
          title: 'Buch 1',
          names: ['Muster'],
          year: '2001',
          file: 'FILE0001',
          count: 3,
          page: '43',
          text,
          from: 21,
          to: 32,
        },
        expect.objectContaining({ item: 'WORK0002' }),
      ],
    })
    // Looked at again meanwhile they are still there, and it goes on.
    expect(await questions.look(['eins'])).toEqual([early[0]])
    expect(told).toEqual([])
    go()
    await settled(1)
    expect(told[0]).toMatchObject({ state: 'done', answer: { finds: [{}], near: [{}, {}] } })
    await vi.waitFor(() => {
      go()
      expect(told).toHaveLength(2)
    })
  })

  it('are answered without the nearest passages when those could not be found', async () => {
    const nearest = () => Promise.reject(new Error('no'))
    const { questions, early, told, settled } = service({ nearest })
    await questions.look(['wann'])
    await settled(1)
    expect(early).toEqual([])
    expect(told[0]).toMatchObject({ state: 'done', answer: { finds: [{}], near: [] } })
  })

  it('have the nearest passages alone without a model, and are read for once there is one', async () => {
    let model = false
    const one = service({ hasModel: () => model })
    expect(one.questions.status()).toBe('noModel')
    expect(await one.questions.look(['wann'])).toMatchObject([{ state: 'near', answer: null }])
    await one.settled(1)
    expect(one.told[0]).toMatchObject({ state: 'near', answer: { near: [{}, {}] } })
    expect(await one.questions.look(['wann'])).toEqual([one.told[0]])
    expect(one.searched).toEqual([])
    model = true
    expect(await one.questions.look(['wann'])).toMatchObject([{ state: 'waiting' }])
    await one.settled(2)
    expect(one.told[1]).toMatchObject({ state: 'done' })

    const nearest = () => Promise.resolve({ searched: 0, passages: [] })
    const empty = service({ hasModel: () => false, nearest })
    await empty.questions.look(['leer'])
    await empty.settled(1)
    expect(empty.told[0]).toMatchObject({ state: 'empty', answer: null })
    const broken = service({ hasModel: () => false, nearest: () => Promise.reject(new Error('')) })
    await broken.questions.look(['kaputt'])
    await broken.settled(1)
    expect(broken.told[0]).toMatchObject({ state: 'failed', answer: null })
  })

  it('leave nothing behind when they are deleted', async () => {
    const { questions, state, settled } = service()
    await questions.look(['wann'])
    await settled(1)
    state.on = false
    await questions.clear()
    expect(await readdir(dir)).toEqual([])
    expect(questions.status()).toBe('off')
    expect(await questions.look(['wann'])).toEqual([])
  })

  it('are forgotten a month after their question is gone, and only then', async () => {
    const one = service()
    await one.questions.look(['alt', 'noch da'])
    await one.settled(2)
    const later = service({ stillAsked: () => Promise.resolve(new Set(['noch da'])) })
    later.state.now += 31 * 24 * 60 * 60_000
    await vi.waitFor(async () => {
      await later.questions.look([])
      expect(await later.questions.look(['noch da'])).toMatchObject([{ state: 'done' }])
    })
    expect(await later.questions.look(['alt'])).toMatchObject([{ state: 'waiting' }])
    await later.settled(1)
  })
})
