/**
 * A figure, a table and a listing are numbered, print their caption and can be referred to only if
 * the caption has words. One without words is the picture, the table or the code alone: the export
 * prints no caption for it and does not count it, so the numbers of the others have no gap.
 */

/** True if what stands between the brackets of a caption is more than spaces. */
export const hasWords = (source: string | null | undefined): boolean => (source ?? '').trim() !== ''
