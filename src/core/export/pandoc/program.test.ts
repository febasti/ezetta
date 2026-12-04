import { describe, expect, it } from 'vitest'
import {
  biblatexStyle,
  filesFolder,
  pandocArgs,
  pandocCandidates,
  pandocHeader,
  pandocSupported,
  parsePandocVersion,
  PANDOC_FORMATS,
  PANDOC_TRAITS,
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
        numberHeadings: true,
        look: '/styles.docx',
      }),
    ).toEqual([
      '--from',
      'json',
      '--to',
      'docx',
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
      numberHeadings: true,
      look,
      header: pandocHeader(format, { listing: 'Listing' }) === null ? null : 'header.txt',
    })
  /** The argument that follows an option. */
  const after = (list: string[], option: string): string | undefined =>
    list.includes(option) ? list[list.indexOf(option) + 1] : undefined

  it('writes a LaTeX file that counts for itself and leaves the works to biblatex', () => {
    const latex = args('latex', '/my.latex')
    expect(after(latex, '--to')).toBe('latex')
    expect(latex).toContain('--standalone')
    expect(latex).toContain('--number-sections')
    expect(latex).toContain('--biblatex')
    expect(latex).not.toContain('--citeproc')
    expect(after(latex, '--template')).toBe('/my.latex')
    expect(after(latex, '--include-in-header')).toBe('header.txt')
    // Listings are counted apart from figures, under the project's word for them.
    expect(pandocHeader('latex', { listing: 'Listing' })).toContain(
      '\\DeclareCaptionType{listing}[Listing]',
    )
    // The writer can leave the headings without numbers.
    expect(
      pandocArgs({
        format: 'latex',
        input: 'd.json',
        output: 'o.tex',
        resourcePath: '/p',
        citations: false,
        numberHeadings: false,
      }),
    ).toEqual([
      '--from',
      'json',
      '--to',
      'latex',
      '--standalone',
      '--resource-path',
      '/p',
      '--output',
      'o.tex',
      'd.json',
    ])
  })

  it('writes Markdown with its quotation marks as written, and the citations as keys', () => {
    const markdown = args('markdown', '/ignored')
    expect(after(markdown, '--to')).toBe('markdown-smart')
    expect(markdown).toContain('--wrap=none')
    // Nothing formats the works: the keys stay.
    expect(markdown).not.toContain('--citeproc')
    expect(markdown).not.toContain('--biblatex')
    // Pandoc does not number the headings of Markdown: the head of the file says it for Quarto.
    expect(markdown).not.toContain('--number-sections')
    // Markdown has no file for its look, and no lines for its head.
    expect(markdown).not.toContain('/ignored')
    expect(markdown).not.toContain('--include-in-header')
  })

  it('writes HTML as one file with MathML, and an EPUB, each with a stylesheet when one is named', () => {
    const html = args('html', '/my.css')
    expect(html).toEqual(expect.arrayContaining(['--standalone', '--embed-resources', '--mathml']))
    expect(html).not.toContain('--number-sections')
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
    // Only LaTeX and what reads Markdown count for themselves, and only they keep the citations.
    expect(PANDOC_FORMATS.filter((format) => PANDOC_TRAITS[format].numbers !== 'text')).toEqual([
      'latex',
      'markdown',
    ])
    expect(PANDOC_FORMATS.filter((format) => PANDOC_TRAITS[format].captions === 'plain')).toEqual([
      'latex',
      'markdown',
    ])
    expect(
      PANDOC_FORMATS.filter((format) => PANDOC_TRAITS[format].citations !== 'formatted'),
    ).toEqual(['latex', 'markdown'])
    // The chapters of an e-book are files of their own, each with its footnotes from 1.
    expect(
      PANDOC_FORMATS.filter((format) => PANDOC_TRAITS[format].footnotes === 'chapter'),
    ).toEqual(['epub'])
    // Comments of the file itself are Word's alone.
    expect(PANDOC_FORMATS.filter((format) => PANDOC_TRAITS[format].comments === 'word')).toEqual([
      'docx',
    ])
  })
})

describe('biblatexStyle', () => {
  it('names the family of biblatex nearest to the project’s citation style', () => {
    expect(biblatexStyle('apa-7')).toBe('authoryear')
    expect(biblatexStyle('chicago-author-date')).toBe('authoryear')
    expect(biblatexStyle('chicago-notes')).toBe('verbose')
    expect(biblatexStyle('mla')).toBe('authortitle')
    expect(biblatexStyle('ieee')).toBe('numeric')
    expect(biblatexStyle('unknown')).toBe('authoryear')
  })
})

describe('filesFolder', () => {
  it('names the folder after the file, in plain letters', () => {
    expect(filesFolder('Arbeit.tex')).toBe('Arbeit-files')
    expect(filesFolder('Meine Übung (2).md')).toBe('Meine-Ubung-2-files')
    expect(filesFolder('.tex')).toBe('export-files')
    expect(filesFolder('論文.md')).toBe('export-files')
  })
})
