/**
 * Keeps the window on the app's page. In Electron the main process is asked before a page goes
 * elsewhere (`src/main/security/guards.ts`); Haiku's web view asks nobody, so the page itself stops
 * what would lead away from it: a file or a link dropped on the window, and a link that is
 * clicked. A link goes to the system's browser, by way of the main process, which lets only
 * https and mailto through.
 */
export function stayOnPage(openExternal: (url: string) => void): void {
  // Behind the app's own places for a drop, which take what is theirs (`preventDefault`).
  const refuse = (event: DragEvent): void => {
    if (event.defaultPrevented) return
    // Text that is moved within a field, or into it, leads nowhere.
    const files = event.dataTransfer?.types.includes('Files') ?? false
    if (!files && event.target instanceof Element && isField(event.target)) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'
  }
  window.addEventListener('dragover', refuse)
  window.addEventListener('drop', refuse)

  const follow = (event: MouseEvent): void => {
    const link = event.target instanceof Element ? event.target.closest('a[href]') : null
    // A link inside a drawing (SVG) has its address in another form, so the attribute is read.
    const href = link?.getAttribute('href')
    if (event.defaultPrevented || !href || href.startsWith('#')) return
    event.preventDefault()
    openExternal(new URL(href, document.baseURI).href)
  }
  window.addEventListener('click', follow)
  window.addEventListener('auxclick', follow)

  window.open = (url) => {
    if (url) openExternal(new URL(String(url), document.baseURI).href)
    return null
  }
}

const isField = (element: Element): boolean =>
  element.closest('input, textarea') !== null ||
  (element instanceof HTMLElement && element.isContentEditable)
