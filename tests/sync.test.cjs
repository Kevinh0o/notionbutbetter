const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { fork } = require('node:child_process')
const { once } = require('node:events')
const Y = require('yjs')
const esbuild = require('esbuild')
const createTestnet = require('hyperdht/testnet')
const { bytes, hash, identity } = require('../desktop/crypto')
const { parseInvite } = require('../desktop/authority')
const { CHUNK } = require('../desktop/blobs')
const { root, makeSession, seed, edit, pair, waitFor, PAGE, PAGE_2, TASK } = require('./helpers.cjs')

function processReplica (dir, device, project, bootstrap, owner, clockOffset) {
  const options = {
    id: project, dir, bootstrap, owner, clockOffset,
    pem: device.privateKey.export({ type: 'pkcs8', format: 'pem' }), key: bytes().toString('hex')
  }
  let child
  const command = async (command, args) => {
    const reply = once(child, 'message')
    child.send({ command, ...args })
    const [result] = await reply
    if (!result.ok) throw new Error(result.error)
    return result.value
  }
  return {
    command,
    start: async (code, online = true) => {
      child = fork(path.join(__dirname, 'worker.cjs'), [], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], serialization: 'advanced' })
      return command('open', { ...options, bootstrap: online ? options.bootstrap : null, code })
    },
    stop: async (abrupt = false) => {
      if (!child || child.exitCode !== null || child.signalCode !== null) return
      const exit = once(child, 'exit')
      if (!abrupt) await command('close')
      child.kill()
      await exit
    }
  }
}

test('three Hyperswarm processes converge, reconnect and confirm durable revisions after concurrent offline edits', { timeout: 95_000 }, async t => {
  const folder = root(t)
  const testnet = await createTestnet(3)
  const a = identity(), b = identity(), c = identity()
  const project = bytes().toString('hex')
  const offsets = [0, -3 * 60 * 60_000, 4 * 60 * 60_000]
  const replicas = [a, b, c].map((device, i) => processReplica(path.join(folder, String(i)), device, project, testnet.bootstrap, a.id, offsets[i]))
  t.after(async () => {
    await Promise.all(replicas.map(peer => peer.stop(true)))
    await testnet.destroy()
  })
  const [owner, bob, clara] = replicas
  await owner.start()
  await owner.command('seed')
  const invites = [await owner.command('issue'), await owner.command('issue')]
  await Promise.all([bob.start(invites[0]), clara.start(invites[1])])
  const requests = await waitFor(async () => {
    const { status } = await owner.command('state')
    const pending = status.team.invites.filter(invite => invite.deviceId)
    return pending.length === 2 && pending
  }, 'both join requests reach the owner', 30_000)
  for (const guest of [bob, clara]) {
    const state = await guest.command('state')
    assert.equal(state.status.connections, 0)
    assert.equal(state.replica.block, undefined)
  }
  await bob.stop()
  for (const request of requests) {
    await owner.command('decide', { invite: request.id, device: request.deviceId, approved: true })
  }
  await bob.start()
  let observed
  const poll = async check => {
    observed = await Promise.all(replicas.map(p => p.command('state')))
    return check(observed) && observed
  }
  await waitFor(() => poll(values => values.every(v => v.replica.block?.text === 'base' && v.status.lastConfirmed && v.status.connections >= 1)), 'three admitted Hyperswarm peers', 30_000)
    .catch(error => { throw new Error(error.message + ': ' + JSON.stringify(observed?.map(value => value.status))) })
  await Promise.all([bob.stop(), clara.stop()])
  await Promise.all([bob.start(null, false), clara.start(null, false)])
  await Promise.all([bob.command('set', { operation: 'firstMove' }), clara.command('set', { operation: 'secondMove' })])
  await owner.command('set', { operation: 'trash' })
  await Promise.all([bob.stop(true), clara.stop(true)])
  await Promise.all([bob.start(), clara.start()])
  const states = await waitFor(() => poll(values => values.every(v => {
    const d = v.replica
    return d.block?.text.includes('A-') && d.block.text.includes('B-') && d.block.deleted &&
      d.nodes[PAGE]?.trashed && d.tasks[TASK]?.trashed && d.tasks[TASK]?.due === '2026-12-30' &&
      d.nodes[PAGE]?.title === 'Renamed' && v.status.state === 'confirmed' && v.status.pending === 0
  })), 'post-reconnect convergence and confirmations', 30_000)
  assert.deepEqual(states[0].replica, states[1].replica)
  assert.deepEqual(states[1].replica, states[2].replica)
  for (const state of states) {
    const restored = new Y.Doc()
    Y.applyUpdate(restored, Buffer.from(state.persisted, 'base64'))
    assert.equal(restored.getArray('b:' + PAGE).get(0).get('text').toString(), state.replica.block.text)
    assert.equal(restored.getMap('tasks').get(TASK).get('priority'), 'high')
    restored.destroy()
  }
  await owner.command('set', { operation: 'restore' })
  await waitFor(() => poll(values => values.every(v => v.replica.nodes[PAGE].trashed === false && v.replica.tasks[TASK].trashed === false)), 'replicated restoration')
  await owner.command('remove', { device: c.id })
  await waitFor(() => poll(values => values.slice(0, 2).every(v => !v.status.team.members.includes(c.id) && !v.status.online.some(p => p.id === c.id))), 'revocation propagated')
  await owner.command('set', { operation: 'text', value: '-post-revocation' })
  await waitFor(() => poll(values => values[1].replica.block.text.endsWith('-post-revocation')), 'authorized editor receives post-revocation update')
  assert.equal((await clara.command('state')).replica.block.text.includes('-post-revocation'), false)
})

