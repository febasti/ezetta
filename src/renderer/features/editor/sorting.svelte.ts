import type { EditorView } from '@codemirror/view'
import { startOf } from '@core/excerpts/read'
import type { ExcerptPassage } from '@core/excerpts/read'
import { isSame, namesOf, sectionsIn } from '@core/excerpts/sheet'
import { basename, dirname } from '@core/project/paths'
import { flattenSheets } from '@core/project/tree'
import type { SheetNodeDto } from '@shared/project'
import type { ExcerptSorting, PassageLink } from '../../editor/excerptState'
import { choose } from '../../editor/excerptState'
import { sourceText } from '../../editor/source'
import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'
import { openDropdown } from '../../lib/menu.svelte'
import type { MenuItem } from '../../lib/menu.svelte'
import { promptDialog } from '../../lib/ui.svelte'
import { project } from '../sidebar/project.svelte'
import { excerptDesk } from './excerptDesk.svelte'
import { passageUses } from './passageUses.svelte'

/** Under which heading a passage goes, as the project is asked for it. */
type Under = Parameters<typeof window.api.project.sortPassage>[0]['section']

/**
 * Sorting the passages of an excerpt into scrapsheets: each to a sheet and a section there. A
 * passage can be in several sheets, once in each. The sheets are the writer's like all others, so
 * the project tells which there are, what headings they have, and what is in them.
 */
class Sorting {
  /** The sheet the last passage went to. */
  private last = $state<string | null>(null)

  private readonly sheets = $derived.by((): SheetNodeDto[] =>
    project.snapshot
      ? flattenSheets(project.snapshot.tree).flatMap(({ node }) =>
          node.kind === 'sheet' ? [node] : [],
        )
      : [],
  )
  private readonly holding = $derived(this.sheets.filter((node) => node.passages?.length))
  private readonly scraps = $derived(this.sheets.filter((node) => !node.inExport))
  /**
   * The scrapsheets that hold passages. Only these are offered: what a scrapsheet is for is the
   * writer's to know (a quick note, another version of a chapter), and a passage in it says so.
   */
  private readonly targets = $derived(this.scraps.filter((node) => node.passages?.length))
  /** The others, which are found behind a row of their own. */
  private readonly rest = $derived(this.scraps.filter((node) => !node.passages?.length))

  /** Where passages stand already. */
  private placesOf(
    passage: ExcerptPassage,
  ): { sheet: SheetNodeDto; section: string; at: number }[] {
    const names = namesOf(passage)
    return this.holding.flatMap((sheet) => {
      const there = sheet.passages!.find((one) => isSame(one.names, names))
      return there ? [{ sheet, section: there.section, at: there.at }] : []
    })
  }

  /** The passages of the open excerpt that are in no sheet, while any of them is. */
  readonly unsorted = $derived.by((): readonly ExcerptPassage[] => {
    const all = excerptDesk.excerpt?.passages ?? []
    const left = all.filter((one) => this.placesOf(one).length === 0)
    return left.length < all.length ? left : []
  })

  /** Leads to the next one behind the chosen one, or to the first again. */
  chooseNext(): void {
    const { view, chosen } = excerptDesk
    const next = this.unsorted.find((one) => one.from > (chosen?.from ?? -1)) ?? this.unsorted[0]
    if (!view || !next) return
    choose(view, next)
    view.focus()
  }

  /** What the lines under the passages are made from. */
  get signature(): unknown {
    const uses = passageUses
      .of(excerptDesk.excerpt?.passages ?? [])
      .map((use) => use && [use, project.sheetLabel(use.sheet)])
    return [this.holding.map((node) => [node.path, node.title, node.passages]), uses]
  }

  settings(): ExcerptSorting {
    const passages = excerptDesk.excerpt?.passages ?? []
    const uses = passageUses.of(passages)
    const useOf = new Map(passages.map((one, i) => [namesOf(one).join(' '), uses[i] ?? null]))
    return {
      label: i18n.t('passages.sort'),
      links: (passage) => {
        const places = this.placesOf(passage)
        const use = useOf.get(namesOf(passage).join(' '))
        const links = places.map(({ sheet, section, at }): PassageLink => {
          const label = project.sheetLabel(sheet.path)
          return {
            said: i18n.t('passages.in'),
            name: section ? i18n.t('passages.place', { sheet: label, section }) : label,
            cited: false,
            open: () => void project.openSheet(sheet.path, at),
          }
        })
        // In a sheet that is exported it is a quotation: that is said once.
        const isSaid = !use || places.some(({ sheet }) => sheet.path === use.sheet)
        return isSaid ? links : [...links, passageUses.link(use)]
      },
      sort: (view, passage, button) => {
        if (this.scraps.length === 0) return void this.sortNew(view, passage)
        const sheet = this.usual()
        openDropdown(button, () =>
          sheet
            ? this.items(view, passage, sheet.path, button)
            : this.sheetItems(view, passage, null, button),
        )
      },
    }
  }

  /** The sheet whose sections are offered: the last one, or the only one. None is guessed. */
  private usual(): SheetNodeDto | null {
    const { targets } = this
    const last = targets.find((one) => one.path === this.last)
    return last ?? (targets.length === 1 ? targets[0]! : null)
  }

