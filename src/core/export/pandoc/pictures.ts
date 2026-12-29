/**
 * The pictures of a page for the browser. The page is one file that holds them, and the app puts
 * them in: Pandoc would turn every byte of a photo into text itself, which takes it minutes. It
 * writes the names of the pictures instead (`data-external` is its own word for "leave this one
 * alone"), and still puts in the stylesheet with what that names.
 */

import type { PandocDocument } from './ast'

const LEFT_ALONE = 'data-external'

/** The document as the JSON Pandoc reads; `leavePictures` has it write their names alone. */
export function documentJson(document: PandocDocument, leavePictures = false): string {
  if (!leavePictures) return JSON.stringify(document)
  return JSON.stringify(document, (_key, value: unknown) => {
    const node = value as { t?: unknown; c?: unknown } | null
    if (node === null || typeof node !== 'object' || node.t !== 'Image') return value
    const [[id, classes, pairs], ...rest] = node.c as [[string, string[], string[][]], ...unknown[]]
    return { t: 'Image', c: [[id, classes, [...pairs, [LEFT_ALONE, '1']]], ...rest] }
  })
}

/**
 * A page in pieces: its text, and the pictures (by the name the document has for them) that belong
 * between. A name stands in the `src` of a picture's tag, so the text around it is complete once
 * the picture is there as an address of its own (`pictureType`). Words of the document are never
 * taken for a tag, since Pandoc writes their "<" as `&lt;`.
 */
export function pageInPieces(html: string): ({ text: string } | { picture: string })[] {
  const pieces: ({ text: string } | { picture: string })[] = []
  let from = 0
  for (const tag of html.matchAll(/<img\b(?:[^>"]|"[^"]*")*>/g)) {
    const mark = /\s+data-external="1"/.exec(tag[0])
    const name = /\ssrc="([^"]*)"/.exec(tag[0])
    if (!mark || !name) continue
    const start = tag.index + name.index + name[0].length - name[1]!.length - 1
    const end = start + name[1]!.length
    const [cut, after] = [tag.index + mark.index, tag.index + mark.index + mark[0].length]
    if (cut < start) {
      pieces.push({ text: html.slice(from, cut) + html.slice(after, start) })
      pieces.push({ picture: name[1]! })
      from = end
    } else {
      pieces.push({ text: html.slice(from, start) }, { picture: name[1]! })
      pieces.push({ text: html.slice(end, cut) })
      from = after
    }
  }
  pieces.push({ text: html.slice(from) })
  return pieces
}

const TYPES: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
}

/** The type a browser is told of a picture, by its name's ending. */
export function pictureType(name: string): string {
  return TYPES[/\.[^.]*$/.exec(name)?.[0].toLowerCase() ?? ''] ?? 'application/octet-stream'
}
