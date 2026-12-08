/**
 * Where Typst ends the link it makes of a web address in the text. `from` is where the address
 * starts (`http://` or `https://`). Typst takes letters and digits of the basic alphabet and the
 * signs an address is written with, brackets and parentheses while they pair up, and leaves what
 * ends a sentence (`.`, `,`, `?` …) to the text. It stops at any other letter: of
 * `…/wiki/Köln#Geschichte` only `…/wiki/K` is the link, and what follows is markup again.
 */
export function linkEnd(text: string, from: number): number {
  const open: string[] = []
  let to = from
  for (; to < text.length; to += 1) {
    const char = text[to]!
    if (/[0-9A-Za-z!#$%&*+,\-./:;=?@_~']/.test(char)) continue
    if (char === '[' || char === '(') open.push(char)
    else if (char === ']' && open.pop() === '[') continue
    else if (char === ')' && open.pop() === '(') continue
    else break
  }
  while (to > from && /[!,.:;?']/.test(text[to - 1]!)) to -= 1
  return to
}
