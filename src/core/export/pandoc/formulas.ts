/**
 * Formulas for an export through Pandoc. The sheets hold them in Typst's notation, and the formats
 * Pandoc writes need TeX. Pandoc reads Typst, formulas included, so the formulas alone are given to
 * it as a small Typst text, one to a paragraph, and what it returns (its JSON) is read here.
 *
 * Pandoc stops at the first formula it cannot read and names its line. `failedFormula` tells which
 * one that was, so the caller can ask again without it and draw it as a picture instead.
 */

const tag = (index: number): string => `F${index}`

/** The Typst text of the formulas: formula `i` is the paragraph on line `2i + 1`. */
export function formulasSource(
  formulas: readonly { source: string; display: boolean }[],
  skip: ReadonlySet<number> = new Set(),
): string {
  return formulas
    .map((formula, index) => {
      if (skip.has(index)) return tag(index)
      // A formula is one line here, so that a line of the text is one formula.
      const source = formula.source.replace(/\s*\r?\n\s*/g, ' ')
      return formula.display ? `${tag(index)} $ ${source} $` : `${tag(index)} $${source}$`
    })
    .join('\n\n')
}

/** The formula Pandoc stopped at, from what it printed (`"f.typ" (line 3, column 6):`), or null. */
export function failedFormula(message: string, count: number): number | null {
  const match = /\(line (\d+), column \d+\)/.exec(message)
  if (!match) return null
  const index = Math.floor((Number(match[1]) - 1) / 2)
  return index >= 0 && index < count ? index : null
}

interface Node {
  t?: unknown
  c?: unknown
}

/** The TeX of each formula from Pandoc's JSON of `formulasSource`, null for one it has none for. */
export function readFormulas(json: string, count: number): (string | null)[] {
  const out = Array<string | null>(count).fill(null)
  let blocks: unknown
  try {
    blocks = (JSON.parse(json) as { blocks?: unknown }).blocks
  } catch {
    return out
  }
  if (!Array.isArray(blocks)) return out
  for (const block of blocks as Node[]) {
    if (block.t !== 'Para' || !Array.isArray(block.c)) continue
    const inlines = block.c as Node[]
    const first = inlines[0]
    const match =
      first?.t === 'Str' && typeof first.c === 'string' ? /^F(\d+)$/.exec(first.c) : null
    if (!match) continue
    const formula = inlines.find((inline) => inline.t === 'Math')
    const tex = Array.isArray(formula?.c) ? (formula.c as unknown[])[1] : null
    const index = Number(match[1])
    if (index < count && typeof tex === 'string' && tex.trim() !== '') out[index] = tex
  }
  return out
}

/** A page with one formula and nothing else, for a picture of a formula Pandoc cannot read. */
export function formulaPage(source: string, display: boolean): string {
  return [
    '#set page(width: auto, height: auto, margin: 2pt, fill: none)',
    '#set text(size: 11pt)',
    '#set math.equation(numbering: none)',
    display ? `$ ${source} $` : `$${source}$`,
    '',
  ].join('\n')
}

/** A page that is one image and nothing else, for an image in a format the output cannot hold. */
export function imagePage(fileName: string): string {
  return [
    '#set page(width: auto, height: auto, margin: 0pt, fill: none)',
    `#image(${JSON.stringify(fileName)})`,
    '',
  ].join('\n')
}
