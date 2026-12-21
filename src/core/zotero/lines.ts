/** A piece of text on a page as a PDF has it: where it begins, and how wide and high it is. The top of the page is 0. */
export interface TextPiece {
  text: string
  x: number
  y: number
  width: number
  height: number
}

/** A gap of this much of the letters' height is a space; less is only how the letters were set. */
const SPACE = 0.2

/**
 * The lines of a page from top to bottom. A PDF sets letters at places and knows no lines: pieces
 * at one height are a line, and pieces with hardly a gap between them one word. "38" is often set
 * as a 3 and an 8, which must not become page 8.
 */
export function linesOf(pieces: readonly TextPiece[]): string[] {
  const lines: { y: number; pieces: TextPiece[] }[] = []
  const drawn = pieces.filter((piece) => piece.text.trim() !== '')
  for (const piece of [...drawn].sort((a, b) => a.y - b.y)) {
    const line = lines.at(-1)
    if (line && piece.y - line.y <= Math.max(2, piece.height / 2)) line.pieces.push(piece)
    else lines.push({ y: piece.y, pieces: [piece] })
  }
  return lines.map((line) => {
    let text = ''
    let end = -Infinity
    for (const piece of line.pieces.sort((a, b) => a.x - b.x)) {
      if (text !== '' && piece.x - end > piece.height * SPACE) text += ' '
      text += piece.text
      end = Math.max(end, piece.x + piece.width)
    }
    return text.replace(/\s+/g, ' ').trim()
  })
}
