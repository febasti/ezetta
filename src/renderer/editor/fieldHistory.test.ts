import { describe, expect, it } from 'vitest'
import { historyKeymap, redo, undo } from '@codemirror/commands'
import { EditorState } from '@codemirror/state'
import { keymap, runScopeHandlers } from '@codemirror/view'
import type { EditorView } from '@codemirror/view'
import { historyStroke } from './fieldHistory'

/**
 * What the sheet's own keys do with the made-up key press while there is something to undo and to
 * redo. The keys are those of the computer the test runs on: CI runs it on Linux and Windows.
 */
function pressed(again: boolean): string[] {
  const done: string[] = []
  const heard = historyKeymap.map((binding) => ({
    ...binding,
    run: () => {
      done.push(binding.run === undo ? 'undo' : binding.run === redo ? 'redo' : 'other')
      return true
    },
  }))
  const state = EditorState.create({ extensions: keymap.of(heard) })
  const none = { metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }
  const event = { ...none, ...historyStroke(again) } as KeyboardEvent
  runScopeHandlers({ state } as EditorView, event, 'editor')
  return done
}

describe('the key press a window over the text hands on', () => {
  it('undoes', () => expect(pressed(false)).toEqual(['undo']))
  it('redoes, and does not undo first', () => expect(pressed(true)).toEqual(['redo']))
})
