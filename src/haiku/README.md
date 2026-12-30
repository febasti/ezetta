# Ezetta on Haiku

Haiku has no Electron. Everything else the app is made of runs there: Node, WebKit (as a part of the
system) and Typst. So the app is the same one, with the same `src/core`, `src/main` and `src/renderer`,
and this folder is what stands in for Electron.

| File                                                               | What it does                                                                                                                                           |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `electron.ts`                                                      | The part of Electron that `src/main` uses. The build puts it in the place of `electron`. `electron.test.ts` finds what is missing in it.               |
| `server.ts`                                                        | Serves the page, the project's images and the calls of the IPC contract to the window, and to nobody else on the computer.                             |
| `page.ts`, `haiku.css`, `controls.css`, `widgets.css`, `marks.css` | What `src/preload` is for Electron, and the few things Haiku's web view draws differently.                                                             |
| `stay.ts`                                                          | Keeps the window on the app's page: a dropped file does not open in it, and a link goes to the browser.                                                |
| `savePath.ts`                                                      | Asks again when a name typed without its ending is one that is there already with it.                                                                  |
| `system.ts`                                                        | Haiku's `src/shared/system.ts`: the names of the modifier keys, and where the images are.                                                              |
| `icons.ts`, `iconNames.ts`, `icons/`                               | Haiku's `src/shared/icons.ts`: the app's icons as Haiku draws them, and which is which.                                                                |
| `nativeWindow.ts`, `lines.ts`                                      | The host's side of the talk with the window: a line for each message, over standard input and output.                                                  |
| `native/`                                                          | The window, in C++ with the Be API: a menu bar, a WebKit view, file panels, alerts, context menus, the clipboard. It starts the host and ends with it. |

## Building

`npm run build:haiku` makes `out-haiku/` on any system. The window is compiled on Haiku, and packaged
there with everything else by `native/package.sh`, which says what it needs.

Without the window, `node out-haiku/main/index.js` prints an address that a browser can open: enough to
work on the host on another system. `EZETTA_USER_DATA` names a folder of its own for the settings.

`npm run test:haiku` builds it and tries it in this way, in a window of Electron's Chromium (`tests/haiku`):
that it opens, its search bar, and that nothing leads away from its page. What Haiku's own window and
WebKit do is tried by hand on Haiku only. The unit tests of this folder run with all the others.

## Typst

The app needs Typst 0.15 (`typst eval`, variable fonts). As long as HaikuPorts has an older one, the
package brings its own, built for the target `x86_64-unknown-haiku`.

## Menu bar

The page describes the menus (`haikuLayout` in `src/renderer/lib/appMenu.svelte.ts`), as it does on
macOS, and the window shows them. The page has the keys before the menus have them, so a shortcut in a
menu is there to be read. What needs Pandoc is grey there, see "Known gaps" below.

## Icons

`python3 src/haiku/icons/draw.py` draws them, as SVG, in the style of Saijiki. Haiku's WebKit draws an
SVG without its gradients, so the build makes pictures of them (`vite.haiku-icons.ts`), for the light and
for the dark theme. A new icon of the app keeps its line icon here until it is drawn: add it to
`draw.py`, and to `iconNames.ts` if the two have different names.

`python3 src/haiku/icons/symbols.py` draws the symbols a group can have, each with one colour left open for
that of the group. The build puts them beside each other, a strip for each colour and theme (`symbols/` in
the page's files), and the page loads a strip when it shows a symbol in that colour.

## Look

`haiku.css` gives the surfaces the look of Haiku's own windows: the toolbar's bevel, the columns that lie
higher than the text, tabs, square corners, and dialogs in the frame of a window. It is loaded before
the app's styles, so its rules say `!important`; the colours of the app's themes stay in
`src/renderer/ui/foundation.css`. A `Segmented` with `views` chooses between the views of a pane, and is
a row of tabs here.

A dialog has one bar over both of its parts, with its title and a button that closes it
(`ui/kit/Dialog.svelte`). In Export the tools of the preview stand in that bar.

Outside the toolbar, buttons say in a word what they do: `IconButton` has a `word` that takes the place of
its icon here, and a filled `Button` leaves its icon out. The find bar has check boxes for its options.

`controls.css` does the same for the app's own menus and what opens them. The check mark, the triangles,
the caps of the modifier keys and the window's frame are drawn pixel by pixel in `icons/marks.py`, which
writes `marks.css`.

`widgets.css` is for the small windows at the caret (a citation, a cross-reference, a link, a formula, the
menus of `@` and `/`): a picture before a large field, the list right under it, and at the foot what the
next key does. The parts only Haiku has are made in `src/renderer/features/editor/cardParts.ts`. A
footnote in its card is a white sheet and nothing else.

`controls.css` draws the buttons, fields and choices too. A choice of names in a form (`data-names` on
`Segmented`) is a group of radio buttons there, one in a narrow pane or a bar stays a row of buttons,
and one between views (`data-views`) is a row of tabs. The lists of `Select` are the app's own menus on
Haiku: the ones WebKit opens take a choice only at the second click.

## Focus

Haiku's WebKit takes the focus from its view whenever the page's focus leaves an element
(`ChromeClientHaiku::focusedElementChanged`), and the page then thinks that its window has gone: a menu
closed as soon as it was open. `PageView` in `native/MainWindow.cpp` keeps the focus.

## Drawing

Haiku's WebKit (1.10.0) paints the whole window whenever the page may have changed: for every key, and
twice a second for the caret of its own that CodeMirror hides. `native/WebKitRedraw.cpp` stands before
three of its functions, so that only what changed is painted. The right place for this is WebKit:
`ChromeClientHaiku::triggerRenderingUpdate` should bring the page up to date without painting all of it,
and `BWebPage::scroll` should show what it has moved. Once it does, the file can go.

## Testing in an emulator

Use a recent QEMU. Without hardware virtualization, version 8.2 ended Ezetta, Node and `jsc` now and
then in the middle of compiled JavaScript (`jsc` with a heavy load: in half of the runs); version 11.2
never did (13 runs of `jsc`, 95,000 keys in Ezetta).

## Known gaps

- Spelling, grammar and synonyms need the checker (`native/proof`, in Rust), its data and the thesaurus
  files. The checker has not been built for Haiku, and the package brings none of the three.
- Pandoc comes with the app as WebAssembly on the other systems. `native/package.sh` does not bring its
  file yet, so the import and the export through Pandoc stay grey in the menus (`never` in
  `appMenu.svelte.ts`).
- The search in the PDFs needs a window of Electron's that runs its model, so the settings have no
  page for it here.
- There is no sandbox around the page, as Electron has one on the other systems: Haiku's WebKit runs the
  page in the window's own process. This is accepted for Haiku only. The page has the same content policy
  as elsewhere, its requests are checked in the same way, and nothing leads away from it; but harmful code
  that came in through a fault in WebKit would have all the rights of the person who runs the app. The
  download page and the release notes of the Haiku version say so.
- libuv has no file events on Haiku, so the project's files are looked at once a second.
- Once, "No backup" was missing from the status bar after a start. Its text was not in the page at all,
  so it was not a matter of drawing; it did not happen again in the starts after it.
- Never tried: a real computer, dropping files on Haiku's own window, Zotero, a German keyboard.
