import { readExcerpt } from '@core/excerpts/read'
import type { Excerpt } from '@core/excerpts/read'
import { parseTypst } from '@core/typst/parser'
import { untrack } from 'svelte'
import { call } from '../../lib/api'
import { project } from '../sidebar/project.svelte'

/** So many are read in one go: the app goes on in between. */
const AT_ONCE = 10

interface Known {
  /** Which text it was read from (`ExcerptSnapshot.stamp`). */
  stamp: number
  excerpt: Excerpt
}

/**
 * All excerpts of the project as they are on disk, for whatever looks into them. One is read again
 * only when its text is another: a project can have hundreds.
 */
class ExcerptFiles {
  private known = $state.raw<ReadonlyMap<string, Known>>(new Map())
  readonly all: ReadonlyMap<string, Excerpt> = $derived(
    new Map([...this.known].map(([path, { excerpt }]) => [path, excerpt])),
  )
  /** What is being read, or was read last. */
  private sign = ''

  private async read(files: readonly { path: string; stamp: number }[]): Promise<void> {
    const sign = files.map(({ path, stamp }) => `${path} ${stamp}`).join('\n')
    if (sign === this.sign) return
    this.sign = sign
    const known = this.known
    const next: [path: string, one: Known][] = []
    const others: { path: string; stamp: number }[] = []
    for (const file of files) {
      const one = known.get(file.path)
      if (one?.stamp === file.stamp) next.push([file.path, one])
      else others.push(file)
    }
    for (let i = 0; i < others.length; i += AT_ONCE) {
      const some = others.slice(i, i + AT_ONCE)
      const read = await call(window.api.project.readSheets({ paths: some.map((one) => one.path) }))
      // The excerpts changed again meanwhile: that is read on its own.
      if (this.sign !== sign) return
      if (!read) {
        this.sign = ''
        return
      }
      for (const { path, content } of read.sheets)
        next.push([
          path,
          {
            stamp: some.find((one) => one.path === path)!.stamp,
            excerpt: readExcerpt(parseTypst(content), content),
          },
        ])
    }
    this.known = new Map(next)
  }

  /** Keeps them up to date; called by what needs them while it is there. */
  follow(isOn: () => boolean = () => true): void {
    $effect(() => {
      const files = project.excerpts.map(({ path, stamp }) => ({ path, stamp }))
      if (isOn()) untrack(() => void this.read(files))
    })
  }
}

export const excerptFiles = new ExcerptFiles()
