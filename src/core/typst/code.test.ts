import { describe, expect, it } from 'vitest'
import {
  CODE_LANGUAGES,
  addCaption,
  codeAt,
  codeLanguage,
  codeShape,
  findCodeBlocks,
  indentCode,
  insertCodeBlock,
  leaveCodeBlock,
  removeCaption,
  setCaption,
  setLanguage,
  toggleInlineCode,
} from './code'
import type { EditResult } from './edit'
import { gapAt, joinForward, newParagraph, typeOnGap } from './paragraphs'
import { parseTypst } from './parser'
import { numberTargets, scanCrossRefs, scanTargets } from './targets'

/** Runs a command on a text with the selection marked by `|` (one for a caret, two for a range). */
function run(
  marked: string,
  command: (input: {
    doc: string
    tree: ReturnType<typeof parseTypst>
    from: number
    to: number
  }) => EditResult | null,
): string | null {
  const from = marked.indexOf('|')
  const rest = marked.slice(0, from) + marked.slice(from + 1)
  const second = rest.indexOf('|')
  const doc = second < 0 ? rest : rest.slice(0, second) + rest.slice(second + 1)
  const to = second < 0 ? from : second
  const result = command({ doc, tree: parseTypst(doc), from, to })
  if (!result) return null
  let out = doc
  for (const change of [...result.changes].sort((a, b) => b.from - a.from))
    out = out.slice(0, change.from) + change.insert + out.slice(change.to)
  const [a, b] = [Math.min(result.anchor, result.head), Math.max(result.anchor, result.head)]
  return a === b
    ? `${out.slice(0, a)}|${out.slice(a)}`
    : `${out.slice(0, a)}|${out.slice(a, b)}|${out.slice(b)}`
}

const blocks = (doc: string) =>
  findCodeBlocks(parseTypst(doc), doc).map((b) => [b.lang, doc.slice(b.contentFrom, b.contentTo)])

