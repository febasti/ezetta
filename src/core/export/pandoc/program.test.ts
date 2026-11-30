import { describe, expect, it } from 'vitest'
import { pandocArgs, pandocCandidates, pandocSupported, parsePandocVersion } from './program'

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
        referenceDoc: '/styles.docx',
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
})
