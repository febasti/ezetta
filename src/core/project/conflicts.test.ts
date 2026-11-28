import { describe, expect, it } from 'vitest'
import { conflictOrigin, conflictOriginPath } from './conflicts'

describe('conflict copies', () => {
  it('knows the copies Syncthing makes', () => {
    expect(conflictOrigin('s-k4x9tm.sync-conflict-20261128-130501-ABCDEFG.typ')).toBe(
      's-k4x9tm.typ',
    )
    expect(conflictOrigin('project.sync-conflict-20261128-130501-ABCDEFG.toml')).toBe(
      'project.toml',
    )
    expect(conflictOrigin('notes.sync-conflict-20261128-130501.typ')).toBe('notes.typ')
    expect(conflictOrigin('LICENSE.sync-conflict-20261128-130501-ABCDEFG')).toBe('LICENSE')
  })

  it('knows the copies Dropbox and Nextcloud make', () => {
    expect(conflictOrigin('s-k4x9tm (conflicted copy 2026-11-28).typ')).toBe('s-k4x9tm.typ')
    expect(conflictOrigin("s-k4x9tm (Anna's conflicted copy 2026-11-28).typ")).toBe('s-k4x9tm.typ')
    expect(conflictOrigin('s-k4x9tm (conflicted copy 2026-11-28 130501).typ')).toBe('s-k4x9tm.typ')
    expect(conflictOrigin('library (In Konflikt stehende Kopie von Anna 2026-11-28).bib')).toBe(
      'library.bib',
    )
    expect(conflictOrigin('s-k4x9tm_conflict-20261128-130501.typ')).toBe('s-k4x9tm.typ')
  })

  it('takes no ordinary file for a copy', () => {
    for (const name of [
      's-k4x9tm.typ',
      'project.toml',
      'Bild (2).png',
      'Entwurf (Kopie).typ',
      'sync-conflict.typ',
      'a.sync-conflict-2026.typ',
      'conflicted copy.typ',
      '.sync-conflict-20261128-130501-ABCDEFG.typ',
    ])
      expect(conflictOrigin(name), name).toBeNull()
  })

  it('gives the path of the file beside the copy', () => {
    expect(conflictOriginPath('content/a/s-k4x9tm.sync-conflict-20261128-130501-ABCDEFG.typ')).toBe(
      'content/a/s-k4x9tm.typ',
    )
    expect(conflictOriginPath('project (conflicted copy 2026-11-28).toml')).toBe('project.toml')
    expect(conflictOriginPath('content/a/s-k4x9tm.typ')).toBeNull()
  })
})
