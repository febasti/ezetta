import CSL from 'citeproc'
import type { XmlNode } from 'citeproc'
import { describe, expect, it } from 'vitest'
import { indexMacros } from './styleMacros'

const STYLE = `<?xml version="1.0" encoding="utf-8"?>
<style xmlns="http://purl.org/net/xbiboy/csl" class="in-text" version="1.0">
  <info><title>Probe</title><id>probe</id><updated>2026-01-01T00:00:00+00:00</updated></info>
  <macro name="author"><names variable="author"><name/></names></macro>
  <macro name="year"><date variable="issued"><date-part name="year"/></date></macro>
  <macro name="author"><text value="zweimal"/></macro>
  <citation><layout><text macro="author"/><text macro="year" prefix=" "/></layout></citation>
</style>`

describe('indexMacros', () => {
  const style = (): InstanceType<typeof CSL.XmlJSON> => new CSL.XmlJSON(CSL.parseXml(STYLE))
  /** What the processor's own search finds: every macro, of which the one that is asked for. */
  const walked = (xml: InstanceType<typeof CSL.XmlJSON>, name: string): XmlNode[] =>
    xml.getNodesByName(xml.dataObj, 'macro').filter((macro) => macro.attrs['name'] === name)

  it('finds a macro by its name as the processor’s own search does, in the style’s order', () => {
    indexMacros()
    const xml = style()
    for (const name of ['author', 'year', 'nicht da']) {
      const found = xml.getNodesByName(xml.dataObj, 'macro', name)
      expect(found).toEqual(walked(xml, name))
      // The very elements of the style, which the processor changes as it reads them.
      found.forEach((macro, at) => expect(macro).toBe(walked(xml, name)[at]))
    }
    expect(xml.getNodesByName(xml.dataObj, 'macro', 'author')).toHaveLength(2)
    expect(xml.getNodesByName(xml.dataObj, 'macro', 'nicht da')).toEqual([])
  })

  it('leaves every other search to the processor', () => {
    indexMacros()
    const xml = style()
    expect(xml.getNodesByName(xml.dataObj, 'citation')).toHaveLength(1)
    expect(xml.getNodesByName(xml.dataObj, 'date-part', 'year')).toHaveLength(1)
    // A search below the style's top, and one that adds to a list.
    const layout = xml.getNodesByName(xml.dataObj, 'layout')[0]!
    expect(xml.getNodesByName(layout, 'macro', 'author')).toEqual([])
    const into: XmlNode[] = []
    expect(xml.getNodesByName(xml.dataObj, 'macro', 'year', into)).toBe(into)
    expect(into).toHaveLength(1)
  })

  it('sees a macro that came into the style after the first search', () => {
    indexMacros()
    const xml = style()
    expect(xml.getNodesByName(xml.dataObj, 'macro', 'neu')).toEqual([])
    const added: XmlNode = { name: 'macro', attrs: { name: 'neu' }, children: [] }
    xml.dataObj.children.push(added)
    expect(xml.getNodesByName(xml.dataObj, 'macro', 'neu')).toEqual([added])
  })
})
