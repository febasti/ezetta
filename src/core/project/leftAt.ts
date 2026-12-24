import type { BibEntry } from '../bib/bibtex'
import { chipText, isParenthetical } from '../bib/cite'
import { readLibrary } from '../bib/library'
import { formatOfPath } from '../bib/sources'
import { ownText, readExcerpt } from '../excerpts/read'
import type { FileSystem } from '../ports'
import { lastLines } from '../typst/lastLines'
import type { CitedWork, LinePiece } from '../typst/lastLines'
import { parseTypst } from '../typst/parser'
import { quoteMarks } from '../typst/quoteStyle'
import { supplementsFor } from '../typst/targets'
import type { TargetKind } from '../typst/targets'
import { parseManifest } from './manifest'
import { isExcerpt, isSafeRelativePath, MANIFEST_FILE, projectFile } from './paths'
import { isExternalPath } from './session'

/**
 * Where the writer left a project that is not open, in words: the last lines before the caret, as
 * the editor shows them. They are read from the project each time and kept nowhere, so they are
 * always what the sheet says now.
 */

/** A piece of the lines: words, or a citation or reference as its chip names it. */
export type ShownPiece =
  | { kind: 'text'; text: string; italic?: boolean; bold?: boolean }
  | { kind: 'cite' | 'ref'; text: string }

/** A sheet or literature file larger than this is not read for a few lines on the welcome screen. */
const MOST_SHEET = 2_000_000
const MOST_LIBRARY = 8_000_000

export async function readLeftAt(
  fs: Pick<FileSystem, 'readFile' | 'readExternalText'>,
  place: { sheet: string | null; caret: number | null },
): Promise<ShownPiece[]> {
  if (place.sheet === null || place.caret === null) return []
  const file = projectFile(place.sheet)
  if (!isSafeRelativePath(file)) return []
  const parsed = parseManifest(await fs.readFile(MANIFEST_FILE))
  if (!parsed.ok) return []
  const { project, quotes } = parsed.value.manifest
  const read = await fs.readFile(file)
  if (read.length > MOST_SHEET) return []
  // In an excerpt the writer's own lines, not the passage above them.
  const text = isExcerpt(place.sheet) ? ownText(read, readExcerpt(parseTypst(read), read)) : read
  const pieces = lastLines(text, place.caret, quoteMarks(project.language, quotes.style))
  const cited = new Set(
    pieces.flatMap((piece) => (piece.kind === 'cite' ? piece.works.map((work) => work.key) : [])),
  )
  const works = await worksOf(fs, project.bibliography, project.language, cited)
  return pieces.map((piece) => shown(piece, works, project.language))
}

/** The works with these keys. Nothing is read where nothing is cited. */
async function worksOf(
  fs: Pick<FileSystem, 'readFile' | 'readExternalText'>,
  paths: readonly string[],
  language: string,
  keys: ReadonlySet<string>,
): Promise<Map<string, BibEntry>> {
  const found = new Map<string, BibEntry>()
  for (const path of paths) {
    if (found.size === keys.size) break
    const text = await (isExternalPath(path) ? fs.readExternalText(path) : fs.readFile(path)).catch(
      () => '',
    )
    if (text === '' || text.length > MOST_LIBRARY) continue
    // The first file that holds a key has the work, as in the open project.
    for (const entry of readLibrary({ text, format: formatOfPath(path) }, language).entries)
      if (keys.has(entry.key) && !found.has(entry.key)) found.set(entry.key, entry)
  }
  return found
}

function shown(
  piece: LinePiece,
  works: ReadonlyMap<string, BibEntry>,
  language: string,
): ShownPiece {
  if (piece.kind === 'text') return piece
  if (piece.kind === 'ref') {
    // Its number is the whole project's to say; the kind of thing it points at is in its label.
    const kind = /^(sec|fig|tbl|eq|lst)-/.exec(piece.label)?.[1] as TargetKind | undefined
    return { kind: 'ref', text: kind ? supplementsFor(language)[kind] : piece.label }
  }
  const named = (work: CitedWork): string => {
    const entry = works.get(work.key)
    const place = work.supplement?.trim()
    const text = entry
      ? chipText(entry, { language, form: work.form, supplement: work.supplement })
      : work.key + (place ? `, ${place}` : '')
    return work.before ? `${work.before} ${text}` : text
  }
  const joined = piece.works.map(named).join('; ')
  const bracketed = piece.works.every((work) => isParenthetical(work.form))
  return { kind: 'cite', text: bracketed ? `(${joined})` : joined }
}