test('renderer model preserves block identity, converges edits/order and projects cyclic concurrent page moves', async () => {
  const result = await esbuild.build({ entryPoints: [path.join(__dirname, '../src/lib/workspace.js')], bundle: true,
    packages: 'external', write: false, format: 'cjs', platform: 'node' })
  const bundle = { exports: {} }
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(require, bundle, bundle.exports)
  const { Workspace } = bundle.exports
  const profile = { id: 'profile', name: 'Name', color: '#abcdef' }
  const first = new Workspace({ name: 'P' }, profile)
  const second = new Workspace({ name: 'P' }, profile)
  const page = first.addNode({ type: 'page', title: 'One' })
  const other = first.addNode({ type: 'page', title: 'Two' })
  const original = first.blockItems(page)[0].block
  const id = original.get('id')
  first.addBlock(page, 1, 'text', 'second')
  first.addBlock(page, 2, 'text', 'third')
  Y.applyUpdate(second.doc, Y.encodeStateAsUpdate(first.doc))
  const copy = second.blockItems(page)[0].block
  first.moveBlock(page, original, 1)
  assert.equal(first.blockItems(page)[1].block, original)
  second.moveBlock(page, copy, 2)
  first.moveNode(page, other, 'inside')
  second.moveNode(other, page, 'inside')
  original.get('text').insert(0, 'A')
  copy.get('text').insert(0, 'B')
  Y.applyUpdate(first.doc, Y.encodeStateAsUpdate(second.doc))
  Y.applyUpdate(second.doc, Y.encodeStateAsUpdate(first.doc))
  const views = ws => ws.blockItems(page).map(({ block }) => [block.get('id'), block.get('text').toString()])
  assert.deepEqual(views(first), views(second))
  assert.match(views(first).find(value => value[0] === id)[1], /^(AB|BA)$/)
  assert.equal(first.blockItems(page).find(item => item.block.get('id') === id).block, original)
  assert.deepEqual(first.allNodes(), second.allNodes())
  assert.equal(first.children(null)[0].id, [page, other].sort()[0])
  first.doc.destroy()
  second.doc.destroy()
})

test('existing default icons resolve to Lucide and intentional emojis remain selectable', async () => {
  const result = await esbuild.build({ entryPoints: [path.join(__dirname, '../src/lib/node-icons.js')], bundle: true,
    write: false, format: 'cjs', platform: 'node' })
  const bundle = { exports: {} }
  new Function('module', 'exports', result.outputFiles[0].text)(bundle, bundle.exports)
  const { DEFAULT_ICONS, SEED_ICONS, customEmojiIcon, displayNodeIcon } = bundle.exports
  for (const [type, icon] of Object.entries(DEFAULT_ICONS)) {
    assert.equal(displayNodeIcon({ type }), icon)
  }
  const english = require('../src/locales/en.json')
  for (const [key, [emoji, glyph, type]] of Object.entries(SEED_ICONS)) {
    const title = english['seed.' + key]
    assert.equal(displayNodeIcon({ type, icon: emoji, title }), 'lucide:' + glyph)
    assert.equal(displayNodeIcon({ type, icon: customEmojiIcon(emoji), title }), 'emoji:' + emoji)
  }
  assert.equal(displayNodeIcon({ type: 'page', icon: '\u{1F4C4}' }), 'lucide:file-text')
  assert.equal(displayNodeIcon({ type: 'board', icon: '\u2705' }), 'lucide:kanban')
  assert.equal(displayNodeIcon({ type: 'database' }), 'lucide:database')
  assert.equal(displayNodeIcon({ type: 'folder', icon: '\u{1F4DA}', title: 'Documentos' }), 'lucide:library')
  assert.equal(displayNodeIcon({ type: 'folder', icon: '\u{1F4DA}', title: 'Reading' }), '\u{1F4DA}')
  const explicit = customEmojiIcon('\u{1F4C4}')
  assert.equal(displayNodeIcon({ type: 'page', icon: explicit }), explicit)
})

