const { app, BrowserWindow, ipcMain, shell, Menu, dialog, protocol, safeStorage, clipboard, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { Vault } = require('./desktop/vault')
const { hex } = require('./desktop/crypto')
const { nodeId } = require('./desktop/session')
const { fileName } = require('./desktop/blobs')
const { atomic, MAX_UPDATE } = require('./desktop/storage')

const HOME = 'nbb://app/index.html'
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: blob:; font-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'"
const staticFiles = new Map([
  ['/index.html', 'text/html; charset=utf-8'],
  ['/app.bundle.css', 'text/css; charset=utf-8'],
  ['/app.bundle.js', 'text/javascript; charset=utf-8']
])
const filter = [{ name: 'NotionButBetter project', extensions: ['nbb'] }]
const profile = app.commandLine.getSwitchValue('profile')
if (profile && !/^[a-zA-Z0-9_-]{1,32}$/.test(profile)) throw new Error('Invalid profile name')
if (profile) app.setPath('userData', path.join(app.getPath('userData'), 'profiles', profile))
app.setAppUserModelId('com.nbb.app')
protocol.registerSchemesAsPrivileged([{ scheme: 'nbb', privileges: { standard: true, secure: true } }])

let win, vault, closing
let permitWindowClose = false
function internal (event) {
  return win && !win.isDestroyed() && event.sender === win.webContents &&
    event.senderFrame && event.senderFrame === win.webContents.mainFrame && event.senderFrame.url === HOME
}
function handle (name, count, handler) {
  ipcMain.handle('nbb:' + name, (event, ...args) => {
    if (!internal(event) || args.length !== count) throw new Error('Invalid application IPC call')
    return handler(...args)
  })
}
function external (url) {
  try {
    if (url.length > 2048) return
    const parsed = new URL(url)
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password && parsed.hostname) {
      shell.openExternal(parsed.href).catch(e => console.warn(JSON.stringify({ event: 'external-url', error: e.message })))
    }
  } catch (e) { console.warn(JSON.stringify({ event: 'invalid-url', error: e.message })) }
}
async function openFile (title, filters) {
  const result = await dialog.showOpenDialog(win, { title, filters, properties: ['openFile'] })
  return result.canceled ? null : result.filePaths[0]
}
async function saveFile (title, defaultPath, filters) {
  const result = await dialog.showSaveDialog(win, { title, defaultPath, filters, properties: ['showOverwriteConfirmation'] })
  return result.canceled ? null : result.filePath
}
function workspace (id) {
  if (!hex(id)) throw new Error('Invalid project id')
  return vault.current(id)
}
function emit (value) { if (win && !win.isDestroyed()) win.webContents.send('nbb:workspace', value) }

function register () {
  handle('catalog', 0, () => vault.appData())
  handle('profile', 2, (name, color) => vault.setProfile(name, color))
  handle('config', 0, () => vault.readConfig())
  handle('writeConfig', 1, text => vault.writeConfig(text))
  handle('revealConfig', 0, () => shell.showItemInFolder(vault.configFile))
  handle('revealProjects', 0, () => shell.openPath(vault.projectsDir))
  handle('revealProject', 1, id => shell.showItemInFolder(vault.summary(vault.project(id)).file))
  handle('create', 1, name => vault.create(name))
  handle('join', 1, code => vault.join(code))
  handle('hide', 1, id => vault.hide(id))
  handle('open', 1, id => vault.open(id, emit))
  handle('close', 1, id => vault.close(id))
  handle('update', 2, (id, update) => {
    if (!(update instanceof Uint8Array) || !update.length || update.length > MAX_UPDATE) throw new Error('Invalid document IPC payload')
    const active = workspace(id)
    active.apply(update, 'renderer')
    return active.status()
  })
  handle('finishClose', 2, (id, proceed) => {
    workspace(id)
    if (!closing || typeof proceed !== 'boolean') throw new Error('No pending window close')
    clearTimeout(closing)
    closing = null
    if (proceed) { permitWindowClose = true; win.close() }
  })
  handle('presence', 2, (id, page) => {
    if (page !== null && !nodeId(page)) throw new Error('Invalid page id')
    const active = workspace(id)
    active.page = page
    active.presence()
  })
  handle('invite', 1, id => {
    const active = workspace(id)
    const code = active.authority.issue()
    active.changed()
    return code
  })
  handle('revoke', 2, (id, invite) => workspace(id).revokeInvite(invite))
  handle('decideAdmission', 4, (id, invite, device, approved) => workspace(id).decideAdmission(invite, device, approved))
  handle('removeMember', 2, (id, member) => {
    const active = workspace(id)
    active.authority.remove(member)
    active.refreshPeers()
  })
  handle('attach', 2, async (id, page) => {
    workspace(id)
    if (!nodeId(page)) throw new Error('Invalid page id')
    const file = await openFile('Add attachment')
    if (!file) return false
    await vault.addAttachment(id, page, file)
    return true
  })
  handle('addFile', 4, (id, name, mime, data) => vault.addFile(id, name, mime, data))
  handle('exportPage', 4, async (id, title, extension, content) => {
    workspace(id)
    if (!['md', 'html', 'json'].includes(extension) || typeof title !== 'string' || title.length > 4096 ||
        typeof content !== 'string' || Buffer.byteLength(content) > MAX_UPDATE) throw new Error('Invalid page export')
    const file = await saveFile('Export page', fileName(title || 'page') + '.' + extension, [{ name: 'Page export', extensions: [extension] }])
    if (!file) return false
    workspace(id)
    atomic(file, Buffer.from(content), true)
    return true
  })
  handle('previewAttachment', 2, (id, attachment) => {
    workspace(id)
    if (!nodeId(attachment)) throw new Error('Invalid attachment id')
    return vault.previewAttachment(id, attachment)
  })
  handle('exportAttachment', 2, async (id, attachment) => {
    if (!nodeId(attachment)) throw new Error('Invalid attachment id')
    workspace(id)
    const item = vault.attachmentInfo(id, attachment)
    const file = await saveFile('Save attachment', item.name)
    if (!file) return false
    vault.copyAttachment(id, attachment, file)
    return true
  })
  handle('backup', 2, async (id, password) => {
    workspace(id)
    const file = await saveFile('Create protected backup', 'NotionButBetter-backup.nbb', filter)
    if (!file) return false
    await vault.export(id, password, file)
    return true
  })
  handle('restore', 2, async (id, password) => {
    if (id !== null) workspace(id)
    const file = await openFile('Restore protected backup', filter)
    return file ? vault.restore(file, password, id) : null
  })
  handle('relocate', 1, async id => {
    workspace(id)
    const result = await dialog.showOpenDialog(win, { title: 'Choose project storage folder', properties: ['openDirectory', 'createDirectory'] })
    return result.canceled ? null : vault.relocate(id, result.filePaths[0])
  })
  handle('migrate', 0, async () => {
    const file = await openFile('Import legacy project as a new secure workspace', [{ name: 'Legacy project', extensions: ['nbb', 'ydoc'] }])
    return file ? vault.migrate(file) : null
  })
  handle('recover', 1, id => vault.recover(id))
  handle('copy', 1, value => {
    if (typeof value !== 'string' || value.length > 32_768) throw new Error('Invalid clipboard text')
    clipboard.writeText(value)
  })
}

