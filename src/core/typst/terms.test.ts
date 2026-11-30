import { describe, expect, it } from 'vitest'
import { paragraphStyleAt, setParagraphStyle, termParts } from './edit'
import type { EditInput, EditResult, ParagraphStyle, TextChange } from './edit'
import { parseTypst } from './parser'
import {
  colonInTerm,
  colonsLost,
  continueTerms,
  intoTerm,
  slashSpace,
  spaceAfterColon,
  stepInTerm,
} from './terms'

/** `«…»` marks a selection and `|` a caret in the examples below. */
function parse(source: string): EditInput {
  let doc = source
  let from: number
  let to: number
  const open = doc.indexOf('«')
  if (open >= 0) {
    doc = doc.replace('«', '')
    const close = doc.indexOf('»')
    doc = doc.replace('»', '')
    from = open
    to = close
  } else {
    from = to = doc.indexOf('|')
    doc = doc.replace('|', '')
  }
  return { doc, tree: parseTypst(doc), from, to }
}

function apply(doc: string, changes: readonly TextChange[]): string {
  let out = doc
  for (const change of [...changes].sort((a, b) => b.from - a.from || b.to - a.to))
    out = out.slice(0, change.from) + change.insert + out.slice(change.to)
  return out
}

function run(source: string, command: (input: EditInput) => EditResult | null): string | null {
  const input = parse(source)
  const result = command(input)
  if (!result) return null
  const doc = apply(input.doc, result.changes)
  const { anchor, head } = result
  return anchor === head
    ? `${doc.slice(0, anchor)}|${doc.slice(anchor)}`
    : `${doc.slice(0, anchor)}«${doc.slice(anchor, head)}»${doc.slice(head)}`
}

const style = (s: string, kind: ParagraphStyle['kind'] = 'term'): string | null =>
  run(s, (i) => setParagraphStyle(i, { kind } as ParagraphStyle))

describe('the style of a term list', () => {
  it('reads an item, also from a line that goes on its description', () => {
    const at = (s: string): string => {
      const input = parse(s)
      return paragraphStyleAt(input.tree, input.doc, input.from).kind
    }
    expect(at('/ Begriff: Er|klärung')).toBe('term')
    expect(at('/ Beg|riff: Erklärung')).toBe('term')
    expect(at('/ Begriff: Erklärung\n  und |weiter')).toBe('term')
    expect(at('/ ohne Doppel|punkt')).toBe('text')
  })

  it('makes the words of a line the term, with the caret going on in the description', () => {
    expect(style('Validität|')).toBe('/ Validität: |')
    expect(style('Vali|dität')).toBe('/ Vali|dität: ')
    expect(style('- Punkt|')).toBe('/ Punkt: |')
    expect(style('= Titel|')).toBe('/ Titel: |')
    expect(style('  Wort  |')).toBe('  / Wort: |')
  })

  it('starts an empty item with the caret in its term', () => {
    expect(style('|')).toBe('/ |: ')
    expect(style('Davor\n\n|')).toBe('Davor\n\n/ |: ')
    expect(style('- |')).toBe('/ |: ')
  })

  it('takes a colon with a space behind it as the end of the term', () => {
    expect(style('Validität: Gültigkeit einer |Messung')).toBe(
      '/ Validität: Gültigkeit einer |Messung',
    )
    expect(style('Validität:|')).toBe('/ Validität: |')
    // A colon inside a word would end the term too early: it is the term's own.
    expect(style('Um 12:30 Uhr|')).toBe('/ Um 12\\:30 Uhr: |')
    expect(style('Um 12:30 Uhr: mittags|')).toBe('/ Um 12\\:30 Uhr: mittags|')
    expect(termParts('a:b c:d e')).toEqual({ escapes: [1, 5], append: ': ' })
  })

  it('reads a slash that stands there already as the item’s own', () => {
    expect(style('/ ohne Doppelpunkt|')).toBe('/ ohne Doppelpunkt: |')
    expect(style('/|')).toBe('/ |: ')
  })

  it('makes an item text again: the colon stays where both parts have words', () => {
    expect(style('/ Validität: Gültig|keit')).toBe('Validität: Gültig|keit')
    expect(style('/ Validität: Gültig|keit', 'text')).toBe('Validität: Gültig|keit')
    expect(style('/ Validität: |')).toBe('Validität|')
    expect(style('/ Validi|tät:')).toBe('Validi|tät')
    expect(style('/ : nur| das')).toBe('nur| das')
    expect(style('/ |: ')).toBe('|')
  })

  it('makes an item a list item or a heading', () => {
    expect(style('/ A: b|', 'bullet')).toBe('- A: b|')
    expect(style('/ A: |', 'numbered')).toBe('+ A|')
    expect(run('/ A: b|', (i) => setParagraphStyle(i, { kind: 'heading', level: 2 }))).toBe(
      '== A: b|',
    )
  })

  it('works on every line of a selection', () => {
    expect(style('«Eins\nZwei: zwei\n\n- Drei»')).toBe('«/ Eins: \n/ Zwei: zwei\n\n/ Drei: »')
    expect(style('«/ Eins: \n/ Zwei: zwei»')).toBe('«Eins\nZwei: zwei»')
    expect(style('«/ Eins: \nZwei»')).toBe('«/ Eins: \n/ Zwei: »')
  })
})

