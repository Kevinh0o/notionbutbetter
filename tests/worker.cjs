const { identity } = require('../desktop/crypto')
const { makeSession, edit, seed, PAGE, PAGE_2, TASK } = require('./helpers.cjs')
const { connect } = require('../renderer/netproc')
const { parseInvite } = require('../desktop/authority')

let service
const cmds = {
  open: ({ id, dir, owner, pem, key, code, bootstrap, clockOffset = 0 }) => {
    const wallTime = Date.now
    Date.now = () => wallTime() + clockOffset
    const device = identity(pem)
    service = makeSession(dir, id, device, owner, code ? parseInvite(code) : null, {
      key: Buffer.from(key, 'hex'), transport: bootstrap ? connect : () => null,
      swarmOptions: bootstrap ? { bootstrap, host: '127.0.0.1' } : undefined
    })
    if (bootstrap) service.start()
    return device.id
  },
  seed: () => edit(service, seed),
  issue: () => service.authority.issue(),
  decide: ({ invite, device, approved }) => service.decideAdmission(invite, device, approved),
  remove: ({ device }) => { service.authority.remove(device); service.refreshPeers() },
  set: ({ operation, value }) => edit(service, doc => {
    const node = doc.getMap('nodes').get(PAGE)
    const other = doc.getMap('nodes').get(PAGE_2)
    const block = doc.getArray('b:' + PAGE).get(0)
    const task = doc.getMap('tasks').get(TASK)
    if (operation === 'text') {
      const body = block.get('text')
      body.insert(body.length, value)
    } else if (operation === 'firstMove') {
      node.set('placement', [PAGE_2, 2048])
      block.set('order', 2048)
      block.get('text').insert(0, 'A-')
      task.set('status', 'doing')
      task.set('priority', 'high')
    } else if (operation === 'secondMove') {
      other.set('placement', [PAGE, 3072])
      block.set('order', 3072)
      block.get('text').insert(0, 'B-')
      task.set('due', '2026-12-30')
      task.set('assignee', service.device.id)
      task.get('desc').insert(0, 'Offline ')
      node.set('title', 'Renamed')
      node.set('icon', '⭐')
    } else if (operation === 'trash') {
      node.set('trashed', true)
      block.set('deleted', true)
      task.set('trashed', true)
    } else if (operation === 'restore') {
      node.set('trashed', false)
      block.set('deleted', false)
      task.set('trashed', false)
    } else throw new Error('Unexpected test operation')
  }),
  state: () => {
    const { doc, store } = service
    const raw = store.load()
    const block = doc.getArray('b:' + PAGE).get(0)
    return { status: service.status(), persisted: raw.update, replica: {
      nodes: doc.getMap('nodes').toJSON(), tasks: doc.getMap('tasks').toJSON(), meta: doc.getMap('meta').toJSON(),
      block: block?.toJSON()
    } }
  },
  close: async () => { await service.close(); service = null }
}
process.on('message', async ({ command, ...args }) => {
  try { process.send({ ok: true, value: await cmds[command](args) }) } catch (error) {
    process.send({ ok: false, error: error.stack })
  }
})
process.on('disconnect', () => process.exit(0))
