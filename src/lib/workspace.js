import * as Y from 'yjs'
import { t } from './i18n'
import { DEFAULT_ICONS, SEED_ICONS, displayNodeIcon } from './node-icons'
import { effectiveParents } from './placement'

const LOCAL = 'local-origin'
const uid = () => crypto.randomUUID().replaceAll('-', '')

const STATUSES = [
  { id: 'todo', key: 'status.todo', color: '#8b8b8b' },
  { id: 'doing', key: 'status.doing', color: '#4a9eff' },
  { id: 'review', key: 'status.review', color: '#e8a838' },
  { id: 'done', key: 'status.done', color: '#4caf7d' }
]
const PRIORITIES = [
  { id: 'low', key: 'prio.low' }, { id: 'mid', key: 'prio.mid' }, { id: 'high', key: 'prio.high' }
]

class Workspace {
  constructor (project, profile) {
    this.project = project
    this.profile = profile
    this.file = project.file
    this.doc = new Y.Doc()
    this.nodes = this.doc.getMap('nodes')
    this.tasks = this.doc.getMap('tasks')
    this.members = this.doc.getMap('members')
    this.meta = this.doc.getMap('meta')
    this.attachments = this.doc.getMap('attachments')
    this.comments = this.doc.getMap('comments')
    this.files = this.doc.getMap('files')
    this.fileUrls = new Map()
    this.events = new Map()
    this.pending = []
    this.status = { online: [], transfers: [], available: [], state: 'offline' }
    this.doc.on('afterTransaction', () => this.emit('change'))
    this.nodes.observeDeep(() => { this.parents = null; this.emit('tree') })
    this.members.observe(() => this.emit('members'))
    this.meta.observe(() => this.emit('meta'))
  }
  on (event, listener) {
    if (!this.events.has(event)) this.events.set(event, new Set())
    this.events.get(event).add(listener)
  }
  off (event, listener) { this.events.get(event)?.delete(listener) }
  emit (event) { for (const listener of this.events.get(event) || []) listener() }
  get name () { return this.meta.get('name') || this.project.name }
  get online () { return this.status.online }
  get lastSaved () { return this.status.lastSaved }
  get saveError () { return this.localError || this.status.saveError }
  receive (value) {
    if (value.status) { this.status = value.status; this.emit('status') }
    if (value.update) Y.applyUpdate(this.doc, value.update, 'desktop')
  }
  async init (isCreator, template) {
    const buffered = []
    let opened = false
    this.unsubscribe = window.nbb.onWorkspace(value => {
      if (value.id !== this.project.id) return
      if (opened) this.receive(value); else buffered.push(value)
    })
    try {
      this.receive(await window.nbb.open(this.project.id))
      for (const value of buffered) this.receive(value)
      opened = true
    } catch (e) { this.unsubscribe(); this.doc.destroy(); throw e }
    this.unsubscribeClosing = window.nbb.onClosing(async id => {
      if (id !== this.project.id) return
      try { this.snapshotCurrentPage(); await this.saveNow(); await window.nbb.finishClose(id, true) } catch (e) {
        await window.nbb.finishClose(id, false).catch(console.error)
        this.localError = e.message
        this.emit('status')
      }
    })
    this.doc.on('update', (update, origin) => {
      if (origin === 'desktop') return
      this.pending.push(update)
      this.saveNow().catch(() => {})
    })
    this.doc.transact(() => {
      this.updateProfile()
      if (isCreator && !this.meta.get('name')) {
        this.meta.set('name', this.project.name)
        this._seed(template)
      }
    }, LOCAL)
  }
  saveNow () {
    if (this.saving) return this.saving
    if (!this.pending.length) return Promise.resolve()
    this.saving = this.flush().finally(() => { this.saving = null })
    return this.saving
  }
  async flush () {
    clearTimeout(this.retry)
    while (this.pending.length) {
      const batch = Y.mergeUpdates(this.pending.splice(0))
      try { this.receive({ status: await window.nbb.update(this.project.id, batch) }) } catch (e) {
        this.pending.unshift(batch)
        this.localError = e.message
        this.emit('status')
        this.retry = setTimeout(() => this.saveNow().catch(() => {}), 3000)
        throw e
      }
      this.localError = null
      this.emit('status')
    }
  }
  updateProfile () {
    const { id, name, color } = this.profile
    const old = this.members.get(id)
    if (old?.name !== name || old?.color !== color) this.doc.transact(() => this.members.set(id, { name, color }), LOCAL)
  }
  setPage (page) {
    if (this.page === page) return
    this.page = page
    window.nbb.presence(this.project.id, page).catch(console.error)
  }
  snapshotCurrentPage () {
    if (this.page && this.nodeData(this.page)?.type === 'page') this.snapshot(this.page)
  }
  async close () {
    this.snapshotCurrentPage()
    await this.saveNow()
    await window.nbb.close(this.project.id)
    this.closed = true
    this.unsubscribe()
    this.unsubscribeClosing()
    for (const url of this.fileUrls.values()) if (url) URL.revokeObjectURL(url)
    this.fileUrls.clear()
    this.doc.destroy()
  }

