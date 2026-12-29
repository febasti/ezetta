import { EventEmitter } from 'node:events'
import { createInterface } from 'node:readline'
import { decodeLine, encodeLine } from './lines'

/** The place and size of something on screen, in pixels. */
export interface Frame {
  x: number
  y: number
  width: number
  height: number
}

/**
 * The Haiku window this host was started by. It asks for what only a program of the system can do
 * (file panels, alerts, menus, the clipboard, the window itself) and hears what happens to the
 * window. Without one (`EZETTA_WINDOW` is not set: development in a browser) every question is
 * answered as if the writer had cancelled it.
 *
 * Events: `close`, `focus`, `frame` (Frame, maximized), `chosen` (the id of an item of the menu bar), `gone` (the window's program ended).
 */
export class NativeWindow extends EventEmitter {
  readonly present = process.env['EZETTA_WINDOW'] === '1'
  screen: Frame = { x: 0, y: 0, width: 1280, height: 800 }
  private asked = new Map<string, (fields: string[]) => void>()
  private count = 0
  private greeted: Promise<void>

  constructor() {
    super()
    let greet = (): void => undefined
    this.greeted = this.present ? new Promise((resolve) => (greet = resolve)) : Promise.resolve()
    if (!this.present) return
    const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
    lines.on('line', (line) => {
      const [verb, ...rest] = decodeLine(line)
      if (verb === 'answer') {
        const [id = '', ...fields] = rest
        this.asked.get(id)?.(fields)
        this.asked.delete(id)
      } else if (verb === 'screen') {
        this.screen = frameOf(rest)
        greet()
      } else if (verb === 'frame') this.emit('frame', frameOf(rest), rest[4] === '1')
      else if (verb === 'chosen') this.emit('chosen', rest[0] ?? '')
      else if (verb === 'close' || verb === 'focus') this.emit(verb)
    })
    lines.on('close', () => {
      greet()
      for (const answer of this.asked.values()) answer([])
      this.asked.clear()
      this.emit('gone')
    })
    // The window's program is gone: what is still said to it goes nowhere.
    process.stdout.on('error', () => undefined)
  }

  /** Resolves once the window has said what screen it is on. */
  ready(): Promise<void> {
    return this.greeted
  }

  tell(...fields: string[]): void {
    if (this.present) process.stdout.write(encodeLine(fields))
  }

  /** Asks and waits for the answer's fields; none when the writer cancelled. */
  ask(verb: string, ...fields: string[]): Promise<string[]> {
    if (!this.present) return Promise.resolve([])
    const id = String(++this.count)
    return new Promise((resolve) => {
      this.asked.set(id, resolve)
      this.tell(verb, id, ...fields)
    })
  }
}

const frameOf = (fields: readonly string[]): Frame => {
  const [x = 0, y = 0, width = 0, height = 0] = fields.map(Number)
  return { x, y, width, height }
}
