const fs = require('node:fs')
const path = require('node:path')
const { bytes, hex, hash, seal, unseal } = require('./crypto')
const { parseInvite } = require('./authority')
const { Session, nodeId, validColor, validName, validateDocument } = require('./session')
const { Blobs, fileName } = require('./blobs')
const Y = require('yjs')
const { atomic, localJson, unpackBytes, MAX_PROJECT, readBounded, readSecrets, decodeLegacy, encodeBackup, decodeBackup, ProjectStore, MAX_UPDATE, MAX_BLOB, MAX_BACKUP } = require('./storage')

class Vault {
  constructor (userData, safeStorage, sessionOptions = {}) {
    this.sessionOptions = sessionOptions
    this.dir = path.join(userData, 'secure-v2')
    this.projectsDir = path.join(this.dir, 'projects')
    this.configFile = path.join(userData, 'config.json')
    this.catalogFile = path.join(this.dir, 'catalog.json')
    Object.assign(this, readSecrets(path.join(this.dir, 'device.key'), safeStorage))
    fs.mkdirSync(this.projectsDir, { recursive: true, mode: 0o700 })
    let previous = {}
    try { previous = localJson(path.join(userData, 'settings.json'), {}) } catch (e) {
      console.warn(JSON.stringify({ event: 'legacy-catalog-invalid', error: e.message }))
    }
    const legacyProfile = previous.profile
    const profile = { id: this.device.id, name: validName(legacyProfile?.name) ? legacyProfile.name : '', color: validColor(legacyProfile?.color) ? legacyProfile.color : '#4a9eff' }
    this.catalog = localJson(this.catalogFile, { profile, projects: [], lastProjectId: null })
    if (this.catalog.profile?.id !== this.device.id || !validName(this.catalog.profile.name) || !validColor(this.catalog.profile.color) ||
        !Array.isArray(this.catalog.projects) || this.catalog.projects.some(p => !hex(p.id) || !hex(p.owner) || !validName(p.name) || (p.location && (typeof p.location !== 'string' || !path.isAbsolute(p.location))))) throw new Error('Invalid project catalog')
    this.older = Array.isArray(previous.projects) ? previous.projects.filter(p => p && typeof p.name === 'string') : []
    this.oldProjects = this.older.filter(p => typeof p.file === 'string').map(p => ({ name: p.name, file: p.file }))
    this.legacyDocDir = path.join(userData, 'projects')
  }
  saveCatalog () { atomic(this.catalogFile, Buffer.from(JSON.stringify(this.catalog))) }
  summary (project) { return { ...project, file: this.store(project.id).file } }
  appData () {
    return { settings: { ...this.catalog, projects: this.catalog.projects.filter(p => !p.hidden).map(p => this.summary(p)) },
      legacy: this.oldProjects, configFile: this.configFile, projectsDir: this.projectsDir }
  }
  setProfile (name, color) {
    if (!validName(name) || !validColor(color)) throw new Error('Invalid profile')
    Object.assign(this.catalog.profile, { name, color })
    this.saveCatalog()
    if (this.session) this.session.presence()
  }
  readConfig () {
    try { return readBounded(this.configFile, 128 * 1024).toString('utf8') } catch (e) { if (e.code === 'ENOENT') return null; throw e }
  }
  writeConfig (value) {
    if (typeof value !== 'string' || Buffer.byteLength(value) > 128 * 1024) throw new Error('Invalid settings size')
    const body = JSON.parse(value)
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid settings')
    atomic(this.configFile, Buffer.from(value))
  }
  store (id) {
    if (!hex(id)) throw new Error('Invalid project id')
    const location = this.catalog?.projects.find(p => p.id === id)?.location
    return new ProjectStore(location || path.join(this.projectsDir, id), id, this.key)
  }
  project (id) {
    const found = this.catalog.projects.find(p => p.id === id)
    if (!found) throw new Error('Unknown project')
    return found
  }
  create (name, { id = bytes().toString('hex'), owner = this.device.id, ticket, update, blobs, source } = {}) {
    if (!name || !validName(name) || !hex(id) || !hex(owner)) throw new Error('Invalid project')
    if (this.catalog.projects.length >= 512 || fs.existsSync(this.store(id).file)) throw new Error('Project already exists or project limit reached')
    const p = { id, owner, name }
    const store = this.store(id)
    if (source) {
      const archive = path.join(store.dir, 'legacy-original.nbb')
      const aad = Buffer.from('nbb-legacy-v2:' + id)
      atomic(archive, seal(this.key, source, aad), true)
      if (hash(unseal(this.key, readBounded(archive, MAX_UPDATE + 16420), aad)) !== hash(source)) throw new Error('Legacy backup verification failed')
    }
    const session = new Session({ ...p, device: this.device, store, ticket, profile: this.catalog.profile, ...this.sessionOptions })
    try {
      if (blobs) for (const blob of blobs.values()) session.blobs.put(blob)
      if (update) session.apply(update)
      this.catalog.projects.push(p)
      try { this.saveCatalog() } catch (e) { this.catalog.projects.pop(); throw e }
      return this.summary(p)
    } finally { session.close() }
  }
  join (code) {
    const ticket = parseInvite(code)
    const [id, owner] = ticket.body
    const existing = this.catalog.projects.find(p => p.id === id)
    if (!existing) return this.create('Shared project', { id, owner, ticket })
    if (existing.owner !== owner) throw new Error('Invitation owner differs from the pinned owner')
    if (this.session?.id === id) throw new Error('Close the project before changing its invitation')
    const store = this.store(id)
    const data = store.load()
    if (owner !== this.device.id) store.save({ ...data, ticket })
    existing.hidden = false
    this.saveCatalog()
    return this.summary(existing)
  }
  hide (id) {
    this.project(id).hidden = true
    if (this.catalog.lastProjectId === id) this.catalog.lastProjectId = null
    this.saveCatalog()
  }
  open (id, emit) {
    if (this.session) throw new Error('Close the current project before opening another')
    const project = this.project(id)
    const store = this.store(id)
    const session = new Session({ ...project, device: this.device, store, data: store.load(), profile: this.catalog.profile, ...this.sessionOptions })
    session.on('status', status => {
      const name = session.doc.getMap('meta').get('name')
      if (name && project.name !== name) {
        const previous = project.name
        project.name = name
        try { this.saveCatalog() } catch (e) {
          project.name = previous
          console.warn(JSON.stringify({ event: 'catalog-save', project: id, error: e.message }))
        }
      }
      emit({ id, status })
    })
    session.on('update', ({ update, origin }) => { if (origin !== 'renderer') emit({ id, update }) })
    const data = { update: session.snapshot, status: session.status() }
    this.catalog.lastProjectId = id
    this.saveCatalog()
    this.session = session
    session.start()
    return data
  }
  current (id) {
    if (!this.session || this.session.id !== id) throw new Error('Project is not open')
    return this.session
  }
  close (id, leave = true) {
    const session = this.current(id)
    this.session = null
    if (leave) { this.catalog.lastProjectId = null; this.saveCatalog() }
    return session.close()
  }
  async addAttachment (id, page, selected) {
    const session = this.current(id)
    if (!nodeId(page) || session.doc.getMap('nodes').get(page)?.get('type') !== 'page') throw new Error('Invalid attachment page')
    return this.storeAttachment(session, page, path.basename(selected), undefined, readBounded(selected, MAX_BLOB))
  }
  addFile (id, name, mime, data) {
    if (!validName(name, 4096) || typeof mime !== 'string' || !/^[a-z\d.+-]{1,95}\/[a-z\d.+-]{1,95}$/i.test(mime) ||
        !(data instanceof Uint8Array) || data.length < 1 || data.length > MAX_BLOB) throw new Error('Invalid attachment metadata or content')
    return this.storeAttachment(this.current(id), null, name, mime.toLowerCase(), Buffer.from(data))
  }
  storeAttachment (session, page, name, mime, data) {
    const digest = session.blobs.put(data)
    const clone = new Y.Doc()
    try {
      Y.applyUpdate(clone, session.snapshot)
      const vector = Y.encodeStateVector(clone)
      const attachment = bytes(12).toString('hex')
      const item = { page, hash: digest, size: data.length, name: fileName(name) }
      if (mime) item.mime = mime
      clone.getMap('attachments').set(attachment, item)
      session.apply(Y.encodeStateAsUpdate(clone, vector))
      return attachment
    } finally { clone.destroy() }
  }
  attachmentInfo (id, attachment) {
    const session = this.current(id)
    const legacy = session.doc.getMap('files').get(attachment)
    if (legacy && !session.doc.getMap('attachments').has(attachment)) return { name: fileName(legacy.get('name')), size: legacy.get('data').length, legacy: legacy.get('data') }
    return session.info(attachment)
  }
  attachmentData (id, item) {
    const data = item.legacy ? Buffer.from(item.legacy) : this.current(id).blobs.get(item.hash)
    if (!data || data.length !== item.size) throw new Error('Attachment is unavailable')
    return data
  }
  previewAttachment (id, attachment) {
    const item = this.attachmentInfo(id, attachment)
    if (item.size > 4 * 1024 * 1024) throw new Error('Image preview is limited to 4 MiB')
    const data = this.attachmentData(id, item)
    let type
    if (data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) type = 'image/png'
    else if (data.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) type = 'image/jpeg'
    else if (['GIF87a', 'GIF89a'].includes(data.toString('ascii', 0, 6))) type = 'image/gif'
    else if (data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') type = 'image/webp'
    if (!type) throw new Error('Unsupported preview format')
    return { type, data }
  }
  copyAttachment (id, attachment, destination) {
    atomic(destination, this.attachmentData(id, this.attachmentInfo(id, attachment)), true)
  }
  async export (id, password, destination) {
    const session = this.current(id)
    const blobs = new Map()
    for (const item of session.doc.getMap('attachments').values()) {
      if (blobs.has(item.hash)) continue
      const data = session.blobs.get(item.hash)
      if (!data || data.length !== item.size) throw new Error('Wait for all attachments before exporting')
      blobs.set(item.hash, data.toString('base64'))
    }
    const value = { v: 2, id, owner: session.owner, name: session.doc.getMap('meta').get('name') || session.name,
      update: session.snapshot.toString('base64'), blobs: [...blobs] }
    const backup = await encodeBackup(value, password)
    atomic(destination, backup, true)
  }
  async readBackup (file, password) {
    const data = await decodeBackup(readBounded(file, MAX_BACKUP), password)
    const doc = new Y.Doc()
    try {
      Y.applyUpdate(doc, data.update)
      validateDocument(doc)
      const manifest = new Set()
      for (const item of doc.getMap('attachments').values()) {
        if (data.blobs.get(item.hash)?.length !== item.size) throw new Error('Backup attachment is missing')
        manifest.add(item.hash)
      }
      if (manifest.size !== data.blobs.size) throw new Error('Unexpected backup attachment')
    } finally { doc.destroy() }
    return data
  }
  async restore (file, password, id) {
    const data = await this.readBackup(file, password)
    if (!id) return this.create(data.name || 'Restored project', { update: data.update, blobs: data.blobs })
    const session = this.current(id)
    if (data.id !== id || data.owner !== session.owner) throw new Error('Backup belongs to a different project')
    for (const blob of data.blobs.values()) session.blobs.put(blob)
    session.apply(data.update)
    session.changed()
    return this.summary(this.project(id))
  }
  migrate (file) {
    const source = readBounded(file, MAX_UPDATE + 16392)
    let data
    if (path.extname(file).toLowerCase() === '.ydoc') {
      const legacy = this.older.find(item => nodeId(item.id) && hex(item.key) &&
        path.resolve(file).toLowerCase() === path.join(this.legacyDocDir, item.id + '.ydoc').toLowerCase())
      if (!legacy) throw new Error('The legacy document is outside its original profile or has no project entry')
      data = { name: legacy.name.slice(0, 160), update: source }
    } else data = decodeLegacy(source)
    return this.create(data.name || 'Imported project', { update: data.update, source })
  }
  relocate (id, destination) {
    const session = this.current(id)
    const project = this.project(id)
    const location = path.join(fs.realpathSync(destination), 'nbb-project-' + id)
    if (location === session.store.dir) return this.summary(project)
    fs.mkdirSync(location)
    const target = new ProjectStore(location, id, this.key)
    const copy = (from, to, max) => {
      const data = readBounded(from, max)
      atomic(to, data, true)
      if (hash(readBounded(to, max)) !== hash(data)) throw new Error('Relocation verification failed')
    }
    copy(session.store.file, target.file, MAX_PROJECT)
    target.load()
    const managedFiles = [
      ['blobs', /^[a-f0-9]{64}\.(blob|part)$/, MAX_BLOB + 8192],
      ['history', /^\d{13}-[a-f0-9]{8}\.nbb$/, MAX_PROJECT]
    ]
    for (const [folder, pattern, limit] of managedFiles) {
      const from = path.join(session.store.dir, folder)
      if (!fs.existsSync(from)) continue
      for (const name of fs.readdirSync(from).filter(name => pattern.test(name))) copy(path.join(from, name), path.join(location, folder, name), limit)
    }
    for (const [name, limit] of [['confirmed', 128], ['legacy-original.nbb', MAX_UPDATE + 16420]]) {
      const from = path.join(session.store.dir, name)
      if (fs.existsSync(from)) copy(from, path.join(location, name), limit)
    }
    const previous = project.location
    project.location = location
    try { this.saveCatalog() } catch (e) { project.location = previous; throw e }
    session.store = target
    session.blobs = new Blobs(path.join(location, 'blobs'), target.key)
    return this.summary(project)
  }
  recover (id) {
    const project = this.project(id)
    const store = this.store(id)
    const data = store.contentOnly()
    const update = unpackBytes(data.update)
    const doc = new Y.Doc()
    try {
      Y.applyUpdate(doc, update)
      validateDocument(doc)
      const source = new Blobs(path.join(store.dir, 'blobs'), store.key)
      const blobs = new Map()
      for (const item of doc.getMap('attachments').values()) {
        const blob = source.get(item.hash)
        if (!blob || blob.length !== item.size) throw new Error('Recovery attachment is unavailable')
        blobs.set(item.hash, blob)
      }
      return this.create(project.name.slice(0, 145) + ' (recovered)', { update, blobs })
    } finally { doc.destroy() }
  }
}
module.exports = { Vault }
