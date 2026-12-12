import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { convertOldQuotes } from '@core/typst/quoteMigration'
import { findTypst } from './mathRenderer'

/**
 * Old quotes (`#quote[…]`) are written as quotation marks when a project is opened
 * (`core/typst/quoteMigration.ts`). Here the real compiler sets each sample in both forms, with a
 * mark of its own for each kind, and the pages must hold the same glyphs in the same order: no quote
 * has lost or changed its marks, and no other mark of the text prints otherwise. (The pictures are
 * not compared: the marks of a `quote` element are not kerned against the words, typed ones are.)
 */

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'

const SET = '#set smartquote(quotes: (double: ("⁅", "⁆"), single: ("‹", "›")))'

const SAMPLES = [
  'Kant: #quote[Sapere aude] (1784), dann weiter.',
  'Er sagte #quote[a #quote[b] c] dort, und #quote[a #quote[b #quote[c] d] e].',
  '"a #quote[b] c" und \'x #quote[a] y\' und #quote[a "b" c] und #quote[a \'b\' c].',
  'x#quote[a]y und 12" und #quote[a] x und (#quote[a]) und #quote[a]. Dann #quote[b], so.',
  '#quote[1989] x und #quote[] x und x #quote[ a ] y und #quote[a #quote[b]] x.',
  'Ein #quote[Satz\nüber zwei Zeilen] und mehr.',
  '#quote[a#footnote[n #quote[f]] c] und weiter.',
  "Sie rief #quote[Halt!], und er: #quote[Nein, #quote[nie] wieder] — 'so' sei's.",
  "#quote['s Haus] und #quote[siehe (] x und #quote[a\n\nb] x.",
  'Er "sagte #quote[a] und',
  '#quote(block: true)[x #quote[y] z, x "y" z]',
  '#quote(block: true)[x #quote[y] z] <epigraph>',
  '#table(columns: 2, [#quote[A]], [x #quote[B #quote[C]]])',
  '#figure(rect(width: 1cm, height: 1cm), caption: [Nach #quote[Kant]])',
]

/** The glyphs of the page Typst makes of `body`, in order. */
function page(body: string, blockMarks: boolean): string {
  const dir = mkdtempSync(join(tmpdir(), 'ezetta-old-quotes-'))
  try {
    const file = join(dir, 'main.typ')
    const head = [
      '#set page(width: 14cm, height: auto, margin: 8pt)',
      '#set text(lang: "de")',
      SET,
      blockMarks ? '#set quote(quotes: true)' : '',
      // A block quote as the template engine sets it: its text in an inline quote when block quotes
      // have marks, an epigraph never.
      '#show quote.where(block: true): it => block(if it.quotes == true and it.at("label", default: none) != <epigraph> { quote(it.body) } else { it.body })',
    ]
    writeFileSync(file, `${head.join('\n')}\n${body}\n`)
    const out = join(dir, 'page.svg')
    execFileSync(binary, ['compile', '--ignore-system-fonts', file, out], { stdio: 'ignore' })
    const glyphs = [...readFileSync(out, 'utf8').matchAll(/href="#(g[0-9A-F]+)"/g)]
    return glyphs.map((m) => m[1]).join(' ')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe.skipIf(!installed)('old quotes as quotation marks, set by the compiler', () => {
  for (const blockMarks of [false, true])
    it(`prints every sample the same in both forms${blockMarks ? ', block quotes with marks' : ''}`, () => {
      let converted = 0
      for (const sample of SAMPLES) {
        const done = convertOldQuotes(sample, { blockMarks })
        converted += done.converted
        expect(page(done.text, blockMarks), done.text).toBe(page(sample, blockMarks))
      }
      // The samples are not left as they were: most of their quotes are written anew.
      expect(converted).toBeGreaterThan(25)
    })
})