  // Initial content, written in the language active when the project is created.
  _seed (template = 'default') {
    const seed = (type, key, parent = null) => {
      const name = SEED_ICONS[key]?.[1]
      return this.addNode({ type, parent, title: t('seed.' + key), icon: name ? 'lucide:' + name : undefined })
    }
    const f = (key, parent) => seed('folder', key, parent)
    const pg = (key, parent) => seed('page', key, parent)
    if (template === 'blank') { pg('firstPage'); return }
    const welcome = pg('welcome')
    if (template === 'gamedev') {
      const gd = f('gameDesign'); const art = f('art'); const code = f('code'); f('audio')
      seed('board', 'tasks')
      pg('gdd', gd); pg('mechanics', gd); pg('references', art); pg('architecture', code)
    } else {
      const docs = f('docs'); f('projects')
      seed('board', 'tasks')
      pg('notes', docs); pg('meetings', docs)
    }
    this.removeBlock(welcome, 0)
    const b = (type, key) => this.addBlock(welcome, 1e9, type, t(key))
    b('h1', 'seed.w.h1'); b('text', 'seed.w.p'); b('h2', 'seed.w.h2')
    b('bullet', 'seed.w.b1'); b('bullet', 'seed.w.b2'); b('bullet', 'seed.w.b3'); b('bullet', 'seed.w.b4')
    b('todo', 'seed.w.todo')
  }

