import { EditorView } from '@codemirror/view'
import { shortFormName } from '@core/bib/cite'
import { readExcerpt } from '@core/excerpts/read'
import type { ExcerptPassage } from '@core/excerpts/read'
import { isSame, namesOf } from '@core/excerpts/sheet'
import { shownText } from '@core/lineEndings'
import { parseTypst } from '@core/typst/parser'
import type { LibraryMark, MarkedWork } from '@core/zotero/library'
import { excerptField } from '../../editor/excerptState'
import type { ExcerptConfig, SheetPassages } from '../../editor/excerptState'
import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'
import { bibliography } from '../bibliography/bibliography.svelte'
import { project } from '../sidebar/project.svelte'
import { zotero } from '../zotero/zotero.svelte'
import { excerptSettings, excerptTools } from './excerptSettings'
import { passageUses } from './passageUses.svelte'
import { editor } from './editorSession.svelte'
import type { Use } from './passageUses.svelte'
import { besideLabels, takePassage } from './takePassage'

/** While page numbers are looked up the marks change with every file: they are not asked for each time. */
const PAUSE_MS = 400

const nameOf = (passage: ExcerptPassage): string =>
  `${passage.work ?? ''} ${passage.place ?? ''} ${namesOf(passage).join(' ')}`

/** Leads to a passage in the excerpt of its work, or to that where the passage is not in it. */
async function openOrigin(passage: ExcerptPassage): Promise<void> {
  const excerpt = passage.work === null ? null : project.excerptOf(passage.work)
  if (!excerpt) return
  const read = await call(window.api.project.readSheet({ path: excerpt.path }))
  if (!read) return
  const text = shownText(read.content)
  const names = namesOf(passage)
  const there = readExcerpt(parseTypst(text), text).passages.find((one) =>
    isSame(namesOf(one), names),
  )
  await project.openSheet(excerpt.path, there?.from, { shown: true })
}

/** Whose words a passage has, as short as the margin wants it: the name of the work's author. */
function author(work: string | null): string {
  const entry = work === null ? undefined : bibliography.lookup(work)
  return entry ? shortFormName(entry, project.snapshot?.language ?? 'de') : (work ?? '')
}

const words = (): SheetPassages => ({
  author,
  links: () => [],
  hasOrigin: () => false,
  openOrigin: () => undefined,
  labels: {
    origin: i18n.t('passages.origin'),
    remove: i18n.t('passages.remove'),
    move: i18n.t('passages.move'),
  },
})

/** How passages are drawn in sheets that are only read. */
export const readPassageSettings = (): ExcerptConfig => ({
  ...excerptSettings(),
  context: 'sentence',
  sheet: words(),
})

/** What the passages in a sheet need to know of the project and of Zotero. */
class SheetPassageDesk {
  /** `editor`: of the sheet that is written in; `beside`: of the scrapsheet that stands beside it. */
  constructor(private readonly where: 'editor' | 'beside') {}

  private passages = $state.raw<readonly ExcerptPassage[]>([])
  private works = $state.raw<ReadonlyMap<string, MarkedWork>>(new Map())
  /** The works of the passages, as one word that changes with them. */
  private readonly keys = $derived(
    [...new Set(this.passages.flatMap((one) => one.work ?? []))].join(' '),
  )
  private readonly sign = $derived(this.passages.map(nameOf).join('\n'))
  /** Where each is cited, asked anew when there are others, not with every key that is typed. */
  private readonly uses: ReadonlyMap<string, Use> = $derived.by(() => {
    if (this.sign === '') return new Map()
    const { passages } = this
    // A sheet that is written in says nothing of where its own passages are cited.
    const uses = passageUses.of(passages, this.where === 'editor' ? editor.path : null)
    return new Map(passages.flatMap((one, i) => (uses[i] ? [[nameOf(one), uses[i]]] : [])))
  })

  readonly listener = EditorView.updateListener.of(({ state, startState }) => {
    const now = state.field(excerptField)
    if (now !== startState.field(excerptField)) this.passages = now?.passages ?? []
  })
  attach(view: EditorView): void {
    this.passages = view.state.field(excerptField)?.passages ?? []
  }
  detach(): void {
    this.passages = []
  }

  /** What its editor draws the passages from: with another one they are drawn anew. */
  get signature(): unknown {
    if (this.passages.length === 0) return null
    const uses = [...this.uses].map(([name, use]) => [name, use, project.sheetLabel(use.sheet)])
    const origins = this.keys.split(' ').map((key) => project.excerptOf(key) !== null)
    return [uses, origins, [...this.works], bibliography.version, project.snapshot?.language]
  }

  settings(): ExcerptConfig {
    const config = readPassageSettings()
    const { uses, works } = this
    return {
      ...config,
      sheet: {
        ...config.sheet!,
        links: (passage) => {
          const use = uses.get(nameOf(passage))
          return use ? [passageUses.link(use)] : []
        },
        hasOrigin: ({ work }) => work !== null && project.excerptOf(work) !== null,
        openOrigin: (passage) => void openOrigin(passage),
      },
      tools: excerptTools(null, {
        workOf: (key) => (key === null ? null : (works.get(key) ?? null)),
        take: null,
        setPrinted: () => Promise.resolve(null),
      }),
    }
  }

  /** The same beside the sheet that is written in: its passages go into that, at the caret. */
  besideSettings(): ExcerptConfig {
    const config = this.settings()
    return {
      ...config,
      beside: {
        use: () => null,
        isHidden: () => false,
        narrowed: false,
        showAll: () => undefined,
        onChoose: () => undefined,
        take: (view, number, kind, words) => {
          const passage = view.state.field(excerptField)?.passages[number]
          if (!passage) return
          takePassage(
            view,
            passage,
            { kind, words },
            {
              workOf: (key) => (key === null ? null : (this.works.get(key) ?? null)),
              setPrinted: (mark, printed) => this.setPrinted(passage.work, mark, printed),
            },
          )
        },
        // Its wording is put right in the excerpt.
        correct: null,
        leave: () => editor.view?.focus(),
        labels: besideLabels(),
      },
    }
  }

  private async setPrinted(
    work: string | null,
    mark: LibraryMark,
    printed: number,
  ): Promise<MarkedWork | null> {
    if (work === null || mark.page.state !== 'unknown' || mark.page.count === null) return null
    const page = { count: mark.page.count, printed }
    const said = await call(window.api.zotero.setPage({ file: mark.file, mark: mark.key, page }))
    if (!said) return null
    await this.load(this.keys.split(' '))
    return this.works.get(work) ?? null
  }

  /** Called by the view of a sheet that is no excerpt. */
  follow(): void {
    const isAsked = $derived(this.keys !== '')
    $effect(() => {
      if (isAsked) return passageUses.hold()
    })
    $effect(() => {
      void zotero.status?.revision
      void bibliography.version
      const keys = this.keys === '' ? [] : this.keys.split(' ')
      passageUses.name(this.where, keys)
      if (keys.length === 0) return
      const timer = setTimeout(() => void this.load(keys), PAUSE_MS)
      return () => clearTimeout(timer)
    })
  }

  private async load(keys: readonly string[]): Promise<void> {
    const read = await Promise.all(
      keys.map(async (work) => ({ work, answer: await call(window.api.zotero.work({ work })) })),
    )
    if (this.keys !== keys.join(' ')) return
    this.works = new Map(
      read.flatMap(({ work, answer }) => (answer?.work ? [[work, answer.work] as const] : [])),
    )
  }
}

export const sheetPassages = new SheetPassageDesk('editor')
export const besidePassages = new SheetPassageDesk('beside')
