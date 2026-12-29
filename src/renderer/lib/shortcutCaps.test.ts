import { describe, expect, it } from 'vitest'
import { shortcutCaps } from './shortcut'

describe('a shortcut in a menu of Haiku', () => {
  it('has the command key by its name there, and the others before it', () => {
    expect(shortcutCaps({ key: 'e' })).toEqual({ caps: ['alt'], key: 'E' })
    expect(shortcutCaps({ key: '7', shift: true })).toEqual({ caps: ['shift', 'alt'], key: '7' })
  })

  it('calls Alt what is Ctrl on its keyboard', () => {
    expect(shortcutCaps({ key: 'c', alt: true })).toEqual({ caps: ['ctrl', 'alt'], key: 'C' })
  })
})
