import type { ExcerptPassage } from '@core/excerpts/read'
import { textInDocument } from '@core/excerpts/sheet'
import { firstUses, readSheet, usesIn } from '@core/excerpts/used'
import type { PassageUse, ReadSheet } from '@core/excerpts/used'
import { isExcerpt } from '@core/project/paths'
import type { PassageLink } from '../../editor/excerptState'
import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'
import { untrack } from 'svelte'
import { project } from '../sidebar/project.svelte'
import { sheetsInScope } from '../sidebar/scope'
import { editor } from './editorSession.svelte'

/** A pause before the sheets are asked again. */
const PAUSE_MS = 250

export type Use = PassageUse & { sheet: string }

/**
 * Where passages are cited in the text: the open sheet as it is in the editor, the others as they
 * are on disk. That a passage is cited is a mark and no verdict: the page may be cited for something
 * else on it, and a passage can be used more than once.
 */
class PassageUses {
  /** How many views want to know; without any nothing is read. */
  private followers = $state(0)
  /** The works of passages that stand in a sheet, which need not have an excerpt. */
  private named = $state.raw<Readonly<Record<string, readonly string[]>>>({})
  private others = $state.raw<readonly { path: string; sheet: ReadSheet }[]>([])
  private here = $state.raw<ReadSheet | null>(null)

  /** The open sheet first, then the others in the order of the project. */
  private readonly sheets = $derived([
    ...(this.here && editor.path ? [{ path: editor.path, sheet: this.here }] : []),
    ...this.others.filter((one) => one.path !== editor.path),
  ])

  /** Not made by the first who asks: a root made within an effect is not run again by a change. */
  constructor() {
    $effect.root(() => {
      const isAsked = $derived(this.followers > 0)
      // The open sheet, a moment after typing: `liveCitations` comes then.
      $effect(() => {
        void editor.liveCitations
        if (isAsked) this.readHere()
      })
      const works = $derived(
        new Set([
          ...Object.values(this.named).flat(),
          ...project.excerpts.flatMap((one) => one.work ?? []),
        ]),
      )
      const citing = $derived(
        isAsked
          ? sheetsInScope('project').filter(
              (node) =>
                node.path !== editor.path && node.citations.some(([work]) => works.has(work)),
            )
          : [],
      )
      const sign = $derived(
        citing.map((node) => `${node.path} ${node.words} ${node.citations.join(' ')}`).join('\n'),
      )
      $effect(() => {
        void sign
        void project.contentStamp
        const paths = citing.map((node) => node.path)
        if (paths.length === 0) {
          this.others = []
          return
        }
        const timer = setTimeout(() => {
          void call(window.api.project.readSheets({ paths })).then((read) => {
            if (read)
              this.others = read.sheets.map(({ path, content }) => ({
                path,
                sheet: readSheet(textInDocument(content)),
              }))
          })
        }, PAUSE_MS)
        return () => clearTimeout(timer)
      })
    })
  }

  /** The first place each passage is cited at. `own`: the sheet they stand in says nothing of that. */
  of(passages: readonly ExcerptPassage[], own: string | null = null): (Use | null)[] {
    const read = this.sheets
      .filter((one) => one.path !== own)
      .map(({ path, sheet }) => ({ sheet: path, uses: usesIn(sheet, passages) }))
    return firstUses(read, passages.length)
  }

  link(use: Use): PassageLink {
    const isHere = use.sheet === editor.path
    return {
      said: i18n.t(use.words ? 'finds.quotedIn' : 'finds.pageIn'),
      name: isHere ? i18n.t('finds.thisSheet') : project.sheetLabel(use.sheet),
      cited: true,
      // A place in the open sheet was counted in the text as the editor has it.
      open: () => void project.openSheet(use.sheet, use.at, { shown: isHere }),
    }
  }

  /** Says which works the passages of a view are of. */
  name(view: string, works: readonly string[]): void {
    this.named = { ...untrack(() => this.named), [view]: works }
  }

  readHere(): void {
    const text = editor.view && !isExcerpt(editor.path ?? '') ? editor.view.state.doc : null
    this.here = text && readSheet(textInDocument(text.toString(), editor.isPrinted))
  }

  /** Keeps this up to date for as long as the component that calls it is there. */
  follow(): void {
    $effect(() => this.hold())
  }

  /** Keeps this up to date until what it returns is called. */
  hold(): () => void {
    untrack(() => (this.followers += 1))
    return () => (this.followers -= 1)
  }
}

export const passageUses = new PassageUses()