  /** The menu: the sheet, its sections, and the headings of the text it has not got. */
  private items(
    view: EditorView,
    passage: ExcerptPassage,
    path: string,
    button: HTMLElement,
  ): MenuItem[] {
    const sheet = this.sheets.find((one) => one.path === path)
    if (!sheet) return []
    const there = this.placesOf(passage).find((one) => one.sheet.path === path)
    const sections = sectionsIn(sheet.targets)
    const under = (section: Under) => (): void => void this.sort(view, passage, path, section)
    // Two sections of one name are told apart by their place: the passage is in the nearer one over it.
    const current = there && sections.findLast((one) => one.at < there.at)
    const highest = Math.min(...sections.map((one) => one.level))
    const items: MenuItem[] = [
      {
        label: project.sheetLabel(path),
        icon: 'note',
        more: true,
        onselect: () => openDropdown(button, () => this.sheetItems(view, passage, path, button)),
      },
      { separator: true },
      {
        label: i18n.t('passages.noSection'),
        checked: there !== undefined && there.section === '',
        onselect: under(null),
      },
      ...sections.map((one): MenuItem => ({
        label: one.title,
        depth: one.level - highest,
        checked: one === current,
        onselect: under({ title: one.title, at: one.at }),
      })),
    ]
    const known = new Set(sections.map((one) => one.title))
    const fromText = this.headingsNear(path).filter((one) => !known.has(one.title))
    if (fromText.length > 0)
      items.push(
        { separator: true },
        { heading: true, label: i18n.t('passages.fromText') },
        ...fromText.map((one): MenuItem => ({
          label: one.title,
          icon: 'plus',
          onselect: under({ sheet: one.sheet, at: one.at }),
        })),
      )
    return items
  }

  /**
   * The headings of the writing sheets beside a scrapsheet, which it can get. When it shares one
   * with a sheet it belongs to that, and only the headings of such sheets are offered.
   */
  private headingsNear(path: string): { title: string; sheet: string; at: number }[] {
    const known = new Set(
      this.sheets
        .find((one) => one.path === path)!
        .targets.flatMap(([kind, , , title]) => (kind === 'sec' ? [title] : [])),
    )
    const near = this.sheets
      .filter((one) => one.path !== path && one.inExport && dirname(one.path) === dirname(path))
      .map((one) =>
        one.targets.flatMap(([kind, , , title, at]) =>
          kind === 'sec' && title !== '' ? [{ title, sheet: one.path, at }] : [],
        ),
      )
    const own = near.filter((headings) => headings.some((one) => known.has(one.title)))
    const all = (own.length > 0 ? own : near).flat()
    return all.filter((one, i) => all.findIndex(({ title }) => title === one.title) === i)
  }

  /** The sheets that hold passages, and the ways to another one. */
  private sheetItems(
    view: EditorView,
    passage: ExcerptPassage,
    path: string | null,
    button: HTMLElement,
  ): MenuItem[] {
    const { targets, rest } = this
    const items = targets.map((one) =>
      this.sheetItem(view, passage, one, one.path === path, button),
    )
    if (items.length > 0) items.push({ separator: true })
    items.push({
      label: i18n.t('passages.newSheet'),
      icon: 'plus',
      onselect: () => void this.sortNew(view, passage),
    })
    if (rest.length > 0)
      items.push({
        label: i18n.t('passages.otherSheet'),
        icon: 'note',
        more: true,
        onselect: () =>
          openDropdown(button, () =>
            this.rest.map((one) => this.sheetItem(view, passage, one, one.path === path, button)),
          ),
      })
    return items
  }

  private sheetItem(
    view: EditorView,
    passage: ExcerptPassage,
    { path }: SheetNodeDto,
    checked: boolean,
    button: HTMLElement,
  ): MenuItem {
    return {
      label: project.sheetLabel(path),
      name: basename(dirname(path)),
      icon: 'note',
      checked,
      onselect: () => openDropdown(button, () => this.items(view, passage, path, button)),
    }
  }

  /** Makes a scrapsheet beside the one that is offered, and puts the passage into it. */
  private async sortNew(view: EditorView, passage: ExcerptPassage): Promise<void> {
    const usual = this.usual()
    const title = await promptDialog({
      title: i18n.t('passages.newTitle'),
      label: i18n.t('passages.newLabel'),
      initial: '',
      confirm: i18n.t('passages.newConfirm'),
    })
    if (title === null || title.trim() === '') return
    const parent = usual ? dirname(usual.path) : ''
    const made = await call(window.api.project.createScrapsheet({ parent, title: title.trim() }))
    if (!made) return
    project.apply(made.snapshot)
    await this.sort(view, passage, made.path, null)
  }

  private async sort(
    view: EditorView,
    passage: ExcerptPassage,
    path: string,
    section: Under,
  ): Promise<void> {
    this.last = path
    const source = sourceText(view.state).slice(startOf(passage), passage.to)
    const done = await call(window.api.project.sortPassage({ path, source, section }))
    if (done) project.apply(done.snapshot)
    if (view.dom.isConnected) view.focus()
  }
}

export const sorting = new Sorting()
