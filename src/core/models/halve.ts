import { readMessage, writeMessage } from './protobuf'
import type { Field } from './protobuf'

/**
 * Makes the model for the passages half as large: its numbers are kept in 16 bits in place of 32.
 * It then takes half the time and a gigabyte less memory on a graphics card, and its vectors are
 * the same to four places. Two things stay in 32 bits: how the places of the words are counted
 * (`rotary_emb`), which needs the precision, and what comes out at the end.
 *
 * The file is ONNX, a protobuf message. The numbers named here are the fields of its format.
 */

const GRAPH = 7
const NODE = 1
const TENSOR = 5
const OUTPUT = 12
const FLOAT = 1n
const HALF = 10n
/** The largest number 16 bits can hold. */
const MOST = 65_504

/** The names in the file are plain letters. */
const textOf = (bytes: Uint8Array): string => String.fromCharCode(...bytes)
const bytesFor = (text: string): Uint8Array =>
  Uint8Array.from(text, (letter) => letter.charCodeAt(0))
const bytesOf = (value: Field['value'] | undefined): Uint8Array => {
  if (!(value instanceof Uint8Array)) throw new Error('not the model that was expected')
  return value
}
const values = (message: readonly Field[], id: number): Field['value'][] =>
  message.filter((field) => field.id === id).map(({ value }) => value)
const texts = (message: readonly Field[], id: number): string[] =>
  values(message, id).map((value) => textOf(bytesOf(value)))

/** Numbers of 32 bits as numbers of 16, rounded to the nearest, and to the even one between two. */
export function toHalf(bytes: Uint8Array): Uint8Array {
  // A copy, since numbers have to stand at an even place in the memory. (`slice` of a Buffer is none.)
  const numbers = new Float32Array(new Uint8Array(bytes).buffer)
  for (let i = 0; i < numbers.length; i += 1) {
    const number = numbers[i]!
    if (number > MOST) numbers[i] = MOST
    else if (number < -MOST) numbers[i] = -MOST
  }
  const bits = new Uint32Array(numbers.buffer)
  const out = new Uint16Array(bits.length)
  for (let i = 0; i < bits.length; i += 1) {
    const one = bits[i]!
    const sign = (one >>> 16) & 0x8000
    const exponent = ((one >>> 23) & 255) - 112
    const digits = one & 0x7fffff
    if (exponent <= -11) out[i] = sign
    else {
      // Too small for a full number, it is written with fewer digits.
      const small = exponent <= 0
      const all = small ? digits | 0x800000 : (exponent << 23) | digits
      const cut = small ? 14 - exponent : 13
      const kept = all >>> cut
      const rest = all & ((1 << cut) - 1)
      const middle = 1 << (cut - 1)
      out[i] = sign | (kept + (rest > middle || (rest === middle && (kept & 1) === 1) ? 1 : 0))
    }
  }
  return new Uint8Array(out.buffer)
}

const halfTensor = (tensor: readonly Field[]): Field[] =>
  tensor.map((field) =>
    field.id === 2
      ? { ...field, value: HALF }
      : field.id === 9
        ? { ...field, value: toHalf(bytesOf(field.value)) }
        : field,
  )

export function halveModel(file: Uint8Array): Uint8Array {
  const model = readMessage(file)
  const holder = model.find(({ id }) => id === GRAPH)
  const graph = readMessage(bytesOf(holder?.value))
  const nodes = graph
    .filter(({ id }) => id === NODE)
    .map((field) => ({ field, node: readMessage(bytesOf(field.value)) }))
  const uses = new Map<string, Field[][]>()
  for (const { node } of nodes)
    for (const name of texts(node, 1)) uses.set(name, [...(uses.get(name) ?? []), node])
  const usesOf = (name: string): Field[][] => uses.get(name) ?? []
  const counts = (node: readonly Field[]): boolean => texts(node, 2)[0]!.includes('/rotary_emb/')

  for (const field of graph) {
    if (field.id !== TENSOR) continue
    const tensor = readMessage(bytesOf(field.value))
    if (!usesOf(texts(tensor, 8)[0]!).every(counts)) field.value = halfTensor(tensor)
  }

  for (const { field, node } of nodes) {
    const kind = texts(node, 4)[0]!
    const users = usesOf(texts(node, 2)[0]!)
    // The step that hands the places on is where they become numbers of 16 bits.
    const handsOn = kind === 'Cast' && users.some((user) => !counts(user))
    if (counts(node) && !handsOn) continue
    if (kind === 'Constant' && users.every(counts)) continue
    let changed = false
    for (const attribute of node) {
      if (attribute.id !== 5) continue
      const parts = readMessage(bytesOf(attribute.value))
      if (kind === 'Cast' && texts(parts, 1)[0] === 'to') {
        const to = parts.find(({ id }) => id === 3)
        if (to?.value !== FLOAT) continue
        to.value = HALF
      } else if (kind === 'Constant' || kind === 'ConstantOfShape') {
        const held = parts.find(({ id }) => id === 5)
        if (!held) continue
        const tensor = readMessage(bytesOf(held.value))
        if (values(tensor, 2)[0] !== FLOAT) continue
        held.value = halfTensor(tensor)
      } else continue
      attribute.value = parts
      changed = true
    }
    if (changed) field.value = node
  }

  const result = texts(readMessage(bytesOf(graph.find(({ id }) => id === OUTPUT)?.value)), 1)[0]!
  const half = bytesFor(`${result}_h`)
  for (const { field, node } of nodes) {
    const named = node.filter(
      ({ id, value }) => (id === 1 || id === 2) && textOf(bytesOf(value)) === result,
    )
    if (named.length === 0) continue
    for (const name of named) name.value = half
    field.value = node
  }
  const text = (id: number, value: string): Field => ({ id, wire: 2, value: bytesFor(value) })
  const last = graph.lastIndexOf(nodes.at(-1)!.field)
  graph.splice(last + 1, 0, {
    id: NODE,
    wire: 2,
    value: [
      { id: 1, wire: 2, value: half },
      text(2, result),
      text(3, 'out32'),
      text(4, 'Cast'),
      {
        id: 5,
        wire: 2,
        value: [text(1, 'to'), { id: 3, wire: 0, value: FLOAT }, { id: 20, wire: 0, value: 2n }],
      },
    ],
  })
  holder!.value = graph
  return writeMessage(model)
}
