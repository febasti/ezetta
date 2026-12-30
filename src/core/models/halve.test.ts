import { describe, expect, it } from 'vitest'
import { keptBytes, loadedBytes, MODEL_IDS, MODELS } from './catalog'
import { halveModel, toHalf } from './halve'
import { readMessage, writeMessage } from './protobuf'
import type { Field } from './protobuf'

const letters = (text: string): Uint8Array =>
  Uint8Array.from(text, (letter) => letter.charCodeAt(0))
const text = (id: number, value: string): Field => ({ id, wire: 2, value: letters(value) })
const number = (id: number, value: bigint): Field => ({ id, wire: 0, value })
const part = (id: number, value: Field[]): Field => ({ id, wire: 2, value })
const floats = (...values: number[]): Uint8Array => new Uint8Array(new Float32Array(values).buffer)
const halves = (bytes: Uint8Array): number[] => [...new Uint16Array(new Uint8Array(bytes).buffer)]

describe('the list of the models', () => {
  it('names each file by an address that cannot change, a size and a checksum', () => {
    for (const id of MODEL_IDS)
      for (const file of MODELS[id]) {
        expect(file.url).toMatch(/^https:\/\/huggingface\.co\/[^?]+\/resolve\/[0-9a-f]{40}\//)
        expect(file.sha256).toMatch(/^[0-9a-f]{64}$/)
        expect(file.name).toMatch(/^[a-z]+\.[a-z]+$/)
      }
    expect(loadedBytes(MODELS.passages)).toBeGreaterThan(keptBytes(MODELS.passages))
  })
})

describe('protobuf', () => {
  it('writes back what it read, also what it does not know', () => {
    const message = writeMessage([
      number(1, 300n),
      number(2, -1n),
      { id: 3, wire: 5, value: floats(1.5) },
      { id: 900, wire: 1, value: new Uint8Array(8).fill(7) },
      part(5, [text(1, 'to')]),
    ])
    expect(writeMessage(readMessage(message))).toEqual(message)
    expect(readMessage(message)[1]!.value).toBe(2n ** 64n - 1n)
  })

  it('refuses what is cut off or none', () => {
    const message = writeMessage([text(1, 'a word')])
    expect(() => readMessage(message.subarray(0, 4))).toThrow('cut off')
    expect(() => readMessage(Uint8Array.of(0x0b))).toThrow('not a protobuf')
    expect(() => readMessage(Uint8Array.of(0x80))).toThrow('not a protobuf')
  })
})

describe('numbers of 16 bits', () => {
  it('are rounded to the nearest, and to the even one between two', () => {
    const cases: [number, number][] = [
      [0, 0],
      [-0, 0x8000],
      [1, 0x3c00],
      [-2, 0xc000],
      [65_504, 0x7bff],
      [1e9, 0x7bff],
      [-1e9, 0xfbff],
      [1 + 2 ** -11, 0x3c00],
      [1 + 3 * 2 ** -11, 0x3c02],
      [2 ** -14, 0x0400],
      [2 ** -24, 1],
      [2 ** -25, 0],
      [3 * 2 ** -26, 1],
      [2 ** -40, 0],
      [2047.9999, 0x6800],
    ]
    expect(halves(toHalf(floats(...cases.map(([value]) => value))))).toEqual(
      cases.map(([, half]) => half),
    )
  })

  it('leave what they are made from as it was, also in the middle of a file', () => {
    const file = Buffer.concat([Buffer.from([9]), floats(1, 2)])
    const before = Buffer.from(file)
    expect(halves(toHalf(file.subarray(1)))).toEqual([0x3c00, 0x4000])
    expect(file).toEqual(before)
  })
})

describe('the model for the passages', () => {
  const tensor = (name: string): Field =>
    part(5, [number(1, 1n), number(2, 1n), text(8, name), { id: 9, wire: 2, value: floats(1) }])
  const node = (name: string, kind: string, inputs: string[], more: Field[] = []): Field =>
    part(1, [...inputs.map((one) => text(1, one)), text(2, name), text(4, kind), ...more])
  const to = [part(5, [text(1, 'to'), number(3, 1n), number(20, 2n)])]
  const model = writeMessage([
    number(1, 8n),
    part(7, [
      node('/a/rotary_emb/Mul', 'Mul', ['angle']),
      node('/a/rotary_emb/Cast', 'Cast', ['/a/rotary_emb/Mul'], to),
      node('/a/Mul', 'Mul', ['weight', '/a/rotary_emb/Cast']),
      node('last', 'Cast', ['/a/Mul'], to),
      tensor('angle'),
      tensor('weight'),
      part(12, [text(1, 'last')]),
    ]),
  ])

  it('is halved but for the places of the words, and answers in full numbers', () => {
    const graph = readMessage(
      readMessage(halveModel(model)).find(({ id }) => id === 7)!.value as Uint8Array,
    )
    const read = (field: Field): Field[] => readMessage(field.value as Uint8Array)
    const tensors = graph.filter(({ id }) => id === 5).map(read)
    expect(tensors.map((one) => one.find(({ id }) => id === 2)!.value)).toEqual([1n, 10n])
    const nodes = graph.filter(({ id }) => id === 1).map(read)
    const names = nodes.map((one) =>
      String.fromCharCode(...(one.find(({ id }) => id === 2)!.value as Uint8Array)),
    )
    expect(names).toEqual(['/a/rotary_emb/Mul', '/a/rotary_emb/Cast', '/a/Mul', 'last_h', 'last'])
    // Where the places are handed on they become numbers of 16 bits, and the last step takes it back.
    const casts = nodes.flatMap((one) =>
      one
        .filter(({ id }) => id === 5)
        .map((field) => read(field).find(({ id }) => id === 3)!.value),
    )
    expect(casts).toEqual([10n, 10n, 1n])
  })

  it('is no other file', () => {
    expect(() => halveModel(letters('<html>no model</html>'))).toThrow()
    expect(() => halveModel(writeMessage([number(1, 8n)]))).toThrow('not the model')
  })
})