  // ---------- tree ----------
  nodeData (id) {
    const m = this.nodes.get(id); if (!m) return null
    this.parents ||= effectiveParents(this.nodes)
    const type = m.get('type')
    const title = m.get('title') || ''
    const icon = displayNodeIcon({ type, title, icon: m.get('icon') })
    return { id, type, parent: this.parents.get(id), title, icon, order: m.get('placement')?.[1] ?? m.get('order') ?? 0, trashed: !!m.get('trashed'),
      cover: m.get('cover') || '', description: m.get('description') || '', favorite: !!m.get('favorite'), wide: !!m.get('wide'), locked: !!m.get('locked'),
      template: !!m.get('template'), quick: m.get('quick') || [], created: m.get('created') || 0, updated: m.get('updated') || 0 }
  }
  allNodes () { const a = []; this.nodes.forEach((m, id) => a.push(this.nodeData(id))); return a }
  children (parent) {
    return this.allNodes().filter(n => !n.trashed && (n.parent || null) === (parent || null)).sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))
  }
  isVisible (id) {
    let n = this.nodeData(id)
    while (n) { if (n.trashed) return false; if (!n.parent) return true; n = this.nodeData(n.parent) }
    return false
  }
  addNode ({ type, parent, title, icon }) {
    const id = uid()
    const sib = this.children(parent)
    const order = sib.length ? sib[sib.length - 1].order + 1000 : 1000
    this.doc.transact(() => {
      const m = new Y.Map()
      this.nodes.set(id, m)
      m.set('type', type); m.set('parent', parent || null)
      m.set('title', title ?? t({ folder: 'node.defFolder', page: 'node.defPage', board: 'node.defBoard', database: 'node.defDatabase' }[type]))
      m.set('icon', icon || DEFAULT_ICONS[type]); m.set('order', order)
      m.set('created', Date.now())
      if (type === 'page') this.addBlock(id, 0, 'text', '')
      if (type === 'database') {
        m.set('fields', [{ id: uid(), name: t('db.defStatus'), type: 'status', options: [t('db.todo'), t('db.doing'), t('db.done')] }, { id: uid(), name: t('db.defDate'), type: 'date' }])
        m.set('views', [{ id: uid(), name: t('db.layout.table'), type: 'table' }])
      }
    }, LOCAL)
    return id
  }
  setNode (id, k, v) { const m = this.nodes.get(id); if (m) this.doc.transact(() => { m.set(k, v); if (k !== 'trashed' || !v) m.set('updated', Date.now()) }, LOCAL) }
  trashNode (id) { this.setNode(id, 'trashed', true) }
  isDescendant (id, ancestor) {
    let n = this.nodeData(id)
    while (n) { if (n.id === ancestor) return true; n = n.parent ? this.nodeData(n.parent) : null }
    return false
  }
  // pos: 'inside' | 'before' | 'after' relative to the target
  moveNode (id, targetId, pos = 'inside') {
    const target = targetId ? this.nodeData(targetId) : null
    if (targetId && (!target || id === targetId || this.isDescendant(targetId, id))) return
    let parent, order
    if (!targetId) { // dropped on empty space = root, at the end
      parent = null
      const sib = this.children(null).filter(n => n.id !== id)
      order = sib.length ? sib[sib.length - 1].order + 1000 : 1000
    } else if (pos === 'inside') {
      parent = targetId
      const sib = this.children(parent).filter(n => n.id !== id)
      order = sib.length ? sib[sib.length - 1].order + 1000 : 1000
    } else {
      parent = target.parent
      const sib = this.children(parent).filter(n => n.id !== id)
      const i = sib.findIndex(n => n.id === targetId)
      if (i < 0) return
      const prev = pos === 'before' ? sib[i - 1] : sib[i]
      const next = pos === 'before' ? sib[i] : sib[i + 1]
      order = prev && next ? (prev.order + next.order) / 2 : prev ? prev.order + 1000 : next.order - 1000
    }
    this.doc.transact(() => this.nodes.get(id).set('placement', [parent, order]), LOCAL)
  }

  // Integrated Y.Map/Y.Text objects stay in their original Y.Array for their entire lifetime.
  blocks (pageId) { return this.doc.getArray('b:' + pageId) }
  blockItems (pageId) {
    return this.blocks(pageId).toArray().map((block, index) => ({ block, order: block.get('order') ?? index * 1024 }))
      .filter(item => !item.block.get('deleted'))
      .sort((a, b) => a.order - b.order || (a.block.get('id') < b.block.get('id') ? -1 : 1))
  }
  rank (items, index) {
    this.doc.transact(() => {
      const lower = items[index - 1]?.order
      const upper = items[index]?.order
      if (lower == null || upper == null || (lower < lower + (upper - lower) / 2 && lower + (upper - lower) / 2 < upper)) return
      items.forEach((item, position) => { item.order = position * 1024; item.block.set('order', item.order) })
    }, LOCAL)
    const prev = items[index - 1]?.order
    const next = items[index]?.order
    if (prev == null) return next == null ? 0 : next - 1024
    return next == null ? prev + 1024 : prev + (next - prev) / 2
  }
  addBlock (pageId, index, type = 'text', text = '') {
    const array = this.blocks(pageId)
    const items = this.blockItems(pageId)
    const block = new Y.Map()
    const body = new Y.Text()
    this.doc.transact(() => {
      const order = this.rank(items, Math.max(0, Math.min(index, items.length)))
      array.push([block])
      block.set('id', uid()); block.set('type', type); block.set('checked', false); block.set('text', body); block.set('order', order)
      if (text) body.insert(0, text)
    }, LOCAL)
    return block
  }
  moveBlock (pageId, block, index) {
    const items = this.blockItems(pageId)
    if (index < 0 || index >= items.length || !items.some(item => item.block === block)) return
    const without = items.filter(item => item.block !== block)
    this.doc.transact(() => block.set('order', this.rank(without, index)), LOCAL)
  }
  removeBlock (pageId, index) {
    const block = this.blockItems(pageId)[index]?.block
    if (block) this.doc.transact(() => block.set('deleted', true), LOCAL)
  }

  // ---------- databases (records are page nodes whose parent is the database) ----------
  records (dbId) { return this.children(dbId) }
  recordValues (id) {
    const m = this.nodes.get(id); if (!m) return null
    let v = m.get('values')
    if (!v) { v = new Y.Map(); this.doc.transact(() => m.set('values', v), LOCAL); v = m.get('values') }
    return v
  }
  getValue (id, fieldId) { const m = this.nodes.get(id); const v = m && m.get('values'); return (v && v.get(fieldId)) || '' }
  setValue (id, fieldId, val) { const v = this.recordValues(id); if (v) this.doc.transact(() => { v.set(fieldId, val); this.nodes.get(id).set('updated', Date.now()) }, LOCAL) }
  dbFields (dbId) { const m = this.nodes.get(dbId); return (m && m.get('fields')) || [] }
  dbViews (dbId) { const m = this.nodes.get(dbId); return (m && m.get('views')) || [] }
  addRecord (dbId, title) { return this.addNode({ type: 'page', parent: dbId, title: title || t('node.defPage') }) }

  // ---------- comments / backlinks ----------
  pageComments (pageId) {
    const a = []; this.comments.forEach((m, id) => { if (m.get('page') === pageId) a.push({ id, author: m.get('author'), authorId: m.get('authorId'), body: m.get('body'), at: m.get('at'), resolved: !!m.get('resolved') }) })
    return a.sort((x, y) => x.at - y.at)
  }
  addComment (pageId, body) {
    const id = uid()
    this.doc.transact(() => {
      const m = new Y.Map(); this.comments.set(id, m)
      m.set('page', pageId); m.set('author', this.profile.name); m.set('authorId', this.profile.id); m.set('body', body); m.set('at', Date.now()); m.set('resolved', false)
    }, LOCAL)
  }
  resolveComment (id, v) { const m = this.comments.get(id); if (m) this.doc.transact(() => m.set('resolved', v), LOCAL) }
  // pages that contain a link block pointing at pageId
  backlinks (pageId) {
    const out = []
    for (const n of this.allNodes()) {
      if (n.trashed || n.id === pageId || !this.isVisible(n.id)) continue
      if (!this.doc.share.has('b:' + n.id)) continue
      if (this.blockItems(n.id).some(({ block: m }) => m.get('type') === 'pagelink' && m.get('ref') === pageId)) out.push(n)
    }
    return out
  }

  // ---------- file references ----------
  async addFile (name, mime, data) {
    await this.saveNow()
    return window.nbb.addFile(this.project.id, name, mime || 'application/octet-stream', data)
  }
  fileInfo (id) {
    const item = this.attachments.get(id)
    if (item) return item
    const legacy = this.files.get(id)
    return legacy ? { name: legacy.get('name'), mime: legacy.get('mime'), size: legacy.get('data').length } : null
  }
  fileUrl (id) {
    const file = this.fileInfo(id)
    if (!file || !['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(file.mime) || file.size > 4 * 1024 * 1024 ||
        (file.hash && !this.status.available.includes(file.hash))) return ''
    if (!this.fileUrls.has(id)) {
      this.fileUrls.set(id, '')
      window.nbb.previewAttachment(this.project.id, id).then(({ type, data }) => {
        if (!this.fileUrls.has(id)) return
        this.fileUrls.set(id, URL.createObjectURL(new Blob([data], { type })))
        this.emit('change')
      }).catch(console.warn)
    }
    return this.fileUrls.get(id)
  }
  saveFile (id) { return window.nbb.exportAttachment(this.project.id, id) }

  // ---------- version history (periodic snapshots of a page's blocks) ----------
  blockData (m) {
    return { type: m.get('type'), text: m.get('text').toString(), checked: !!m.get('checked'), ref: m.get('ref') || '', text2: m.get('text2') ? m.get('text2').toString() : '' }
  }
  pageBlocks (pageId) { return this.blockItems(pageId).map(({ block }) => this.blockData(block)) }
  history (pageId) { return this.doc.getArray('h:' + pageId) }
  snapshot (pageId, force) {
    const h = this.history(pageId)
    const json = JSON.stringify(this.pageBlocks(pageId))
    if (json.length > 2 * 1024 * 1024) return
    const last = h.length ? h.get(h.length - 1) : null
    if (last && last.json === json) return
    if (last && !force && Date.now() - last.at < 5 * 60 * 1000) return
    this.doc.transact(() => { h.push([{ at: Date.now(), author: this.profile.name, json }]); if (h.length > 40) h.delete(0, h.length - 40) }, LOCAL)
  }
  addBlockData (pageId, index, d) {
    const m = this.addBlock(pageId, index, d.type || 'text', d.text || '')
    this.doc.transact(() => {
      if (d.checked) m.set('checked', true)
      if (d.ref) m.set('ref', d.ref)
      if (d.type === 'columns') { const y = new Y.Text(); m.set('text2', y); if (d.text2) y.insert(0, d.text2) }
    }, LOCAL)
    return m
  }
  // restores a snapshot as a NEW page (never overwrites the current content)
  restoreSnapshot (pageId, entry) {
    const src = this.nodeData(pageId)
    const id = this.addNode({ type: 'page', parent: src.parent, title: src.title + ' ' + t('hist.copySuffix'), icon: src.icon })
    this.blocks(id).delete(0, this.blocks(id).length)
    JSON.parse(entry.json).forEach((d, i) => this.addBlockData(id, i, d))
    return id
  }

  // ---------- duplicate (page or whole subtree) ----------
  duplicateNode (id, parent, suffix) {
    const src = this.nodes.get(id); if (!src) return null
    const nid = uid()
    this.doc.transact(() => {
      const m = new Y.Map(); this.nodes.set(nid, m)
      src.forEach((v, k) => { if (k !== 'values' && k !== 'trashed' && k !== 'placement') m.set(k, v) })
      const par = parent === undefined ? this.nodeData(id).parent : parent
      m.set('parent', par); m.set('title', (src.get('title') || '') + (suffix ? ' ' + suffix : ''))
      m.set('template', false); m.set('favorite', false); m.set('created', Date.now())
      const sib = this.children(par).filter(n => n.id !== nid)
      m.set('order', (sib.length ? sib[sib.length - 1].order : 0) + 1000)
      const vals = src.get('values')
      if (vals) { const nv = new Y.Map(); m.set('values', nv); vals.forEach((v, k) => nv.set(k, v)) }
      if (this.doc.share.has('b:' + id)) this.pageBlocks(id).forEach((d, i) => this.addBlockData(nid, i, d))
    }, LOCAL)
    for (const c of this.children(id)) this.duplicateNode(c.id, nid)
    if (src.get('type') === 'board') {
      this.boardTasks(id).forEach(tk => { const x = this.tasks.get(tk.id); const tid = this.addTask(nid, tk.status, tk.title); ['priority', 'assignee', 'due'].forEach(k => this.setTask(tid, k, x.get(k))) })
    }
    return nid
  }
  restoreNode (id) {
    this.setNode(id, 'trashed', false)
    const n = this.nodeData(id)
    if (n?.parent && !this.isVisible(n.parent)) this.moveNode(id, null)
  }
  trashed () { return this.allNodes().filter(n => n.trashed) }
  // swap order with the previous/next sibling
  shiftNode (id, delta) {
    const n = this.nodeData(id); if (!n) return
    const sib = this.children(n.parent)
    const i = sib.findIndex(x => x.id === id); const o = sib[i + delta]
    if (!o) return
    this.doc.transact(() => { this.nodes.get(id).set('placement', [n.parent, o.order]); this.nodes.get(o.id).set('placement', [o.parent, n.order]) }, LOCAL)
  }

  // ---------- tasks ----------
  boardTasks (boardId) {
    const a = []
    this.tasks.forEach((m, id) => { if (m.get('board') === boardId && !m.get('trashed')) a.push(this.taskData(id)) })
    return a.sort((x, y) => x.order - y.order || (x.id < y.id ? -1 : 1))
  }
  taskData (id) {
    const m = this.tasks.get(id)
    return { id, title: m.get('title') || '', status: m.get('status') || 'todo', priority: m.get('priority') || 'mid', assignee: m.get('assignee') || '', due: m.get('due') || '', order: m.get('order') || 0 }
  }
  addTask (boardId, status, title) {
    const id = uid()
    this.doc.transact(() => {
      const m = new Y.Map(); this.tasks.set(id, m)
      m.set('board', boardId); m.set('title', title); m.set('status', status); m.set('priority', 'mid')
      m.set('assignee', ''); m.set('due', ''); m.set('order', Date.now()); m.set('desc', new Y.Text())
    }, LOCAL)
    return id
  }
  setTask (id, k, v) { const m = this.tasks.get(id); if (m) this.doc.transact(() => m.set(k, v), LOCAL) }
  moveTask (id, status, beforeId) {
    const m = this.tasks.get(id); if (!m) return
    const col = this.boardTasks(m.get('board')).filter(t => t.status === status && t.id !== id)
    let order
    if (beforeId) {
      const i = col.findIndex(t => t.id === beforeId)
      order = i < 0 ? Date.now() : i === 0 ? col[0].order - 1000 : (col[i - 1].order + col[i].order) / 2
    } else order = col.length ? col[col.length - 1].order + 1000 : Date.now()
    this.doc.transact(() => { m.set('status', status); m.set('order', order) }, LOCAL)
  }
  taskDesc (id) {
    const m = this.tasks.get(id)
    if (!m.get('desc')) this.doc.transact(() => m.set('desc', new Y.Text()), LOCAL)
    return m.get('desc')
  }
}