describe('the keys in a term list', () => {
  const enter = (s: string): string | null => run(s, continueTerms)

  it('Enter in the term goes on to the description', () => {
    expect(enter('/ Begriff|: ')).toBe('/ Begriff: |')
    expect(enter('/ Beg|riff: Erklärung')).toBe('/ Begriff: |Erklärung')
    expect(enter('/ |: Erklärung')).toBe('/ : |Erklärung')
  })

  it('Enter in the description starts the next item, with the caret in its term', () => {
    expect(enter('/ Begriff: Erklärung|')).toBe('/ Begriff: Erklärung\n/ |: ')
    expect(enter('/ Begriff: |')).toBe('/ Begriff: \n/ |: ')
    expect(enter('/ Begriff: Erklä|rung')).toBe('/ Begriff: Erklä\n/ |: rung')
    expect(enter('  / Begriff: Erklärung|')).toBe('  / Begriff: Erklärung\n  / |: ')
  })

  it('Enter in an item without a word ends the list', () => {
    expect(enter('/ A: b\n/ |: ')).toBe('/ A: b\n\n|')
    expect(enter('/ A: b\n/ : |')).toBe('/ A: b\n\n|')
  })

  it('Enter is left to the editor outside an item', () => {
    expect(enter('Ein Satz|')).toBeNull()
    expect(enter('|/ A: b')).toBeNull()
    expect(enter('/ A: «b»')).toBeNull()
    expect(enter('/ A: b\n  wei|ter')).toBeNull()
  })

  it('Tab goes from the term to the description, and Shift-Tab back', () => {
    expect(run('/ Beg|riff: Erklärung', (i) => stepInTerm(i, 1))).toBe('/ Begriff: |Erklärung')
    expect(run('/ Begriff: Erk|lärung', (i) => stepInTerm(i, -1))).toBe('/ Begriff|: Erklärung')
    expect(run('/ Begriff: Erk|lärung', (i) => stepInTerm(i, 1))).toBeNull()
    expect(run('/ Beg|riff: Erklärung', (i) => stepInTerm(i, -1))).toBeNull()
    expect(run('- Pun|kt', (i) => stepInTerm(i, 1))).toBeNull()
  })

  it('a colon typed in the term is a colon of its words', () => {
    expect(run('/ Um 12|30 Uhr: mittags', colonInTerm)).toBe('/ Um 12\\:|30 Uhr: mittags')
    expect(run('/ Um «12»30 Uhr: mittags', colonInTerm)).toBe('/ Um \\:|30 Uhr: mittags')
    expect(run('/ Zeit 12|: ', colonInTerm)).toBe('/ Zeit 12\\:|: ')
    // In the description, and anywhere else, a colon is a colon.
    expect(run('/ Begriff: so|', colonInTerm)).toBeNull()
    expect(run('Ein Satz|', colonInTerm)).toBeNull()
    expect(run('/ `co|de`: x', colonInTerm)).toBeNull()
  })

  it('a space behind a colon typed at the end of the term goes on to the description', () => {
    expect(run('/ Begriff\\:|: ', spaceAfterColon)).toBe('/ Begriff: |')
    expect(run('/ Begriff\\:|: Erklärung', spaceAfterColon)).toBe('/ Begriff: |Erklärung')
    expect(run('/ Begriff\\:|:', spaceAfterColon)).toBe('/ Begriff:|')
    // Not inside the term, not behind a colon that was there, and not behind a backslash's own.
    expect(run('/ Um 12\\:| Uhr: mittags', spaceAfterColon)).toBeNull()
    expect(run('/ Begriff|: ', spaceAfterColon)).toBeNull()
    expect(run('/ a\\\\:|: b', spaceAfterColon)).toBeNull()
    expect(run('Ein Satz\\:|', spaceAfterColon)).toBeNull()
  })

  it('a space behind a slash at the start of a line starts an item', () => {
    expect(run('/|', slashSpace)).toBe('/ |: ')
    expect(run('Davor\n\n/|', slashSpace)).toBe('Davor\n\n/ |: ')
    expect(run('/|Begriff', slashSpace)).toBe('/ |Begriff: ')
    expect(run('/|Begriff: Erklärung', slashSpace)).toBe('/ |Begriff: Erklärung')
    expect(run('/|12:30', slashSpace)).toBe('/ |12\\:30: ')
    // A slash in the text is a slash.
    expect(run('und/|oder', slashSpace)).toBeNull()
    expect(run('Text /|', slashSpace)).toBeNull()
    expect(run('`/|`', slashSpace)).toBeNull()
  })
})