describe('code blocks', () => {
  it('reads the fences and the language of a block', () => {
    expect(codeShape('```\na\n```')).toEqual({ fence: 3, lang: '', open: 4, close: 5 })
    expect(codeShape('```python\na\nb\n```')).toMatchObject({ lang: 'python', open: 10, close: 13 })
    expect(codeShape('````\n```\n````')).toMatchObject({ fence: 4 })
    // No line of code yet: the code starts and ends behind the opening line.
    expect(codeShape('```\n```')).toEqual({ fence: 3, lang: '', open: 4, close: 4 })
    // Not on lines of their own: code in the text.
    expect(codeShape('`a`')).toBeNull()
    expect(codeShape('``` a ```')).toBeNull()
    expect(codeShape('```\na```')).toBeNull()
  })

  it('finds the blocks of a text, also with empty lines in them', () => {
    expect(blocks('Text.\n\n```py\na = 1\n\nb = 2\n```\n\nMehr `x` hier.')).toEqual([
      ['py', 'a = 1\n\nb = 2'],
    ])
    // A fence behind words is not a block.
    expect(blocks('Text ```\na\n```')).toEqual([])
    expect(blocks('```\na\n``` und mehr')).toEqual([])
  })

  it('tells code in the text from a block', () => {
    const at = (marked: string) => {
      const from = marked.indexOf('|')
      const doc = marked.replace('|', '')
      return codeAt({ doc, tree: parseTypst(doc), from, to: from })
    }
    expect(at('Ein `Wo|rt` hier')).toBe('inline')
    expect(at('Ein `Wort`| hier')).toBe('inline')
    expect(at('```\nco|de\n```')).toBe('block')
    expect(at('Ein Wo|rt')).toBeNull()
  })

  it('inserts an empty block with the caret in it', () => {
    expect(run('|', insertCodeBlock)).toBe('```\n|\n```')
    expect(run('Ein Absatz|.\n\nMehr.', insertCodeBlock)).toBe(
      'Ein Absatz.\n\n```\n|\n```\n\nMehr.',
    )
    expect(run('Eins.\n\n|\nZwei.', insertCodeBlock)).toBe('Eins.\n\n```\n|\n```\n\nZwei.')
  })

  it('makes the selected lines the code of a block', () => {
    expect(run('Eins.\n\n|a = 1\nb = 2|\n\nZwei.', insertCodeBlock)).toBe(
      'Eins.\n\n```\n|a = 1\nb = 2|\n```\n\nZwei.',
    )
    // Whole lines, set apart from the text that touches them.
    expect(run('Eins.\na |= 1\nb =| 2\nZwei.', insertCodeBlock)).toBe(
      'Eins.\n\n```\n|a = 1\nb = 2|\n```\n\nZwei.',
    )
    // Backticks in the code get a longer fence.
    expect(run('|a ``` b|', insertCodeBlock)).toBe('````\n|a ``` b|\n````')
  })

  it('does nothing in code, math and comments', () => {
    expect(run('```\na|\n```', insertCodeBlock)).toBe('```\na|\n```')
    expect(run('$ a| $', insertCodeBlock)).toBe('$ a| $')
  })

  it('leaves a block with Enter on its empty last line', () => {
    expect(run('```\na\n|\n```', leaveCodeBlock)).toBe('```\na\n```\n\n|')
    expect(run('```\na\n|\n```\n\nText.', leaveCodeBlock)).toBe('```\na\n```\n\n|\n\nText.')
    expect(run('```\na\n|\n```\nText.', leaveCodeBlock)).toBe('```\na\n```\n\n|\n\nText.')
    // Not in the code, not on an empty line in its middle, and not in a block with nothing in it.
    expect(run('```\na|\n```', leaveCodeBlock)).toBeNull()
    expect(run('```\na\n|\nb\n```', leaveCodeBlock)).toBeNull()
    expect(run('```\n|\n```', leaveCodeBlock)).toBeNull()
  })

  it('indents with Tab and Shift+Tab', () => {
    expect(run('```\na|\n```', (i) => indentCode(i, 1))).toBe('```\na  |\n```')
    expect(run('```\n|a\nb|\n```', (i) => indentCode(i, 1))).toBe('```\n|  a\n  b|\n```')
    expect(run('```\n  a|\n```', (i) => indentCode(i, -1))).toBe('```\na|\n```')
    expect(run('```\n  |a\n b|\n```', (i) => indentCode(i, -1))).toBe('```\n|a\nb|\n```')
    expect(run('Text|', (i) => indentCode(i, 1))).toBeNull()
  })

  it('keeps the paragraph keys out of a block', () => {
    // Enter is a line break of the code, and an empty line in it is no gap between paragraphs.
    expect(run('```\na|\n```', newParagraph)).toBeNull()
    const doc = '```\na\n\nb\n```'
    expect(gapAt({ doc, tree: parseTypst(doc) }, 6)).toBeNull()
  })

  it('reads a block as a block: text after it is a paragraph of its own', () => {
    // Typing on the line behind a block starts no second empty line.
    expect(run('```\na\n```\n|', (i) => typeOnGap(i, 'x'))).toBeNull()
    // Delete at the end of a paragraph does not pull a block into it.
    expect(run('Text.|\n\n```\na\n```', joinForward)).toBeNull()
  })
})

describe('code in the text', () => {
  const toggle = (marked: string) => run(marked, toggleInlineCode)

  it('sets the selection or the word at the caret between backticks', () => {
    expect(toggle('Ein |Wort| hier')).toBe('Ein `|Wort|` hier')
    expect(toggle('Ein Wo|rt hier')).toBe('Ein `Wo|rt` hier')
    expect(toggle('Ein | hier')).toBe('Ein `|` hier')
  })

  it('takes the backticks off again', () => {
    expect(toggle('Ein `Wo|rt` hier')).toBe('Ein Wo|rt hier')
    expect(toggle('Ein `|Wort|` hier')).toBe('Ein |Wort| hier')
    expect(toggle('Ein `|` hier')).toBe('Ein | hier')
  })

  it('escapes the words when the backticks go, so they print as the code did', () => {
    expect(toggle('Die Formel `x_1 * y|` hier.')).toBe('Die Formel x\\_1 \\* y| hier.')
    expect(toggle('Mit `#pagebreak()|` beginnt')).toBe('Mit \\#pagebreak()| beginnt')
    expect(toggle('Ein `|x_1 @a|` hier')).toBe('Ein |x\\_1 \\@a| hier')
    expect(toggle('`a\\b|`')).toBe('a\\\\b|')
    // The caret stays before the character it was before.
    expect(toggle('`a|*b`')).toBe('a|\\*b')
    // At the start of a line a list item or a heading is escaped too, elsewhere not.
    expect(toggle('`- Punkt|`')).toBe('\\- Punkt|')
    expect(toggle('Ein `- Punkt|`')).toBe('Ein - Punkt|')
  })

  it('escapes a slash or a colon that would make a comment or a highlight with the text around', () => {
    expect(toggle('a/`/b|`')).toBe('a/\\/b|')
    expect(toggle('`a/|`/ b')).toBe('a\\/|/ b')
    expect(toggle('`a/|`*b*')).toBe('a\\/|*b*')
    expect(toggle('x:`:y|`')).toBe('x:\\:y|')
    expect(toggle('`y:|`:x')).toBe('y\\:|:x')
  })

  it('leaves alone what cannot be code in the text', () => {
    expect(toggle('Ein |Wo`rt| hier')).toBe('Ein |Wo`rt| hier')
    expect(toggle('|Eins\nZwei|')).toBe('|Eins\nZwei|')
    expect(toggle('```\nco|de\n```')).toBe('```\nco|de\n```')
    expect(toggle('$ a|b $')).toBe('$ a|b $')
  })

  it('reads two backticks as empty code', () => {
    const doc = 'Ein `` hier'
    expect(codeAt({ doc, tree: parseTypst(doc), from: 5, to: 5 })).toBe('inline')
  })
})

