import { cp, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildPandoc } from '@core/export/pandoc/document'
import { PANDOC_FORMATS, PANDOC_TRAITS } from '@core/export/pandoc/program'
import type { ProjectSession } from '@core/project/session'
import { PANDOC_WASM } from '../testing/pandoc'
import { EXAMPLE_LANGUAGES } from './exampleProject'
import { bundledCiteStyle } from './exporter'
import {
  EXAMPLES,
  REQUEST,
  TEMPLATES,
  exporter,
  newDir,
  noTypst,
  open,
  readBack,
  usePandoc,
} from '../testing/pandocExport'

/**
 * The example projects through Pandoc, in every format. Files of their own, so that they run beside
 * the other tests of the export (`pandocExporter.test.ts`).
 */

usePandoc()

describe('the example projects, with Pandoc', { timeout: 60_000 }, () => {
  for (const language of EXAMPLE_LANGUAGES)
    for (const format of PANDOC_FORMATS.filter((format) => format !== 'docx'))
      it(`exports the example project (${language}) as ${format}`, async ({ skip }) => {
        if (!PANDOC_WASM || noTypst) skip()
        const dir = await newDir()
        const root = join(dir, language)
        await cp(join(EXAMPLES, language), root, { recursive: true })
        const target = join(dir, 'out', `example.${PANDOC_TRAITS[format].extension}`)
        const result = await exporter(await open(root), root, target).run({ ...REQUEST, format })
        expect(result.ok, result.message).toBe(true)
        expect(result.problems).toEqual([])
      })

  for (const language of EXAMPLE_LANGUAGES)
    it(`exports the example project (${language})`, async ({ skip }) => {
      if (!PANDOC_WASM || noTypst) skip()
      const dir = await newDir()
      const root = join(dir, language)
      await cp(join(EXAMPLES, language), root, { recursive: true })
      const target = join(dir, 'out', 'example.docx')
      const result = await exporter(await open(root), root, target).run(REQUEST)
      expect(result.ok, result.message).toBe(true)
      expect(result.problems).toEqual([])
      const { text, body } = await readBack(target)
      expect(body).toMatch(language === 'de' ? /Abbildung\u00A01: / : /Figure\u00A01: /)
      // The list of works is the app's, in the example's style (APA).
      expect(text).toMatch(/Kant, I\. \(1784\)\./)
    })
})
describe('the example projects', () => {
  // Every element the examples show has a place in Pandoc's document: a new element that the
  // export does not know shows up here, without Pandoc.
  for (const language of EXAMPLE_LANGUAGES)
    it(`holds nothing the export does not know (${language})`, async () => {
      const dir = await newDir()
      const root = join(dir, language)
      await cp(join(EXAMPLES, language), root, { recursive: true })
      const style = await bundledCiteStyle(TEMPLATES, 'apa-7')
      const sources = (await (await open(root)).pandocSources(style)) as {
        ok: true
        value: Awaited<ReturnType<ProjectSession['pandocSources']>> extends infer R
          ? R extends { ok: true; value: infer V }
            ? V
            : never
          : never
      }
      expect(sources.ok).toBe(true)
      const { problems } = buildPandoc({
        ...sources.value,
        bibliography: sources.value.bibliography === null ? null : 'library.bib',
        csl: null,
        marks: 'show',
        comments: 'word',
        styles: 'word',
        listing: 'figure',
        numbers: 'text',
        captions: 'numbered',
        citations: 'formatted',
        numberHeadings: true,
      })
      // Formulas are not converted here, so only they are left to say.
      expect(problems.filter((problem) => problem.kind !== 'formula')).toEqual([])
      expect(await readFile(join(root, 'project.toml'), 'utf8')).toBe(
        await readFile(join(EXAMPLES, language, 'project.toml'), 'utf8'),
      )
    })
})