// binds a <textarea> to a Y.Text (local diff -> Yjs, remote delta -> textarea keeping the caret)
function bindTextarea (ta, ytext) {
  const doc = ytext.doc
  ta.value = ytext.toString()
  const onInput = () => {
    const a = ytext.toString(); const b = ta.value
    if (a === b) return
    let s = 0; const m = Math.min(a.length, b.length)
    while (s < m && a[s] === b[s]) s++
    let ea = a.length; let eb = b.length
    while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) { ea--; eb-- }
    doc.transact(() => { if (ea > s) ytext.delete(s, ea - s); if (eb > s) ytext.insert(s, b.slice(s, eb)) }, LOCAL)
  }
  const obs = (ev, tr) => {
    if (tr.origin === LOCAL) return
    let ss = ta.selectionStart; let se = ta.selectionEnd; let pos = 0
    for (const d of ev.delta) {
      if (d.retain) pos += d.retain
      else if (d.insert) { const n = d.insert.length; if (pos < ss) ss += n; if (pos < se) se += n; pos += n }
      else if (d.delete) { const n = d.delete; if (pos < ss) ss -= Math.min(n, ss - pos); if (pos < se) se -= Math.min(n, se - pos) }
    }
    ta.value = ytext.toString()
    if (document.activeElement === ta) ta.setSelectionRange(ss, se)
    ta.dispatchEvent(new Event('autosize'))
  }
  ta.addEventListener('input', onInput)
  ytext.observe(obs)
  ta.dispatchEvent(new Event('autosize'))
  return () => { ta.removeEventListener('input', onInput); ytext.unobserve(obs) }
}

export { Workspace, bindTextarea, STATUSES, PRIORITIES, uid, LOCAL }
