import { flushSettings, loadSettings } from './lib/settings'

/** What an earlier version kept in the browser's own storage, to carry it over once. */
function oldStorage(): Storage | null {
  try {
    return localStorage
  } catch {
    return null
  }
}

// The settings first, the app after them: each part of it reads its own settings as it is loaded
// (the language, the theme, the writing face), so that nothing is drawn in a look it then leaves.
void loadSettings(window.api.app, oldStorage()).then(() => import('./app'))

// A change of the last moment is sent before the page goes (a reload; the window closing asks for
// it too, with the unsaved text).
window.addEventListener('pagehide', () => void flushSettings())
