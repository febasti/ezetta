import { describe, expect, it } from 'vitest'
import { mainTokens } from './mainTokens'

const seen = (text: string): [string, string][] =>
  mainTokens(text).map((t) => [text.slice(t.from, t.to), t.className.replace('cm-code-', '')])

describe('the colours of a main file', () => {
  it('tell a rule, a call, the name of an argument, a text and a number apart', () => {
    expect(
      seen(
        '#import "@preview/a:1.0.0": tpl\n#show: tpl.with(\n  title: meta.title,\n  size: 11pt,\n)\n#body\n',
      ),
    ).toEqual([
      ['#import', 'keyword'],
      ['"@preview/a:1.0.0"', 'string'],
      ['#show', 'keyword'],
      ['title', 'type'],
      ['size', 'type'],
      ['11pt', 'number'],
      ['#body', 'name'],
    ])
  })

  it('read a comment to the end of its line, and none in an address or in a text', () => {
    expect(seen('// title: "x"\na /* b\nc */ d\n')).toEqual([
      ['// title: "x"', 'comment'],
      ['/* b\nc */', 'comment'],
    ])
    expect(seen('url: "https://x.org" // y')).toEqual([
      ['url', 'type'],
      ['"https://x.org"', 'string'],
      ['// y', 'comment'],
    ])
    expect(seen('see https://x.org/a')).toEqual([])
  })

  it('colour a text that is not closed yet to the end of its line', () => {
    expect(seen('title: "offen\nauthor: 1')).toEqual([
      ['title', 'type'],
      ['"offen', 'string'],
      ['author', 'type'],
      ['1', 'number'],
    ])
  })
})
