import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { fitsIn } from '@core/typst/fits'
import { findTypst } from './mathRenderer'

/**
 * `fitsIn` (`core/typst/fits.ts`) reads a field's text as Typst reads it. Here the real compiler
 * reads the same texts in their container, with words after it: a text that fits compiles, and one
 * that does not stops the compiler, since what it opened or closed takes the rest with it.
 */

const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'
const dir = mkdtempSync(join(tmpdir(), 'ezetta-fits-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const PREAMBLE = '#set heading(numbering: "1")\n= K <kant>\n= A <arendt>\n#let f(x) = x\n'

let files = 0

/** Whether Typst compiles `source` without an error; each in a file of its own, so they run at once. */
function compiles(source: string): Promise<boolean> {
  files += 1
  const file = join(dir, `t${files}.typ`)
  writeFileSync(file, PREAMBLE + source)
  return new Promise((resolve) => {
    execFile(binary, ['compile', file, join(dir, `t${files}.pdf`)], (error) => resolve(!error))
  })
}

/** For each text, whether `fitsIn` takes it and whether the compiler reads it in its container. */
function readings(
  container: 'content' | 'math',
  texts: string[],
  wrap: (text: string) => string,
): Promise<{ text: string; fits: boolean; compiles: boolean }[]> {
  return Promise.all(
    texts.map(async (text) => ({
      text,
      fits: fitsIn(container, text),
      compiles: await compiles(wrap(text)),
    })),
  )
}

const CONTENT_FITS = [
  '',
  'Ein Text, 5 € und 3 < 4.',
  'Absatz\n\nzweiter',
  'A `a` Z',
  '```\nx\n```',
  'A `]` Z',
  'A $a$ Z',
  'A $x \\$ y$ Z',
  '[sic]',
  'a \\] b',
  '\\[sic',
  '5\\\\',
  'a\\ b',
  'a \\u{41} b',
  'a // b\nc',
  'a /* b */ c',
  'siehe https://example.org/a_(b) und mehr',
  'siehe https://example.org/a.',
  '#emph[x] y',
  '5 #h(1em) 6 #sym.arrow.r x',
  '#link("https://example.org")[Seite]',
  '@kant[S. 5]',
  '#[vgl. @kant[S. 7]; anders @arendt]',
  '@kant: b',
  'a <b> c',
  'ahttps://example.org/ b',
  '#1 b',
]

const CONTENT_BREAKS = [
  'A `a',
  'A $a',
  'a [b',
  'a ]b',
  '5\\',
  '5\\\\\\',
  'a \\u{41',
  'a // b',
  'a /* b',
  'a */ b',
  'siehe https://example.org/]a',
  'siehe https://example.org/[a',
  'a://b c',
  '#emph[a',
  '#f(',
  '#f(a]',
  '#"a',
  '@kant[S. 5',
  'a#',
  '#emph[a]#',
  '@kanthttps://example.org/',
  '<https://example.org/',
]

const MATH_FITS = [
  'x',
  'x \\\\',
  'x\\ y',
  'a \\$ b',
  '[0, 1)',
  'a ] b',
  '`a',
  '"a" b',
  'a /* b */ c',
  '#h(1em) x',
]
const MATH_BREAKS = ['x \\', 'a // b', '#h(1em', '"a']

const block = (text: string): string => `#f[${text}] Z\n`
const formula = (text: string): string => `Es gilt $${text}$ und $y$ hier.\n`

describe.skipIf(!installed)('fitsIn and the compiler', () => {
  it('a content block that fits compiles, one that does not stops the compiler', async () => {
    const fit = await readings('content', CONTENT_FITS, block)
    const broken = await readings('content', CONTENT_BREAKS, block)
    expect(fit.filter((r) => !r.fits || !r.compiles)).toEqual([])
    expect(broken.filter((r) => r.fits || r.compiles)).toEqual([])
  }, 60_000)

  it('a formula that fits compiles, one that does not stops the compiler', async () => {
    const fit = await readings('math', MATH_FITS, formula)
    const broken = await readings('math', MATH_BREAKS, formula)
    expect(fit.filter((r) => !r.fits || !r.compiles)).toEqual([])
    expect(broken.filter((r) => r.fits || r.compiles)).toEqual([])
  }, 60_000)
})