describe('listings', () => {
  const LISTING = '#figure(caption: [Der _Mittelwert_])[\n```python\na = 1\n```\n] <lst-mean>'
  const only = (doc: string) => findCodeBlocks(parseTypst(doc), doc)[0]!
  const apply = (doc: string, changes: { from: number; to: number; insert: string }[]) =>
    [...changes]
      .sort((a, b) => b.from - a.from)
      .reduce((text, c) => text.slice(0, c.from) + c.insert + text.slice(c.to), doc)

  it('reads a figure around a code block as a listing', () => {
    const doc = `Text.\n\n${LISTING}\n\nMehr.`
    const block = only(doc)
    expect(doc.slice(block.contentFrom, block.contentTo)).toBe('a = 1')
    expect(doc.slice(block.outerFrom, block.outerTo)).toBe(LISTING)
    expect(block.listing).toMatchObject({ label: 'lst-mean', caption: { text: 'Der Mittelwert' } })
    expect(doc.slice(block.listing!.caption.from, block.listing!.caption.to)).toBe(
      'Der _Mittelwert_',
    )
    // The comment that says where the listing stands is the listing's too.
    const placed = `${LISTING} /* #layout: own-page */`
    expect(only(`${placed}\n\nMehr.`).outerTo).toBe(placed.length)
    expect(only(placed).listing!.layout).toEqual({ role: 'own-page', focus: [50, 50] })
    expect(block.listing!.layout).toBeNull()
    // Without a label yet, and with an argument the app has no field for.
    expect(only('#figure(caption: [A], placement: top)[\n```\na\n```\n]').listing).toMatchObject({
      label: null,
    })
  })

  it('leaves alone a figure that is not just a code block with a caption', () => {
    for (const doc of [
      // More than the block in it, no caption, the block as an argument, words behind it.
      '#figure(caption: [A])[\nText\n```\na\n```\n]',
      '#figure()[\n```\na\n```\n]',
      '#figure(```\na\n```, caption: [A])',
      '#figure(caption: [A])[\n```\na\n```\n] und mehr',
      '#block[\n```\na\n```\n]',
    ])
      expect(
        findCodeBlocks(parseTypst(doc), doc).every((b) => b.listing === null),
        doc,
      ).toBe(true)
  })

  it('gives a block a caption, changes it, and takes it away again', () => {
    const plain = 'Text.\n\n```python\na = 1\n```\n\nMehr.'
    const added = apply(
      plain,
      addCaption(plain, only(plain), '', () => 0)!,
    )
    expect(added).toBe(
      'Text.\n\n#figure(caption: [])[\n```python\na = 1\n```\n] <lst-aaaaaa>\n\nMehr.',
    )
    const block = only(added)
    expect(addCaption(added, block)).toBeNull()
    const named = apply(added, [setCaption(added, block, 'Der [Mittelwert]')!])
    expect(only(named).listing!.caption.text).toBe('Der [Mittelwert]')
    // Brackets that do not match are not written.
    expect(setCaption(added, block, 'offen [')).toBeNull()
    // Nor what would escape the closing bracket or open raw text.
    expect(setCaption(added, block, 'S. 5\\')).toBeNull()
    expect(setCaption(added, block, 'a `b')).toBeNull()
    expect(addCaption(plain, only(plain), 'S. 5\\')).toBeNull()
    expect(apply(named, removeCaption(only(named))!)).toBe(plain)
  })

  it('is a target of cross-references, counted apart from figures', () => {
    const doc = `${LISTING}\n\n#figure(caption: [Zwei])[\n\`\`\`\nb\n\`\`\`\n]\n\nSiehe @lst-mean.`
    const tree = parseTypst(doc)
    const targets = scanTargets(tree, doc)
    expect(targets.map((t) => [t.kind, t.label, t.title])).toEqual([
      ['lst', 'lst-mean', 'Der Mittelwert'],
      ['lst', null, 'Zwei'],
    ])
    // The label of the second would be written behind its figure.
    expect(doc.slice(targets[1]!.labelAt - 1, targets[1]!.labelAt)).toBe(']')
    expect(
      numberTargets([{ path: 'a.typ', inExport: true, targets }]).map((t) => t.number),
    ).toEqual(['1', '2'])
    expect(scanCrossRefs(tree, doc).map((r) => r.label)).toEqual(['lst-mean'])
  })

  it('leaves a listing behind its label', () => {
    expect(run(`#figure(caption: [A])[\n\`\`\`\na\n|\n\`\`\`\n] <lst-a>`, leaveCodeBlock)).toBe(
      '#figure(caption: [A])[\n```\na\n```\n] <lst-a>\n\n|',
    )
  })
})

