/**
 * What was found for a question, as it is put before the model: in portions of a few passages, since
 * it overlooks a sentence among many.
 */

/** The passages by work, the nearest work first, and in each as the book has them. */
export function inReadingOrder<
  T extends { work: string; file: string; passage: number; score: number },
>(places: readonly T[]): T[] {
  const works = new Map<string, T[]>()
  for (const place of [...places].sort((a, b) => b.score - a.score)) {
    const own = works.get(place.work)
    if (own) own.push(place)
    else works.set(place.work, [place])
  }
  return [...works.values()].flatMap((own) =>
    own.sort((a, b) => (a.file === b.file ? a.passage - b.passage : a.file < b.file ? -1 : 1)),
  )
}

/** Portions of nearly the same size, none of them empty. */
export function portionsOf<T>(all: readonly T[], count: number): T[][] {
  const edge = (i: number): number => Math.ceil((all.length * i) / count)
  return Array.from({ length: count }, (_, i) => all.slice(edge(i), edge(i + 1))).filter(
    (one) => one.length > 0,
  )
}
