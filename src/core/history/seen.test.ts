import { describe, expect, it } from 'vitest'
import { FULL_CHECK_MS, SETTLE_MS, SeenFiles, stampOf } from './seen'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const START = Date.UTC(2026, 11, 1, 9, 0, 0)
const picture = (stamp: string, oid: string) => ({ before: stamp, after: stamp, oid, binary: true })

/** The file of the file system's trial, before its second step and after it. */
const TRIAL = { ino: '7', stamp: 't1' }
const TRIAL_AFTER = { ino: '7', stamp: 't2' }
/** A list for a file system that was tried, some minutes ago, and shows a change (or does not). */
const tried = (tells = true): SeenFiles => {
  const seen = new SeenFiles()
  seen.trialStep(null, START - 2 * SETTLE_MS)
  seen.trialBegun(TRIAL, START - 2 * SETTLE_MS)
  seen.trialStep(TRIAL, START - SETTLE_MS)
  seen.trialFinished(tells ? TRIAL_AFTER : TRIAL)
  return seen
}

/** A file that was read twice, the second time late enough: its stamp is trusted. */
const trusting = (path = 'assets/foto.jpg', stamp = 's1', oid = A): SeenFiles => {
  const seen = tried()
  seen.read(path, picture(stamp, oid), START)
  seen.read(path, picture(stamp, oid), START + SETTLE_MS)
  return seen
}

describe('stampOf', () => {
  it('is another text when the size, a date or the place on the disk is another', () => {
    const facts = { size: 10n, mtimeNs: 1_000_000_001n, ctimeNs: 2_000_000_002n, ino: 7n }
    const stamp = stampOf(facts)
    expect(stampOf({ ...facts })).toBe(stamp)
    expect(stampOf({ ...facts, size: 11n })).not.toBe(stamp)
    expect(stampOf({ ...facts, mtimeNs: 1_000_000_002n })).not.toBe(stamp)
    expect(stampOf({ ...facts, ctimeNs: 2_000_000_003n })).not.toBe(stamp)
    expect(stampOf({ ...facts, ino: 8n })).not.toBe(stamp)
    // No two sets of facts run together into one text.
    expect(stampOf({ size: 1n, mtimeNs: 23n, ctimeNs: 4n, ino: 5n })).not.toBe(
      stampOf({ size: 12n, mtimeNs: 3n, ctimeNs: 4n, ino: 5n }),
    )
  })
})

