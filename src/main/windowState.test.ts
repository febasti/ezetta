import { describe, expect, it } from 'vitest'
import { DEFAULT_SIZE, MIN_SIZE, placeWindow, reloadLimit, resizedInPlace } from './windowState'

const main = { x: 0, y: 25, width: 1440, height: 875 }
const right = { x: 1440, y: 0, width: 1920, height: 1080 }

describe('placeWindow', () => {
  it('opens at the default size the first time', () => {
    expect(placeWindow(null, [main])).toEqual({ bounds: DEFAULT_SIZE, maximized: false })
  })

  it('opens where the window was, on that screen', () => {
    const saved = { x: 1600, y: 100, width: 1200, height: 800, maximized: false }
    expect(placeWindow(saved, [main, right]).bounds).toEqual({
      x: 1600,
      y: 100,
      width: 1200,
      height: 800,
    })
  })

  it('falls back to the default size when that screen is gone, and keeps maximized', () => {
    const saved = { x: 1600, y: 100, width: 1000, height: 700, maximized: true }
    expect(placeWindow(saved, [main])).toEqual({ bounds: DEFAULT_SIZE, maximized: true })
  })

  it('keeps a window that hangs over an edge on the screen, and within its size limits', () => {
    const saved = { x: 1000, y: 30, width: 2000, height: 300, maximized: false }
    expect(placeWindow(saved, [main]).bounds).toEqual({
      x: 0,
      y: 30,
      width: 1440,
      height: MIN_SIZE.height,
    })
  })
})

describe('reloadLimit', () => {
  it('allows a few reloads close together, then no more', () => {
    const limit = reloadLimit(3, 60_000)
    expect([0, 1000, 2000].map((at) => limit.allowed(at))).toEqual([true, true, true])
    expect(limit.allowed(3000)).toBe(false)
  })

  it('allows them again once the earlier ones are long ago', () => {
    const limit = reloadLimit(3, 60_000)
    for (const at of [0, 1000, 2000]) limit.allowed(at)
    expect(limit.allowed(61_500)).toBe(true)
  })
})

describe('resizedInPlace', () => {
  const screen = { x: 0, y: 25, width: 1440, height: 875 }
  it('keeps the middle of the window', () => {
    expect(
      resizedInPlace(
        { x: 360, y: 230, width: 720, height: 440 },
        { width: 988, height: 712 },
        screen,
      ),
    ).toEqual({ x: 226, y: 94, width: 988, height: 712 })
  })

  it('keeps the window on its screen, and no larger than it', () => {
    expect(
      resizedInPlace(
        { x: 0, y: 25, width: 720, height: 440 },
        { width: 988, height: 712 },
        { x: 0, y: 25, width: 1200, height: 700 },
      ),
    ).toEqual({ x: 0, y: 25, width: 988, height: 700 })
  })
})
