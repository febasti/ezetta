import CSL from 'citeproc'
import type { XmlNode } from 'citeproc'

/**
 * The processor looks a macro up by walking the whole style, once for every place that calls one.
 * A large style (APA, Chicago) calls macros some thousand times while it is read, and most of
 * the time before the first citation went into that search. Here the macros of a style are found
 * once and kept by name; every other search is the processor's own.
 */

interface Known {
  /** How many elements the style had when its macros were listed: one more, and they are listed again. */
  size: number
  byName: Map<string, XmlNode[]>
}

let indexed = false

/** Makes the processor find a style's macros by name. Once for the program. */
export function indexMacros(): void {
  if (indexed) return
  indexed = true
  const walk = CSL.XmlJSON.prototype.getNodesByName
  const styles = new WeakMap<XmlNode, Known>()
  CSL.XmlJSON.prototype.getNodesByName = function (node, name, value, into) {
    // Only the search the index answers: a macro by its name, in the whole style.
    if (name !== 'macro' || !value || into || !node || node !== this.dataObj || !node.children)
      return walk.call(this, node, name, value, into)
    let known = styles.get(node)
    if (!known || known.size !== node.children.length) {
      const byName = new Map<string, XmlNode[]>()
      for (const macro of walk.call(this, node, 'macro')) {
        const called = macro.attrs['name']
        if (called === undefined) continue
        const same = byName.get(called)
        if (same) same.push(macro)
        else byName.set(called, [macro])
      }
      known = { size: node.children.length, byName }
      styles.set(node, known)
    }
    return [...(known.byName.get(value) ?? [])]
  }
}
