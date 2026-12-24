import { describe, expect, it, vi } from 'vitest'
import { DIMENSIONS } from '@core/passages/store'
import { AT_ONCE, createEmbedder } from './embedder'
import type { EngineDesk } from './embedder'

/** A page that makes of each text a vector of its length. */
function pages(answer: (desk: EngineDesk, graphics: boolean) => void = work) {
  const opened: boolean[] = []
  let closed = 0
  return {
    opened,
    closed: () => closed,
    open: (desk: EngineDesk, { graphics }: { graphics: boolean }) => {
      opened.push(graphics)
      answer(desk, graphics)
      return { close: () => void (closed += 1) }
    },
  }
}
function work(desk: EngineDesk): void {
  void (async () => {
    for (let piece = await desk.work(); piece; piece = await desk.work())
      desk.done(
        piece.id,
        Float32Array.from({ length: piece.texts.length * DIMENSIONS }, (_, i) =>
          i % DIMENSIONS === 0 ? piece!.texts[i / DIMENSIONS]!.length : 0,
        ),
      )
  })()
}
const texts = (count: number) => Array.from({ length: count }, (_, i) => 'x'.repeat(i + 1))

describe('the page that runs the model', () => {
  it('answers a question before what waits already', async () => {
    const page = pages()
    const embedder = createEmbedder({ open: page.open, log: () => {} })
    const order: string[] = []
    await Promise.all([
      embedder.embed(texts(4 * AT_ONCE)).then(() => order.push('a book')),
      embedder.embed(['a'], { ahead: true }).then(() => order.push('a question')),
      embedder.embed(['b'], { ahead: true }).then(() => order.push('another')),
    ])
    expect(order).toEqual(['a question', 'another', 'a book'])
  })

  it('is given the texts in pieces, and their vectors come back in order', async () => {
    const page = pages()
    const embedder = createEmbedder({ open: page.open, log: () => {} })
    const vectors = await embedder.embed(texts(2 * AT_ONCE + 3))
    const mixed = ['xxx', ...texts(AT_ONCE), 'x', 'xxxxx']
    const both = await embedder.embed(mixed)
    expect(mixed.map((_, i) => both[i * DIMENSIONS])).toEqual(mixed.map((text) => text.length))
    expect(vectors).toHaveLength((2 * AT_ONCE + 3) * DIMENSIONS)
    expect(texts(2 * AT_ONCE + 3).map((_, i) => vectors[i * DIMENSIONS])).toEqual(
      texts(2 * AT_ONCE + 3).map((text) => text.length),
    )
    expect(page.opened).toEqual([true])
    embedder.stop()
    expect(page.closed()).toBe(1)
  })

  it('is closed when there is nothing to do, and opened again', async () => {
    const page = pages()
    const embedder = createEmbedder({ open: page.open, log: () => {}, idleMs: 5 })
    await embedder.embed(['a'])
    await vi.waitFor(() => expect(page.closed()).toBe(1))
    await embedder.embed(['b'])
    expect(page.opened).toHaveLength(2)
    embedder.stop()
  })

  it('goes on with the processor when the graphics card cannot', async () => {
    const page = pages((desk, graphics) =>
      graphics ? void setTimeout(() => desk.failed('no such card')) : work(desk),
    )
    const embedder = createEmbedder({ open: page.open, log: () => {} })
    expect((await embedder.embed(['abc']))[0]).toBe(3)
    expect(page.opened).toEqual([true, false])
    embedder.stop()
  })

  it('does not take for vectors what is none', async () => {
    const page = pages((desk) => {
      void desk.work().then((piece) => piece && desk.done(piece.id, new Float32Array([NaN])))
    })
    const embedder = createEmbedder({ open: page.open, log: () => {} })
    await expect(embedder.embed(['a'])).rejects.toThrow('something else')
    expect(page.opened).toEqual([true, false])
  })

  it('is given up when it does not answer, or is stopped', async () => {
    const page = pages(() => {})
    const embedder = createEmbedder({ open: page.open, log: () => {}, limitMs: 5 })
    await expect(embedder.embed(['a'])).rejects.toThrow('too long')
    const next = createEmbedder({ open: page.open, log: () => {} })
    const asked = expect(next.embed(['a'])).rejects.toThrow('stopped')
    next.stop()
    await asked
  })
})
