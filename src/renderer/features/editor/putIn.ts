import { isolateHistory } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import type { Quotation } from '@core/excerpts/quote'
import { EXCERPT_PICTURES_DIR } from '@core/project/paths'
import { insertMark, insertPicture } from '@core/zotero/insert'
import type { InsertKind } from '@core/zotero/insert'
import { figureField } from '../../editor/figureState'
import { focusFigureCaption } from '../../editor/figureWidget'
import { lightUp } from '../../editor/justPut'
import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'
import { notify } from '../../lib/ui.svelte'
import { quoteAround } from './citations'
import { editor } from './editorSession.svelte'

/**
 * Puts what comes from a source into the text where the writer is writing: a quotation with its
 * citation, the citation alone, or a picture. The Literatur tab does so with the marks of Zotero,
 * and an excerpt beside the text with its passages. One step back takes out what one press put in.
 */
export function putQuotation(
  { words, work, place }: Omit<Quotation, 'picture'>,
  kind: InsertKind,
): void {
  const spot = editor.spot()
  if (!spot) return
  const { view, inline } = spot
  const { state } = view
  const { from, to } = state.selection.main
  const result = insertMark(
    { doc: state.doc.toString(), tree: syntaxTree(state), from, to },
    { words, work, place, kind, inline, around: quoteAround(view, from, to) },
  )
  view.focus()
  const [change] = result.changes
  if (!change) {
    notify('info', i18n.t('literature.noPlace'))
    return
  }
  view.dispatch({
    changes: result.changes,
    selection: { anchor: result.anchor },
    scrollIntoView: true,
    userEvent: 'input',
    annotations: isolateHistory.of('full'),
  })
  const space = /^\s*/.exec(change.insert)![0].length
  lightUp(view, change.from + space, change.from + change.insert.trimEnd().length)
}

/**
 * The file a picture of an excerpt is printed from: it is made now, sharp enough for that, and only
 * now a file in `assets/`. Null when there is none, which the writer is told.
 */
export async function printPicture(path: string): Promise<string | null> {
  if (!path.startsWith(`${EXCERPT_PICTURES_DIR}/`)) return path
  const made = await call(window.api.zotero.printPicture({ path }))
  if (!made) return null
  if (made.path === null) notify('error', i18n.t('finds.noPicture'))
  else if (made.small) notify('info', i18n.t('excerpt.smallPicture'), 8000)
  return made.path
}

/**
 * Puts a picture of the project behind the paragraph the writer is in, as a figure. `comment` is
 * its caption, and is chosen, so that it can be written anew.
 */
export function putFigure(picture: {
  path: string
  comment: string
  work: string
  place: string | null
}): void {
  const { view } = editor
  if (!view) return
  const at = editor.blockPlace()
  const made = insertPicture(
    { doc: view.state.doc.toString(), tree: syntaxTree(view.state), from: at, to: at },
    picture,
  )
  if (!made) {
    notify('info', i18n.t('literature.noPlace'))
    return
  }
  const { edit, caption } = made
  view.focus()
  view.dispatch({
    changes: edit.changes,
    selection: { anchor: edit.anchor },
    scrollIntoView: true,
    userEvent: 'input',
    annotations: isolateHistory.of('full'),
  })
  const figure = view.state
    .field(figureField)
    .find((one) => one.caption !== null && one.caption.from === caption.from)
  if (figure) focusFigureCaption(view, figure.from, caption.to - caption.from)
}
