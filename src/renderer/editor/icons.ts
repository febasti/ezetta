/**
 * Tabler icons for the editor's plain DOM (widgets and popovers are not Svelte components). The path
 * data is copied from `@tabler/icons-svelte`, which the Svelte chrome uses, but for the few that
 * say they are drawn here.
 */

const SVG_NS = 'http://www.w3.org/2000/svg'

const OUTLINE = {
  message: [
    'M8 9h8',
    'M8 13h6',
    'M18 4a3 3 0 0 1 3 3v8a3 3 0 0 1 -3 3h-5l-5 3v-3h-2a3 3 0 0 1 -3 -3v-8a3 3 0 0 1 3 -3h12',
  ],
  note: [
    'M13 20l7 -7',
    'M13 20v-6a1 1 0 0 1 1 -1h6v-7a2 2 0 0 0 -2 -2h-12a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h7',
  ],
  notebook: [
    'M6 4h11a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-11a1 1 0 0 1 -1 -1v-14a1 1 0 0 1 1 -1m3 0v18',
    'M13 8l2 0',
    'M13 12l2 0',
  ],
  'grip-vertical': [
    'M8 5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
    'M8 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
    'M8 19a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
    'M14 5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
    'M14 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
    'M14 19a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
  ],
  flag: ['M5 5a5 5 0 0 1 7 0a5 5 0 0 0 7 0v9a5 5 0 0 1 -7 0a5 5 0 0 0 -7 0v-9', 'M5 21v-7'],
  trash: [
    'M4 7l16 0',
    'M10 11l0 6',
    'M14 11l0 6',
    'M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12',
    'M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3',
  ],
  pencil: ['M4 20h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4', 'M13.5 6.5l4 4'],
  plus: ['M12 5l0 14', 'M5 12l14 0'],
  x: ['M18 6l-12 12', 'M6 6l12 12'],
  'chevron-left': ['M15 6l-6 6l6 6'],
  'chevron-right': ['M9 6l6 6l-6 6'],
  'chevron-down': ['M6 9l6 6l6 -6'],
  dots: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  'arrow-up-right': ['M17 7l-10 10', 'M8 7l9 0l0 9'],
  'photo-plus': [
    'M15 8h.01',
    'M12.5 21h-6.5a3 3 0 0 1 -3 -3v-12a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v6.5',
    'M3 16l5 -5c.928 -.893 2.072 -.893 3 0l4 4',
    'M14 14l1 -1c.67 -.644 1.45 -.824 2.182 -.54',
    'M16 19h6',
    'M19 16v6',
  ],
  'layout-grid': [
    'M4 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4',
    'M14 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4',
    'M4 15a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4',
    'M14 15a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4',
  ],
  'layout-distribute-horizontal': [
    'M4 4l16 0',
    'M4 20l16 0',
    'M6 11a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v2a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2l0 -2',
  ],
  'chevron-up': ['M6 15l6 -6l6 6'],
  replace: [
    'M3 4a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4',
    'M15 16a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4',
    'M21 11v-3a2 2 0 0 0 -2 -2h-6l3 3m0 -6l-3 3',
    'M3 13v3a2 2 0 0 0 2 2h6l-3 -3m0 6l3 -3',
  ],
  book: [
    'M3 19a9 9 0 0 1 9 0a9 9 0 0 1 9 0',
    'M3 6a9 9 0 0 1 9 0a9 9 0 0 1 9 0',
    'M3 6l0 13',
    'M12 6l0 13',
    'M21 6l0 13',
  ],
  'book-2': [
    'M19 4v16h-12a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12',
    'M19 16h-12a2 2 0 0 0 -2 2',
    'M9 8h6',
  ],
  copy: [
    'M7 9.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667l0 -8.666',
    'M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1',
  ],
  check: ['M5 12l5 5l10 -10'],
  photo: [
    'M15 8h.01',
    'M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12',
    'M3 16l5 -5c.928 -.893 2.072 -.893 3 0l5 5',
    'M14 14l1 -1c.928 -.893 2.072 -.893 3 0l3 3',
  ],
  'row-insert-top': [
    'M4 18v-4a1 1 0 0 1 1 -1h14a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-14a1 1 0 0 1 -1 -1',
    'M12 9v-4',
    'M10 7l4 0',
  ],
  'row-insert-bottom': [
    'M20 6v4a1 1 0 0 1 -1 1h-14a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h14a1 1 0 0 1 1 1',
    'M12 15l0 4',
    'M14 17l-4 0',
  ],
  'column-insert-left': [
    'M14 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-14a1 1 0 0 1 1 -1',
    'M5 12l4 0',
    'M7 10l0 4',
  ],
  'column-insert-right': [
    'M6 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-14a1 1 0 0 1 1 -1',
    'M15 12l4 0',
    'M17 10l0 4',
  ],
  // Not Tabler's, whose pair has the cross beside the row or column, like the plus of the insert
  // icons, and so reads as one of them: drawn here in the same manner, the cross in the row or
  // column that goes.
  'row-remove': [
    'M4 8a1 1 0 0 1 1 -1h14a1 1 0 0 1 1 1v8a1 1 0 0 1 -1 1h-14a1 1 0 0 1 -1 -1v-8',
    'M10 10l4 4',
    'M14 10l-4 4',
  ],
  'column-remove': [
    'M8 4h8a1 1 0 0 1 1 1v14a1 1 0 0 1 -1 1h-8a1 1 0 0 1 -1 -1v-14a1 1 0 0 1 1 -1',
    'M10 10l4 4',
    'M14 10l-4 4',
  ],
  'arrow-bar-both': ['M8 12h-6', 'M5 15l-3 -3l3 -3', 'M22 12h-6', 'M19 15l3 -3l-3 -3', 'M12 4v16'],
  'align-left': ['M4 6l16 0', 'M4 12l10 0', 'M4 18l14 0'],
  'align-center': ['M4 6l16 0', 'M8 12l8 0', 'M6 18l12 0'],
  'align-right': ['M4 6l16 0', 'M10 12l10 0', 'M6 18l14 0'],
  'table-row': [
    'M3 5a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14',
    'M9 3l-6 6',
    'M14 3l-7 7',
    'M19 3l-7 7',
    'M21 6l-4 4',
    'M3 10h18',
    'M10 10v11',
  ],
  'arrows-join-2': [
    'M3 7h1.948c1.913 0 3.705 .933 4.802 2.5a5.861 5.861 0 0 0 4.802 2.5h6.448',
    'M3 17h1.95a5.854 5.854 0 0 0 4.798 -2.5a5.854 5.854 0 0 1 4.798 -2.5h5.454',
    'M18 15l3 -3l-3 -3',
  ],
  'arrows-split-2': [
    'M21 17h-5.397a5 5 0 0 1 -4.096 -2.133l-.514 -.734a5 5 0 0 0 -4.096 -2.133h-3.897',
    'M21 7h-5.395a5 5 0 0 0 -4.098 2.135l-.51 .73a5 5 0 0 1 -4.097 2.135h-3.9',
    'M18 10l3 -3l-3 -3',
    'M18 20l3 -3l-3 -3',
  ],
  'layout-bottombar': [
    'M4 6a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12',
    'M4 15l16 0',
  ],
  heading: ['M7 12h10', 'M7 5v14', 'M17 5v14', 'M15 19h4', 'M15 5h4', 'M5 19h4', 'M5 5h4'],
  table: [
    'M3 5a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14',
    'M3 10h18',
    'M10 3v18',
  ],
  'math-function': [
    'M3 19a2 2 0 0 0 2 2c2 0 2 -4 3 -9s1 -9 3 -9a2 2 0 0 1 2 2',
    'M5 12h6',
    'M15 12l6 6',
    'M15 18l6 -6',
  ],
  'text-caption': [
    'M4 15h16',
    'M4 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4',
    'M4 20h12',
  ],
  // The slash menu's kinds of paragraph and what it inserts.
  pilcrow: ['M13 4v16', 'M17 4v16', 'M19 4h-9.5a4.5 4.5 0 0 0 0 9h3.5'],
  'h-1': [
    'M19 18v-8l-2 2',
    'M4 6v12',
    'M12 6v12',
    'M11 18h2',
    'M3 18h2',
    'M4 12h8',
    'M3 6h2',
    'M11 6h2',
  ],
  'h-2': [
    'M17 12a2 2 0 1 1 4 0c0 .591 -.417 1.318 -.816 1.858l-3.184 4.143l4 0',
    'M4 6v12',
    'M12 6v12',
    'M11 18h2',
    'M3 18h2',
    'M4 12h8',
    'M3 6h2',
    'M11 6h2',
  ],
  'h-3': [
    'M19 14a2 2 0 1 0 -2 -2',
    'M17 16a2 2 0 1 0 2 -2',
    'M4 6v12',
    'M12 6v12',
    'M11 18h2',
    'M3 18h2',
    'M4 12h8',
    'M3 6h2',
    'M11 6h2',
  ],
  'h-4': [
    'M20 18v-8l-4 6h5',
    'M4 6v12',
    'M12 6v12',
    'M11 18h2',
    'M3 18h2',
    'M4 12h8',
    'M3 6h2',
    'M11 6h2',
  ],
  list: ['M9 6l11 0', 'M9 12l11 0', 'M9 18l11 0', 'M5 6l0 .01', 'M5 12l0 .01', 'M5 18l0 .01'],
  'list-details': [
    'M13 5h8',
    'M13 9h5',
    'M13 15h8',
    'M13 19h5',
    'M3 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4',
    'M3 15a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4',
  ],
  'list-numbers': [
    'M11 6h9',
    'M11 12h9',
    'M12 18h8',
    'M4 16a2 2 0 1 1 4 0c0 .591 -.5 1 -1 1.5l-3 2.5h4',
    'M6 10v-6l-2 2',
  ],
  blockquote: [
    'M6 15h15',
    'M21 19h-15',
    'M15 11h6',
    'M21 7h-6',
    'M9 9h1a1 1 0 1 1 -1 1v-2.5a2 2 0 0 1 2 -2',
    'M3 9h1a1 1 0 1 1 -1 1v-2.5a2 2 0 0 1 2 -2',
  ],
  quote: [
    'M10 11h-4a1 1 0 0 1 -1 -1v-3a1 1 0 0 1 1 -1h3a1 1 0 0 1 1 1v6c0 2.667 -1.333 4.333 -4 5',
    'M19 11h-4a1 1 0 0 1 -1 -1v-3a1 1 0 0 1 1 -1h3a1 1 0 0 1 1 1v6c0 2.667 -1.333 4.333 -4 5',
  ],
  asterisk: [
    'M12 12l8 -4.5',
    'M12 12v9',
    'M12 12l-8 -4.5',
    'M12 12l8 4.5',
    'M12 3v9',
    'M12 12l-8 4.5',
  ],
  tag: [
    'M6.5 7.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
    'M3 6v5.172a2 2 0 0 0 .586 1.414l7.71 7.71a2.41 2.41 0 0 0 3.408 0l5.592 -5.592a2.41 2.41 0 0 0 0 -3.408l-7.71 -7.71a2 2 0 0 0 -1.414 -.586h-5.172a3 3 0 0 0 -3 3',
  ],
  math: ['M19 5h-7l-4 14l-3 -6h-2', 'M14 13l6 6', 'M14 19l6 -6'],
  link: [
    'M9 15l6 -6',
    'M11 6l.463 -.536a5 5 0 0 1 7.071 7.072l-.534 .464',
    'M13 18l-.397 .534a5.068 5.068 0 0 1 -7.127 0a4.972 4.972 0 0 1 0 -7.071l.524 -.463',
  ],
  separator: ['M3 12l0 .01', 'M7 12l10 0', 'M21 12l0 .01'],
  'code-block': [
    'M14.5 4h2.5a3 3 0 0 1 3 3v10a3 3 0 0 1 -3 3h-10a3 3 0 0 1 -3 -3v-5',
    'M6 5l-2 2l2 2',
    'M10 9l2 -2l-2 -2',
  ],
  'corner-down-left': ['M18 6v6a3 3 0 0 1 -3 3h-10l4 -4m0 8l-4 -4'],
} as const

