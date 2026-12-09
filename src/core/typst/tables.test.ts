import { describe, expect, it } from 'vitest'
import { parseTypst } from './parser'
import {
  MAX_COLUMNS,
  captionEdit,
  cellEdit,
  columnWidth,
  deleteColumn,
  deleteColumns,
  deleteRow,
  deleteRows,
  insertColumn,
  insertRow,
  insertSubhead,
  mergeCells,
  newTable,
  parseGrid,
  pasteGrid,
  rangeOver,
  removeSubhead,
  rewriteTable,
  rowKind,
  scanTables,
  setAlign,
  setCaption,
  setColumnShare,
  setFooter,
  setFooterRows,
  setHeader,
  setHeaderRows,
  splitCell,
  stepCell,
  tableAt,
  tableSource,
} from './tables'
import type { Table } from './tables'

const scan = (doc: string) => scanTables(parseTypst(doc), doc)
const apply = (doc: string, edit: { from: number; to: number; insert: string } | null): string =>
  edit ? doc.slice(0, edit.from) + edit.insert + doc.slice(edit.to) : doc

const SAMPLE_TABLE = `#figure(
  table(
    columns: 3,
    align: (left, right, right),
    table.header[Gruppe][n][Anteil],
    [A], [12], [40 %],
    [B], [18], [60 %],
  ),
  caption: [Stichprobe nach Gruppe],
) <tbl-stichprobe>`

describe('scanTables', () => {
  it('reads a table in a figure: caption, label, alignment, header, and cells', () => {
    const doc = `Text.\n\n${SAMPLE_TABLE}\n\nMehr.`
    const [t] = scan(doc)
    expect(t).toMatchObject({
      kind: 'figure',
      columns: 3,
      align: ['left', 'right', 'right'],
      headerRows: 1,
      label: 'tbl-stichprobe',
      ragged: false,
    })
    expect(t!.caption!.text).toBe('Stichprobe nach Gruppe')
    expect(t!.rows.map((row) => row.map((c) => c?.text))).toEqual([
      ['Gruppe', 'n', 'Anteil'],
      ['A', '12', '40 %'],
      ['B', '18', '60 %'],
    ])
    expect(doc.slice(t!.from, t!.end)).toBe(SAMPLE_TABLE)
    // The comment that says where the table stands is the table's too.
    const placed = `${SAMPLE_TABLE} /* #layout: text-and-margin */`
    expect(scan(`${placed}\n\nText.`)[0]!.end).toBe(placed.length)
    expect(scan(placed)[0]!.layout).toEqual({ role: 'text-and-margin', focus: [50, 50] })
    expect(t!.layout).toBeNull()
    // A table by itself is no figure and has no role.
    expect(scan('#table(columns: 1, [a]) /* #layout: own-page */')[0]!.layout).toBeNull()
    // The role stays behind a table that is written anew.
    const [table] = scan(placed)
    const rewritten = apply(placed, rewriteTable(table!, setCaption(table!.model, 'Neu')))
    expect(rewritten.endsWith(') <tbl-stichprobe> /* #layout: text-and-margin */')).toBe(true)
    // A cell's range is the text between its brackets.
    const cell = t!.rows[1]![2]!
    expect(doc.slice(cell.from, cell.to)).toBe('40 %')
  })

  it('reads a bare table, a header written with parentheses, and a list of widths', () => {
    const [t] = scan('#table(columns: (auto, 1fr), table.header([A], [B]), [a], [b])')
    expect(t).toMatchObject({ kind: 'bare', columns: 2, headerRows: 1 })
    expect(t!.model.widths).toEqual(['auto', '1fr'])
    expect(t!.caption).toBeNull()
  })

  it('reads a table without a header, and cells with markup and nested brackets', () => {
    const [t] = scan('#table(columns: 2, [_a_], [b #link("x")[c]], [*d*], [])')
    expect(t!.headerRows).toBe(0)
    expect(t!.rows.map((r) => r.map((c) => c?.text))).toEqual([
      ['_a_', 'b #link("x")[c]'],
      ['*d*', ''],
    ])
  })

  it('reads one alignment for all columns, and calls start and end left and right', () => {
    expect(scan('#table(columns: 3, align: center, [a], [b], [c])')[0]!.align).toEqual([
      'center',
      'center',
      'center',
    ])
    expect(scan('#table(columns: 2, align: (start, end), [a], [b])')[0]!.align).toEqual([
      'left',
      'right',
    ])
  })

  it('keeps arguments it does not know, in the table and in the figure', () => {
    const [t] = scan(
      '#figure(table(columns: 2, stroke: none, [a], [b]), placement: top, caption: [C]) <tbl-x>',
    )
    expect(t!.model.tableExtra).toEqual(['stroke: none'])
    expect(t!.model.figureExtra).toEqual(['placement: top'])
  })

  it('leaves a table with features it cannot hold as source', () => {
    for (const doc of [
      '#table(columns: 2, table.cell(colspan: 3)[a], [b])', // wider than the table
      '#table(columns: 2, table.cell(rowspan: 2)[a], [b], table.cell(colspan: 2)[c])', // on a merged cell
      '#table(columns: 2, table.cell(x: 1, y: 0)[a], [b])',
      '#table(columns: 2, table.cell(colspan: 2, [a], [b]))',
      '#table(columns: 2, [a], table.hline(), [b])', // a line in the middle of a row
      '#table(columns: 2, [a], [b], table.hline(stroke: 2pt), [c], [d])',
      '#table(columns: 2, table.header([A], [B], [C]), [a], [b])', // a header row that is not full
      '#table(columns: 2, table.header(repeat: false, [A], [B]), [a], [b])',
      '#table(columns: 2, [a], [b], table.footer(repeat: false, [x], [y]))',
      '#table(columns: 2, [a], [b], table.footer[x][y], [c], [d])', // a footer that is not last
      '#table(columns: 2, [a], table.footer[x][y])', // a footer in the middle of a row
      '#table(columns: 2, [a], [b], table.footer[x])', // a footer row that is not full
      '#table(columns: 2, [a], [b], table.header(level: 3, [x], [y]), [c], [d])',
      '#table(columns: 2, [a], [b], table.header(level: 2, [w], [x], [y], [z]), [c], [d])', // two rows
      '#table(columns: 2, table.cell(rowspan: 2)[a], [b], table.header(level: 2, [x]), [d])',
      '#table(columns: 2, ..range(4).map(str))',
      '#table(columns: 3, table.header[A][B], [a], [b], [c])', // header of the wrong width
      '#table(columns: (1fr,) * 3, [a], [b], [c])',
      '#table(columns: 2)[a][b]', // content blocks after the call
      '#figure(image("a.png"), caption: [C])',
    ])
      expect(scan(doc), doc).toEqual([])
  })

  it('leaves out tables in footnotes, and finds the table around a position', () => {
    const doc = `A #footnote[Mit #table(columns: 1, [x]) darin.]\n\n${SAMPLE_TABLE}\n`
    const tables = scan(doc)
    expect(tables).toHaveLength(1)
    expect(tableAt(tables, doc.indexOf('[B]'))).toBe(tables[0])
    expect(tableAt(tables, 1)).toBeNull()
  })

  it('knows a table whose last row is not full', () => {
    const [t] = scan('#table(columns: 3, [a], [b], [c], [d])')
    expect(t!.ragged).toBe(true)
    expect(t!.model.rows).toEqual([
      ['a', 'b', 'c'],
      ['d', '', ''],
    ])
  })
})