describe('a text pasted into a term', () => {
  const paste = (source: string, text: string): string | null => intoTerm(parse(source), text)

  it('keeps its colons as words of the term', () => {
    expect(paste('/ Um | Uhr: mittags', '12:30')).toBe('12\\:30')
    expect(paste('/ «Um» Uhr: mittags', 'a: b')).toBe('a\\: b')
    expect(paste('/ Siehe |: dort', 'https://a.b/c')).toBeNull()
    expect(paste('/ Um | Uhr: mittags', '12\\:30')).toBeNull()
  })

  it('is left alone outside a term', () => {
    expect(paste('/ Begriff: um |', '12:30')).toBeNull()
    expect(paste('Ein Satz |', '12:30')).toBeNull()
    expect(paste('/ Beg«riff: um» 1', '12:30')).toBeNull()
  })
})

describe('a change that takes the colon of an item away', () => {
  /** The changes that lose a colon, for the selection of `source` deleted or typed over. */
  const lost = (source: string, insert = '', more: TextChange[] = []): number[] => {
    const input = parse(source)
    return colonsLost(input.tree, [{ from: input.from, to: input.to, insert }, ...more])
  }

  it('is found while the slash stays', () => {
    expect(lost('/ Val«idität: Gül»tigkeit')).toEqual([0])
    expect(lost('/ Val«idität: Gül»tigkeit', 'x')).toEqual([0])
    expect(lost('/ Validität«: »Gültigkeit')).toEqual([0])
    expect(lost('/ Val«idität: a\n/ Reli: b»c')).toEqual([0])
  })

  it('is nothing when the slash goes too, or the colon stays', () => {
    expect(lost('«/ Validität: Gül»tigkeit')).toEqual([])
    expect(lost('/ Val«idi»tät: Gültigkeit')).toEqual([])
    expect(lost('/ Validität: «Gül»tigkeit')).toEqual([])
    expect(lost('/ Validität|: Gültigkeit', 'x')).toEqual([])
    // Another change of the same edit takes the slash.
    expect(lost('/ Validität«: »', '', [{ from: 0, to: 2, insert: '' }])).toEqual([])
  })

  it('is nothing when what is put there has a colon or ends the line', () => {
    expect(lost('/ Val«idität: Gül»tigkeit', 'a: b')).toEqual([])
    expect(lost('/ Val«idität: Gül»tigkeit', 'a\nb')).toEqual([])
    expect(lost('/ Val«idität: Gül»tigkeit', 'a\\:b')).toEqual([0])
  })
})
