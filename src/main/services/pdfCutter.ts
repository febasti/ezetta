import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises'
import { constants, setPriority, tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'

/** A large scan takes a second or two. */
const TIMEOUT_MS = 20_000
/** The name the PDF has for the compiler, whatever the writer's file is called. */
const LINK = 'page.pdf'

/**
 * Draws a document that shows a part of a PDF's page, as a PNG; null when it cannot be drawn.
 * `document` is given the name under which the PDF lies in the compiler's root.
 */
export type PdfCutter = (
  pdf: string,
  document: (file: string) => string,
  dots: number,
) => Promise<Uint8Array | null>

/**
 * Cuts with the Typst compiler: a child process with fixed arguments, no shell and a time limit.
 * Its root is an empty folder with nothing in it but a link to the PDF, so it can reach no other
 * file. It gives way to whatever else the computer does: the pictures can wait, typing and an
 * export cannot.
 */
export function spawnCutter(binary: string): PdfCutter {
  return async (pdf, document, dots) => {
    const folder = await mkdtemp(join(tmpdir(), 'ezetta-picture-'))
    try {
      // Windows lets only some users make a link to a file. There the root is the PDF's own folder.
      const linked = await symlink(pdf, join(folder, LINK)).then(
        () => true,
        () => false,
      )
      const root = linked ? folder : dirname(pdf)
      const out = join(folder, 'out.png')
      const args = ['compile', '--root', root, '--ignore-system-fonts', '--format', 'png']
      const drawn = await run(
        binary,
        [...args, '--ppi', String(dots), '-', out],
        root,
        document(linked ? LINK : basename(pdf)),
      )
      return drawn ? new Uint8Array(await readFile(out)) : null
    } catch {
      return null
    } finally {
      await rm(folder, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

function run(binary: string, args: string[], cwd: string, input: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(binary, args, {
      cwd,
      shell: false,
      stdio: ['pipe', 'ignore', 'ignore'],
      windowsHide: true,
    })
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS)
    const finish = (drawn: boolean): void => {
      clearTimeout(timer)
      resolve(drawn)
    }
    child.on('error', () => finish(false))
    child.on('close', (code) => finish(code === 0))
    child.stdin.on('error', () => undefined) // a compiler that exits early closes the pipe
    child.stdin.end(input)
    if (child.pid === undefined) return
    try {
      setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL)
    } catch {
      // It has ended already.
    }
  })
}
