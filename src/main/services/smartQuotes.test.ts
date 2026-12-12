import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseTypst } from '@core/typst/parser'
import { smartGlyph, smartQuotes } from '@core/typst/smartQuotes'
import { findTypst } from './mathRenderer'

/**
 * The editor draws `"` and `'` as Typst sets them (`core/typst/smartQuotes.ts`). Here the real
 * compiler sets the same paragraphs, with a mark of its own for each role, so a later Typst that
 * reads the marks otherwise is noticed. Typst's HTML output is read, which keeps the text: it sets
 * the marks of a paragraph as the PDF does, but not across a line break or in a list, so those
 * cases are left to the unit tests.
 */

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'

const MARKS = { open: ['⁅', '‹'], close: ['⁆', '›'] } as const
const SET = `#set smartquote(quotes: (double: ("${MARKS.open[0]}", "${MARKS.close[0]}"), single: ("${MARKS.open[1]}", "${MARKS.close[1]}")))`
const ROLES = /[⁅⁆‹›’′″]/gu

const SAMPLES = [
  'Er sagte "Ja" und ging.',
  'x"Ja" und "a "b" c" ende.',
  "Er sagte 'Hallo' und 's Haus, '89, Peter's Hund. 5\" und 5'.",
  "Der 5' lange \"Stab\" und Peter's 'Hut'.",
  '("a") ["b"] {"c"} -"d"- –"e"– /"f"/ _"g"_ *"h"* #h(1em)"i"',
  '"Zitat"#footnote[x]" und $x$\' und $x$" ok.',
  '"a #box[b]" c" und #text(red)["d]"',
  "\"Sie sagte: 'Komm'.\" Dann 'ging' sie.",
  '"un\n"zwei" drei"',
  '"Offen\n\n"neu" und \'alt',
  "Die '90er und rock 'n' roll.",
  "Die 𝐀's und 𠀀's, 𝟓\" lang, `𝐀`' und https://example.org/𝐀' ok.",
]

/** The marks Typst prints for the samples, in order. */
function compiled(sample: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'ezetta-quotes-'))
  try {
    const file = join(dir, 'main.typ')
    writeFileSync(file, `#set text(lang: "de")\n${SET}\n${sample}\n`)
    const out = join(dir, 'main.html')
    execFileSync(binary, ['compile', '--features', 'html', '--format', 'html', file, out], {
      stdio: 'ignore',
    })
    const html = readFileSync(out, 'utf8')
    const body = html.slice(html.indexOf('<body'))
    return [...body.replace(/<[^>]*>/g, '').matchAll(ROLES)].map((m) => m[0]).join('')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The marks the app reads in the samples, in order. */
function read(sample: string): string {
  return smartQuotes(parseTypst(sample), sample)
    .map((mark) => smartGlyph(mark, MARKS))
    .join('')
}

describe.skipIf(!installed)('smart quotes against the compiler', () => {
  it.each(SAMPLES)('reads %j as Typst does', (sample) => {
    expect(read(sample)).toBe(compiled(sample))
  })
})
