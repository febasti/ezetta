import type { EditorState } from '@codemirror/state'
import { typedOff } from '@core/excerpts/edit'
import { litWords, shownText } from '@core/excerpts/quote'
import { shownRuns } from '@core/excerpts/read'
import type { ExcerptContext, ExcerptPassage } from '@core/excerpts/read'
import { excerptConfig, takenField } from './excerptState'
import type { ExcerptBeside, TakeKind } from './excerptState'
import type { IconName } from './icons'
import { searchField } from './search'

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
  | 'sort'
  | 'origin'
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

/**
 * How much of what stands around the marks is shown of a passage: what the view shows, or all of it
 * where the search points at a match in words that would be left out.
 */
export function shownContext(state: EditorState, passage: ExcerptPassage): ExcerptContext {
  const { context } = state.facet(excerptConfig)!
  const search = state.field(searchField, false)
  const current = search?.matches[search.current]
  if (!current || current.from >= passage.to || current.to <= passage.from) return context
  const isShown = shownRuns(passage, context).some(
    (run) => 'part' in run && run.part.from <= current.from && current.to <= run.part.to,
  )
  return isShown ? context : 'paragraph'
}

/** The words that are chosen in a passage, as places in what is shown of it; null for all of it. */
export function pickedWords(
  state: EditorState,
  passage: ExcerptPassage,
): { from: number; to: number } | null {
  const taken = state.field(takenField, false)
  // Once more or less of it is shown the places are those of other words.
  return taken?.at === passage.from && taken.words?.context === shownContext(state, passage)
    ? taken.words
    : null
}

/** The words that are copied or go into the text: those chosen in the passage, or the marked ones. */
export function wordsToTake(state: EditorState, passage: ExcerptPassage): string {
  const words = pickedWords(state, passage)
  if (!words) return litWords(passage)
  return shownText(shownRuns(passage, shownContext(state, passage))).slice(words.from, words.to)
}

/** What a passage can give to the text, the first as the button with its name. */
export function besideTools(
  passage: ExcerptPassage,
  { labels, correct }: ExcerptBeside,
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
    ...(correct
      ? [
          {
            id: 'correct',
            label: picture ? names.typeOff : names.correct,
            icon: 'pencil',
            disabled: false,
            apart: !hasPage,
          } as const,
        ]
      : []),
  ]
}
