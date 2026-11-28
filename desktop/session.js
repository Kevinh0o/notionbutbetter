const { EventEmitter } = require('node:events')
const { performance } = require('node:perf_hooks')
const Y = require('yjs')
const { Authority } = require('./authority')
const { bytes, hex } = require('./crypto')
const { Peer, TYPE, VERSION, json } = require('./wire')
const { MAX_UPDATE, MAX_BLOB, unpackBytes } = require('./storage')
const { Blobs, MAX_FILES, CHUNK, validAttachment } = require('./blobs')
const { connect, MAX_PEERS } = require('../renderer/netproc')

const CHUNK_HEAD = 40
const VECTOR_MAX = 128 * 1024
const LIMIT = 60_000
const validColor = color => typeof color === 'string' && /^#[a-f0-9]{6}$/i.test(color)
const validName = (name, max = 160) => typeof name === 'string' && name.length <= max
const nodeId = id => typeof id === 'string' && /^[a-f0-9]{12,32}$/.test(id)
const map = value => value instanceof Y.Map
const text = value => value instanceof Y.Text
const finite = value => typeof value === 'number' && Number.isFinite(value)
const booleanIfSet = (type, key) => !type.has(key) || typeof type.get(key) === 'boolean'
const keysAre = (type, keys) => [...type.keys()].every(key => keys.includes(key))
const NODE_KEYS = ['type', 'parent', 'title', 'icon', 'order', 'placement', 'trashed', 'cover', 'description', 'favorite', 'wide', 'locked', 'template', 'quick', 'created', 'updated', 'fields', 'views', 'values']
const BLOCK_TYPES = ['text', 'h1', 'h2', 'h3', 'bullet', 'todo', 'quote', 'code', 'callout', 'divider', 'toc', 'equation', 'columns', 'pagelink', 'file']
const FIELD_TYPES = ['text', 'number', 'select', 'multi', 'status', 'date', 'checkbox', 'url', 'email', 'person', 'file', 'formula', 'rollup', 'relation', 'created', 'updated', 'id']
const VIEW_TYPES = ['table', 'board', 'gallery', 'list', 'calendar', 'timeline']
const optional = (m, k, test) => !m.has(k) || test(m.get(k))
const list = (data, limit, test) => Array.isArray(data) && data.length <= limit && data.every(test)
const names = value => validName(value, 4096)
const nodeRefs = value => list(value, 512, nodeId)
const plain = value => value && Object.getPrototypeOf(value) === Object.prototype
function dbDefinition (value, variants) {
  if (!plain(value) || !nodeId(value.id) || !names(value.name) || !variants.includes(value.type)) return false
  for (const [key, entry] of Object.entries(value)) {
    if (key === 'options') { if (!list(entry, 512, names)) return false }
    else if (key === 'hidden') { if (!nodeRefs(entry)) return false }
    else if (!['id', 'name', 'type', 'filter', 'sort', 'group', 'left', 'right', 'operator', 'source', 'relation', 'amount'].includes(key) || !names(entry)) return false
  }
  return true
}
function nodeMetadata (node) {
  return optional(node, 'cover', v => typeof v === 'string' && (/^(dawn|forest|dusk|night|sand|sea)?$/.test(v) || /^file:[a-f0-9]{12,32}$/.test(v))) &&
    optional(node, 'description', v => validName(v, 8192)) &&
    ['favorite', 'wide', 'locked', 'template'].every(k => booleanIfSet(node, k)) &&
    ['created', 'updated'].every(k => optional(node, k, v => Number.isSafeInteger(v) && v >= 0 && v <= 8640000000000000)) &&
    optional(node, 'quick', nodeRefs) && optional(node, 'fields', v => list(v, 256, x => dbDefinition(x, FIELD_TYPES))) &&
    optional(node, 'views', v => list(v, 128, x => dbDefinition(x, VIEW_TYPES))) &&
    optional(node, 'values', v => map(v) && v.size <= 256 && [...v].every(([id, value]) => nodeId(id) && names(value)))
}
function validHistory (entry) {
  if (!plain(entry) || !Number.isSafeInteger(entry.at) || !validName(entry.author) || !validName(entry.json, 2 * 1024 * 1024)) return false
  try { return list(JSON.parse(entry.json), 10_000, block => plain(block) && BLOCK_TYPES.includes(block.type) &&
    validName(block.text, 512 * 1024) && (!block.text2 || validName(block.text2, 512 * 1024)) && (!block.ref || nodeId(block.ref))) } catch { return false }
}
const TASK_KEYS = ['board', 'title', 'status', 'priority', 'assignee', 'due', 'order', 'desc', 'trashed']
const BLOCK_KEYS = ['id', 'type', 'checked', 'text', 'order', 'deleted', 'text2', 'ref']

