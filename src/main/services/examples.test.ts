import { execFileSync } from 'node:child_process'
import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { bundledCiteStyle, loadTemplates } from './exporter'
import { defaultProfile } from '@core/export/profile'
import { resolveOptions } from '@core/export/template'
import { MAIN_FILE } from '@core/export/build'
import { TITELEI_SLOTS } from '@core/project/paths'
import { ProjectSession } from '@core/project/session'
import { flattenSheets } from '@core/project/tree'
import { findTypst } from './mathRenderer'
import { createRootedFs } from './rootedFs'
import { EXAMPLE_LANGUAGES } from './exampleProject'

/**
 * The example project (`examples/<language>/`) is a showcase and a manual at once, and it has to
 * keep up with the app. These tests keep it honest: it opens without a problem, it compiles with
 * the templates that ship, both languages say the same, and every feature on the list below is
 * shown in it. A new feature goes on the list, and into the example, in the same change.
 */

const EXAMPLES = resolve('examples')
const TEMPLATES = resolve('templates')
const binary = findTypst({ override: process.env['EZETTA_TYPST'] })
const installed = binary !== 'typst'

/** What the example shows, by the source that shows it. */
const FEATURES: [name: string, pattern: RegExp][] = [
  ['a heading with a label', /^= .+ <sec-[a-z-]+>$/m],
  ['a sub-heading', /^== /m],
  ['emphasis and strong', /_[^_\n]+_[\s\S]*\*[^*\n]+\*/],
  ['a line break inside a paragraph', /\S \\\n\S/],
  ['small caps, subscript and superscript', /#smallcaps\[[\s\S]*#sub\[[\s\S]*#super\[/],
  ['a bullet list and a numbered one', /^- [\s\S]*^\+ /m],
  ['a term list', /^\/ [^:\n]+: \S.*\n\/ [^:\n]+: \S/m],
  ['a link', /#link\("https:\/\/[^"]+"\)\[/],
  ['a divider', /^#divider\(\)$/m],
  ['a highlight', /::\S[^:\n]*\S::/],
  ['a comment', /\/\* [^*]+\*\//],
  ['a citation with a page', /@[a-z]+\d{4}\[[^\]]+\]/],
  ['a citation in the form of the sentence', /form: "prose"/],
  ['a citation of the year only', /form: "year"/],
  ['a citation of the author only', /form: "author"/],
  ['a group of citations', /@[a-z]+\d{4} @[a-z]+\d{4}/],
  [
    'a citation with words before its works',
    /#\[[^\]\n@]+@[a-z]+\d{4}[^\n]*; [^\]\n@]+@[a-z]+\d{4}\]/,
  ],
  ['a citation of a place that is no page', /@[a-z]+\d{4}\[(?:Kap|ch)\. \d+\]/],
  ['a passage: a work cited by its short form and the place', /@(?:herodot|aristoteles)\[[^\]]+\]/],
  [
    'the sources apart from the literature, by a bibliography file of their own',
    /(„Gedruckte Quellen“|"Published Sources")[\s\S]*(Better BibTeX)/,
  ],
  [
    'an excerpt: passages of a work with notes over them, one with what stands around it',
    /^\/\*#excerpt kant1784\*\/[\s\S]*^[^\n]+\n#quote\(block: true, attribution: \[@kant1784\[[^\]]+\]\]\)\[\/\*#marked yellow \w{8}\*\/[^\n]*\/\*#around\*\//m,
  ],
  ['a passage taken in by hand', /^\/\*#excerpt aristoteles\*\/[\s\S]*\/\*#marked hand\*\//m],
  [
    'excerpts, sorting passages into a scrapsheet, and quoting from beside the text',
    /(„Exzerpt anlegen“|"Make an excerpt")[\s\S]*(„Einsortieren“|"Sort in")[\s\S]*(„Zitat einfügen“|"Insert quotation")/,
  ],
  ['a place that still needs a citation', /\/\*#cite-needed\*\//],
  ['a citation marked to check', /\/\*#check: [^*]+\*\//],
  ['a footnote', /#footnote\[/],
  ['a citation in a footnote', /#footnote\[[^\]]*@[a-z]+\d{4}/],
  ['a quotation in the text, in quotation marks with its citation', /"[^"\n]+" @kant/],
  ['dialogue in quotation marks', /"[^"\n]+,?",? (?:sagte|she said)/],
  ['a block quotation with its source', /#quote\(block: true, attribution: \[@/],
  ['an epigraph', /<epigraph>/],
  ['a block quotation with its translation', /\] <translation>/],
  ['a figure with an image', /#figure\(\s*image\("assets\/[^"]+"/],
  ['the logo of the app as a figure', /image\("assets\/ezetta\.png"/],
  ['an image in the text', /#box\(image\("assets\/[^"]+", height: /],
  [
    'a figure with a role: where it stands on the page',
    /^\) <fig-[a-z]+> \/\* #layout: [a-z-]+ \*\/$/m,
  ],
  [
    'the placement of a picture, and the part of a picture over a whole page',
    /(\*Platzierung\*|\*placement\*)[\s\S]*(Ausschnitt zu wählen|choose the part that stays)/,
  ],
  [
    'pictures side by side as one figure in parts, equally high in their row',
    /^#figure\(caption: \[[^\]]+\]\)\[#grid\(\n {2}columns: \(auto, auto\),\n(?: {2}\[#figure\(image\("assets\/[^"]+"\), caption: \[[^\]]*\]\) <fig-[a-z]+>\],\n){2}\)\] <fig-[a-z]+>$/m,
  ],
  ['a cross-reference to a part of a figure', /@fig-(teilb|partb)/],
  [
    'screenshots of the window, the settings, the export and the versions',
    /(?=[\s\S]*assets\/(fenster|window)\.png)(?=[\s\S]*assets\/(einstellungen|settings)\.png)(?=[\s\S]*assets\/export\.png)(?=[\s\S]*assets\/(versionen|versions)\.png)/,
  ],
  [
    'the settings: the theme, the writing face, the writing focus and the shortcuts',
    /(„Text und Ansicht“|"Text and view")[\s\S]*(Schreibfokus|writing focus)[\s\S]*(„Tastenkürzel“|"Shortcuts")/,
  ],
  [
    'the toolbar: which buttons it has, their names, and More',
    /(„Symbolleiste“|"Toolbar")[\s\S]*(„Mehr“|"More")/,
  ],
  ['search and replace', /Umschalt\+Cmd\+R|Shift\+Cmd\+R/],
  ['search across the project', /Treffer aller Blätter|matches of all sheets/],
  ["the document's paper", /(Papier|paper) \(A4, A5, Letter/],
  ['the zoom and the sidebar of the preview', /(Vorschau|preview)[^\n]*(vergrößerst|zoom)/],
  [
    'the places of an element in the preview',
    /(Pfeile von Stelle zu Stelle|arrows lead from place to place)/,
  ],
  ['choosing an element on the page', /(Klicke auf der Seite an|Click what you want to change)/],
  ['distances dragged on the page', /(an ihnen ziehen|you can drag them)/],
  ['the sample page of a template', /(Musterseite|Sample page)/],
  ['a template saved to a file and loaded', /„Als Datei speichern …“|"Save as file …"/],
  ['the layouts of the title page', /(unter „Aufbau“ zehn|ten ready layouts under "Layout")/],
  [
    'a project in a synced folder, with its conflicts',
    /(Syncthing)[\s\S]*(„Zwei Fassungen“|"Two versions")/,
  ],
  ['a table', /table\.header/],
  [
    'a table with merged cells and a header of two rows',
    /table\.header\(\n[^\n]*table\.cell\(rowspan: 2\)[^\n]*table\.cell\(colspan: 2\)/,
  ],
  ['a table with a column that takes the room the others leave', /^ +columns: \(1fr, /m],
  [
    'a formula and a cross-reference in a cell of a table',
    /^ +\[[^\]\n]*\$[^$\n]+\$[^\]\n]*@fig-[^\]\n]*\], \[/m,
  ],
  ['a subheading in a table', /^ +table\.header\(level: 2, /m],
  ['a footer row of a table', /^ +table\.footer\[/m],
  ['a formula in the text', /\$[a-z] = \d+\$/],
  ['a numbered formula', /^\$ .+ \$ <eq-[a-z]+>$/m],
  [
    'cross-references to a figure, a table and a formula',
    /@fig-[a-z]+[\s\S]*@tbl-[a-z]+[\s\S]*@eq-[a-z]+/,
  ],
  ['source in the text', /`[^`\n]+`/],
  [
    'a code block with a caption',
    /^#figure\(caption: \[[^\]]+\]\)\[\n```[a-z]+\n[\s\S]+?\n```\n\] <lst-[a-z]+>$/m,
  ],
  ['a cross-reference to a listing', /@lst-[a-z]+/],
  [
    'the language of a code block, which colours it',
    /(Liste der Sprachen|list of languages)[\s\S]*```python\n/,
  ],
  [
    'the name, the colour and the symbol of a group',
    /(„Bearbeiten …“|"Edit …")[^\n]*(eine Farbe und ein Symbol|a colour and a symbol)/,
  ],
  ['two sheets side by side, with the shortcut', /Cmd\+4 /],
  ['the export of a selection of sheets', /„Auswahl exportieren“|"Export selection"/],
  [
    'the export in other formats, with Pandoc',
    /„Als Word, LaTeX, HTML … exportieren“[\s\S]*LaTeX|"Export as Word, LaTeX, HTML …"[\s\S]*LaTeX/,
  ],
  ['the import of Markdown, LaTeX and Word', /„Dokument importieren …“|"Import document …"/],
  [
    "the document's own settings, also on the element pages",
    /unter „Dokument“[\s\S]*„Für dieses Dokument“|under "Document"[\s\S]*"For this document"/,
  ],
]

let dir: string | null = null
afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true })
})

/** A copy to open and export, so the checkout is never written into. */
async function copyOf(language: string): Promise<string> {
  dir ??= await mkdtemp(join(tmpdir(), 'wm-examples-'))
  const target = join(dir, language)
  await cp(join(EXAMPLES, language), target, { recursive: true })
  return target
}

async function open(root: string): Promise<ProjectSession> {
  const opened = await ProjectSession.open(createRootedFs(root, () => Promise.resolve()))
  if (!opened.ok) throw new Error(JSON.stringify(opened.error))
  return opened.value
}

async function sources(language: string): Promise<string> {
  const files: string[] = []
  const walk = async (folder: string): Promise<void> => {
    for (const entry of await readdir(join(EXAMPLES, language, folder), { withFileTypes: true })) {
      const relative = join(folder, entry.name)
      if (entry.isDirectory()) await walk(relative)
      else if (entry.name.endsWith('.typ')) files.push(relative)
    }
  }
  await walk('')
  const texts = await Promise.all(
    files.sort().map((file) => readFile(join(EXAMPLES, language, file), 'utf8')),
  )
  return texts.join('\n\n')
}

describe('the example project', () => {
  it('has a folder for every language the app has', async () => {
    expect([...EXAMPLE_LANGUAGES].sort()).toEqual((await readdir(EXAMPLES)).sort())
  })

  for (const language of EXAMPLE_LANGUAGES) {
    describe(language, () => {
      it('opens without a problem: every file is listed, nothing is missing', async () => {
        const session = await open(await copyOf(language))
        const snapshot = session.snapshot()
        expect(snapshot.warnings).toEqual([])
        expect(snapshot.language).toBe(language)
        expect(snapshot.totalSheets).toBeGreaterThanOrEqual(10)
        // Every sheet has text; the status shows (draft, revised and final all occur).
        const sheets = flattenSheets(snapshot.tree).flatMap((row) =>
          row.node.kind === 'sheet' ? [row.node] : [],
        )
        expect(sheets.every((sheet) => sheet.words > 0)).toBe(true)
        expect(new Set(sheets.map((sheet) => sheet.status)).size).toBeGreaterThanOrEqual(2)
        // A scrapsheet and a folder of the material, which are there to be found.
        expect(sheets.some((sheet) => !sheet.export)).toBe(true)
        expect(snapshot.tree.children.some((child) => child.path === ':material')).toBe(true)
      })

      it('has excerpts, and a scrapsheet with passages of two works, none of them printed', async () => {
        const session = await open(await copyOf(language))
        const { excerpts, tree } = session.snapshot()
        expect(excerpts.map((one) => one.passages).sort()).toEqual([2, 3])
        const holding = flattenSheets(tree).flatMap((row) =>
          row.node.kind === 'sheet' && row.node.passages ? [row.node] : [],
        )
        expect(holding).toHaveLength(1)
        expect(holding[0]?.export).toBe(false)
        expect(holding[0]?.passages).toHaveLength(3)
        expect(holding[0]?.citations).toEqual([])
      })

      it('shows the Titelei: title, subtitle, authors, version and three texts', async () => {
        const { titelei } = (await open(await copyOf(language))).snapshot()
        expect(titelei.subtitle).not.toBe('')
        expect(titelei.version).not.toBe('')
        // And what only the title page prints: lines above the title and at its foot.
        expect(titelei.head.split('\n').length).toBeGreaterThanOrEqual(2)
        expect(titelei.foot).not.toBe('')
        expect(titelei.authors.length).toBeGreaterThanOrEqual(2)
        expect(titelei.authors.every((a) => a.name !== '' && a.affiliation !== '')).toBe(true)
        expect(titelei.slots.abstract?.words).toBeGreaterThan(20)
        expect(titelei.slots.dedication?.words).toBeGreaterThan(0)
        // A slot is left empty, to show the dashed row.
        expect(TITELEI_SLOTS.filter((slot) => titelei.slots[slot] === null).length).toBeGreaterThan(
          0,
        )
      })

      for (const [name, pattern] of FEATURES)
        it(`shows ${name}`, async () => {
          expect(await sources(language)).toMatch(pattern)
        })

      it.skipIf(!installed)(
        'is exported with the bundled template, without an error and with the work cited',
        async () => {
          const root = await copyOf(language)
          const session = await open(root)
          const { templates, prelude } = await loadTemplates(TEMPLATES)
          const template = templates.find((t) => t.info.id === 'monographie')!
          const profile = {
            ...defaultProfile('apa-7'),
            options: resolveOptions(template.info, {}),
          }
          const built = await session.prepareExport(profile, template, prelude, {
            write: true,
            citeproc: await bundledCiteStyle(TEMPLATES, profile.citationStyle),
          })
          if (!built.ok) throw new Error(JSON.stringify(built.error))
          // Citations that the bibliography does not have, and marks that are meant to be open.
          expect(built.value.unknownCitations).toEqual([])
          expect(built.value.emptyImages).toEqual([])
          expect(built.value.openComments).toEqual([])
          expect(built.value.problems).toEqual([])
          expect(built.value.noAuthors).toBe(false)
          expect(built.value.counts).toMatchObject({ missingCitations: 1, checks: 1 })
          expect(built.value.counts.comments).toBeGreaterThanOrEqual(1)
          execFileSync(
            binary,
            [
              'compile',
              '--root',
              root,
              '--ignore-system-fonts',
              '--font-path',
              resolve('templates', 'fonts'),
              MAIN_FILE,
              '_build/out.pdf',
            ],
            { cwd: root, stdio: 'pipe' },
          )
          const pdf = await readFile(join(root, '_build', 'out.pdf'))
          expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
        },
      )

      // Every template sets the whole example: its margin notes, columns and figures included.
      it.skipIf(!installed).each(['zeitschrift', 'tufte', 'manuskript', 'essay', 'bericht'])(
        'is exported with %s too, without an error',
        async (id) => {
          const root = await copyOf(language)
          const session = await open(root)
          const { templates, prelude } = await loadTemplates(TEMPLATES)
          const template = templates.find((t) => t.info.id === id)!
          const profile = { ...defaultProfile('apa-7'), options: resolveOptions(template.info, {}) }
          const built = await session.prepareExport(profile, template, prelude, {
            write: true,
            citeproc: await bundledCiteStyle(TEMPLATES, profile.citationStyle),
          })
          if (!built.ok) throw new Error(JSON.stringify(built.error))
          execFileSync(
            binary,
            [
              'compile',
              '--root',
              root,
              '--ignore-system-fonts',
              '--font-path',
              resolve('templates', 'fonts'),
              MAIN_FILE,
              '_build/out.pdf',
            ],
            { cwd: root, stdio: 'pipe' },
          )
          const pdf = await readFile(join(root, '_build', 'out.pdf'))
          expect(pdf.subarray(0, 5).toString()).toBe('%PDF-')
        },
      )
    })
  }

  it('says the same in both languages: the same files, groups, and number of each element', async () => {
    const shapes = await Promise.all(
      EXAMPLE_LANGUAGES.map(async (language) => {
        const snapshot = (await open(await copyOf(language))).snapshot()
        const sheets = flattenSheets(snapshot.tree).flatMap((row) =>
          row.node.kind === 'sheet' ? [row.node] : [],
        )
        const total = (pick: (s: (typeof sheets)[number]) => number): number =>
          sheets.reduce((sum, sheet) => sum + pick(sheet), 0)
        return {
          sheets: sheets.length,
          groups: snapshot.tree.children.filter((c) => c.kind === 'group').length,
          statuses: sheets.map((s) => `${s.status}${s.export ? '' : ' scrap'}`),
          footnotes: total((s) => s.footnotes),
          figures: total((s) => s.figures),
          tables: total((s) => s.tables),
          citations: total((s) => s.citations.length),
          targets: total((s) => s.targets.length),
          slots: TITELEI_SLOTS.map((slot) => snapshot.titelei.slots[slot] !== null),
          authors: snapshot.titelei.authors.length,
        }
      }),
    )
    expect(shapes[0]).toEqual(shapes[1])
  })
})