function createWindow () {
  win = new BrowserWindow({
    width: 1300, height: 820, minWidth: 900, minHeight: 560, backgroundColor: '#191919',
    title: 'NotionButBetter', autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), nodeIntegration: false, contextIsolation: true,
      sandbox: true, webSecurity: true, webviewTag: false, devTools: !app.isPackaged, spellcheck: false
    }
  })
  Menu.setApplicationMenu(null)
  const contents = win.webContents
  contents.on('will-navigate', event => event.preventDefault())
  contents.on('will-frame-navigate', event => event.preventDefault())
  contents.on('will-attach-webview', event => event.preventDefault())
  contents.setWindowOpenHandler(({ url }) => { external(url); return { action: 'deny' } })
  contents.on('render-process-gone', () => {
    if (vault.session) Promise.resolve(vault.close(vault.session.id, false)).catch(console.error)
  })
  win.on('close', event => {
    if (!vault.session || permitWindowClose) return
    event.preventDefault()
    if (closing) return
    const id = vault.session.id
    closing = setTimeout(async () => {
      closing = null
      if (!vault.session || vault.session.id !== id) return
      const result = await dialog.showMessageBox(win, { type: 'warning',
        message: 'NotionButBetter could not confirm that all edits were saved.',
        buttons: ['Keep open', 'Close anyway'], cancelId: 0, defaultId: 0 })
      if (result.response === 1) { permitWindowClose = true; win.close() }
    }, 5000)
    contents.send('nbb:closing', id)
  })
  win.loadURL(HOME)
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => { if (win && !win.isDestroyed()) { win.restore(); win.focus() } })
  app.whenReady().then(() => {
    vault = new Vault(app.getPath('userData'), safeStorage)
    protocol.handle('nbb', request => {
      const url = new URL(request.url)
      const mime = staticFiles.get(url.pathname)
      if (request.method !== 'GET' || url.host !== 'app' || url.search || !mime) return new Response(null, { status: 404 })
      return new Response(fs.readFileSync(path.join(__dirname, 'renderer', url.pathname.slice(1))), {
        headers: { 'Content-Type': mime, 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff' }
      })
    })
    session.defaultSession.setPermissionCheckHandler(() => false)
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
    session.defaultSession.on('will-download', event => event.preventDefault())
    register()
    createWindow()
  }).catch(error => {
    console.error(error)
    dialog.showErrorBox('NotionButBetter could not start', error.message)
    app.quit()
  })
  app.on('before-quit', event => {
    if (!vault?.session) return
    event.preventDefault()
    const active = vault.session
    Promise.resolve(vault.close(active.id, false)).catch(console.error).finally(() => app.quit())
    setTimeout(() => app.exit(0), 3000).unref()
  })
  app.on('window-all-closed', () => app.quit())
}
