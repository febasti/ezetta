/**
 * Just enough of protobuf to change a few fields of a message: what is not touched is written back
 * as it was read, also fields that are not known here.
 */

/** A field: its number, its kind on the wire, and its value; a message that was read is a list. */
export interface Field {
  id: number
  wire: number
  value: bigint | Uint8Array | Field[]
}

const VARINT = 0
const BYTES = 2
const FOUR = 5

export function readMessage(bytes: Uint8Array): Field[] {
  let at = 0
  const varint = (): bigint => {
    let value = 0n
    for (let shift = 0n; ; shift += 7n) {
      const byte = bytes[at++]
      if (byte === undefined || shift > 63n) throw new Error('not a protobuf message')
      value |= BigInt(byte & 127) << shift
      if (byte < 128) return value
    }
  }
  const fields: Field[] = []
  while (at < bytes.length) {
    const key = Number(varint())
    const wire = key & 7
    if (wire === VARINT) {
      fields.push({ id: key >>> 3, wire, value: varint() })
      continue
    }
    if (wire !== BYTES && wire !== FOUR && wire !== 1) throw new Error('not a protobuf message')
    const length = wire === BYTES ? Number(varint()) : wire === FOUR ? 4 : 8
    if (at + length > bytes.length) throw new Error('the message is cut off')
    fields.push({ id: key >>> 3, wire, value: bytes.subarray(at, at + length) })
    at += length
  }
  return fields
}

function varintBytes(value: bigint): Uint8Array {
  const out: number[] = []
  let rest = BigInt.asUintN(64, value)
  for (; rest > 127n; rest >>= 7n) out.push(Number(rest & 127n) | 128)
  out.push(Number(rest))
  return Uint8Array.from(out)
}

/** The parts of the message in their order; they are put together once, at the end. */
function partsOf(message: readonly Field[]): Uint8Array[] {
  return message.flatMap(({ id, wire, value }) => {
    const key = varintBytes(BigInt((id << 3) | wire))
    if (typeof value === 'bigint') return [key, varintBytes(value)]
    const parts = value instanceof Uint8Array ? [value] : partsOf(value)
    if (wire !== BYTES) return [key, ...parts]
    const length = parts.reduce((sum, part) => sum + part.length, 0)
    return [key, varintBytes(BigInt(length)), ...parts]
  })
}

export function writeMessage(message: readonly Field[]): Uint8Array {
  const parts = partsOf(message)
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}