describe('writing a table', () => {
  it('writes the canonical form, and reads it back the same', () => {
    const [t] = scan(SAMPLE_TABLE)
    expect(tableSource(t!.model)).toBe(SAMPLE_TABLE.replace(/ <tbl-stichprobe>$/, ''))
    const doc = apply(SAMPLE_TABLE, rewriteTable(t!, t!.model))
    expect(doc).toBe(SAMPLE_TABLE)
  })

  it('writes a bare table and a table with widths and extra arguments', () => {
    const [bare] = scan('#table(columns: (auto, 1fr), stroke: none, [a], [b])')
    expect(tableSource(bare!.model)).toBe(
      '#table(\n  columns: (auto, 1fr),\n  stroke: none,\n  [a], [b],\n)',
    )
  })

  it('is read back with the same cells, whatever was changed', () => {
    const [t] = scan(SAMPLE_TABLE)
    let model = insertColumn(t!.model, 1)
    model = insertRow(model, 2)
    const doc = apply(SAMPLE_TABLE, rewriteTable(t!, model))
    const [again] = scan(doc)
    expect(again!.model.rows).toEqual(model.rows)
    expect(again!.label).toBe('tbl-stichprobe')
    expect(again!.headerRows).toBe(1)
  })
})

describe('changing cells and the caption', () => {
  const table = (): Table => scan(SAMPLE_TABLE)[0]!

  it('changes only the text of the cell', () => {
    expect(apply(SAMPLE_TABLE, cellEdit(table(), 2, 1, '19'))).toBe(
      SAMPLE_TABLE.replace('[18]', '[19]'),
    )
    expect(apply(SAMPLE_TABLE, cellEdit(table(), 1, 0, 'A _kursiv_'))).toContain('[A _kursiv_]')
  })

  it('refuses text whose brackets do not match, and does nothing when nothing changes', () => {
    expect(cellEdit(table(), 1, 0, 'a [ b')).toBeNull()
    expect(cellEdit(table(), 1, 0, 'A')).toBeNull()
    expect(apply(SAMPLE_TABLE, cellEdit(table(), 1, 0, 'a [b]'))).toContain('[a [b]]')
  })

  it('refuses text that would make the table read otherwise: a lone backtick, dollar sign or a backslash at the end', () => {
    for (const text of ['A `a', 'A $', 'A 5\\', 'a // b', 'a ]']) {
      expect(cellEdit(table(), 1, 0, text), text).toBeNull()
      expect(captionEdit(table(), text), text).toBeNull()
    }
    expect(apply(SAMPLE_TABLE, cellEdit(table(), 1, 0, 'A `a` Z'))).toContain('[A `a` Z]')
    expect(apply(SAMPLE_TABLE, cellEdit(table(), 1, 0, 'A 5\\\\'))).toContain('[A 5\\\\]')
    expect(apply(SAMPLE_TABLE, captionEdit(table(), 'Neu $x$'))).toContain('caption: [Neu $x$]')
  })

  it('does not change a cell of a ragged table in place', () => {
    const [t] = scan('#table(columns: 2, [a], [b], [c])')
    expect(cellEdit(t!, 1, 1, 'x')).toBeNull()
  })

  it('changes the caption, and adds or takes it away by rewriting', () => {
    expect(apply(SAMPLE_TABLE, captionEdit(table(), 'Neu'))).toContain('caption: [Neu]')
    const without = apply(SAMPLE_TABLE, captionEdit(table(), ''))
    expect(without).not.toContain('caption')
    expect(without.endsWith('<tbl-stichprobe>')).toBe(true)
    const bare = '#table(columns: 1, [a])'
    const withCaption = apply(bare, captionEdit(scan(bare)[0]!, 'Titel'))
    expect(withCaption).toContain('#figure(')
    expect(withCaption).toContain('caption: [Titel]')
    expect(scan(withCaption)[0]!.kind).toBe('figure')
  })

  it('gives a bare table its id when it becomes a figure, and a figure keeps the one it has', () => {
    const bare = '#table(columns: 1, [a])'
    const numbered = apply(bare, captionEdit(scan(bare)[0]!, 'Titel', 'tbl-k4x9tm'))
    expect(numbered.endsWith(') <tbl-k4x9tm>')).toBe(true)
    expect(scan(numbered)[0]).toMatchObject({ kind: 'figure', label: 'tbl-k4x9tm' })
    // A table that already has a label keeps it, whatever id is offered.
    const again = apply(
      SAMPLE_TABLE,
      rewriteTable(table(), setCaption(table().model, 'Neu'), 'tbl-andere'),
    )
    expect(again).toContain('<tbl-stichprobe>')
    expect(again).not.toContain('tbl-andere')
    // Without an id nothing is added (as before).
    expect(apply(bare, captionEdit(scan(bare)[0]!, 'Titel'))).not.toContain('<')
  })
})

