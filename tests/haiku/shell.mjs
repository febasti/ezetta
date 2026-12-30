// A bare window for the tests of the Haiku build: it opens the address the host prints, as the
// window on Haiku does. It guards nothing, so what the page itself keeps out is seen.
import { app, BrowserWindow } from 'electron'

app.whenReady().then(() => {
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  void window.loadURL(process.env['HAIKU_PAGE'])
})