const FILLED = {
  flag: [
    'M4 5a1 1 0 0 1 .3 -.714a6 6 0 0 1 8.213 -.176l.351 .328a4 4 0 0 0 5.272 0l.249 -.227c.61 -.483 1.527 -.097 1.61 .676l.005 .113v9a1 1 0 0 1 -.3 .714a6 6 0 0 1 -8.213 .176l-.351 -.328a4 4 0 0 0 -5.136 -.114v6.552a1 1 0 0 1 -1.993 .117l-.007 -.117v-16z',
  ],
} as const

export type IconName = keyof typeof OUTLINE

/** The icon of each kind of cross-reference target. */
export const TARGET_ICONS = {
  sec: 'heading',
  fig: 'photo',
  tbl: 'table',
  eq: 'math-function',
  lst: 'code-block',
} as const satisfies Record<string, IconName>

/** An icon in `currentColor`, hidden from screen readers (the control around it has the label). */
export function icon(
  name: IconName | `${keyof typeof FILLED}-filled`,
  size: number,
  className = '',
): SVGElement {
  const filled = name.endsWith('-filled')
  const paths = filled
    ? FILLED[name.slice(0, -'-filled'.length) as keyof typeof FILLED]
    : OUTLINE[name as IconName]
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', String(size))
  svg.setAttribute('height', String(size))
  svg.setAttribute('aria-hidden', 'true')
  if (className) svg.setAttribute('class', className)
  if (filled) svg.setAttribute('fill', 'currentColor')
  else {
    svg.setAttribute('fill', 'none')
    svg.setAttribute('stroke', 'currentColor')
    svg.setAttribute('stroke-width', '1.75')
    svg.setAttribute('stroke-linecap', 'round')
    svg.setAttribute('stroke-linejoin', 'round')
  }
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, 'path')
    path.setAttribute('d', d)
    svg.append(path)
  }
  return svg
}
