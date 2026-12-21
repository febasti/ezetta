import { SvelteMap } from 'svelte/reactivity'
import { call } from '../../lib/api'

/** So many are held in the window; the main process keeps them all. */
const MOST = 150

/**
 * The pictures the writer marked in Zotero, each asked for when its row comes into sight. They go
 * by the name of what they show now, so that one that was moved in Zotero is asked for anew.
 */
class PicturesStore {
  private readonly urls = new SvelteMap<string, string | null>()
  private readonly asked = new Set<string>()

  /** Its address; null when it cannot be made now, undefined while it is not known. */
  urlOf = (id: string): string | null | undefined => this.urls.get(id)

  async ask(key: string, id: string): Promise<void> {
    if (this.urls.has(id) || this.asked.has(id)) return
    this.asked.add(id)
    const answer = await call(window.api.zotero.picture({ key }))
    this.asked.delete(id)
    this.urls.set(id, answer?.url ?? null)
    for (const old of this.urls.keys()) {
      if (this.urls.size <= MOST) break
      this.urls.delete(old)
    }
  }

  /** Zotero is back, or its files are: what could not be made is asked for again. */
  again(): void {
    for (const [id, url] of this.urls) if (url === null) this.urls.delete(id)
  }
}

export const pictures = new PicturesStore()