describe('SeenFiles', () => {
  it('knows nothing of a file it has not read, or has read once', () => {
    const seen = tried()
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
    seen.read('assets/foto.jpg', picture('s1', A), START)
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
  })

  it('trusts a stamp once the file was read again a while after the stamp was first seen', () => {
    const seen = tried()
    seen.read('assets/foto.jpg', picture('s1', A), START)
    // Too soon: a write in the stamp's own moment could still follow.
    seen.read('assets/foto.jpg', picture('s1', A), START + SETTLE_MS - 1)
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
    seen.read('assets/foto.jpg', picture('s1', A), START + SETTLE_MS)
    expect(seen.known('assets/foto.jpg', 's1')).toBe(A)
    // Only under that stamp.
    expect(seen.known('assets/foto.jpg', 's2')).toBeNull()
    expect(seen.known('assets/anderes.jpg', 's1')).toBeNull()
  })

  it('takes what the later reading found when the file was written in the moment of its stamp', () => {
    const seen = tried()
    seen.read('assets/foto.jpg', picture('s1', A), START)
    // Another content under the same stamp, before the stamp was trusted: no harm done.
    expect(seen.read('assets/foto.jpg', picture('s1', B), START + SETTLE_MS)).toBe(true)
    expect(seen.known('assets/foto.jpg', 's1')).toBe(B)
  })

  it('starts again when the stamp is another', () => {
    const seen = trusting()
    seen.read('assets/foto.jpg', picture('s2', B), START + 10 * SETTLE_MS)
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
    expect(seen.known('assets/foto.jpg', 's2')).toBeNull()
    seen.read('assets/foto.jpg', picture('s2', B), START + 11 * SETTLE_MS)
    expect(seen.known('assets/foto.jpg', 's2')).toBe(B)
  })

  it('never trusts text, nor a file that was written while it was read', () => {
    const seen = tried()
    for (const at of [START, START + SETTLE_MS, START + 2 * SETTLE_MS]) {
      seen.read('content/a.typ', { before: 's1', after: 's1', oid: A, binary: false }, at)
      seen.read('assets/foto.jpg', { before: 's1', after: 's2', oid: A, binary: true }, at)
    }
    expect(seen.known('content/a.typ', 's1')).toBeNull()
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
    expect(seen.known('assets/foto.jpg', 's2')).toBeNull()
    seen.saved()
    seen.read('content/a.typ', { before: 's1', after: 's1', oid: B, binary: false }, START)
    expect(seen.changed).toBe(false)
  })

  it('forgets a picture that became text', () => {
    const seen = trusting('assets/bild.svg')
    seen.read(
      'assets/bild.svg',
      { before: 's2', after: 's2', oid: B, binary: false },
      START + 5 * SETTLE_MS,
    )
    expect(seen.known('assets/bild.svg', 's1')).toBeNull()
    expect(seen.known('assets/bild.svg', 's2')).toBeNull()
  })

  it('does not wait for ever when the clock was set back', () => {
    const seen = tried()
    seen.read('assets/foto.jpg', picture('s1', A), START)
    seen.read('assets/foto.jpg', picture('s1', A), START - 3_600_000)
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
    seen.read('assets/foto.jpg', picture('s1', A), START - 3_600_000 + SETTLE_MS)
    expect(seen.known('assets/foto.jpg', 's1')).toBe(A)
  })

  it('trusts no stamp any more once a file changed under one that was trusted', () => {
    const seen = trusting()
    seen.read('assets/zwei.jpg', picture('z1', A), START)
    seen.read('assets/zwei.jpg', picture('z1', A), START + SETTLE_MS)
    expect(seen.read('assets/foto.jpg', picture('s1', B), START + 5 * SETTLE_MS)).toBe(false)
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
    expect(seen.known('assets/zwei.jpg', 'z1')).toBeNull()
    expect(seen.fullDue(START + 5 * SETTLE_MS)).toBe(true)
    // Nothing brings the trust back, in this run or after the list was saved and read again.
    for (const list of [seen, SeenFiles.parse(seen.serialize())]) {
      expect(list.read('assets/neu.jpg', picture('n1', A), START + 6 * SETTLE_MS)).toBe(true)
      expect(list.read('assets/neu.jpg', picture('n1', A), START + 9 * SETTLE_MS)).toBe(true)
      expect(list.known('assets/neu.jpg', 'n1')).toBeNull()
      list.fullDone(START + 9 * SETTLE_MS)
      expect(list.fullDue(START + 9 * SETTLE_MS)).toBe(true)
    }
  })

  it('is not alarmed by a trusted file that was written while it was read', () => {
    const seen = trusting()
    const reading = { before: 's1', after: 's2', oid: B, binary: true }
    expect(seen.read('assets/foto.jpg', reading, START + 5 * SETTLE_MS)).toBe(true)
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
    expect(seen.fullDue(START + 5 * SETTLE_MS)).toBe(true) // no full reading was done yet
    seen.fullDone(START + 5 * SETTLE_MS)
    expect(seen.fullDue(START + 6 * SETTLE_MS)).toBe(false)
  })

  it('forgets the files that are gone', () => {
    const seen = trusting('assets/eins.jpg')
    seen.read('assets/zwei.jpg', picture('z1', B), START)
    seen.read('assets/zwei.jpg', picture('z1', B), START + SETTLE_MS)
    seen.keep(new Set(['assets/zwei.jpg']))
    expect(seen.known('assets/eins.jpg', 's1')).toBeNull()
    expect(seen.known('assets/zwei.jpg', 'z1')).toBe(B)
  })

  it('asks for every file to be read at first, after a week, and when the clock went back', () => {
    const seen = new SeenFiles()
    expect(seen.fullDue(START)).toBe(true)
    seen.fullDone(START)
    expect(seen.fullDue(START)).toBe(false)
    expect(seen.fullDue(START + FULL_CHECK_MS - 1)).toBe(false)
    expect(seen.fullDue(START + FULL_CHECK_MS)).toBe(true)
    expect(seen.fullDue(START - 1)).toBe(true)
  })

  it('says when there is something to save, and reads back what it saved', () => {
    expect(new SeenFiles().changed).toBe(false)
    const seen = tried()
    seen.saved()
    seen.read('assets/foto.jpg', picture('s1', A), START)
    seen.read('assets/wartet.jpg', picture('w1', B), START + SETTLE_MS)
    seen.read('assets/foto.jpg', picture('s1', A), START + SETTLE_MS)
    seen.fullDone(START + SETTLE_MS)
    expect(seen.changed).toBe(true)
    const text = seen.serialize()
    seen.saved()
    expect(seen.changed).toBe(false)
    // Reading a trusted file again, or one that still waits, changes nothing worth saving.
    seen.read('assets/foto.jpg', picture('s1', A), START + SETTLE_MS + 5)
    seen.read('assets/wartet.jpg', picture('w1', B), START + SETTLE_MS + 5)
    seen.keep(new Set(['assets/foto.jpg', 'assets/wartet.jpg']))
    seen.fullDone(START + SETTLE_MS)
    expect(seen.changed).toBe(false)

    const again = SeenFiles.parse(text)
    expect(again.changed).toBe(false)
    expect(again.known('assets/foto.jpg', 's1')).toBe(A)
    expect(again.fullDue(START + 2 * SETTLE_MS)).toBe(false)
    // The file that still waited goes on waiting from when its stamp was first seen.
    expect(again.known('assets/wartet.jpg', 'w1')).toBeNull()
    again.read('assets/wartet.jpg', picture('w1', B), START + 2 * SETTLE_MS)
    expect(again.known('assets/wartet.jpg', 'w1')).toBe(B)
    expect(again.serialize()).toBe(
      JSON.stringify({
        version: 1,
        trusted: true,
        trial: ['7', 't2', START - 2 * SETTLE_MS, true],
        checked: START + SETTLE_MS,
        files: [
          ['assets/foto.jpg', 's1', A],
          ['assets/wartet.jpg', 'w1', B],
        ],
      }),
    )
  })

  it('holds a file by any name, also one that every object has', () => {
    const seen = tried()
    for (const name of ['__proto__', 'constructor', 'toString']) {
      seen.read(name, picture('s1', A), START)
      seen.read(name, picture('s1', A), START + SETTLE_MS)
    }
    const again = SeenFiles.parse(seen.serialize())
    for (const name of ['__proto__', 'constructor', 'toString'])
      expect(again.known(name, 's1')).toBe(A)
    expect(again.known('hasOwnProperty', 's1')).toBeNull()
  })

  it('knows nothing after a list it cannot read', () => {
    const good = JSON.parse(trusting().serialize()) as Record<string, unknown>
    const damaged: (string | null)[] = [
      null,
      '',
      '{"version":1,"trusted":true,"files":[',
      'null',
      '[]',
      JSON.stringify({ ...good, version: 2 }),
      JSON.stringify({ ...good, trusted: 'yes' }),
      JSON.stringify({ ...good, checked: 'gestern' }),
      JSON.stringify({ ...good, files: {} }),
      JSON.stringify({ ...good, files: [['assets/foto.jpg', 's1']] }),
      JSON.stringify({ ...good, files: [['assets/foto.jpg', 's1', 'kein-oid']] }),
      JSON.stringify({ ...good, files: [['assets/foto.jpg', 's1', A, 'bald']] }),
      JSON.stringify({ ...good, files: [[7, 's1', A]] }),
      JSON.stringify({ ...good, trial: 'ja' }),
      JSON.stringify({ ...good, trial: ['7', 't2', START] }),
      JSON.stringify({ ...good, trial: ['7', 't2', 'bald', true] }),
      JSON.stringify({ ...good, trial: [7, 't2', START, true] }),
      JSON.stringify({ ...good, trial: ['7', 't2', START, 'ja'] }),
      // One row that cannot be read spoils the list: none of it is taken.
      JSON.stringify({ ...good, files: [['assets/foto.jpg', 's1', A], 'x'] }),
    ]
    for (const text of damaged) {
      const seen = SeenFiles.parse(text)
      expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
      expect(seen.fullDue(START)).toBe(true)
      // And it learns again from there, the file system first.
      expect(seen.trialStep(TRIAL_AFTER, START)).toBe('begin')
      seen.trialBegun(TRIAL, START)
      seen.read('assets/foto.jpg', picture('s1', A), START)
      expect(seen.trialStep(TRIAL, START + SETTLE_MS)).toBe('finish')
      seen.trialFinished(TRIAL_AFTER)
      seen.read('assets/foto.jpg', picture('s1', A), START + SETTLE_MS)
      expect(seen.known('assets/foto.jpg', 's1')).toBe(A)
    }
  })
})

