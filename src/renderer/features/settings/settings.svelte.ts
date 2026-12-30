import { ON_HAIKU } from '@shared/system'
import { call } from '../../lib/api'
import type { IconName } from '../../ui/Icon.svelte'

/** The pages of the app's own settings, and those of the open project's. */
export type AppPage = 'general' | 'appearance' | 'toolbar' | 'shortcuts' | 'pdfs' | 'about'
export type ProjectPage = 'bibliography' | 'versions' | 'text'
export type SettingsPage = AppPage | ProjectPage

export const APP_PAGES: readonly { id: AppPage; icon: IconName }[] = [
  { id: 'general', icon: 'settings' },
  { id: 'appearance', icon: 'typography' },
  { id: 'toolbar', icon: 'toolbar' },
  { id: 'shortcuts', icon: 'keyboard' },
  // The models need a window of Electron's to run in.
  ...(ON_HAIKU ? [] : [{ id: 'pdfs' as const, icon: 'search' as const }]),
  { id: 'about', icon: 'info' },
]

export const PROJECT_PAGES: readonly { id: ProjectPage; icon: IconName }[] = [
  { id: 'bibliography', icon: 'book' },
  { id: 'versions', icon: 'history' },
  { id: 'text', icon: 'language' },
]

/**
 * The settings window's state. It holds only whether the window is open and on which
 * page; the values live where they always did (the theme in `appearance`, the language
 * in `i18n`, the editor's own switches in `ui`, the language of the text in the project).
 */
class SettingsStore {
  open = $state(false)
  page = $state<SettingsPage>('general')
  /** Whether the next start opens the last project; kept by the main process, which needs it first. */
  reopenLast = $state(false)

  show(page?: SettingsPage): void {
    if (page) this.page = page
    this.open = true
    void this.loadLaunchBehavior()
  }

  private async loadLaunchBehavior(): Promise<void> {
    const result = await call(window.api.app.launchBehavior({}))
    if (result) this.reopenLast = result.reopenLast
  }

  async setReopenLast(reopenLast: boolean): Promise<void> {
    this.reopenLast = reopenLast
    await call(window.api.app.setLaunchBehavior({ reopenLast }))
  }

  close(): void {
    this.open = false
  }
}

export const settings = new SettingsStore()
