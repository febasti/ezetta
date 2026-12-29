import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { pathFrom } from '@core/wasi/tree'
import { notIncluded, partsBehind, treeOf } from './documentParts'

describe('the paths of a document’s parts', () => {
  it('finds the file a path means that leads out of the folder', () => {
    const tree = treeOf('/Users/anna/texte/arbeit', posix)
    expect(tree.place).toBe('/@1/@2/@3/@4')
    const named = (path: string) => tree.onDisk(pathFrom(tree.place, path))
    expect(named('kapitel/eins.tex')).toBe('/Users/anna/texte/arbeit/kapitel/eins.tex')
    expect(named('../gemeinsam/vorspann.tex')).toBe('/Users/anna/texte/gemeinsam/vorspann.tex')
    expect(named('../../../../../../etc/hosts')).toBe('/etc/hosts')
    expect(named('/opt/tex/a.tex')).toBe('/opt/tex/a.tex')
    // Nothing on this system is a drive.
    expect(named('C:/a.tex')).toBe('/Users/anna/texte/arbeit/C:/a.tex')
    expect(treeOf('/', posix).place).toBe('/')
  })

  it('knows the drives of Windows', () => {
    const tree = treeOf('C:\\Texte\\Arbeit', win32)
    expect(tree.place).toBe('/@1/@2')
    const named = (path: string) => tree.onDisk(pathFrom(tree.place, path))
    expect(named('../Vorlagen/a.tex')).toBe('C:\\Texte\\Vorlagen\\a.tex')
    expect(named('D:/Vorlagen/a.tex')).toBe('D:\\Vorlagen\\a.tex')
    expect(named('/Vorlagen/a.tex')).toBe('C:\\Vorlagen\\a.tex')
    // No other computer, no second stream of a file, and no way up by a backslash.
    expect(named('//rechner/freigabe/a.tex')).toBe('C:\\rechner\\freigabe\\a.tex')
    expect(named('D:/a.tex:b')).toBeNull()
    expect(named('..\\..\\a.tex')).toBeNull()
  })

  let dir = ''
  afterEach(() => rm(dir, { recursive: true, force: true }))

  it('takes only files that are there, apart by where they lie', async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), 'ezetta-parts-')))
    await mkdir(join(dir, 'arbeit'))
    await writeFile(join(dir, 'arbeit', 'innen.tex'), '')
    await writeFile(join(dir, 'aussen.tex'), '')
    const tree = treeOf(join(dir, 'arbeit'))
    const at = (path: string) => pathFrom(tree.place, path)
    const missed = [at('innen.tex'), at('../aussen.tex'), at('../nirgends.tex'), at('..')]
    expect(await partsBehind(tree, missed)).toEqual({
      inside: [{ place: at('innen.tex'), file: join(dir, 'arbeit', 'innen.tex') }],
      outside: [{ place: at('../aussen.tex'), file: join(dir, 'aussen.tex') }],
    })
  })

  it('reads from Pandoc’s messages what it could not include', () => {
    expect(
      notIncluded(
        [
          '[WARNING] Could not load include file ../a b.tex at ./x.tex line 4 column 28',
          '[WARNING] Duplicate identifier foo at ./x.tex line 1 column 1',
          '[WARNING] Could not load include file ../a b.tex at ./x.tex line 9 column 28',
          '',
        ].join('\n'),
      ),
    ).toEqual(['../a b.tex'])
  })
})