describe('a caption that is not a content block', () => {
  const doc = '#figure(\n  table(columns: 2, [a], [b]),\n  caption: "Werte",\n) <tbl-x>'

  it("is the compiler's to print: the table is numbered, and its caption is kept", () => {
    const [read] = scan(doc)
    expect(read).toMatchObject({ kind: 'figure', caption: null, numbered: true })
    expect(apply(doc, cellEdit(read!, 0, 0, 'x'))).toContain('caption: "Werte",')
    const rewritten = apply(doc, rewriteTable(read!, read!.model))
    expect(rewritten.match(/caption:/g)).toHaveLength(1)
    expect(rewritten).toContain('caption: "Werte",')
  })

  it('gives way to a caption typed under the table: a figure has one caption', () => {
    const typed = apply(doc, captionEdit(scan(doc)[0]!, 'Neu'))
    expect(typed.match(/caption:/g)).toHaveLength(1)
    expect(typed).toContain('caption: [Neu],')
    expect(scan(typed)[0]).toMatchObject({ numbered: true, label: 'tbl-x' })
  })

  it('a table is numbered by the words of its caption, like a figure', () => {
    expect(scan(SAMPLE_TABLE)[0]!.numbered).toBe(true)
    expect(scan('#figure(table(columns: 1, [a]), caption: [ ])')[0]!.numbered).toBe(false)
    expect(scan('#figure(table(columns: 1, [a]))')[0]!.numbered).toBe(false)
    expect(scan('#table(columns: 1, [a])')[0]!.numbered).toBe(false)
  })
})

describe('a straight quotation mark in a cell or a caption', () => {
  it('reads each cell for itself', () => {
    const doc = '#table(\n  columns: 2,\n  [3" pipe], [4" pipe],\n  [a], [b (c],\n)'
    const [read] = scan(doc)
    expect(read).toMatchObject({ ragged: false })
    expect(read!.model.rows).toEqual([
      ['3" pipe', '4" pipe'],
      ['a', 'b (c'],
    ])
    expect(apply(doc, cellEdit(read!, 1, 0, 'x'))).toContain('[x], [b (c],')
  })

  it('keeps the caption a caption, and writes it once', () => {
    const typed = apply(SAMPLE_TABLE, captionEdit(scan(SAMPLE_TABLE)[0]!, 'Der 3,5"-Monitor'))
    const [read] = scan(typed)
    expect(read!.caption?.text).toBe('Der 3,5"-Monitor')
    const again = apply(typed, captionEdit(read!, 'Neu'))
    expect(again.match(/caption:/g)).toHaveLength(1)
    expect(again).toContain('caption: [Neu]')
  })
})

describe('structure', () => {
  const model = () => scan(SAMPLE_TABLE)[0]!.model

  it('inserts rows below the header and columns anywhere, with the alignment', () => {
    expect(insertRow(model(), 0).rows[1]).toEqual(['', '', '']) // not above the header
    expect(insertRow(model(), 99).rows).toHaveLength(4)
    const wider = insertColumn(model(), 1)
    expect(wider.rows[0]).toEqual(['Gruppe', '', 'n', 'Anteil'])
    expect(wider.align).toEqual(['left', 'auto', 'right', 'right'])
  })

  it('deletes rows and columns, but never the last one, and drops the header with its row', () => {
    expect(deleteRow(model(), 1)!.rows).toHaveLength(2)
    const noHeader = deleteRow(model(), 0)!
    expect(noHeader.headerRows).toBe(0)
    expect(noHeader.rows).toHaveLength(2)
    expect(deleteRow({ ...model(), rows: [['a']] }, 0)).toBeNull()
    expect(deleteColumn(model(), 0)!.align).toEqual(['right', 'right'])
    expect(deleteColumn({ ...model(), rows: [['a'], ['b']] }, 0)).toBeNull()
  })

  it('keeps a list of widths in step with the columns', () => {
    const [t] = scan('#table(columns: (auto, 1fr, 2cm), [a], [b], [c])')
    expect(insertColumn(t!.model, 1).widths).toEqual(['auto', 'auto', '1fr', '2cm'])
    expect(deleteColumn(t!.model, 0)!.widths).toEqual(['1fr', '2cm'])
  })

  it('sets the alignment of a column, the header, and the caption', () => {
    expect(setAlign(model(), 0, 'center').align).toEqual(['center', 'right', 'right'])
    const aligned = apply(
      SAMPLE_TABLE,
      rewriteTable(scan(SAMPLE_TABLE)[0]!, setAlign(model(), 0, 'auto')),
    )
    expect(aligned).toContain('align: (auto, right, right)')
    const flat = setHeader(model(), false)
    expect(tableSource(flat)).not.toContain('table.header')
    expect(setCaption(model(), '  ').caption).toBeNull()
  })

  it('omits the alignment while every column is automatic, and keeps one it does not understand', () => {
    expect(tableSource(newTable(2, 2, 'tbl-x'))).not.toContain('align')
    const [t] = scan('#table(columns: 2, align: (x, y) => center, [a], [b])')
    expect(t!.align).toBeNull() // not a list of left, center, right
    expect(t!.model.alignRaw).toBe('(x, y) => center')
    expect(tableSource(setHeader(t!.model, false))).toContain('align: (x, y) => center,')
  })
})

