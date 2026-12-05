import { PLACE_MARK } from '../bib/shortForm'
import type { Piece } from './words'
import { typstPieces } from './words'

/**
 * A passage: a citation of a work that has a short form it is cited by ("Hdt.", "Arist. EN",
 * "KrV"). It prints as the short form and the place, "Hdt. 1,5", the same in every citation
 * style: no style can write it, since CSL has no short form of an author's name. So the app
 * writes it, and the style only decides where it stands and what is around it.
 *
 * Whether a citation is a passage is the literature file's to say, not the sheet's: `@hdt[1,5]`
 * is an ordinary citation there. The short form itself is read in `core/bib/shortForm.ts`.
 */

/**
 * The passage as it prints: the place where the short form's mark is, or after the short form.
 * `place` is what the citation's bracket holds, in Typst's markup; null without a bracket.
 * Empty for a short form that is only the mark and has no place to stand for it.
 */
export function passagePieces(shortForm: string, place: string | null): Piece[] {
  const where = typstPieces((place ?? '').trim())
  const mark = shortForm.indexOf(PLACE_MARK)
  if (mark >= 0 && where.length === 0) {
    // Without a place, what parted it from the words around the mark goes with it: "StadtAF, C1
    // 12, *" is "StadtAF, C1 12", and "Bibel, * (LUT)" is "Bibel (LUT)".
    const before = shortForm.slice(0, mark).replace(/[\s,;:]+$/, '')
    const after = shortForm.slice(mark + PLACE_MARK.length).replace(/^[\s,;:]+/, '')
    const text = before !== '' && after !== '' ? `${before} ${after}` : before + after
    return text === '' ? [] : [{ t: text }]
  }
  const pieces: Piece[] =
    mark < 0
      ? [{ t: where.length > 0 ? `${shortForm} ` : shortForm }, ...where]
      : [
          { t: shortForm.slice(0, mark) },
          ...where,
          { t: shortForm.slice(mark + PLACE_MARK.length) },
        ]
  // Pieces of one look are one piece.
  const out: Piece[] = []
  for (const piece of pieces) {
    const last = out.at(-1)
    if (piece.t === '') continue
    if (last && sameLook(last, piece)) last.t += piece.t
    else out.push({ ...piece })
  }
  return out
}

const lookOf = ({ t: _, ...look }: Piece): string => JSON.stringify(look)
const sameLook = (a: Piece, b: Piece): boolean => lookOf(a) === lookOf(b)

/** The passage as text alone. */
export const passageText = (shortForm: string, place: string | null): string =>
  passagePieces(shortForm, place)
    .map((piece) => piece.t)
    .join('')

/**
 * The form of a citation that holds passages. A citation of passages alone has three: the normal
 * one, as words of the sentence (`prose`, which the forms that name an author or a year are read
 * as), and not printed. Passages among other works are always in the normal form.
 * `inText` says that it stands in the sentence itself: no brackets, and no footnote of the style's.
 */
export function passageForm(
  form: string | null,
  passages: readonly boolean[],
): { form: string | null; inText: boolean } {
  if (!passages.some(Boolean) || form === 'none') return { form, inText: false }
  const worded = form === 'prose' || form === 'author' || form === 'year' || form === 'full'
  return passages.every(Boolean) && worded
    ? { form: 'prose', inText: true }
    : { form: null, inText: false }
}
