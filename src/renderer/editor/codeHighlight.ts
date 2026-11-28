import { c, cpp, csharp, java, kotlin } from '@codemirror/legacy-modes/mode/clike'
import { css } from '@codemirror/legacy-modes/mode/css'
import { go } from '@codemirror/legacy-modes/mode/go'
import { haskell } from '@codemirror/legacy-modes/mode/haskell'
import { javascript, json, typescript } from '@codemirror/legacy-modes/mode/javascript'
import { julia } from '@codemirror/legacy-modes/mode/julia'
import { lua } from '@codemirror/legacy-modes/mode/lua'
import { octave } from '@codemirror/legacy-modes/mode/octave'
import { python } from '@codemirror/legacy-modes/mode/python'
import { r } from '@codemirror/legacy-modes/mode/r'
import { ruby } from '@codemirror/legacy-modes/mode/ruby'
import { rust } from '@codemirror/legacy-modes/mode/rust'
import { shell } from '@codemirror/legacy-modes/mode/shell'
import { standardSQL } from '@codemirror/legacy-modes/mode/sql'
import { stex } from '@codemirror/legacy-modes/mode/stex'
import { swift } from '@codemirror/legacy-modes/mode/swift'
import { toml } from '@codemirror/legacy-modes/mode/toml'
import { html, xml } from '@codemirror/legacy-modes/mode/xml'
import { yaml } from '@codemirror/legacy-modes/mode/yaml'
import { StringStream } from '@codemirror/streamparser'
import type { StreamParser } from '@codemirror/streamparser'
import { codeLanguage } from '@core/typst/code'

/**
 * The colours of the code in a code block, by its language. The words of the code are read by
 * CodeMirror's line-by-line tokenizers, and each kind of word gets one of a few classes
 * (`ui/code.css`). The PDF is coloured by the compiler, with its own grammar and colours: both tell
 * a keyword from a string, and need not agree on more. Markdown and Typst have no colours here.
 */

/** A run of the code with a colour: offsets into the code, and its class. */
export interface CodeToken {
  from: number
  to: number
  className: string
}

type Mode = StreamParser<unknown>

/** The tokenizer of each language the editor offers, by its tag (`CODE_LANGUAGES`). */
const MODES: Readonly<Record<string, Mode>> = {
  bash: shell,
  c,
  cpp,
  cs: csharp,
  css,
  go,
  haskell,
  html,
  java,
  js: javascript,
  json,
  julia,
  kotlin,
  latex: stex,
  lua,
  matlab: octave,
  python,
  r,
  ruby,
  rust,
  sql: standardSQL,
  swift,
  toml,
  ts: typescript,
  xml,
  yaml,
}

/**
 * The class of each kind of word a tokenizer names. Operators, brackets, plain names and
 * punctuation keep the colour of the code.
 */
const CLASSES: Readonly<Record<string, string>> = {
  keyword: 'cm-code-keyword',
  controlKeyword: 'cm-code-keyword',
  definitionKeyword: 'cm-code-keyword',
  moduleKeyword: 'cm-code-keyword',
  operatorKeyword: 'cm-code-keyword',
  modifier: 'cm-code-keyword',
  self: 'cm-code-keyword',
  string: 'cm-code-string',
  string2: 'cm-code-string',
  'string-2': 'cm-code-string',
  character: 'cm-code-string',
  regexp: 'cm-code-string',
  escape: 'cm-code-string',
  comment: 'cm-code-comment',
  lineComment: 'cm-code-comment',
  blockComment: 'cm-code-comment',
  docComment: 'cm-code-comment',
  number: 'cm-code-number',
  integer: 'cm-code-number',
  float: 'cm-code-number',
  atom: 'cm-code-number',
  bool: 'cm-code-number',
  null: 'cm-code-number',
  literal: 'cm-code-number',
  unit: 'cm-code-number',
  def: 'cm-code-name',
  'variableName.definition': 'cm-code-name',
  'variableName.function': 'cm-code-name',
  'variableName.special': 'cm-code-name',
  function: 'cm-code-name',
  propertyName: 'cm-code-name',
  property: 'cm-code-name',
  attributeName: 'cm-code-name',
  attribute: 'cm-code-name',
  labelName: 'cm-code-name',
  builtin: 'cm-code-type',
  'variableName.standard': 'cm-code-type',
  standard: 'cm-code-type',
  typeName: 'cm-code-type',
  type: 'cm-code-type',
  className: 'cm-code-type',
  namespace: 'cm-code-type',
  qualifier: 'cm-code-type',
  tagName: 'cm-code-tag',
  tag: 'cm-code-tag',
  heading: 'cm-code-tag',
  header: 'cm-code-tag',
  meta: 'cm-code-meta',
  macroName: 'cm-code-meta',
  annotation: 'cm-code-meta',
  processingInstruction: 'cm-code-meta',
}

function classOf(style: string | null): string | null {
  if (!style) return null
  for (const word of style.split(' ')) {
    const known = CLASSES[word] ?? CLASSES[word.split('.')[0]!]
    if (known) return known
  }
  return null
}

const INDENT = 2
const TAB = 4

function tokenize(mode: Mode, code: string): CodeToken[] {
  const tokens: CodeToken[] = []
  const state = mode.startState ? mode.startState(INDENT) : {}
  let offset = 0
  for (const line of code.split('\n')) {
    if (line === '') mode.blankLine?.(state, INDENT)
    else {
      const stream = new StringStream(line, TAB, INDENT)
      while (!stream.eol()) {
        stream.start = stream.pos
        const className = classOf(mode.token(stream, state))
        // A tokenizer that takes nothing would never end: the character is skipped.
        if (stream.pos <= stream.start) stream.pos = stream.start + 1
        if (!className) continue
        const last = tokens[tokens.length - 1]
        if (last?.to === offset + stream.start && last.className === className)
          last.to = offset + stream.pos
        else tokens.push({ from: offset + stream.start, to: offset + stream.pos, className })
      }
    }
    offset += line.length + 1
  }
  return tokens
}

/** The blocks coloured last, by language and code: a sheet is drawn again on every key. */
const cache = new Map<string, readonly CodeToken[]>()
const CACHED = 64

/** The coloured runs of `code` in the language a tag means; none without a known language. */
export function highlightCode(lang: string, code: string): readonly CodeToken[] {
  const tag = codeLanguage(lang)?.tag
  const mode = tag ? MODES[tag] : undefined
  if (!tag || !mode || code === '') return []
  const key = `${tag}\n${code}`
  const known = cache.get(key)
  if (known) return known
  let tokens: readonly CodeToken[]
  try {
    tokens = tokenize(mode, code.replace(/\r/g, ' '))
  } catch {
    tokens = []
  }
  if (cache.size >= CACHED) cache.delete(cache.keys().next().value!)
  cache.set(key, tokens)
  return tokens
}
