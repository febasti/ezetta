import { describe, expect, it } from 'vitest'
import { whereabouts } from './whereabouts'

const mac = {
  home: '/Users/anna',
  documents: '/Users/anna/Documents',
  desktop: '/Users/anna/Desktop',
  downloads: '/Users/anna/Downloads',
  appData: '/Users/anna/Library/Application Support/Ezetta',
}
const linux = {
  home: '/home/anna',
  documents: '/home/anna/Dokumente',
  desktop: '/home/anna/Schreibtisch',
  downloads: '/home/anna',
  appData: '/home/anna/.config/Ezetta',
}
const windows = {
  home: 'C:\\Users\\Anna',
  documents: 'C:\\Users\\Anna\\Documents',
  desktop: 'C:\\Users\\Anna\\Desktop',
  downloads: 'C:\\Users\\Anna\\Downloads',
  appData: 'C:\\Users\\Anna\\AppData\\Roaming\\Ezetta',
}

describe('where a project lies', () => {
  it('names the folders of the writer without the project’s own', () => {
    expect(whereabouts('/Users/anna/Documents/Promotion/Dissertation', mac)).toEqual({
      kind: 'computer',
      known: 'documents',
      folders: ['Promotion'],
    })
    expect(whereabouts('/Users/anna/Desktop/Exposé', mac)).toEqual({
      kind: 'computer',
      known: 'desktop',
      folders: [],
    })
    expect(whereabouts('/Users/anna/Texte/2026/Exposé', mac)).toEqual({
      kind: 'computer',
      folders: ['Texte', '2026'],
    })
    // Right in the home folder, which has a name too.
    expect(whereabouts('/Users/anna/Exposé', mac)).toEqual({ kind: 'computer', folders: ['anna'] })
    expect(whereabouts('/srv/texte/Exposé', linux)).toEqual({
      kind: 'computer',
      folders: ['srv', 'texte'],
    })
  })

  it('takes a folder with a longer name for another one', () => {
    expect(whereabouts('/Users/anna/Documents alt/Exposé', mac)).toEqual({
      kind: 'computer',
      folders: ['Documents alt'],
    })
    expect(whereabouts('/Users/annabel/Exposé', mac).folders).toEqual(['Users', 'annabel'])
  })

  it('names a cloud service, never the account', () => {
    const library = '/Users/anna/Library'
    expect(
      whereabouts(`${library}/Mobile Documents/com~apple~CloudDocs/Aufsätze/Fahrpläne`, mac),
    ).toEqual({ kind: 'cloud', name: 'iCloud Drive', folders: ['Aufsätze'] })
    expect(
      whereabouts(`${library}/CloudStorage/GoogleDrive-anna@example.com/Ablage/Fahrpläne`, mac),
    ).toEqual({ kind: 'cloud', name: 'Google Drive', folders: ['Ablage'] })
    expect(whereabouts(`${library}/CloudStorage/OneDrive-Personal/Fahrpläne`, mac)).toEqual({
      kind: 'cloud',
      name: 'OneDrive',
      folders: [],
    })
    expect(whereabouts('/home/anna/Nextcloud/Uni/Fahrpläne', linux)).toEqual({
      kind: 'cloud',
      name: 'Nextcloud',
      folders: ['Uni'],
    })
    expect(whereabouts('C:\\Users\\Anna\\iCloudDrive\\Fahrpläne', windows)).toEqual({
      kind: 'cloud',
      name: 'iCloud Drive',
      folders: [],
    })
  })

  it('names a drive on every system', () => {
    const drive = { kind: 'drive', name: 'Archiv', folders: ['Vorträge'] }
    expect(whereabouts('/Volumes/Archiv/Vorträge/Uhren', mac)).toEqual(drive)
    expect(whereabouts('/media/anna/Archiv/Vorträge/Uhren', linux)).toEqual(drive)
    expect(whereabouts('/run/media/anna/Archiv/Vorträge/Uhren', linux)).toEqual(drive)
    expect(whereabouts('/mnt/Archiv/Vorträge/Uhren', linux)).toEqual(drive)
    expect(whereabouts('\\\\Archiv\\Vorträge\\Uhren', windows)).toEqual(drive)
    expect(whereabouts('E:\\Vorträge\\Uhren', windows)).toEqual({ ...drive, name: 'E:' })
    // The drive the system is on is the computer itself.
    expect(whereabouts('C:\\Texte\\Uhren', windows)).toEqual({
      kind: 'computer',
      folders: ['C:', 'Texte'],
    })
  })

  it('does not tell capitals apart on Windows', () => {
    expect(whereabouts('c:\\users\\anna\\documents\\Uni\\Uhren', windows)).toEqual({
      kind: 'computer',
      known: 'documents',
      folders: ['Uni'],
    })
  })

  it('passes over a known folder this system has not', () => {
    expect(whereabouts('/home/anna/Texte/Uhren', linux)).toEqual({
      kind: 'computer',
      folders: ['Texte'],
    })
  })

  it('does not lead into the app’s own folder', () => {
    expect(whereabouts(`${mac.appData}/examples/de`, mac)).toEqual({ kind: 'app', folders: [] })
  })
})
