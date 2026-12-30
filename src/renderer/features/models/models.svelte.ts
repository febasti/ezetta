import type { ModelId } from '@core/models/catalog'
import type { ModelsStatus, ModelStatus } from '@shared/models'
import { i18n } from '../../i18n/i18n.svelte'
import { call } from '../../lib/api'
import { confirmDialog, notify } from '../../lib/ui.svelte'
import { questions } from '../questions/questions.svelte'

/** It stopped, and goes on when the writer says so. */
const STOPPED: readonly ModelStatus['state'][] = ['paused', 'offline', 'noRoom', 'wrong', 'failed']
export const isStopped = ({ state }: ModelStatus): boolean => STOPPED.includes(state)

/**
 * The language models for the search in the PDFs, and what they need: how far they are loaded,
 * whether the program for the answers was found, what the computer has. The main process loads
 * them; this only asks and shows.
 */
class ModelsStore {
  status = $state.raw<ModelsStatus | null>(null)
  /** Whether there is a graphics card that can count for the models; null while that is not known. */
  graphics = $state<boolean | null>(null)

  /** The one that is being loaded, or would go on: what the status bar tells of. */
  readonly under = $derived.by((): ModelStatus | null => {
    if (!this.status) return null
    const { passages, questions: answers } = this.status
    return (
      [passages, answers].find(
        (one) => ['loading', 'checking'].includes(one.state) || isStopped(one),
      ) ?? null
    )
  })

  init(): void {
    window.api.on.models.changed((status) => this.take(status))
    // Whoever comes back to the window may have installed the program meanwhile.
    window.addEventListener('focus', () => void this.refresh())
    void this.refresh()
  }

  async refresh(): Promise<void> {
    this.take(await call(window.api.models.status({})))
  }

  async load(answers: boolean): Promise<void> {
    this.take(await call(window.api.models.load({ answers })))
  }

  async setPaused(paused: boolean): Promise<void> {
    this.take(await call(window.api.models.setPaused({ paused })))
  }

  async remove(model: ModelId): Promise<void> {
    this.take(await call(window.api.models.remove({ model })))
  }

  async clear(): Promise<void> {
    const sure = await confirmDialog({
      title: i18n.t('pdfs.delete.title'),
      message: i18n.t('pdfs.delete.message'),
      confirmLabel: i18n.t('pdfs.delete.confirm'),
      danger: true,
    })
    if (sure) this.take(await call(window.api.models.clear({})))
  }

  async pickProgram(): Promise<void> {
    const answer = await call(
      window.api.models.pickProgram({ title: i18n.t('pdfs.program.pick.title') }),
    )
    if (!answer) return
    this.take(answer.status)
    if (answer.picked === 'other') notify('error', i18n.t('pdfs.program.other'))
  }

  /** Asked in the page, as the models are run in one too: what one can use, the other can. */
  async findGraphics(): Promise<void> {
    if (this.graphics !== null) return
    interface Adapter {
      features: ReadonlySet<string>
      info?: { isFallbackAdapter?: boolean }
    }
    const { gpu } = navigator as unknown as { gpu?: { requestAdapter(): Promise<Adapter | null> } }
    const adapter = (await gpu?.requestAdapter().catch(() => null)) ?? null
    this.graphics =
      adapter !== null && adapter.features.has('shader-f16') && !adapter.info?.isFallbackAdapter
  }

  private take(status: ModelsStatus | null | undefined): void {
    if (!status) return
    const answers = (one: ModelsStatus | null): boolean =>
      one !== null && one.program && one.questions.state === 'there'
    const turned = answers(status) !== answers(this.status)
    this.status = status
    if (turned) void questions.refresh()
  }
}

export const models = new ModelsStore()