/** A header of two rows with merged cells, a cell over two rows, and a line between two groups. */
const MERGED_TABLE = `#figure(
  table(
    columns: 5,
    align: (left, right, right, right, right),
    table.header(
      table.cell(rowspan: 2)[Gruppe], table.cell(colspan: 2)[Vorher], table.cell(colspan: 2)[Nachher],
      [M], [SD], [M], [SD],
    ),
    table.cell(rowspan: 2)[Kontrolle], [1,2], [0,4], [1,3], [0,5],
    [1,1], [0,3], [1,2], [0,4],
    table.hline(),
    [Versuch], [1,4], [0,6], [2,3], [0,7],
  ),
  caption: [Mittelwerte],
) <tbl-werte>`

describe('merged cells, a header of several rows, and lines', () => {
  const merged = (): Table => scan(MERGED_TABLE)[0]!

  it('reads them into the grid: a covered place has no cell', () => {
    const t = merged()
    expect(t).toMatchObject({ columns: 5, headerRows: 2, ragged: false })
    expect(t.rows.map((row) => row.map((c) => c?.text ?? null))).toEqual([
      ['Gruppe', 'Vorher', null, 'Nachher', null],
      [null, 'M', 'SD', 'M', 'SD'],
      ['Kontrolle', '1,2', '0,4', '1,3', '0,5'],
      [null, '1,1', '0,3', '1,2', '0,4'],
      ['Versuch', '1,4', '0,6', '2,3', '0,7'],
    ])
    expect(t.model.spans).toEqual([
      { row: 0, column: 0, rowspan: 2, colspan: 1, extra: [] },
      { row: 0, column: 1, rowspan: 1, colspan: 2, extra: [] },
      { row: 0, column: 3, rowspan: 1, colspan: 2, extra: [] },
      { row: 2, column: 0, rowspan: 2, colspan: 1, extra: [] },
    ])
    expect(t.model.rules).toEqual([4])
    // The text of a merged cell is changed in place like any other.
    expect(apply(MERGED_TABLE, cellEdit(t, 0, 1, 'Davor'))).toContain(
      'table.cell(colspan: 2)[Davor]',
    )
    expect(cellEdit(t, 0, 2, 'x')).toBeNull() // a covered place
  })

  it('writes them as it read them', () => {
    expect(tableSource(merged().model)).toBe(MERGED_TABLE.replace(/ <tbl-werte>$/, ''))
  })

  it('reads a cell with its text as an argument, and keeps the arguments it does not know', () => {
    const [t] = scan(
      '#table(columns: 2, table.cell(colspan: 2, fill: red, [a]), table.cell(align: right)[b], [c], table.hline())',
    )
    expect(t!.model.spans).toEqual([
      { row: 0, column: 0, rowspan: 1, colspan: 2, extra: ['fill: red'] },
      { row: 1, column: 0, rowspan: 1, colspan: 1, extra: ['align: right'] },
    ])
    expect(t!.model.rules).toEqual([2]) // under the last row
    expect(tableSource(t!.model)).toBe(
      '#table(\n  columns: 2,\n  table.cell(colspan: 2, fill: red)[a],\n  table.cell(align: right)[b], [c],\n  table.hline(),\n)',
    )
  })

  it('knows a table whose merged cell reaches below the last row as ragged', () => {
    const [t] = scan('#table(columns: 2, table.cell(rowspan: 3)[a], [b], [c])')
    expect(t).toMatchObject({ ragged: true })
    expect(t!.model.rows).toHaveLength(3)
  })

  it('merges a rectangle of cells into one with all their texts, and splits it again', () => {
    const plain = scan(SAMPLE_TABLE)[0]!.model
    const one = mergeCells(plain, { row: 1, column: 0, rows: 2, columns: 2 })!
    expect(one.spans).toEqual([{ row: 1, column: 0, rowspan: 2, colspan: 2, extra: [] }])
    expect(one.rows).toEqual([
      ['Gruppe', 'n', 'Anteil'],
      ['A 12 B 18', '', '40 %'],
      ['', '', '60 %'],
    ])
    expect(tableSource(one)).toContain(
      '    table.cell(colspan: 2, rowspan: 2)[A 12 B 18], [40 %],\n    [60 %],',
    )
    expect(scan(tableSource(one))[0]!.model.rows).toEqual(one.rows)
    const apart = splitCell(one, 2, 1)! // from any place of the merged cell
    expect(apart.spans).toEqual([])
    expect(apart.rows[1]).toEqual(['A 12 B 18', '', '40 %'])
    expect(splitCell(plain, 1, 1)).toBeNull()
    expect(mergeCells(plain, { row: 1, column: 1, rows: 1, columns: 1 })).toBeNull()
  })

  it('does not merge across the end of the header, and takes in the merged cells it touches', () => {
    const plain = scan(SAMPLE_TABLE)[0]!.model
    expect(mergeCells(plain, { row: 0, column: 0, rows: 2, columns: 1 })).toBeNull()
    const model = merged().model
    // From "M" under "Vorher" up to "Vorher": the whole merged cell is in the rectangle.
    expect(rangeOver(model, { row: 1, column: 1 }, { row: 0, column: 1 })).toEqual({
      row: 0,
      column: 1,
      rows: 2,
      columns: 2,
    })
    const one = mergeCells(model, { row: 0, column: 1, rows: 2, columns: 1 })!
    expect(one.spans).toContainEqual({ row: 0, column: 1, rowspan: 2, colspan: 2, extra: [] })
    expect(one.rows[0]![1]).toBe('Vorher M SD')
  })

  it('makes the header as long as a merged cell that starts in it', () => {
    const plain = setHeader(scan(SAMPLE_TABLE)[0]!.model, false)
    const one = mergeCells(plain, { row: 0, column: 0, rows: 2, columns: 1 })!
    expect(setHeader(one, true).headerRows).toBe(2)
  })

  it('adds a row to the header or to the text, and a merged cell grows with a row inside it', () => {
    const model = merged().model
    const taller = insertRow(model, 1, 'header')
    expect(taller.headerRows).toBe(3)
    expect(taller.spans[0]).toMatchObject({ row: 0, column: 0, rowspan: 3 })
    expect(taller.rules).toEqual([5])
    const longer = insertRow(model, 3)
    expect(longer.headerRows).toBe(2)
    expect(longer.spans).toContainEqual({ row: 2, column: 0, rowspan: 3, colspan: 1, extra: [] })
    // A row right at a line joins the rows above the line.
    expect(insertRow(model, 4).rules).toEqual([5])
    expect(insertRow(model, 0).rows[2]).toEqual(['', '', '', '', '']) // below the header
    const wider = insertColumn(model, 2)
    expect(wider.spans).toContainEqual({ row: 0, column: 1, rowspan: 1, colspan: 3, extra: [] })
    expect(wider.spans).toContainEqual({ row: 0, column: 4, rowspan: 1, colspan: 2, extra: [] })
  })

  it('takes a row or a column out of a merged cell, which keeps its text', () => {
    const model = merged().model
    const shorter = deleteRow(model, 2)!
    expect(shorter.rows[2]).toEqual(['Kontrolle', '1,1', '0,3', '1,2', '0,4'])
    expect(shorter.spans).toHaveLength(3) // "Kontrolle" is a plain cell again
    expect(shorter.rules).toEqual([3])
    const flat = deleteRow(model, 0)!
    expect(flat.headerRows).toBe(1)
    expect(flat.rows[0]).toEqual(['Gruppe', 'M', 'SD', 'M', 'SD'])
    expect(tableSource(flat)).toContain('table.header[Gruppe][M][SD][M][SD],')
    const narrow = deleteColumn(model, 1)!
    expect(narrow.rows[0]).toEqual(['Gruppe', 'Vorher', 'Nachher', ''])
    expect(narrow.spans).toContainEqual({ row: 0, column: 2, rowspan: 1, colspan: 2, extra: [] })
    expect(scan(tableSource(narrow))[0]!.model.rows).toEqual(narrow.rows)
  })

  it('keeps a line that is written in the source, also under the last row', () => {
    const model = merged().model
    expect(tableSource(model)).toContain('    table.hline(),\n    [Versuch]')
    expect(deleteRow(model, 4)!.rules).toEqual([4]) // now under the last row
    expect(tableSource(deleteRow(model, 4)!)).toMatch(/table\.hline\(\),\n {2}\),/)
  })

  it('steps from cell to cell, a merged cell counting once', () => {
    const model = merged().model
    expect(stepCell(model, 0, 0, 'next')).toEqual({ row: 0, column: 1 })
    expect(stepCell(model, 0, 1, 'next')).toEqual({ row: 0, column: 3 })
    expect(stepCell(model, 0, 3, 'next')).toEqual({ row: 1, column: 1 }) // "Gruppe" covers 1, 0
    expect(stepCell(model, 1, 1, 'previous')).toEqual({ row: 0, column: 3 })
    expect(stepCell(model, 0, 0, 'previous')).toBeNull()
    expect(stepCell(model, 4, 4, 'next')).toBeNull()
    expect(stepCell(model, 0, 0, 'down')).toEqual({ row: 2, column: 0 })
    expect(stepCell(model, 1, 2, 'up')).toEqual({ row: 0, column: 1 })
    expect(stepCell(model, 3, 1, 'left')).toEqual({ row: 2, column: 0 })
    expect(stepCell(model, 0, 1, 'right')).toEqual({ row: 0, column: 3 })
    expect(stepCell(model, 4, 0, 'down')).toBeNull()
  })

  it('pastes over merged cells, which are single cells again', () => {
    const model = pasteGrid(merged().model, 2, 0, [
      ['a', 'b'],
      ['c', 'd'],
    ])
    expect(model.rows[3]!.slice(0, 2)).toEqual(['c', 'd'])
    expect(model.spans).toHaveLength(3)
  })
})

