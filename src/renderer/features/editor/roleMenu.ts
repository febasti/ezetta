import type { EditorView } from '@codemirror/view'
import { FIGURE_ROLES } from '@core/typst/figureLayout'
import type { FigureRole } from '@core/typst/figureLayout'
import { i18n } from '../../i18n/i18n.svelte'
import type { MessageKey } from '../../i18n/translate'
import { popupContextMenu } from '../../lib/menu.svelte'

/**
 * Where a figure, a table or a listing stands on the page: the names of the roles in the language
 * of the interface, and the menu that offers them. A picture takes every role, a table and a
 * listing two; "Standard" (no role) is always the first.
 */

const NAMES: Record<FigureRole, MessageKey> = {
  'text-width': 'role.textWidth',
  'text-and-margin': 'role.textAndMargin',
  'page-width': 'role.pageWidth',
  margin: 'role.margin',
  'own-page': 'role.ownPage',
  'full-page': 'role.fullPage',
}

export const roleName = (role: FigureRole | null): string =>
  i18n.t(role === null ? 'role.standard' : NAMES[role])

/** The words every drawing of a role needs: the name of the tool, and of each role. */
export const roleLabels = (): { role: string; roleName: (role: FigureRole | null) => string } => ({
  role: i18n.t('role.title'),
  roleName,
})

/** Shows the roles under `anchor` as a system menu, with the check mark at `current`. */
export function openRoleMenu(
  anchor: HTMLElement,
  current: FigureRole | null,
  choose: (role: FigureRole | null) => void,
  roles: readonly FigureRole[] = FIGURE_ROLES,
): void {
  const box = anchor.getBoundingClientRect()
  void popupContextMenu(
    Math.round(box.left),
    Math.round(box.bottom),
    [null, ...roles].map((role) => ({
      label: roleName(role),
      checked: role === current,
      onselect: () => choose(role),
    })),
    anchor,
  )
}

/** What a config's `pickRole` is: the menu at the anchor, and `place` for what was chosen. */
export const rolePicker =
  (
    place: (view: EditorView, from: number, role: FigureRole | null) => void,
    roles: readonly FigureRole[] = FIGURE_ROLES,
  ) =>
  (view: EditorView, from: number, current: FigureRole | null, anchor: HTMLElement): void =>
    openRoleMenu(anchor, current, (role) => place(view, from, role), roles)
