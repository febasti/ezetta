/**
 * What can stand in the toolbar, where, and what the writer changed of it. A tool keeps its place:
 * the writer says only whether it is shown and whether its name stands beside its symbol (the
 * buttons of the side columns are fixed: always there, always symbols). Only what
 * differs from the defaults below is kept, so a tool added in a later version appears as it is meant
 * to, whatever the writer changed before.
 */

export type ToolbarSide = 'left' | 'center' | 'right'

export type ToolbarGroupId = 'panels' | 'history' | 'text' | 'sources' | 'insert' | 'check' | 'view'

export type ToolId =
  | 'groups'
  | 'sheets'
  | 'outline'
  | 'undo'
  | 'redo'
  | 'heading'
  | 'emphasis'
  | 'strong'
  | 'format'
  | 'link'
  | 'list'
  | 'quote'
  | 'citation'
  | 'crossRef'
  | 'footnote'
  | 'table'
  | 'image'
  | 'formula'
  | 'code'
  | 'divider'
  | 'lineBreak'
  | 'highlight'
  | 'comment'
  | 'proof'
  | 'search'
  | 'export'
  | 'more'
  | 'sidebar'

export interface ToolSpec {
  id: ToolId
  /** In the toolbar unless the writer takes it out. */
  shown: boolean
  /** With its name beside the symbol unless the writer says otherwise. */
  named: boolean
  /** Whether the writer can give it a name at all; one whose symbol says it all has none. */
  nameable: boolean
  /** Always in the toolbar, as it is: nothing about it is the writer's to choose. */
  fixed: boolean
}

export interface ToolbarGroup {
  id: ToolbarGroupId
  side: ToolbarSide
  tools: readonly ToolSpec[]
}

const on = (id: ToolId): ToolSpec => ({
  id,
  shown: true,
  named: false,
  nameable: true,
  fixed: false,
})
const named = (id: ToolId): ToolSpec => ({ ...on(id), named: true })
const off = (id: ToolId): ToolSpec => ({ ...on(id), shown: false })
const symbol = (id: ToolId): ToolSpec => ({ ...on(id), nameable: false })
const fixed = (id: ToolId): ToolSpec => ({ ...symbol(id), fixed: true })

/** The toolbar from left to right, with everything that can be switched on. */
export const TOOLBAR_GROUPS: readonly ToolbarGroup[] = [
  { id: 'panels', side: 'left', tools: [fixed('groups'), fixed('sheets'), off('outline')] },
  { id: 'history', side: 'left', tools: [symbol('undo'), symbol('redo')] },
  {
    id: 'text',
    side: 'center',
    tools: [on('heading'), on('emphasis'), on('strong'), on('format'), on('link'), on('list')],
  },
  {
    id: 'sources',
    side: 'center',
    tools: [on('quote'), named('citation'), named('crossRef'), named('footnote')],
  },
  {
    id: 'insert',
    side: 'center',
    tools: [on('table'), on('image'), on('formula'), on('code'), off('divider'), off('lineBreak')],
  },
  { id: 'check', side: 'center', tools: [on('highlight'), on('comment'), off('proof')] },
  {
    id: 'view',
    side: 'right',
    // The search and the list of what is not in the toolbar are there to begin with: without a
    // menu bar (Windows, Linux) nothing else in the window leads to them.
    tools: [on('search'), off('export'), on('more'), fixed('sidebar')],
  },
]

const SPECS: ReadonlyMap<string, ToolSpec> = new Map(
  TOOLBAR_GROUPS.flatMap((group) => group.tools).map((tool) => [tool.id, tool]),
)

export interface ToolChoice {
  shown?: boolean
  named?: boolean
}

/** What the writer changed, by tool. Names this version does not know are kept as they are. */
export type ToolbarChoices = Readonly<Record<string, ToolChoice>>

/** The choices as the settings file has them: it can be edited by hand, so each value is checked. */
export function readChoices(raw: unknown): ToolbarChoices {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {}
  const out: [string, ToolChoice][] = []
  for (const [id, value] of Object.entries(raw)) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) continue
    const { shown, named: name } = value as Record<string, unknown>
    const choice: ToolChoice = {
      ...(typeof shown === 'boolean' ? { shown } : {}),
      ...(typeof name === 'boolean' ? { named: name } : {}),
    }
    if (Object.keys(choice).length > 0) out.push([id, choice])
  }
  return Object.fromEntries(out)
}

const choiceOf = (choices: ToolbarChoices, id: ToolId): ToolChoice =>
  Object.hasOwn(choices, id) ? choices[id]! : {}

export const isFixed = (id: ToolId): boolean => SPECS.get(id)!.fixed

export const isShown = (choices: ToolbarChoices, id: ToolId): boolean =>
  isFixed(id) || (choiceOf(choices, id).shown ?? SPECS.get(id)!.shown)

export const canBeNamed = (id: ToolId): boolean => SPECS.get(id)!.nameable

export const isNamed = (choices: ToolbarChoices, id: ToolId): boolean =>
  canBeNamed(id) && (choiceOf(choices, id).named ?? SPECS.get(id)!.named)

/** The choices with one tool changed; what is as the default is not kept. */
export function choose(choices: ToolbarChoices, id: ToolId, change: ToolChoice): ToolbarChoices {
  const spec = SPECS.get(id)!
  const merged = { ...choiceOf(choices, id), ...change }
  const choice: ToolChoice = {
    ...(!spec.fixed && merged.shown !== undefined && merged.shown !== spec.shown
      ? { shown: merged.shown }
      : {}),
    ...(spec.nameable && merged.named !== undefined && merged.named !== spec.named
      ? { named: merged.named }
      : {}),
  }
  const rest = Object.entries(choices).filter(([other]) => other !== id)
  return Object.fromEntries(Object.keys(choice).length > 0 ? [...rest, [id, choice]] : rest)
}

/** The tools that are not in the toolbar, by group: what the "More" menu offers. */
export function hiddenTools(choices: ToolbarChoices): { group: ToolbarGroupId; tools: ToolId[] }[] {
  return TOOLBAR_GROUPS.map((group) => ({
    group: group.id,
    tools: group.tools
      .map((tool) => tool.id)
      .filter((id) => id !== 'more' && !isShown(choices, id)),
  })).filter((group) => group.tools.length > 0)
}