describe('pasting from a spreadsheet', () => {
  it('reads lines and tabs, and nothing for a single piece of text', () => {
    expect(parseGrid('a\tb\nc\td\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ])
    expect(parseGrid('a\tb')).toEqual([['a', 'b']])
    expect(parseGrid('one\ntwo')).toEqual([['one'], ['two']])
    expect(parseGrid('just text')).toBeNull()
  })

  it('escapes what would be markup in cells copied from another program', () => {
    expect(parseGrid('Item #1\t$1,200\nname@example.com\t0.05*\nvar_name\tx]')).toEqual([
      ['Item \\#1', '\\$1,200'],
      ['name\\@example.com', '0.05\\*'],
      ['var\\_name', 'x\\]'],
    ])
    // At the start of a cell a list item or a heading would begin.
    expect(parseGrid('- 5\t= Summe')).toEqual([['\\- 5', '\\= Summe']])
    // Cells copied from one of the app's own tables are markup and stay.
    expect(parseGrid('*fett*\t$x^2$', true)).toEqual([['*fett*', '$x^2$']])
  })

  it('keeps a table readable whatever a spreadsheet had in its cells', () => {
    const doc = '#table(\n  columns: 2,\n  [a], [b],\n)'
    const grid = parseGrid('x]\ty\n#z\t*w\n[\t3" pipe')!
    const source = tableSource(pasteGrid(scan(doc)[0]!.model, 0, 0, grid))
    const [read] = scan(source)
    expect(read?.ragged).toBe(false)
    expect(read?.model.rows).toEqual([
      ['x\\]', 'y'],
      ['\\#z', '\\*w'],
      ['\\[', '3" pipe'],
    ])
  })

  it('fills the cells from where it is put, and grows the table', () => {
    const model = pasteGrid(newTable(2, 2, 'tbl-x'), 1, 1, [
      ['a', 'b'],
      ['c', 'd'],
    ])
    expect(model.rows).toEqual([
      ['', '', ''],
      ['', 'a', 'b'],
      ['', 'c', 'd'],
    ])
    expect(model.align).toHaveLength(3)
  })
})

describe('a new table', () => {
  it('is a figure with a header row and empty cells', () => {
    const source = tableSource(newTable(3, 2, 'tbl-tabelle'))
    expect(source).toBe(
      '#figure(\n  table(\n    columns: 2,\n    table.header[][],\n    [], [],\n    [], [],\n  ),\n)',
    )
    expect(scan(source)[0]).toMatchObject({ columns: 2, headerRows: 1 })
  })

  it('is given a label by whoever places it: its id', () => {
    expect(newTable(2, 2, 'tbl-k4x9tm').label).toBe('tbl-k4x9tm')
  })
})

const PARTS_TABLE = `#figure(
  table(
    columns: 3,
    table.header[Gruppe][n][Anteil],
    table.header(level: 2, table.cell(colspan: 3)[Übung]),
    [A], [12], [40 %],
    [B], [18], [60 %],
    table.header(level: 2, table.cell(colspan: 3)[Kontrolle]),
    [C], [9], [30 %],
    table.footer[Summe][39][],
  ),
  caption: [Teilnehmende],
) <tbl-teile>`

describe('a footer and subheadings', () => {
  const parts = (): Table => scan(PARTS_TABLE)[0]!

  it('reads them as rows of the grid, and writes them as it read them', () => {
    const { model } = parts()
    expect(model).toMatchObject({ headerRows: 1, footerRows: 1, subheads: [1, 4] })
    expect(model.rows.map((row) => row[0])).toEqual([
      'Gruppe',
      'Übung',
      'A',
      'B',
      'Kontrolle',
      'C',
      'Summe',
    ])
    expect(model.rows.map((_, r) => rowKind(model, r))).toEqual([
      'header',
      'subhead',
      'body',
      'body',
      'subhead',
      'body',
      'footer',
    ])
    expect(tableSource(model)).toBe(PARTS_TABLE.replace(/ <tbl-teile>$/, ''))
    // The text of a subheading and of the footer is changed in place like any other.
    expect(apply(PARTS_TABLE, cellEdit(parts(), 1, 0, 'Training'))).toContain(
      'table.header(level: 2, table.cell(colspan: 3)[Training]),',
    )
    expect(apply(PARTS_TABLE, cellEdit(parts(), 6, 1, '40'))).toContain(
      'table.footer[Summe][40][],',
    )
  })

  it('reads a footer of several rows with merged cells, and a header that says its level', () => {
    const [t] = scan(
      '#table(columns: 2, table.header(level: 1, [A], [B]), [a], [b], table.footer(table.cell(colspan: 2)[Anmerkung], [x], [y]))',
    )
    expect(t!.model).toMatchObject({ headerRows: 1, footerRows: 2, subheads: [] })
    expect(tableSource(t!.model)).toBe(
      '#table(\n  columns: 2,\n  table.header[A][B],\n  [a], [b],\n  table.footer(\n    table.cell(colspan: 2)[Anmerkung],\n    [x], [y],\n  ),\n)',
    )
  })

  it('makes the last row the footer and takes the footer away, as with the header', () => {
    const plain = scan(SAMPLE_TABLE)[0]!.model
    const footed = setFooter(plain, true)
    expect(footed.footerRows).toBe(1)
    expect(tableSource(footed)).toContain('    [A], [12], [40 %],\n    table.footer[B][18][60 %],')
    expect(setFooter(footed, false).footerRows).toBe(0)
    expect(tableSource(setFooter(footed, false))).toBe(tableSource(plain))
    // The header and the footer do not share a row.
    const one = deleteRow(deleteRow(plain, 2)!, 1)!
    expect(setFooter(one, true).footerRows).toBe(0)
  })

  it('takes several rows or columns out at once, but not all of them', () => {
    const { model } = parts()
    const fewer = deleteRows(model, 2, 3)! // "A", "B" and the subheading "Kontrolle"
    expect(fewer.rows.map((row) => row[0])).toEqual(['Gruppe', 'Übung', 'C', 'Summe'])
    expect(fewer).toMatchObject({ headerRows: 1, footerRows: 1, subheads: [1] })
    expect(deleteRows(model, 5, 2)!.footerRows).toBe(0) // the last row of the text and the footer
    expect(deleteRows(model, 0, 7)).toBeNull()
    expect(deleteRows(model, 5, 3)).toBeNull() // more rows than there are
    expect(deleteRows(model, 2, 0)).toBeNull()
    const narrow = deleteColumns(model, 1, 2)!
    expect(narrow.rows.map((row) => row.length)).toEqual([1, 1, 1, 1, 1, 1, 1])
    expect(narrow.spans).toEqual([]) // a subheading over one column is a plain cell
    expect(deleteColumns(model, 0, 3)).toBeNull()
    expect(setAlign(model, 1, 'right', 2).align).toEqual(['auto', 'right', 'right'])
    expect(setAlign(model, 2, 'center', 5).align).toEqual(['auto', 'auto', 'center'])
  })

  it('gives the header and the footer the number of rows that is asked', () => {
    const { model } = parts()
    const two = setFooterRows(model, 2)
    expect(two.footerRows).toBe(2)
    expect(tableSource(two)).toContain(
      '    table.footer(\n      [C], [9], [30 %],\n      [Summe], [39], [],\n    ),',
    )
    expect(setFooterRows(model, 99).footerRows).toBe(6) // every row the header leaves
    expect(setFooterRows(model, 99).subheads).toEqual([])
    expect(setFooterRows(model, 0).footerRows).toBe(0)
    // A subheading that the header takes in is a row of the header.
    const tall = setHeaderRows(model, 2)
    expect(tall).toMatchObject({ headerRows: 2, subheads: [4] })
    expect(setHeaderRows(model, 99).headerRows).toBe(6) // every row the footer leaves
    expect(setHeaderRows(model, 0).headerRows).toBe(0)
    // Fewer header rows cut a merged cell that reached over the new end of the header.
    const merged = scan(MERGED_TABLE)[0]!.model
    const one = setHeaderRows(merged, 1)
    expect(one.headerRows).toBe(1)
    expect(one.spans.some((span) => span.row === 0 && span.rowspan > 1)).toBe(false)
    expect(one.rows[0]![0]).toBe('Gruppe')
  })

  it('puts a row into the text, the header or the footer, and moves the parts with it', () => {
    const { model } = parts()
    const above = insertRow(model, 4) // above "Kontrolle": the row ends the group before it
    expect(above.subheads).toEqual([1, 5])
    expect(above.footerRows).toBe(1)
    expect(insertRow(model, 99).rows[6]).toEqual(['', '', '']) // not below the footer
    const longer = insertRow(model, 7, 'footer')
    expect(longer.footerRows).toBe(2)
    expect(longer.rows[7]).toEqual(['', '', ''])
    expect(insertRow(model, 0, 'footer').rows[6]).toEqual(['', '', '']) // not above the footer
    const shorter = deleteRow(model, 1)!
    expect(shorter.subheads).toEqual([3])
    expect(shorter.spans).toHaveLength(1)
    expect(deleteRow(model, 6)!.footerRows).toBe(0)
    expect(deleteRow(model, 2)!.footerRows).toBe(1)
  })

  it('adds a subheading above a row, with one cell over all columns, and takes it back', () => {
    const plain = scan(SAMPLE_TABLE)[0]!.model
    const grouped = insertSubhead(plain, 2)
    expect(grouped.subheads).toEqual([2])
    expect(grouped.rows[2]).toEqual(['', '', ''])
    expect(grouped.spans).toEqual([{ row: 2, column: 0, rowspan: 1, colspan: 3, extra: [] }])
    expect(tableSource(grouped)).toContain(
      '    [A], [12], [40 %],\n    table.header(level: 2, table.cell(colspan: 3)[]),\n    [B], [18], [60 %],',
    )
    expect(insertSubhead(plain, 0).subheads).toEqual([1]) // below the header
    expect(insertSubhead(parts().model, 99).subheads).toEqual([1, 4, 6]) // above the footer
    const back = removeSubhead(grouped, 2)
    expect(back.subheads).toEqual([])
    expect(tableSource(back)).toContain('    table.cell(colspan: 3)[],\n    [B], [18], [60 %],')
  })

  it('ends a merged cell before a subheading and before the footer', () => {
    const { model } = parts()
    expect(mergeCells(model, { row: 2, column: 0, rows: 2, columns: 1 })).not.toBeNull()
    expect(mergeCells(model, { row: 3, column: 0, rows: 2, columns: 1 })).toBeNull() // into "Kontrolle"
    expect(mergeCells(model, { row: 3, column: 0, rows: 3, columns: 1 })).toBeNull() // over it
    expect(mergeCells(model, { row: 5, column: 0, rows: 2, columns: 1 })).toBeNull() // into the footer
    expect(mergeCells(model, { row: 6, column: 0, rows: 1, columns: 2 })).not.toBeNull()
    // A subheading put into a merged cell cuts it there.
    const tall = mergeCells(model, { row: 2, column: 0, rows: 2, columns: 1 })!
    const cut = insertSubhead(tall, 3)
    expect(cut.subheads).toEqual([1, 3, 5])
    expect(cut.spans.some((span) => span.rowspan > 1)).toBe(false)
    // The last row as the footer takes it out of a merged cell that reached into it.
    const plain = scan(SAMPLE_TABLE)[0]!.model
    const both = mergeCells(plain, { row: 1, column: 0, rows: 2, columns: 1 })!
    expect(setFooter(both, true).spans).toEqual([])
  })

  it('pastes rows into the text above the footer, and into the footer below it', () => {
    const { model } = parts()
    const more = pasteGrid(model, 5, 0, [
      ['C', '9'],
      ['D', '4'],
      ['E', '2'],
    ])
    expect(more.footerRows).toBe(1)
    expect(more.rows.map((row) => row[0])).toEqual([
      'Gruppe',
      'Übung',
      'A',
      'B',
      'Kontrolle',
      'C',
      'D',
      'E',
      'Summe',
    ])
    expect(pasteGrid(model, 6, 0, [['Summe'], ['Anmerkung']]).footerRows).toBe(2)
  })
})

describe('the widths of the columns', () => {
  const plain = () => scan(SAMPLE_TABLE)[0]!.model

  it('reads what a column is: as wide as its content, a share, or a width of its own', () => {
    const [t] = scan(
      '#table(columns: (auto, 1fr, 2.5fr, 30%, 3cm, 2em, 1fr + 2pt, 0fr), [a], [b], [c], [d], [e], [f], [g], [h])',
    )
    const kinds = t!.model.rows[0]!.map((_, c) => columnWidth(t!.model, c))
    expect(kinds).toEqual([
      { kind: 'content' },
      { kind: 'share', parts: 1 },
      { kind: 'share', parts: 2.5 },
      { kind: 'fixed', width: '30%' },
      { kind: 'fixed', width: '3cm' },
      { kind: 'fixed', width: '2em' },
      { kind: 'content' }, // not a width the grid can draw
      { kind: 'content' },
    ])
    expect(columnWidth(plain(), 0)).toEqual({ kind: 'content' })
  })

  it('makes a column share the room the others leave, and as wide as its content again', () => {
    const one = setColumnShare(plain(), 0, true)
    expect(one.widths).toEqual(['1fr', 'auto', 'auto'])
    expect(tableSource(one)).toContain('    columns: (1fr, auto, auto),')
    expect(scan(tableSource(one))[0]!.model.widths).toEqual(one.widths)
    expect(setColumnShare(one, 1, true, 5).widths).toEqual(['1fr', '1fr', '1fr'])
    // Without a width that is written the table has a plain number of columns again.
    const none = setColumnShare(one, 0, false)
    expect(none.widths).toBeNull()
    expect(tableSource(none)).toBe(tableSource(plain()))
    // A width of its own gives way to the share, and other widths stay.
    const [t] = scan('#table(columns: (3cm, 2fr, 20%), [a], [b], [c])')
    expect(setColumnShare(t!.model, 0, true).widths).toEqual(['1fr', '2fr', '20%'])
    expect(setColumnShare(t!.model, 1, false).widths).toEqual(['3cm', 'auto', '20%'])
  })

  it('keeps the widths with their columns when one comes or goes', () => {
    const one = setColumnShare(plain(), 1, true)
    expect(insertColumn(one, 0).widths).toEqual(['auto', 'auto', '1fr', 'auto'])
    expect(deleteColumn(one, 0)!.widths).toEqual(['1fr', 'auto'])
  })
})

describe('the limits of what is read as a table', () => {
  const wide = (columns: number) => newTable(2, columns, 'tbl-x')
  const read = (source: string) => scanTables(parseTypst(source), source)

  it('adds no column to a table that has as many as are read', () => {
    const full = insertColumn(wide(MAX_COLUMNS - 1), 0)
    expect(full.rows[0]).toHaveLength(MAX_COLUMNS)
    expect(read(tableSource(full))).toHaveLength(1)
    const more = insertColumn(full, 0)
    expect(more.rows[0]).toHaveLength(MAX_COLUMNS)
    expect(more).toEqual(full)
  })

  it('leaves out what a paste would put past the last column', () => {
    const line = Array.from({ length: 70 }, (_, i) => `c${i}`)
    const pasted = pasteGrid(wide(3), 0, 1, [line, line])
    expect(pasted.rows[0]).toHaveLength(MAX_COLUMNS)
    expect(pasted.rows[1]!.slice(0, 3)).toEqual(['', 'c0', 'c1'])
    expect(pasted.rows[1]![MAX_COLUMNS - 1]).toBe(`c${MAX_COLUMNS - 2}`)
    const [table] = read(tableSource(pasted))
    expect(table).toMatchObject({ columns: MAX_COLUMNS, ragged: false })
  })

  it('reads a number of columns in brackets as the number, as Typst does', () => {
    const [table] = read('#table(\n  columns: (2),\n  [A], [B],\n  [C], [D],\n)')
    expect(table).toMatchObject({ columns: 2, ragged: false })
    expect(table!.model.widths).toBeNull()
    expect(table!.model.rows).toEqual([
      ['A', 'B'],
      ['C', 'D'],
    ])
    // A width in brackets is still one column of that width.
    expect(read('#table(\n  columns: (1fr),\n  [A],\n  [B],\n)')[0]!.model.widths).toEqual(['1fr'])
  })

  it('drops a line that a merged cell over all columns covers, which Typst would draw under it', () => {
    const [table] = read(
      '#table(\n  columns: 2,\n  [A], [B],\n  table.hline(),\n  [C], [D],\n  [E], [F],\n)',
    )
    expect(table!.model.rules).toEqual([1])
    const merged = mergeCells(table!.model, { row: 0, column: 0, rows: 2, columns: 2 })!
    expect(merged.rules).toEqual([])
    expect(read(tableSource(merged))[0]!.model).toMatchObject({ rules: [], spans: merged.spans })
    // A line that only some of the cells reach over stays.
    const part = mergeCells(table!.model, { row: 0, column: 0, rows: 2, columns: 1 })!
    expect(part.rules).toEqual([1])
    expect(read(tableSource(part))[0]!.model.rules).toEqual([1])
  })
})