describe('the trial of the file system', () => {
  /** A picture read twice, late enough: all that is missing for trust is the file system's word. */
  const read = (seen: SeenFiles): void => {
    seen.read('assets/foto.jpg', picture('s1', A), START)
    seen.read('assets/foto.jpg', picture('s1', A), START + SETTLE_MS)
  }

  it('trusts no stamp before the file system was tried', () => {
    const seen = new SeenFiles()
    read(seen)
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
    // The first step alone is not the trial.
    expect(seen.trialStep(null, START)).toBe('begin')
    seen.trialBegun(TRIAL, START)
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
    // The second step waits, as the second reading of a file does.
    expect(seen.trialStep(TRIAL, START + SETTLE_MS - 1)).toBeNull()
    expect(seen.trialStep(TRIAL, START + SETTLE_MS)).toBe('finish')
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
    seen.trialFinished(TRIAL_AFTER)
    expect(seen.known('assets/foto.jpg', 's1')).toBe(A)
    // Done: nothing more is asked while the file is the same file, whatever its stamp becomes.
    expect(seen.trialStep(TRIAL_AFTER, START + 2 * SETTLE_MS)).toBeNull()
    expect(seen.trialStep({ ino: '7', stamp: 't3' }, START + 3 * SETTLE_MS)).toBeNull()
    expect(seen.known('assets/foto.jpg', 's1')).toBe(A)
  })

  it('trusts no stamp of a file system that does not show a change whose date was put back', () => {
    const seen = tried(false)
    read(seen)
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
    // What it found holds, here and after the list was saved and read again.
    for (const list of [seen, SeenFiles.parse(seen.serialize())]) {
      expect(list.trialStep(TRIAL, START + 5 * SETTLE_MS)).toBeNull()
      read(list)
      expect(list.known('assets/foto.jpg', 's1')).toBeNull()
    }
  })

  it('raises no alarm on such a file system when a file changed under its stamp', () => {
    const seen = tried(false)
    read(seen)
    // It can happen there, and no stamp was trusted: the file is read anew, and that is all.
    expect(seen.read('assets/foto.jpg', picture('s1', B), START + 5 * SETTLE_MS)).toBe(true)
    expect(seen.fullDue(START + 5 * SETTLE_MS)).toBe(true)
    seen.fullDone(START + 5 * SETTLE_MS)
    expect(seen.fullDue(START + 6 * SETTLE_MS)).toBe(false)
    // The project is copied to a disk that shows every change: there the stamps count, once
    // the trial is done and the file was read late enough after the change.
    const copied = { ino: '99', stamp: 't1' }
    expect(seen.trialStep(copied, START + 6 * SETTLE_MS)).toBe('begin')
    seen.trialBegun(copied, START + 6 * SETTLE_MS)
    expect(seen.trialStep(copied, START + 7 * SETTLE_MS)).toBe('finish')
    seen.trialFinished({ ino: '99', stamp: 't2' })
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
    seen.read('assets/foto.jpg', picture('s1', B), START + 7 * SETTLE_MS)
    expect(seen.known('assets/foto.jpg', 's1')).toBe(B)
  })

  it('waits again when something else touched its file between the steps', () => {
    const seen = new SeenFiles()
    seen.trialStep(null, START)
    seen.trialBegun(TRIAL, START)
    // A service that syncs the folder marked the file: the same file, another stamp.
    const marked = { ino: '7', stamp: 't1-marked' }
    expect(seen.trialStep(marked, START + SETTLE_MS)).toBeNull()
    expect(seen.trialStep(marked, START + 2 * SETTLE_MS - 1)).toBeNull()
    expect(seen.trialStep(marked, START + 2 * SETTLE_MS)).toBe('finish')
    // The second step is compared with the stamp it started from, not with the first one.
    seen.trialFinished(marked)
    read(seen)
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
  })

  it('does not wait for ever when the clock was set back', () => {
    const seen = new SeenFiles()
    seen.trialStep(null, START)
    seen.trialBegun(TRIAL, START)
    expect(seen.trialStep(TRIAL, START - 3_600_000)).toBeNull()
    expect(seen.trialStep(TRIAL, START - 3_600_000 + SETTLE_MS)).toBe('finish')
  })

  it('starts again when its file is another file: the project was copied to another disk', () => {
    const seen = trusting()
    const copied = { ino: '99', stamp: 't2' }
    expect(seen.trialStep(copied, START + 5 * SETTLE_MS)).toBe('begin')
    // Until the new trial is done, nothing is taken as unchanged.
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
    seen.trialBegun(copied, START + 5 * SETTLE_MS)
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
    expect(seen.trialStep(copied, START + 6 * SETTLE_MS)).toBe('finish')
    seen.trialFinished({ ino: '99', stamp: 't3' })
    expect(seen.known('assets/foto.jpg', 's1')).toBe(A)
    // And when the file is gone.
    expect(seen.trialStep(null, START + 7 * SETTLE_MS)).toBe('begin')
    expect(seen.known('assets/foto.jpg', 's1')).toBeNull()
  })

  it('is not done again once a file was found changed under a trusted stamp', () => {
    const seen = trusting()
    seen.read('assets/foto.jpg', picture('s1', B), START + 5 * SETTLE_MS)
    expect(seen.trialStep(null, START + 6 * SETTLE_MS)).toBeNull()
    expect(seen.trialStep(TRIAL_AFTER, START + 6 * SETTLE_MS)).toBeNull()
  })
})