describe('the language of a code block', () => {
  const blockIn = (doc: string) => findCodeBlocks(parseTypst(doc), doc)[0]!
  const apply = (doc: string, change: { from: number; to: number; insert: string } | null) =>
    change ? doc.slice(0, change.from) + change.insert + doc.slice(change.to) : doc

  it('is written behind the opening fence, changed and taken away', () => {
    const plain = '```\nx = 1\n```'
    const python = apply(plain, setLanguage(blockIn(plain), 'python'))
    expect(python).toBe('```python\nx = 1\n```')
    expect(blockIn(python).lang).toBe('python')
    expect(apply(python, setLanguage(blockIn(python), 'r'))).toBe('```r\nx = 1\n```')
    expect(apply(python, setLanguage(blockIn(python), ''))).toBe(plain)
  })

  it('is written in a listing and behind a longer fence', () => {
    const doc = '#figure(caption: [Mean])[\n````\na ``` b\n````\n] <lst-a>'
    expect(apply(doc, setLanguage(blockIn(doc), 'js'))).toBe(
      '#figure(caption: [Mean])[\n````js\na ``` b\n````\n] <lst-a>',
    )
  })

  it('changes nothing for the same tag, or one that would be code', () => {
    const doc = '```python\nx\n```'
    expect(setLanguage(blockIn(doc), 'python')).toBeNull()
    expect(setLanguage(blockIn(doc), 'a b')).toBeNull()
    expect(setLanguage(blockIn(doc), 'a`')).toBeNull()
  })

  it('is known by its tag and by other tags that mean it', () => {
    expect(codeLanguage('py')?.name).toBe('Python')
    expect(codeLanguage('Python')?.tag).toBe('python')
    expect(codeLanguage('c++')?.tag).toBe('cpp')
    expect(codeLanguage('')).toBeNull()
    expect(codeLanguage('brainfuck')).toBeNull()
    const tags = CODE_LANGUAGES.flatMap((l) => [l.tag, ...(l.aliases ?? [])])
    expect(new Set(tags).size).toBe(tags.length)
  })
})

describe('what has no caption has no number', () => {
  const targets = (doc: string) =>
    scanTargets(parseTypst(doc), doc).map((t) => [t.kind, t.label, t.title])

  it('only a figure, a table and a listing whose caption has words are targets', () => {
    const doc = [
      '#figure(\n  image("a.png"),\n  caption: [Ein Bild],\n) <fig-a>',
      '#figure(\n  image("b.png"),\n  caption: [],\n) <fig-b>',
      '#figure(\n  image("c.png"),\n) <fig-c>',
      '#figure(\n  table(\n    columns: 1,\n    [a],\n  ),\n  caption: [Werte],\n) <tbl-a>',
      '#figure(\n  table(\n    columns: 1,\n    [a],\n  ),\n) <tbl-b>',
      '#figure(caption: [Code])[\n```\nx\n```\n] <lst-a>',
      '#figure(caption: [ ])[\n```\ny\n```\n] <lst-b>',
    ].join('\n\n')
    expect(targets(doc)).toEqual([
      ['fig', 'fig-a', 'Ein Bild'],
      ['tbl', 'tbl-a', 'Werte'],
      ['lst', 'lst-a', 'Code'],
    ])
    const numbered = numberTargets([
      { path: 'a.typ', inExport: true, targets: scanTargets(parseTypst(doc), doc) },
    ])
    expect(numbered.map((t) => t.number)).toEqual(['1', '1', '1'])
  })
})
