import { readExcerpt } from '@core/excerpts/read'
import type { Excerpt } from '@core/excerpts/read'
import { parseTypst } from '@core/typst/parser'
import { call } from '../../lib/api'

/** The excerpts of these paths as they are on disk; null when they could not be read. */
export async function readExcerpts(paths: string[]): Promise<ReadonlyMap<string, Excerpt> | null> {
  const read = await call(window.api.project.readSheets({ paths }))
  return (
    read &&
    new Map(
      read.sheets.map(({ path, content }) => [path, readExcerpt(parseTypst(content), content)]),
    )
  )
}
