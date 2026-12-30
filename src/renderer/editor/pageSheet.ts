import { el } from './dom'

/** A mark on a page: its lines, or its picture, as shares of the page from its top left. */
export interface PageMark {
  key: string
  color: string
  picture: boolean
  boxes: readonly { x: number; y: number; width: number; height: number }[]
}

/** A page of a PDF as it is printed. */
export interface ShownPage {
  url: string
  width: number
  height: number
  /** Which page of the PDF it is, counted from 0, and how many there are. */
  index: number
  total: number
  /** Every mark on it, those that are meant and the others. */
  marks: readonly PageMark[]
}

/**
 * The picture of a page with the marks where Zotero has them. `lookOf` says how one is drawn: ` own`
 * for one that is meant, ` absent` for one that is only underlined, or as marks are.
 */
export function pageSheet(
  shown: ShownPage,
  name: string,
  lookOf: (mark: PageMark) => '' | ' own' | ' absent',
): HTMLElement {
  const sheet = el('div', 'cm-page-sheet')
  sheet.style.aspectRatio = `${shown.width} / ${shown.height}`
  const image = sheet.appendChild(el('img', ''))
  image.src = shown.url
  image.alt = name
  for (const mark of shown.marks)
    for (const { x, y, width, height } of mark.boxes) {
      const look = `${mark.picture ? ' area' : ''}${lookOf(mark)}`
      const box = sheet.appendChild(el('div', `cm-page-mark${look}`))
      box.style.setProperty('--flag', mark.color)
      box.style.left = `${x * 100}%`
      box.style.top = `${y * 100}%`
      box.style.width = `${width * 100}%`
      box.style.height = `${height * 100}%`
    }
  return sheet
}
