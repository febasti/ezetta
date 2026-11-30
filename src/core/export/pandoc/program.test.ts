import { describe, expect, it } from 'vitest'
import {
  mediaFolder,
  pandocArgs,
  pandocCandidates,
  pandocSupported,
  parsePandocVersion,
  PANDOC_FORMATS,
  PANDOC_TRAITS,
  TIDY_META_FILTER,
} from './program'
import type { PandocFormat } from './program'

describe('pandocCandidates', () => {
  it('names Homebrew on a Mac, since an app from the desktop has no shell search path', () => {
    const found = pandocCandidates({ platform: 'darwin', home: '/Users/ada' })
    expect(found[0]).toBe('/opt/homebrew/bin/pandoc')
    expect(found).toContain('/usr/local/bin/pandoc')
    expect(found).toContain('/Users/ada/.local/bin/pandoc')
    expect(found[found.length - 1]).toBe('pandoc')
  })

  it('looks where the installer puts it on Windows', () => {
    expect(
      pandocCandidates({
        platform: 'win32',
        home: 'C:\\Users\\ada',
        env: { LOCALAPPDATA: 'C:\\Users\\ada\\AppData\\Local', ProgramFiles: 'C:\\Program Files' },
      }),
    ).toEqual([
      'C:\\Users\\ada\\AppData\\Local\\Pandoc\\pandoc.exe',
      'C:\\Program Files\\Pandoc\\pandoc.exe',
      'pandoc.exe',
    ])
  })

  it('tries a named path first', () => {
    expect(pandocCandidates({ platform: 'linux', home: '/home/ada', override: '/opt/p' })[0]).toBe(
      '/opt/p',
    )
  })
})

describe('the version', () => {
  it('is read from the first line Pandoc prints', () => {
    expect(parsePandocVersion('pandoc 3.1.6.2\nFeatures: +server +lua\n')).toBe('3.1.6.2')
    expect(parsePandocVersion('pandoc.exe 3.5\n')).toBe('3.5')
    expect(parsePandocVersion('typst 0.15.1')).toBeNull()
  })

  it('is new enough from 3.6.4 on', () => {
    expect(pandocSupported('3.6.4')).toBe(true)
    expect(pandocSupported('3.6.4.1')).toBe(true)
    expect(pandocSupported('3.7')).toBe(true)
    expect(pandocSupported('3.14')).toBe(true)
    expect(pandocSupported('4.0')).toBe(true)
    expect(pandocSupported('3.6.3')).toBe(false)
    expect(pandocSupported('3.6')).toBe(false)
    expect(pandocSupported('3.1.6.2')).toBe(false)
    expect(pandocSupported('2.19.2')).toBe(false)
  })
})

describe('pandocArgs', () => {
  it('reads the JSON, formats the works, and takes the styles of a Word file when one is named', () => {
    expect(
      pandocArgs({
        format: 'docx',
        input: 'document.json',
        output: '/tmp/out.docx',
        resourcePath: '/project',
        citations: true,
        look: '/styles.docx',
        filter: 'tidy.lua',
        header: 'header.txt',
      }),
    ).toEqual([
      '--from',
      'json',
      '--to',
      'docx',
      '--citeproc',
      '--resource-path',
      '/project',
      '--reference-doc',
      '/styles.docx',
      '--output',
      '/tmp/out.docx',
      'document.json',
    ])
  })

  it('leaves the works alone without a bibliography', () => {
    const args = pandocArgs({
      format: 'docx',
      input: 'd.json',
      output: 'o.docx',
      resourcePath: '/p',
      citations: false,
    })
    expect(args).not.toContain('--citeproc')
    expect(args).not.toContain('--reference-doc')
  })

  const args = (format: PandocFormat, look: string | null = null): string[] =>
    pandocArgs({
      format,
      input: 'd.json',
      output: `o.${PANDOC_TRAITS[format].extension}`,
      resourcePath: '/p',
      citations: true,
      look,
      filter: 'tidy.lua',
      header: 'header.txt',
    })
  /** The argument that follows an option. */
  const after = (list: string[], option: string): string | undefined =>
    list.includes(option) ? list[list.indexOf(option) + 1] : undefined

  it('writes a LaTeX file that stands for itself, without LaTeX numbering the captions again', () => {
    const latex = args('latex', '/my.latex')
    expect(after(latex, '--to')).toBe('latex')
    expect(latex).toContain('--standalone')
    expect(after(latex, '--template')).toBe('/my.latex')
    expect(after(latex, '--include-in-header')).toBe('header.txt')
    expect(PANDOC_TRAITS.latex.header).toContain('labelformat=empty')
    expect(latex).not.toContain('--lua-filter')
  })

  it('writes Markdown with its quotation marks as written, and a head without the bibliography', () => {
    const markdown = args('markdown', '/ignored')
    expect(after(markdown, '--to')).toBe('markdown-smart')
    expect(markdown).toContain('--wrap=none')
    // After the citations are made.
    expect(markdown.indexOf('--lua-filter')).toBeGreaterThan(markdown.indexOf('--citeproc'))
    expect(after(markdown, '--lua-filter')).toBe('tidy.lua')
    expect(TIDY_META_FILTER).toContain("meta['bibliography'] = nil")
    // Markdown has no file for its look.
    expect(markdown).not.toContain('/ignored')
  })

  it('writes HTML as one file with MathML, and an EPUB, each with a stylesheet when one is named', () => {
    const html = args('html', '/my.css')
    expect(html).toEqual(expect.arrayContaining(['--standalone', '--embed-resources', '--mathml']))
    expect(after(html, '--css')).toBe('/my.css')
    const epub = args('epub', '/my.css')
    expect(after(epub, '--to')).toBe('epub3')
    expect(after(epub, '--css')).toBe('/my.css')
    expect(args('epub')).not.toContain('--css')
  })

  it('knows every format the dialog lists', () => {
    expect(Object.keys(PANDOC_TRAITS)).toEqual([...PANDOC_FORMATS])
    // Only a file whose images are files of their own has them drawn beside it.
    expect(PANDOC_FORMATS.filter((format) => PANDOC_TRAITS[format].linked)).toEqual([
      'latex',
      'markdown',
    ])
    // Comments of the file itself are Word's alone.
    expect(PANDOC_FORMATS.filter((format) => PANDOC_TRAITS[format].comments === 'word')).toEqual([
      'docx',
    ])
  })
})

describe('mediaFolder', () => {
  it('names the folder after the file, in plain letters', () => {
    expect(mediaFolder('Arbeit.tex')).toBe('Arbeit-media')
    expect(mediaFolder('Meine Übung (2).md')).toBe('Meine-Ubung-2-media')
    expect(mediaFolder('.tex')).toBe('export-media')
    expect(mediaFolder('論文.md')).toBe('export-media')
  })
})
