import type { ZoteroStatus } from '@shared/zotero'
import { call } from '../../lib/api'

/**
 * How it stands with the marks from the writer's Zotero. The main process reads them; this only
 * switches, asks and shows.
 */
class ZoteroStore {
  status = $state.raw<ZoteroStatus | null>(null)
  /** Zotero is being asked because the writer wants it. */
  asking = $state(false)

  /** Subscribes to the main process, which says when Zotero is opened, closed, or something in it changed. */
  init(): void {
    window.api.on.zotero.changed((status) => (this.status = status))
  }

  async refresh(): Promise<void> {
    const status = await call(window.api.zotero.status({}))
    if (status) this.status = status
  }

  async setOn(on: boolean): Promise<void> {
    const status = await call(window.api.zotero.setOn({ on }))
    if (status) this.status = status
  }

  async look(): Promise<void> {
    if (this.asking) return
    this.asking = true
    try {
      const status = await call(window.api.zotero.look({}))
      if (status) this.status = status
    } finally {
      this.asking = false
    }
  }
}

export const zotero = new ZoteroStore()
