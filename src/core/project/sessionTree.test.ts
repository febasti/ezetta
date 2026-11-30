import { describe, expect, it, vi } from 'vitest'
import { MemoryFs } from '../testing/memoryFs'
import { ProjectSession } from './session'
import { reconcile } from './tree'
import type * as TreeModule from './tree'

// The real tree, counted: how often the session builds it is what these tests are about.
vi.mock('./tree', async (importOriginal) => {
  const tree = await importOriginal<typeof TreeModule>()
  return { ...tree, reconcile: vi.fn(tree.reconcile) }
})
const builds = (): number => vi.mocked(reconcile).mock.calls.length

async function project(sheets: number): Promise<{ session: ProjectSession; paths: string[] }> {
  const paths = Array.from(
    { length: sheets },
    (_, i) => `kapitel/s-${String(i).padStart(3, '0')}.typ`,
  )
  const files: Record<string, string> = { 'project.toml': '[project]\nversion = 1\ntitle = "T"\n' }
  for (const [i, path] of paths.entries()) files[`content/${path}`] = `= Blatt ${i}\n\nText.\n`
  const opened = await ProjectSession.open(new MemoryFs(files))
  if (!opened.ok) throw new Error('not opened')
  return { session: opened.value, paths }
}

describe('the tree of a project', () => {
  it('is built once for a run of reads, not once for each sheet', async () => {
    const { session, paths } = await project(60)
    session.snapshot()
    vi.mocked(reconcile).mockClear()
    const read = await session.readSheets(paths)
    expect(read.ok && read.value.length).toBe(60)
    for (const path of paths.slice(0, 10)) expect((await session.readSheet(path)).ok).toBe(true)
    session.snapshot()
    session.snapshot()
    expect(builds()).toBe(0)
  })

  it('is built again when a sheet has another text, a setting changes or the disk does', async () => {
    const { session, paths } = await project(5)
    const first = paths[0]!
    session.snapshot()
    vi.mocked(reconcile).mockClear()

    // The same text again changes nothing; another text is counted anew.
    expect((await session.writeSheet(first, '= Blatt 0\n\nText.\n')).ok).toBe(true)
    session.snapshot()
    expect(builds()).toBe(0)
    expect((await session.writeSheet(first, '= Blatt 0\n\nEin längerer Text jetzt.\n')).ok).toBe(
      true,
    )
    const words = (): number => session.snapshot().totalWords
    expect(words()).toBeGreaterThan(0)
    expect(builds()).toBe(1)
    const before = words()
    expect(builds()).toBe(1)

    expect((await session.setItem(first, { status: 'final' })).ok).toBe(true)
    expect(JSON.stringify(session.snapshot().tree)).toContain('"status":"final"')
    await session.refresh(null)
    expect(session.snapshot().totalWords).toBe(before)
    expect(builds()).toBeGreaterThan(1)
  })
})
