/**
 * The page that runs the model for the passages, in a window that is never shown
 * (`main/engineWindow.ts`). It fetches texts, makes a vector of each, and brings them back. It has
 * nothing of the app but the two addresses it asks at.
 */
import * as ort from 'onnxruntime-web/webgpu'
import moduleUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.mjs?url'
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import { DIMENSIONS, likeness } from '@core/passages/store'
import { PADDING, tokenizer } from '@core/passages/tokens'
import type { TokenizerFile } from '@core/passages/tokens'
import { PROBE, PROBE_VECTOR } from './probe'

const graphics = !location.search.includes('processor')
/** So many texts go through the model at once. The processor gains nothing by more. */
const BATCH = graphics ? 32 : 8
/** Texts are filled up to a multiple of this, so that the graphics card meets few shapes. */
const STEP = 64

/** Half of the processor, and no more than eight threads: the writer is working beside it. */
const threads = Math.max(1, Math.min(8, Math.floor(navigator.hardwareConcurrency / 2)))

async function load(): Promise<(texts: readonly string[]) => Promise<Float32Array>> {
  ort.env.wasm.wasmPaths = {
    mjs: new URL(moduleUrl, location.href).href,
    wasm: new URL(wasmUrl, location.href).href,
  }
  ort.env.wasm.numThreads = threads
  ort.env.logLevel = 'error'
  if (graphics) {
    const adapter = await (
      navigator as unknown as {
        gpu?: { requestAdapter(): Promise<{ features: ReadonlySet<string> } | null> }
      }
    ).gpu?.requestAdapter()
    if (!adapter) throw new Error('there is none')
    // The numbers of the model are half as long as usual, which not every card can count with.
    if (!adapter.features.has('shader-f16')) throw new Error('it has no numbers of 16 bits')
  }
  const [file, session] = await Promise.all([
    fetch('/model/tokenizer.json').then((response) => response.json() as Promise<TokenizerFile>),
    ort.InferenceSession.create('/model/model.onnx', {
      executionProviders: [graphics ? 'webgpu' : 'wasm'],
      graphOptimizationLevel: 'all',
      // Errors only: which steps the processor takes over is no news.
      logSeverityLevel: 3,
    }),
  ])
  const tokens = tokenizer(file)
  const output = session.outputNames[0]!

  return async (texts) => {
    const vectors = new Float32Array(texts.length * DIMENSIONS)
    // Texts of about one length go together: the short ones need not be filled up to the longest.
    const all = texts
      .map((text, at) => ({ at, tokens: tokens(text) }))
      .sort((a, b) => a.tokens.length - b.tokens.length)
    for (let from = 0; from < all.length; from += BATCH) {
      const part = all.slice(from, from + BATCH)
      const length = Math.ceil(part.at(-1)!.tokens.length / STEP) * STEP
      const ids = new BigInt64Array(part.length * length).fill(BigInt(PADDING))
      const mask = new BigInt64Array(part.length * length)
      for (const [row, text] of part.entries())
        for (const [i, token] of text.tokens.entries()) {
          ids[row * length + i] = BigInt(token)
          mask[row * length + i] = 1n
        }
      const shape = [part.length, length]
      const answer = (
        await session.run({
          input_ids: new ort.Tensor('int64', ids, shape),
          attention_mask: new ort.Tensor('int64', mask, shape),
        })
      )[output]!
      const data = (await answer.getData()) as Float32Array
      answer.dispose()
      // The answer to a text is what stands at its first token, made one long.
      for (const [row, { at }] of part.entries()) {
        const vector = data.subarray(row * length * DIMENSIONS, (row * length + 1) * DIMENSIONS)
        const size = Math.hypot(...vector)
        for (let i = 0; i < DIMENSIONS; i += 1)
          vectors[at * DIMENSIONS + i] = vector[i]! / (size || 1)
      }
    }
    return vectors
  }
}

async function run(): Promise<void> {
  const embed = await load()
  // A graphics card, or its driver, can count wrongly without a word. One text is known.
  const same = likeness(await embed([PROBE]), PROBE_VECTOR)
  if (!(same > 0.99)) throw new Error(`it counts wrongly (${same.toFixed(3)})`)
  for (;;) {
    const response = await fetch('/work')
    if (response.status !== 200) return
    const { id, texts } = (await response.json()) as { id: number; texts: string[] }
    const vectors = await embed(texts)
    await fetch(`/done/${id}`, { method: 'POST', body: vectors.buffer as ArrayBuffer })
  }
}

run().catch((cause: unknown) => fetch('/failed', { method: 'POST', body: String(cause) }))
