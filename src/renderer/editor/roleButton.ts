import { icon } from './icons'

/**
 * The button that says where a figure or a table stands on the page and opens the menu of the
 * roles: the role's own name ("Standard" without one) and a small chevron, among the tools of what
 * it belongs to. `small` is for a bar of small tools.
 */
export function roleButton(className: string, small = false): HTMLButtonElement {
  const node = document.createElement('button')
  node.type = 'button'
  node.className =
    `k-button k-button-plain ${small ? 'k-button-sm ' : ''}cm-role-button ${className}`.trim()
  node.setAttribute('aria-haspopup', 'menu')
  const name = document.createElement('span')
  name.className = 'cm-role-button-name'
  node.append(name, icon('chevron-down', 12))
  return node
}

/** Writes the role's name on the button: `title` is what the tool is called. */
export function showRole(button: HTMLElement, title: string, name: string): void {
  const text = button.querySelector('.cm-role-button-name')
  if (text && text.textContent !== name) text.textContent = name
  button.title = title
  button.setAttribute('aria-label', `${title}: ${name}`)
}