function validateDocument (doc) {
  if (doc.store.pendingStructs || doc.store.pendingDs) throw new Error('Incomplete document update')
  for (const key of doc.share.keys()) {
    if (key.startsWith('h:') && nodeId(key.slice(2))) {
      if (!list(doc.getArray(key).toArray(), 120, validHistory)) throw new Error('Invalid page history')
      continue
    }
    if (key.startsWith('b:') && nodeId(key.slice(2))) {
      const blocks = doc.getArray(key)
      if (blocks.length > 10_000) throw new Error('Too many blocks on a page')
      const ids = new Set()
      for (const block of blocks.toArray()) {
        if (!map(block) || !keysAre(block, BLOCK_KEYS) || !nodeId(block.get('id')) || ids.has(block.get('id')) || !text(block.get('text')) ||
            block.get('text').length > 512 * 1024 ||
            !BLOCK_TYPES.includes(block.get('type')) || !optional(block, 'ref', v => v === '' || nodeId(v)) ||
            !optional(block, 'text2', value => text(value) && value.length <= 512 * 1024) ||
            !booleanIfSet(block, 'checked') || !booleanIfSet(block, 'deleted') ||
            (block.has('order') && !finite(block.get('order')))) throw new Error('Invalid document block')
        ids.add(block.get('id'))
      }
      continue
    }
    if (!['nodes', 'tasks', 'members', 'meta', 'attachments', 'comments', 'files'].includes(key)) throw new Error('Unknown document collection')
    const collection = doc.getMap(key)
    if (collection.size > (key === 'attachments' ? MAX_FILES : 10_000)) throw new Error('Too many document entries')
    for (const [id, item] of collection) {
      let valid = false
      if (key === 'nodes') valid = nodeId(id) && map(item) && keysAre(item, NODE_KEYS) && booleanIfSet(item, 'trashed') && ['folder', 'page', 'board', 'database'].includes(item.get('type')) && nodeMetadata(item) &&
        (item.get('parent') == null || nodeId(item.get('parent'))) && validName(item.get('title'), 4096) &&
        validName(item.get('icon'), 64) && finite(item.get('order')) &&
        (!item.has('placement') || (Array.isArray(item.get('placement')) && item.get('placement').length === 2 &&
          (item.get('placement')[0] === null || nodeId(item.get('placement')[0])) && finite(item.get('placement')[1])))
      if (key === 'tasks') valid = nodeId(id) && map(item) && keysAre(item, TASK_KEYS) && booleanIfSet(item, 'trashed') &&
        nodeId(item.get('board')) && validName(item.get('title'), 4096) &&
        (!item.has('status') || ['todo','doing','review','done'].includes(item.get('status'))) &&
        (!item.has('priority') || ['low','mid','high'].includes(item.get('priority'))) &&
        (!item.has('assignee') || item.get('assignee') === '' || nodeId(item.get('assignee')) || hex(item.get('assignee'))) &&
        (!item.has('due') || (typeof item.get('due') === 'string' && /^(?:\d{4,6}-\d{2}-\d{2})?$/.test(item.get('due')))) &&
        (!item.has('order') || finite(item.get('order'))) &&
        (!item.has('desc') || (text(item.get('desc')) && item.get('desc').length <= 512 * 1024))
      if (key === 'members') valid = (nodeId(id) || hex(id)) && validName(item?.name) && validColor(item?.color)
      if (key === 'meta') valid = id === 'name' && validName(item)
      if (key === 'attachments') valid = nodeId(id) && validAttachment(item)
      if (key === 'comments') valid = nodeId(id) && map(item) && keysAre(item, ['page', 'author', 'authorId', 'body', 'at', 'resolved']) &&
        nodeId(item.get('page')) && validName(item.get('author')) && (nodeId(item.get('authorId')) || hex(item.get('authorId'))) &&
        validName(item.get('body'), 16384) && Number.isSafeInteger(item.get('at')) && booleanIfSet(item, 'resolved')
      if (key === 'files') valid = nodeId(id) && map(item) && keysAre(item, ['name', 'mime', 'data']) &&
        validName(item.get('name'), 4096) && validName(item.get('mime'), 256) && item.get('data') instanceof Uint8Array && item.get('data').length <= MAX_BLOB
      if (!valid) throw new Error('Invalid document entry: ' + key)
    }
  }
}

