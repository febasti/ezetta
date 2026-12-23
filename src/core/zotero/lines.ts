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

/** A line of a page: its words, where it stands, and the pieces it is made of, from left to right. */
export interface PlacedLine {
  text: string
  y: number
  start: number
  end: number
  height: number
  pieces: readonly TextPiece[]
}

/**
 * The lines of a page from top to bottom. A PDF sets letters at places and knows no lines: pieces
 * at one height are a line, and pieces with hardly a gap between them one word. "38" is often set
 * as a 3 and an 8, which must not become page 8: such digits are one piece here.
 */
export function placedLines(pieces: readonly TextPiece[]): PlacedLine[] {
  const lines: { y: number; pieces: TextPiece[] }[] = []
  const drawn = pieces.filter((piece) => piece.text.trim() !== '')
  for (const piece of [...drawn].sort((a, b) => a.y - b.y)) {
    const line = lines.at(-1)
    if (line && piece.y - line.y <= Math.max(2, piece.height / 2)) line.pieces.push(piece)
    else lines.push({ y: piece.y, pieces: [piece] })
  }
  return lines.map((line) => {
    const words: TextPiece[] = []
    for (const piece of line.pieces.sort((a, b) => a.x - b.x)) {
      const last = words.at(-1)
      const end = last ? last.x + last.width : 0
      if (last && piece.x - end <= piece.height * SPACE)
        words[words.length - 1] = {
          ...last,
          text: last.text + piece.text,
          width: Math.max(end, piece.x + piece.width) - last.x,
          height: Math.max(last.height, piece.height),
        }
      else words.push({ ...piece })
    }
    return {
      text: words
        .map((word) => word.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
      y: line.y,
      start: words[0]!.x,
      end: Math.max(...words.map((word) => word.x + word.width)),
      height: Math.max(...words.map((word) => word.height)),
      pieces: words,
    }
  })
}

/** The words of a piece whose middle lies between two places of the line, with where they begin and end. */
function wordsWithin(
  piece: TextPiece,
  from: number,
  to: number,
): { text: string; x: number; end: number } | null {
  // A PDF does not say where each letter is: they are taken to be equally wide.
  const step = piece.width / piece.text.length
  const words = [...piece.text.matchAll(/\S+/g)].filter(({ 0: word, index }) => {
    const middle = piece.x + (index + word.length / 2) * step
    return middle >= from && middle <= to
  })
  const first = words[0]
  const last = words.at(-1)
  if (!first || !last) return null
  const end = last.index + last[0].length
  return {
    text: piece.text.slice(first.index, end),
    x: piece.x + first.index * step,
    end: piece.x + end * step,
  }
}

/**
 * The words under a part of a page, line by line, in the order the PDF has them: of a page with two
 * columns that is one column after the other, where the lines from top to bottom would mix them.
 * What is only cut by the edge of the part belongs to it when its middle does.
 */
export function wordsUnder(
  pieces: readonly TextPiece[],
  part: { x: number; y: number; width: number; height: number },
): string {
  let text = ''
  let last: { y: number; end: number; height: number } | null = null
  for (const piece of pieces) {
    if (piece.text.trim() === '') continue
    // `y` is where the letters stand; their middle is a little above it.
    const middle = piece.y - piece.height * 0.3
    if (middle < part.y || middle > part.y + part.height) continue
    const found = wordsWithin(piece, part.x, part.x + part.width)
    if (!found) continue
    if (last) {
      const height = Math.max(last.height, piece.height)
      const sameLine = Math.abs(piece.y - last.y) <= Math.max(2, height / 2)
      if (!sameLine || found.x < last.end - height) text += '\n'
      else if (found.x - last.end > height * SPACE) text += ' '
    }
    text += found.text
    last = { y: piece.y, end: found.end, height: piece.height }
  }
  return isReadable(text) ? text : ''
}

/** Fewer words than this are the letters of a drawing, or a stray line. */
const FEWEST = 3

/** Whether this is a text at all: some PDFs have signs in place of letters, and a chart has numbers. */
function isReadable(text: string): boolean {
  const signs = text.replace(/\s/g, '')
  const broken = signs.match(/[\p{Co}\p{Cc}\p{Cn}\ufffd]/gu)?.length ?? 0
  return (
    (text.match(/\p{L}{2,}/gu)?.length ?? 0) >= FEWEST && broken <= Math.floor(signs.length * 0.05)
  )
}
