import type { ZoteroAnswer, ZoteroApi } from '../ports'

/**
 * A Zotero library in memory that answers as Zotero's local interface does: with versions, a name
 * for its database, and, asked for items by their keys, also with what lies under them.
 */
export interface FakeZotero extends ZoteroApi {
  /** Adds an item, or changes the one with this key. */
  put(key: string, data: Record<string, unknown>): void
  delete(key: string): void
  /** What it says of itself; `closed` and `denied` are how a Zotero is that does not answer. */
  mode: 'open' | 'closed' | 'denied'
  server: string | null
  files: Map<string, string>
  /** Every path it was asked for. */
  asked: string[]
}

export function fakeZotero(server: string | null = 'TestServer01'): FakeZotero {
  const items = new Map<string, Record<string, unknown>>()
  let version = 1
  const parentOf = (key: string): string | undefined => {
    const parent = items.get(key)?.['parentItem']
    return typeof parent === 'string' ? parent : undefined
  }
  const isUnder = (key: string, keys: ReadonlySet<string>): boolean => {
    for (let at: string | undefined = key; at !== undefined; at = parentOf(at))
      if (keys.has(at)) return true
    return false
  }
  const answer = (body: unknown): ZoteroAnswer => ({
    kind: 'ok',
    server: fake.server,
    version,
    body,
  })

  const fake: FakeZotero = {
    mode: 'open',
    server,
    files: new Map(),
    asked: [],
    put(key, data) {
      version += 1
      items.set(key, { ...items.get(key), ...data, key, version })
    },
    delete(key) {
      version += 1
      items.delete(key)
    },
    async get(path) {
      fake.asked.push(path)
      if (fake.mode !== 'open') return { kind: fake.mode }
      const [pathname = '', query = ''] = path.split('?')
      const asks = new Map(
        query.split('&').map((part) => part.split('=') as [name: string, value: string]),
      )
      if (pathname !== '/items' && pathname !== '/items/top') return { kind: 'failed', status: 404 }
      const type = asks.get('itemType') ?? null
      const keys = asks.get('itemKey')
      const wanted = keys === undefined ? null : new Set(keys.split(','))
      const found = [...items].filter(
        ([key, data]) =>
          (type === null || data['itemType'] === type) &&
          (pathname !== '/items/top' || parentOf(key) === undefined) &&
          (wanted === null || isUnder(key, wanted)),
      )
      const format = asks.get('format')
      if (format === 'keys') return answer(null)
      if (format === 'versions')
        return answer(Object.fromEntries(found.map(([key, data]) => [key, data['version']])))
      return answer(found.map(([key, data]) => ({ key, version: data['version'], data })))
    },
    locate: (file) => Promise.resolve(fake.files.get(file) ?? null),
  }
  return fake
}

/** A highlight as Zotero has it, on a page of a PDF counted from 0. */
export const fakeMark = (
  file: string,
  page: number,
  more: Record<string, unknown> = {},
): Record<string, unknown> => ({
  itemType: 'annotation',
  parentItem: file,
  annotationType: 'highlight',
  annotationText: 'Ein Satz.',
  annotationComment: '',
  annotationColor: '#ffd400',
  annotationPageLabel: String(page + 1),
  annotationSortIndex: `${String(page).padStart(5, '0')}|000100|00100`,
  annotationPosition: JSON.stringify({ pageIndex: page, rects: [[50, 600, 300, 612]] }),
  ...more,
})