function trainHeader (id, offset, size, chunk) {
  const out = Buffer.alloc(CHUNK_HEAD + chunk.length)
  Buffer.from(id, 'hex').copy(out)
  out.writeUInt32BE(offset, 32)
  out.writeUInt32BE(size, 36)
  chunk.copy(out, CHUNK_HEAD)
  return out
}
function readChunk (body, limit) {
  if (body.length < CHUNK_HEAD + 1 || body.length > CHUNK_HEAD + CHUNK) throw new Error('Invalid chunk size')
  const id = body.subarray(0, 32).toString('hex')
  const offset = body.readUInt32BE(32)
  const size = body.readUInt32BE(36)
  const chunk = body.subarray(CHUNK_HEAD)
  if (!size || size > limit || offset >= size || offset % CHUNK || chunk.length !== Math.min(CHUNK, size - offset)) throw new Error('Invalid chunk range')
  return { id, offset, size, chunk }
}

class Session extends EventEmitter {
  constructor ({ id, name, owner, device, store, data, ticket = null, profile, swarmOptions, transport = connect }) {
    super()
    this.id = id
    this.name = name
    this.device = device
    this.owner = owner
    this.store = store
    this.profile = profile
    this.revision = data?.revision || 0
    const persistedAck = store.readConfirmation()
    this.confirmed = persistedAck?.revision <= this.revision ? persistedAck.revision : -1
    this.lastConfirmed = this.confirmed >= 0 ? persistedAck.at : null
    this.peers = new Set()
    this.online = new Map()
    this.doc = new Y.Doc()
    if (data && (data.v !== 2 || data.owner !== owner || !Number.isSafeInteger(data.revision) || data.revision < 0)) throw new Error('Invalid persisted project state')
    if (data) Y.applyUpdate(this.doc, unpackBytes(data.update))
    validateDocument(this.doc)
    this.snapshot = Buffer.from(Y.encodeStateAsUpdate(this.doc))
    const savedTicket = data ? data.ticket : ticket
    this.ticket = savedTicket?.body?.length === 3 ? savedTicket : null
    this.blobs = new Blobs(require('node:path').join(store.dir, 'blobs'), store.key)
    this.authority = new Authority(device, id, owner, data?.auth, auth => this.persist(this.snapshot, this.revision, auth))
    this.persist()
    this.transport = transport
    this.swarmOptions = swarmOptions
    this.page = null
  }
  start () {
    try { this.swarm = this.transport(this, this.swarmOptions) } catch (e) { this.error('discovery', e) }
    this.timer = setInterval(() => {
      try {
        if (!this.swarm) this.swarm = this.transport(this, this.swarmOptions)
        for (const peer of this.peers) {
          peer.requestAuthorization()
          if (peer.ready && !this.authorized(peer)) peer.wire.close()
          else if ((peer.offerPending || peer.request || peer.blob) && performance.now() - peer.activity > LIMIT) peer.wire.fail(new Error('Synchronization timeout'))
        }
        this.changed()
      } catch (e) { this.error('maintenance', e) }
    }, 5000)
    this.timer.unref()
  }
  persist (update = this.snapshot, revision = this.revision, auth = this.authority.state) {
    const value = { v: 2, owner: this.owner, revision, auth, ticket: this.ticket, update: update.toString('base64') }
    try {
      this.lastSaved = this.store.save(value)
      this.saveError = null
    } catch (e) {
      this.saveError = e.message
      this.changed()
      throw e
    }
    try {
      if (revision > 0) this.store.checkpoint({ ...value, ticket: null, auth: null })
    } catch (e) { this.error('checkpoint', e) }
  }
  error (event, error) {
    this.lastError = error.message
    console.warn(JSON.stringify({ event, project: this.id, error: error.message }))
    this.changed()
  }
  changed () { if (!this.closed && this.authority) this.emit('status', this.status()) }
  authorized (peer) {
    return this.authority.allowed(this.device.id) && this.authority.allowed(peer.id)
  }
  attach (socket) {
    if (this.closed || this.peers.size >= MAX_PEERS) { socket.destroy(); return }
    try {
      const peer = new Peer(socket, this)
      this.peers.add(peer)
      peer.start()
    } catch (e) { this.error('connection', e); socket.destroy() }
  }
  proved (peer) {
    if (this.ticket && peer.id === this.owner) peer.send(TYPE.INVITE, this.ticket)
    peer.requestAuthorization()
    peer.announce()
  }
  roster (peer, roster, requestedAt) {
    if (peer.id !== this.owner) throw new Error('Owner authorization required')
    if (this.authority.adopt(roster, requestedAt)) {
      if (this.ticket && this.authority.allowed(this.device.id)) {
        this.ticket = null
        this.persist()
      }
      this.refreshPeers()
    }
  }
  requestAdmission (peer, ticket) {
    const admission = this.authority.request(peer.id, ticket)
    peer.pendingInvite = admission.id
    peer.send(TYPE.ADMISSION, admission.status)
    this.changed()
  }
  decideAdmission (invite, device, approved) {
    this.authority.decide(invite, device, approved)
    this.notifyAdmission(invite, approved ? 'approved' : 'rejected')
    this.refreshPeers()
  }
  revokeInvite (invite) {
    this.authority.revokeInvite(invite)
    this.notifyAdmission(invite, 'unavailable')
    this.changed()
  }
  notifyAdmission (invite, decision) {
    for (const peer of this.peers) {
      if (peer.pendingInvite !== invite) continue
      peer.pendingInvite = null
      peer.send(TYPE.ADMISSION, decision)
    }
  }
  refreshPeers () {
    for (const peer of this.peers) {
      peer.announce()
      if (peer.ready && !this.authorized(peer)) peer.wire.close()
    }
    this.changed()
  }
  detach (peer) {
    if (this.closed) return
    this.peers.delete(peer)
    if (![...this.peers].some(other => other.ready && other.id === peer.id)) this.online.delete(peer.id)
    this.changed()
    this.requestMissing()
  }
  connected (peer) {
    if ([...this.peers].some(other => other !== peer && other.ready && other.id === peer.id)) { peer.wire.close(); return }
    this.online.set(peer.id, { id: peer.id, name: peer.id.slice(0, 8), color: '#8b8b8b', page: null })
    this.lastError = null
    this.sendDirty(peer)
    this.presence(peer)
    this.requestMissing()
    this.changed()
  }
  readyPeers () { return [...this.peers].filter(peer => peer.ready && !peer.wire.closed && this.authorized(peer)) }
  apply (update, origin) {
    if (!(update instanceof Uint8Array) || !update.length || update.length > MAX_UPDATE) throw new Error('Invalid document update size')
    const staged = new Y.Doc()
    let delta
    try {
      Y.applyUpdate(staged, this.snapshot)
      staged.on('update', value => { delta = value })
      Y.applyUpdate(staged, update)
      validateDocument(staged)
      if (!delta) return false
      const next = Buffer.from(Y.encodeStateAsUpdate(staged))
      if (next.length > MAX_UPDATE) throw new Error('Project exceeds the document size limit')
      this.persist(next, this.revision + 1)
      this.revision++
      this.snapshot = next
      this.doc.destroy()
      this.doc = staged
      for (const peer of this.readyPeers()) this.sendDirty(peer)
      this.emit('update', { update: delta, origin })
      this.requestMissing()
      this.changed()
      return true
    } finally { if (this.doc !== staged) staged.destroy() }
  }
  sendDirty (peer) {
    if (peer.offerPending || peer.offered === this.revision) return
    peer.offerPending = true
    peer.activity = performance.now()
    peer.offered = this.revision
    peer.send(TYPE.DIRTY, this.revision)
  }
  message (peer, type, body) {
    peer.activity = performance.now()
    if (type === TYPE.DIRTY) {
      const revision = json(body, 32)
      if (!Number.isSafeInteger(revision) || revision < 0 || peer.request || revision <= (peer.received ?? -1)) throw new Error('Unexpected synchronization notification')
      peer.request = { revision, chunks: [], size: 0, id: null, offset: 0 }
      const vector = Buffer.from(Y.encodeStateVector(this.doc))
      if (vector.length > VECTOR_MAX) throw new Error('State vector exceeds the protocol limit')
      peer.send(TYPE.VECTOR, vector)
    } else if (type === TYPE.VECTOR) {
      if (peer.sending || !peer.offerPending || !body.length || body.length > VECTOR_MAX) throw new Error('Unexpected state vector')
      const update = Buffer.from(Y.encodeStateAsUpdate(this.doc, body))
      const id = bytes().toString('hex')
      peer.sending = { id, revision: this.revision }
      for (let offset = 0; offset < update.length; offset += CHUNK) peer.send(TYPE.UPDATE, trainHeader(id, offset, update.length, update.subarray(offset, offset + CHUNK)))
    } else if (type === TYPE.UPDATE) {
      const request = peer.request
      const { id, offset, size, chunk } = readChunk(body, MAX_UPDATE)
      if (!request || offset !== request.offset || (request.id && (request.id !== id || request.size !== size))) throw new Error('Unexpected document update chunk')
      request.id = id
      request.size = size
      request.chunks.push(chunk)
      request.offset += chunk.length
      if (request.offset === size) {
        this.apply(Buffer.concat(request.chunks, size), peer)
        peer.received = request.revision
        peer.request = null
        peer.send(TYPE.ACK, id)
      }
    } else if (type === TYPE.ACK) {
      const id = json(body, 70)
      if (!peer.sending || peer.sending.id !== id) throw new Error('Unexpected persistence acknowledgement')
      peer.confirmed = peer.sending.revision
      this.confirmed = Math.max(this.confirmed, peer.confirmed)
      this.lastConfirmed = Date.now()
      try { this.store.confirm(this.confirmed, this.lastConfirmed) } catch (e) { this.error('acknowledgement', e) }
      peer.sending = null
      peer.offerPending = false
      this.sendDirty(peer)
    } else if (type === TYPE.PRESENCE) {
      const presence = json(body, 2048)
      if (!Array.isArray(presence) || presence.length !== 3 || !validName(presence[0]) ||
          !validColor(presence[1]) || !(presence[2] === null || nodeId(presence[2]))) throw new Error('Invalid presence')
      this.online.set(peer.id, { id: peer.id, name: presence[0], color: presence[1], page: presence[2] })
    } else if (type === TYPE.WANT) {
      const want = json(body, 128)
      if (!Array.isArray(want) || want.length !== 2 || !hex(want[0]) || !Number.isInteger(want[1]) || want[1] < 0 || want[1] % CHUNK) throw new Error('Invalid attachment request')
      const [id, offset] = want
      const item = [...this.doc.getMap('attachments').values()].find(value => value.hash === id)
      const data = item && offset < item.size && this.blobs.readChunk(id, item.size, offset)
      if (!data) peer.send(TYPE.ERROR, ['blob', id])
      else peer.send(TYPE.CHUNK, trainHeader(id, offset, item.size, data))
    } else if (type === TYPE.CHUNK) {
      const { id, offset, size, chunk } = readChunk(body, MAX_BLOB)
      if (peer.blob?.hash !== id || peer.blob.size !== size || peer.blob.offset !== offset) throw new Error('Unexpected attachment chunk')
      this.blobs.append(id, size, offset, chunk)
      if (offset + chunk.length === size) {
        peer.blob = null
        this.requestMissing()
      } else {
        peer.blob.offset += chunk.length
        peer.send(TYPE.WANT, [id, peer.blob.offset])
      }
    } else if (type === TYPE.ERROR) {
      const info = json(body, 100)
      if (!Array.isArray(info) || info[0] !== 'blob' || !peer.blob || peer.blob.hash !== info[1]) throw new Error('Invalid transfer error')
      ;(peer.unavailable ||= new Set()).add(info[1])
      peer.blob = null
      this.requestMissing()
    } else throw new Error('Unexpected protocol message')
    this.changed()
  }
  requestMissing () {
    try {
      const peers = this.readyPeers()
      if (!peers.length) return
      const downloading = new Set(peers.map(peer => peer.blob?.hash))
      const items = [...this.doc.getMap('attachments').values()]
      for (const peer of peers) {
        if (peer.blob) continue
        const item = items.find(item => !downloading.has(item.hash) && !peer.unavailable?.has(item.hash) && !this.blobs.has(item.hash))
        if (!item) continue
        peer.blob = { hash: item.hash, size: item.size, offset: this.blobs.progress(item.hash) }
        downloading.add(item.hash)
        peer.activity = performance.now()
        peer.send(TYPE.WANT, [item.hash, peer.blob.offset])
      }
    } catch (e) { this.error('attachment', e) }
  }
  presence (peer) {
    const value = [this.profile.name, this.profile.color, this.page]
    if (peer) peer.send(TYPE.PRESENCE, value)
    else for (const member of this.readyPeers()) member.send(TYPE.PRESENCE, value)
  }
  info (attachment) {
    const data = this.doc.getMap('attachments').get(attachment)
    if (!validAttachment(data)) throw new Error('Unknown attachment')
    return data
  }
  status () {
    const peers = this.readyPeers()
    return {
      version: VERSION, admission: this.admission || null, online: [...this.online.values()].filter(person => this.authority.allowed(person.id)),
      connections: peers.length, discovered: !!this.discovered, lastSaved: this.lastSaved || null, saveError: this.saveError || null,
      error: this.lastError || null, lastConfirmed: this.lastConfirmed || null, pending: Math.max(0, this.revision - Math.max(0, this.confirmed)),
      state: !peers.length ? 'offline' : peers.some(peer => peer.offerPending || peer.request) ? 'syncing' :
        peers.some(peer => peer.confirmed >= this.revision) && peers.every(peer => peer.received != null) ? 'confirmed' : 'connected',
      team: this.authority.summary(), available: [...new Set([...this.doc.getMap('attachments').values()].map(item => item.hash))].filter(id => this.blobs.has(id)), transfers: peers.filter(peer => peer.blob).map(peer => ({ ...peer.blob }))
    }
  }
  close () {
    this.closed = true
    clearInterval(this.timer)
    for (const peer of this.peers) peer.wire.close()
    if (this.revision > 0) {
      try { this.store.checkpoint({ v: 2, owner: this.owner, revision: this.revision, auth: null, ticket: null, update: this.snapshot.toString('base64') }, true) }
      catch (e) { this.error('checkpoint', e) }
    }
    this.doc.destroy()
    return this.swarm?.destroy()
  }
}

module.exports = { Session, validateDocument, nodeId, validColor, validName }
