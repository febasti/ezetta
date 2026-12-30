/**
 * The two language models the writer can have loaded: one finds passages in the PDFs, the other
 * reads them for an answer. Neither is in the app. Each file is named with its size and its
 * checksum: what comes is used only when it is that file and no other.
 */

export type ModelId = 'passages' | 'questions'

export interface ModelFile {
  /** Its name on this computer. */
  name: string
  url: string
  bytes: number
  sha256: string
  /** What the app makes of it before it is used (`halve.ts`); the file as it came then goes. */
  halved?: { bytes: number; sha256: string }
}

/** The first of them comes first: the second is of no use without it. */
export const MODEL_IDS = ['passages', 'questions'] as const satisfies readonly ModelId[]

export type ModelCatalog = Readonly<Record<ModelId, readonly ModelFile[]>>

const GRANITE =
  'https://huggingface.co/ibm-granite/granite-embedding-97m-multilingual-r2/resolve/d0638e6c9b1f30388df3fd3187951b547c422883'
const QWEN =
  'https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523'

export const MODELS: ModelCatalog = {
  passages: [
    {
      name: 'tokenizer.json',
      url: `${GRANITE}/tokenizer.json`,
      bytes: 25_301_672,
      sha256: '4f2842d568e2724370aec203652a42ac783c7937f8347a1a2cc7506d71f1582f',
    },
    {
      name: 'model.onnx',
      url: `${GRANITE}/onnx/model.onnx`,
      bytes: 390_004_608,
      sha256: '68e592b160673d30250824c1116bc6ab33f70efb22b97c9e1d7ce1e69c1c9d70',
      halved: {
        bytes: 195_103_115,
        sha256: '1b226fd4ac87e19d0288850585ae501e67a90f78892db36aa7fa3dbf4b5744c3',
      },
    },
  ],
  questions: [
    {
      name: 'model.gguf',
      url: `${QWEN}/Qwen3.5-4B-Q4_K_M.gguf`,
      bytes: 2_740_937_888,
      sha256: '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4',
    },
  ],
}

const sum = (numbers: readonly number[]): number => numbers.reduce((all, one) => all + one, 0)
/** So much comes over the network. */
export const loadedBytes = (files: readonly ModelFile[]): number =>
  sum(files.map(({ bytes }) => bytes))
/** So much it takes on this computer in the end. */
export const keptBytes = (files: readonly ModelFile[]): number =>
  sum(files.map(({ bytes, halved }) => halved?.bytes ?? bytes))
