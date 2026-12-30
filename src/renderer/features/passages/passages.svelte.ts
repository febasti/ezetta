import type { CollectionChoices, PassagesStatus } from '@shared/passages'
import { call } from '../../lib/api'

/**
 * How far the PDFs from Zotero were read through for the passages in them. The main process reads
 * them; this only switches, chooses and shows.
 */
class PassagesStore {
  status = $state.raw<PassagesStatus | null>(null)
  /** The collections that can be chosen. */
  collections = $state.raw<CollectionChoices>([])

  /** Whether the writer switched the search in the PDFs on. */
  readonly on = $derived(this.status !== null && this.status.state !== 'off')
  /** Whether there is an index to search, as far as it was made. */
  readonly ready = $derived(
    this.status !== null && this.status.state !== 'off' && this.status.state !== 'noModel',
  )

  init(): void {
    window.api.on.passages.changed((status) => (this.status = status))
    void call(window.api.passages.status({})).then((status) => this.take(status))
  }

  async refresh(): Promise<void> {
    const [status, collections] = await Promise.all([
      call(window.api.passages.status({})),
      call(window.api.passages.collections({})),
    ])
    if (status) this.status = status
    if (collections) this.collections = collections
  }

  async setOn(on: boolean): Promise<void> {
    this.take(await call(window.api.passages.setOn({ on })))
  }

  async setPaused(paused: boolean): Promise<void> {
    this.take(await call(window.api.passages.setPaused({ paused })))
  }

  /** Chooses a collection, with all below it, or gives it up. */
  async choose(key: string, chosen: boolean): Promise<void> {
    if (!this.status) return
    const others = this.status.collections.filter((one) => one !== key)
    this.take(
      await call(window.api.passages.choose({ collections: chosen ? [...others, key] : others })),
    )
  }

  private take(status: PassagesStatus | null | undefined): void {
    if (status) this.status = status
  }
}

export const passages = new PassagesStore()
