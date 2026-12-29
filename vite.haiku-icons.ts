/**
 * Makes pictures of the drawings when the app is built (`virtual:haiku-icons`). Haiku's WebKit draws
 * SVG without its gradients, and leaves out some thin lines, so it gets pixels: each drawing in the
 * sizes the app shows, for a light and for a dark theme. The symbols of the groups come in nine
 * colours; each theme and colour has a strip of them, a file of its own that the page loads when it is
 * needed (`virtual:haiku-symbols` has their order).
 */
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Plugin } from 'vite'

const DRAWINGS = join(import.meta.dirname, 'src/haiku/icons')
const NAME = 'virtual:haiku-icons'
const SYMBOLS = 'virtual:haiku-symbols'

/** Smaller ones stand in a line of small text: only these do. */
const SMALL = ['comment', 'flag', 'flag-off', 'hidden', 'pencil', 'typst', 'warning']

/** What stands before a row of a list at the caret, and before the field over it. */
const LARGE = { 24: ['book', 'warning'], 32: ['books', 'formula', 'link', 'tag'] }

/** The colours that would be lost on a dark ground, and what they are there. */
const ON_DARK: Record<string, string> = {
  '#4a4a4a': '#a2a8b1',
  '#5b6880': '#ffffff',
  '#20283a': '#b9c3d3',
  '#aab4c5': '#4d5667',
  '#1b53c4': '#8bb8ff',
}

const forDark = (svg: string): string =>
  svg.replace(/#[0-9a-f]{6}\b/g, (colour) => ON_DARK[colour] ?? colour)

/** What stands for the shades of a group's colour in `icons/symbols.py`. */
const SHADES = ['#a10000', '#a20000', '#a60000', '#a30000', '#a40000', '#a50000']
const TINTS: Record<string, string[]> = {
  red: ['#ffb3a8', '#d9402f', '#7d1c12', '#ec7466', '#c93526', '#f6b9b1'],
  orange: ['#ffd9a4', '#ee8a2c', '#87430a', '#f4a75c', '#d97a1c', '#ffd6a8'],
  yellow: ['#fff2a0', '#e8b714', '#7f6204', '#eccb4a', '#cfa00e', '#f8e7a0'],
  green: ['#bdeeb6', '#3fa552', '#1b5f30', '#72c47c', '#349347', '#bfe6bf'],
  teal: ['#b0ebe6', '#2a9a94', '#0d5551', '#5fc0b9', '#218880', '#b3e2de'],
  blue: ['#bcdcff', '#3b78d8', '#1c417e', '#74a9ec', '#2f69c4', '#bcd6f8'],
  purple: ['#dcc8fa', '#8f5cd0', '#4b2a78', '#b088e4', '#7d4bc0', '#d9c5f4'],
  pink: ['#ffc8df', '#d85a9b', '#7a2752', '#e989b8', '#c84a8b', '#f7c3db'],
}

const symbolNames = (): string[] =>
  readdirSync(join(DRAWINGS, 'symbol'))
    .map((file) => file.replace('.svg', ''))
    .sort()

/** All symbols beside each other in one colour; in `plain` each has its own. */
async function strip(colour: string, dark: boolean): Promise<Buffer> {
  const names = symbolNames()
  const canvas = createCanvas(16 * names.length, 16)
  const context = canvas.getContext('2d')
  for (const [i, name] of names.entries()) {
    const svg = readFileSync(join(DRAWINGS, 'symbol', `${name}.svg`), 'utf8')
    const own = /data-tint="(\w+)"/.exec(svg)![1]!
    const tint = TINTS[colour === 'plain' ? own : colour]!
    const drawn = SHADES.reduce((all, shade, k) => all.replaceAll(shade, tint[k]!), svg)
    context.drawImage(
      await loadImage(Buffer.from(dark ? forDark(drawn) : drawn)),
      16 * i,
      0,
      16,
      16,
    )
  }
  return canvas.toBuffer('image/png')
}

/** The drawing of a name for a size: the toolbar's are made for 20 pixels, the others for 16. */
function drawingFor(name: string, size: number, drawn: Map<string, string>): string {
  const sets = size > 16 ? ['tool', 'list'] : ['list', 'tool']
  return sets.map((set) => drawn.get(`${set}/${name}`)).find((svg) => svg !== undefined)!
}

async function picture(svg: string, size: number): Promise<string> {
  const canvas = createCanvas(size, size)
  canvas.getContext('2d').drawImage(await loadImage(Buffer.from(svg)), 0, 0, size, size)
  return canvas.toBuffer('image/png').toString('base64')
}

/** By size, theme and name ("16/light/folder"): a PNG in Base64. */
export async function pictures(): Promise<Record<string, string>> {
  const drawn = new Map<string, string>()
  for (const set of ['tool', 'list'])
    for (const file of readdirSync(join(DRAWINGS, set)))
      drawn.set(
        `${set}/${file.replace('.svg', '')}`,
        readFileSync(join(DRAWINGS, set, file), 'utf8'),
      )
  const names = [...new Set([...drawn.keys()].map((key) => key.split('/')[1]!))].sort()
  const made: Record<string, string> = {}
  const sizes: [number, string[]][] = [
    [12, SMALL],
    [16, names],
    [20, names],
    [24, LARGE[24]],
    [32, LARGE[32]],
  ]
  for (const [size, shown] of sizes)
    for (const name of shown) {
      const svg = drawingFor(name, size, drawn)
      made[`${size}/light/${name}`] = await picture(svg, size)
      made[`${size}/dark/${name}`] = await picture(forDark(svg), size)
    }
  return made
}

export const haikuIcons = (): Plugin => ({
  name: 'haiku-icons',
  resolveId: (id) => (id === NAME || id === SYMBOLS ? `\0${id}` : null),
  load: async (id) =>
    id === `\0${NAME}`
      ? `export default ${JSON.stringify(await pictures())}`
      : id === `\0${SYMBOLS}`
        ? `export default ${JSON.stringify(symbolNames())}`
        : null,
  async generateBundle() {
    for (const colour of ['plain', ...Object.keys(TINTS)])
      for (const theme of ['light', 'dark'])
        this.emitFile({
          type: 'asset',
          fileName: `symbols/${theme}-${colour}.png`,
          source: await strip(colour, theme === 'dark'),
        })
  },
})