test('attachment transfers resume through a new authenticated connection from their durable offset', async t => {
  const folder = root(t)
  const owner = identity(), editor = identity()
  const id = bytes().toString('hex')
  const a = makeSession(path.join(folder, 'owner'), id, owner, owner.id)
  const b = makeSession(path.join(folder, 'editor'), id, editor, owner.id, parseInvite(a.authority.issue()))
  t.after(() => { a.close(); b.close() })
  const data = bytes(4 * CHUNK + 3)
  const digest = a.blobs.put(data)
  edit(a, doc => {
    seed(doc)
    doc.getMap('attachments').set('5'.repeat(12), { page: PAGE, hash: digest, size: data.length, name: 'picture.jpg' })
  })
  const [left, right] = pair()
  const append = b.blobs.append.bind(b.blobs)
  let broke = false
  b.blobs.append = (...params) => {
    append(...params)
    if (!broke) { broke = true; right.destroy() }
  }
  a.attach(left)
  b.attach(right)
  const request = await waitFor(() => a.authority.summary().invites.find(invite => invite.deviceId === editor.id), 'join request received')
  a.decideAdmission(request.id, editor.id, true)
  await waitFor(() => a.peers.size === 0 && b.peers.size === 0 && b.blobs.progress(digest) === CHUNK, 'partial transfer persisted')
  const [again, other] = pair()
  a.attach(again)
  b.attach(other)
  await waitFor(() => b.blobs.has(digest), 'blob resumes')
  assert.deepEqual(b.blobs.get(digest), data)
  assert.equal(b.blobs.progress(digest), 0)
  assert.equal(hash(b.blobs.get(digest)), digest)
})

test('upstream v1.8 content persists through the secure replica and retains stable editor ordering', async t => {
  const result = await esbuild.build({ entryPoints: [path.join(__dirname, '../src/lib/workspace.js')], bundle: true,
    packages: 'external', write: false, format: 'cjs', platform: 'node' })
  const bundle = { exports: {} }
  new Function('require', 'module', 'exports', result.outputFiles[0].text)(require, bundle, bundle.exports)
  const device = identity()
  const project = bytes().toString('hex')
  const session = makeSession(root(t), project, device, device.id)
  const { Workspace } = bundle.exports
  const ws = new Workspace({ name: 'Merged project' }, { id: device.id, name: 'Owner', color: '#abcdef' })
  t.after(() => { ws.doc.destroy(); session.close() })
  const db = ws.addNode({ type: 'database', title: 'Records' })
  const record = ws.addRecord(db, 'Record')
  const field = ws.dbFields(db)[0]
  ws.setValue(record, field.id, field.options[0])
  ws.setNode(record, 'description', 'Description')
  ws.setNode(record, 'cover', 'dawn')
  ws.setNode(record, 'quick', [db])
  const block = ws.addBlockData(record, 1, { type: 'columns', text: 'Left', text2: 'Right' })
  ws.addBlockData(record, 2, { type: 'pagelink', ref: db })
  ws.moveBlock(record, block, 0)
  ws.addComment(record, 'Comment')
  ws.snapshot(record, true)
  const snapshot = ws.history(record).get(0)
  const copy = ws.restoreSnapshot(record, snapshot)
  session.apply(Y.encodeStateAsUpdate(ws.doc))
  const committed = new Y.Doc()
  Y.applyUpdate(committed, Buffer.from(session.store.load().update, 'base64'))
  assert.equal(committed.getMap('nodes').get(record).get('values').get(field.id), field.options[0])
  assert.equal(committed.getMap('nodes').get(db).get('views')[0].type, 'table')
  assert.equal([...committed.getMap('comments').values()][0].get('body'), 'Comment')
  assert.equal(JSON.parse(committed.getArray('h:' + record).get(0).json)[0].text2, 'Right')
  assert.equal(committed.getArray('b:' + copy).get(0).get('text2').toString(), 'Right')
  committed.destroy()
})
