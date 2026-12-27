import type { EditorState } from '@codemirror/state'
import { typedOff } from '@core/excerpts/edit'
import { litWords, shownText } from '@core/excerpts/quote'
import { shownRuns } from '@core/excerpts/read'
import type { ExcerptPassage } from '@core/excerpts/read'
import { excerptConfig, takenField } from './excerptState'
import type { ExcerptBeside, TakeKind } from './excerptState'
import type { IconName } from './icons'

/** What a passage gives: which of its words, and the tools that take them. */

export type PassageToolId =
  | 'moreBefore'
  | 'lessBefore'
  | 'moreAfter'
  | 'lessAfter'
  | 'copy'
  | 'page'
  | 'correct'
  | 'takeOut'
  | TakeKind

export interface PassageTool {
  id: PassageToolId
  label: string
  icon: IconName
  disabled: boolean
  /** The first of a group. */
  apart?: boolean
  /** A button with its name, not only its symbol. */
  named?: boolean
}

/** The words that go into the text: those chosen in the passage, or else the marked ones. */
export function wordsToTake(state: EditorState, passage: ExcerptPassage): string {
  const { at, words } = state.field(takenField)
  if (at !== passage.from || !words) return litWords(passage)
  const shown = shownText(shownRuns(passage, state.facet(excerptConfig)!.context))
  return shown.slice(words.from, words.to)
}

/** What a passage can give to the text, the first as the button with its name. */
export function besideTools(
  passage: ExcerptPassage,
  { labels }: ExcerptBeside,
  names: { copy: string; page: string; correct: string; typeOff: string },
  hasPage: boolean,
): PassageTool[] {
  const hasWords = litWords(passage) !== ''
  const picture = typedOff(passage) !== null
  const kinds: TakeKind[] = hasWords ? ['quote', 'block'] : []
  if (picture) kinds.push('figure')
  kinds.push('cite')
  const icons = { quote: 'quote', block: 'blockquote', figure: 'photo-plus', cite: 'book' } as const
  return [
    ...kinds.map((id, i): PassageTool => ({
      id,
      label: labels[id],
      icon: icons[id],
      disabled: false,
      named: i === 0,
    })),
    { id: 'copy', label: names.copy, icon: 'copy', disabled: false },
    ...(hasPage
      ? [{ id: 'page', label: names.page, icon: 'book-2', disabled: false, apart: true } as const]
      : []),
    {
      id: 'correct',
      label: picture ? names.typeOff : names.correct,
      icon: 'pencil',
      disabled: false,
      apart: !hasPage,
    },
  ]
}
