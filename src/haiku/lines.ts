/**
 * What the Node host and the Haiku window say to each other, over the host's standard input and
 * output: one line for each message, its fields separated by tabs. A field can hold any text; a
 * tab, a line break and a backslash in it are escaped. `native/Lines.cpp` is the other side.
 */
export const encodeLine = (fields: readonly string[]): string =>
  fields
    .map((field) =>
      field
        .replaceAll('\\', '\\\\')
        .replaceAll('\t', '\\t')
        .replaceAll('\n', '\\n')
        .replaceAll('\r', '\\r'),
    )
    .join('\t') + '\n'

const ESCAPED: Record<string, string> = { t: '\t', n: '\n', r: '\r' }

export const decodeLine = (line: string): string[] =>
  line
    .split('\t')
    .map((field) => field.replace(/\\(.)/g, (_, letter: string) => ESCAPED[letter] ?? letter))
