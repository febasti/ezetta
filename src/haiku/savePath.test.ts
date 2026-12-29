import { describe, expect, it } from 'vitest'
import { askSavePath } from './savePath'

/** A panel that gives these answers, one after the other, and notes what it began with. */
function panel(...answers: (string | undefined)[]) {
  const shown: string[] = []
  return {
    shown,
    ask: (start: string) => {
      shown.push(start)
      return Promise.resolve(answers[shown.length - 1])
    },
  }
}
const there = (path: string): boolean => path === '/home/Thesis.pdf'

describe('the name a file is saved under', () => {
  it('gets its ending', async () => {
    const { ask, shown } = panel('/home/Draft')
    expect(await askSavePath(ask, there, 'Draft.pdf', 'pdf')).toBe('/home/Draft.pdf')
    expect(shown).toEqual(['Draft.pdf'])
  })

  it('stays as it is with its ending, about which the panel has asked', async () => {
    const { ask, shown } = panel('/home/Thesis.PDF')
    expect(await askSavePath(ask, () => true, 'Thesis.pdf', 'pdf')).toBe('/home/Thesis.PDF')
    expect(shown).toHaveLength(1)
  })

  it('never becomes that of another file without the question of the panel', async () => {
    const { ask, shown } = panel('/home/Thesis', '/home/Thesis.pdf')
    expect(await askSavePath(ask, there, 'Thesis.pdf', 'pdf')).toBe('/home/Thesis.pdf')
    expect(shown).toEqual(['Thesis.pdf', '/home/Thesis.pdf'])
  })

  it('is none when the panel is cancelled, also the second one', async () => {
    expect(await askSavePath(panel(undefined).ask, there, 'a.pdf', 'pdf')).toBeUndefined()
    const second = panel('/home/Thesis', undefined)
    expect(await askSavePath(second.ask, there, 'a.pdf', 'pdf')).toBeUndefined()
  })

  it('is taken as it is where no ending is asked for', async () => {
    expect(await askSavePath(panel('/home/Folder').ask, () => true, '', undefined)).toBe(
      '/home/Folder',
    )
  })
})
