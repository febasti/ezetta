import type { EditorState } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { inBookOrder, placeAmong } from '@core/typst/targetSearch'
import { referenceText } from '@core/typst/targets'
import type { NumberedTarget, TargetKind } from '@core/typst/targets'
import { el } from '../../editor/dom'
import { assetUrl } from '../../editor/figureState'
import { TARGET_ICONS, icon } from '../../editor/icons'
import { svgElement } from '../../editor/mathDraw'
import { mathConfig } from '../../editor/mathState'
import { refConfig, refField } from '../../editor/refState'

/** What the card of a cross-reference and the `@` menu share: the project's targets, and their pictures. */

/** A target as it is listed. */
export interface TargetEntry {
  target: NumberedTarget
  /** What the reference prints: "Abbildung 3". */
  text: string
  title: string
  /** The sheet's name. */
  sheet: string
  kind: TargetKind
  label: string | null
  /** The chapter it stands in, as "8 Abbildungen, Tabellen und Formeln", or ''. */
  chapter: string
}

/** The targets of the export in book order, and where `at` in this sheet is among them (-1: nowhere). */
export function bookOf(state: EditorState, at: number): { entries: TargetEntry[]; here: number } {
  const targets = state.field(refField, false)?.targets ?? []
  const config = state.facet(refConfig)
  const paths = config.sheets.map((sheet) => sheet.path)
  const sorted = inBookOrder(
    targets.filter((target) => target.inExport),
    paths,
  )
  let chapter = ''
  const entries = sorted.map((target): TargetEntry => {
    if (target.kind === 'sec' && target.level === 1)
      chapter = `${target.number ? `${target.number} ` : ''}${target.title}`
    return {
      target,
      text: referenceText(target, config.supplements),
      title: target.title,
      sheet: config.sheetName(target.path),
      kind: target.kind,
      label: target.label,
      chapter,
    }
  })
  const here = config.livePath === null ? -1 : placeAmong(sorted, paths, config.livePath, at)
  return { entries, here }
}

/** What a target shows: a figure's picture, a formula as drawn, else its kind's symbol. */
export function targetPicture(view: EditorView, target: NumberedTarget): HTMLElement {
  const box = el('span', 'pic')
  const glyph = (): void => box.replaceChildren(icon(TARGET_ICONS[target.kind], 16))
  const url = target.image ? assetUrl(target.image) : null
  if (url) {
    const img = el('img')
    img.alt = ''
    img.loading = 'lazy'
    img.decoding = 'async'
    img.addEventListener('error', glyph)
    img.src = url
    box.append(img)
    return box
  }
  const service = view.state.facet(mathConfig).service
  if (target.kind === 'eq' && service) {
    const draw = (outcome: ReturnType<typeof service.peek>): boolean => {
      const svg = outcome?.ok ? svgElement(outcome, false) : null
      if (svg) box.replaceChildren(svg)
      return svg !== null
    }
    if (!draw(service.peek(target.title, true))) {
      glyph()
      void service.get(target.title, true).then(draw)
    }
    box.classList.add('math')
    return box
  }
  glyph()
  return box
}
