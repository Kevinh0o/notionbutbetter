const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { once } = require('node:events')
const { identity, bytes, sign } = require('../desktop/crypto')
const { Authority, parseInvite, LEASE_MS } = require('../desktop/authority')
const { Framed, frame, TYPE, FRAME_MAX, VERSION } = require('../desktop/wire')
const { root, makeSession, pair, seed, edit, waitFor } = require('./helpers.cjs')

test('signed invitations stay valid until the owner approves, declines or revokes them', () => {
  const owner = identity()
  const project = bytes().toString('hex')
  let state
  const authority = new Authority(owner, project, owner.id, null, next => { state = next })
  const first = identity()
  const second = identity()
  const invite = parseInvite(authority.issue())
  const tampered = { ...invite, body: [invite.body[0], invite.body[1], bytes().toString('hex')] }
  assert.throws(() => authority.request(first.id, tampered), /Invalid invitation/)
  const request = authority.request(first.id, invite)
  assert.equal(request.status, 'pending')
  assert.equal(state.invites[request.id].deviceId, first.id)
  assert.equal(authority.allowed(first.id), false)
  assert.deepEqual(authority.request(first.id, invite), request)
  assert.equal(authority.request(second.id, invite).status, 'unavailable')
  assert.throws(() => authority.decide(request.id, second.id, true), /Pending request required/)
  const outsider = new Authority(second, project, owner.id, null, () => {})
  assert.throws(() => outsider.decide(request.id, second.id, true), /Pending request required/)
  authority.decide(request.id, first.id, true)
  assert.equal(state.roster.body[4].includes(first.id), true)
  authority.remove(first.id)
  assert.equal(authority.request(first.id, invite).status, 'unavailable')
  const declined = parseInvite(authority.issue())
  const pending = authority.request(second.id, declined)
  authority.decide(pending.id, second.id, false)
  assert.equal(authority.allowed(second.id), false)
  assert.equal(authority.request(second.id, declined).status, 'unavailable')
  const revoked = parseInvite(authority.issue())
  authority.revokeInvite(authority.summary().invites[0].id)
  assert.equal(authority.request(second.id, revoked).status, 'unavailable')
})

function approve (authority, deviceId) {
  const request = authority.request(deviceId, parseInvite(authority.issue()))
  authority.decide(request.id, deviceId, true)
}

test('lease expiry and stale roster replay cannot restore a removed device after a newer version', () => {
  let now = 1_000_000
  const owner = identity()
  const editor = identity()
  const project = bytes().toString('hex')
  const authority = new Authority(owner, project, owner.id, null, () => {}, () => now)
  approve(authority, editor.id)
  const previous = authority.roster
  const remote = new Authority(editor, project, owner.id, null, () => {}, () => now)
  remote.adopt(previous)
  assert.equal(remote.allowed(editor.id), false)
  remote.adopt(previous, now)
  assert.equal(remote.allowed(editor.id), true)
  now += LEASE_MS
  assert.equal(remote.allowed(editor.id), false)
  remote.adopt(previous, now)
  assert.equal(remote.allowed(editor.id), true)
  authority.remove(editor.id)
  remote.adopt(authority.roster)
  assert.equal(remote.adopt(previous, now), false)
  assert.equal(remote.allowed(editor.id), false)
  now += LEASE_MS
  assert.equal(remote.allowed(owner.id), false)
})

test('a cached roster or mismatched challenge cannot authorize a connection', async t => {
  const owner = identity(), editor = identity()
  const id = bytes().toString('hex')
  const authority = new Authority(owner, id, owner.id, null, () => {})
  approve(authority, editor.id)
  const active = makeSession(root(t), id, editor, owner.id)
  t.after(() => active.close())
  const [real, fake] = pair()
  let challenge
  const wire = new Framed(fake, (type, body) => {
    if (type === TYPE.HELLO) {
      const hello = JSON.parse(body)
      const remote = [VERSION, id, owner.id, bytes().toString('hex')]
      wire.send(TYPE.HELLO, remote)
      wire.send(TYPE.PROOF, sign(owner, 'session', [real.handshakeHash.toString('hex'), remote, hello]))
    } else if (type === TYPE.AUTH) {
      challenge = JSON.parse(body)
      wire.send(TYPE.ROSTER, [null, authority.roster])
      wire.send(TYPE.ROSTER, [bytes().toString('hex'), authority.roster])
    }
  }, error => assert.fail(error))
  active.attach(real)
  await waitFor(() => challenge, 'authorization challenge')
  assert.equal(active.authority.allowed(editor.id), false)
  wire.send(TYPE.ROSTER, [challenge, authority.roster])
  await waitFor(() => active.authority.allowed(editor.id), 'matching owner authorization')
  const acceptedUntil = active.authority.validUntil
  wire.send(TYPE.ROSTER, [challenge, authority.roster])
  assert.equal(active.authority.validUntil, acceptedUntil)
})

test('legacy membership is preserved and historical invitations are replaced', () => {
  const owner = identity(), editor = identity()
  const project = bytes().toString('hex')
  const inviteBody = [project, owner.id, bytes().toString('hex'), Date.now() + LEASE_MS]
  const code = 'nbb2-' + Buffer.from(JSON.stringify({ body: inviteBody, sig: sign(owner, 'invite', inviteBody) })).toString('base64url')
  const body = [project, owner.id, 42, Date.now() + LEASE_MS, [owner.id, editor.id].sort()]
  const data = { roster: { body, sig: sign(owner, 'roster', body) }, invites: {}, audit: [] }
  const migrated = new Authority(owner, project, owner.id, data, () => {})
  const remote = new Authority(editor, project, owner.id, data, () => {}, () => 42)
  assert.equal(migrated.roster.body[2], 43)
  assert.equal(remote.allowed(editor.id), false)
  remote.adopt(migrated.roster, 42)
  assert.equal(remote.allowed(editor.id), true)
  assert.throws(() => parseInvite(code), /new invitation/)
})

test('unknown and forged peers receive neither state vectors, documents, presence, nor blobs', async t => {
  const folder = root(t)
  const owner = identity()
  const id = bytes().toString('hex')
  const active = makeSession(path.join(folder, 'owner'), id, owner, owner.id)
  t.after(() => active.close())
  edit(active, seed)
  for (const spoof of [false, true]) {
    const intruder = identity()
    const authorized = identity()
    approve(active.authority, authorized.id)
    const [real, fake] = pair()
    const seen = []
    const wire = new Framed(fake, (type, body) => {
      seen.push(type)
      if (type === TYPE.HELLO) {
        const hello = JSON.parse(body)
        const claimed = [VERSION, id, spoof ? authorized.id : intruder.id, bytes().toString('hex')]
        wire.send(TYPE.HELLO, claimed)
        wire.send(TYPE.PROOF, sign(intruder, 'session', [real.handshakeHash.toString('hex'), claimed, hello]))
        if (!spoof) wire.send(TYPE.VECTOR, Buffer.from([0]))
      }
    }, e => assert.fail(e))
    const closed = once(fake, 'close')
    active.attach(real)
    await closed
    assert.deepEqual(seen, [TYPE.HELLO, TYPE.PROOF])
  }
})

test('fragmented valid frames are accepted; oversized, zero, and unknown frames are rejected', async () => {
  const [real, sender] = pair()
  const data = []
  let lastError
  new Framed(real, (type, body) => data.push([type, body.toString()]), error => { lastError = error })
  const packet = frame(TYPE.PRESENCE, Buffer.from('valid frame'))
  for (const byte of packet) sender.write(Buffer.from([byte]))
  await waitFor(() => data.length === 1, 'valid fragmented frame')
  assert.deepEqual(data[0], [TYPE.PRESENCE, 'valid frame'])
  const oversized = Buffer.alloc(4)
  oversized.writeUInt32BE(FRAME_MAX + 1)
  sender.write(oversized)
  await waitFor(() => lastError, 'oversized frame')
  assert.match(lastError.message, /Invalid frame length/)
  for (const payload of [Buffer.from([0, 0, 0, 0]), Buffer.from([0, 0, 0, 1, 255])]) {
    let error
    const [a, b] = pair()
    new Framed(a, () => assert.fail('bad frame accepted'), e => { error = e })
    b.write(payload)
    await waitFor(() => error, 'invalid frame rejected')
  }
})

test('an application proof from a different Noise session is rejected', async t => {
  const folder = root(t)
  const owner = identity(), editor = identity()
  const id = bytes().toString('hex')
  const active = makeSession(folder, id, owner, owner.id)
  t.after(() => active.close())
  approve(active.authority, editor.id)
  const staleBinding = bytes(64).toString('hex')
  const [real, fake] = pair()
  const seen = []
  const wire = new Framed(fake, (type, body) => {
    seen.push(type)
    if (type !== TYPE.HELLO) return
    const hello = JSON.parse(body)
    const remote = [VERSION, id, editor.id, bytes().toString('hex')]
    wire.send(TYPE.HELLO, remote)
    wire.send(TYPE.PROOF, sign(editor, 'session', [staleBinding, remote, hello]))
  }, error => assert.fail(error))
  const closed = once(fake, 'close')
  active.attach(real)
  await closed
  assert.deepEqual(seen, [TYPE.HELLO, TYPE.PROOF])
  assert.match(active.lastError, /Invalid peer proof/)
})

test('malformed and structurally invalid updates cannot mutate a committed replica', t => {
  const Y = require('yjs')
  const owner = identity()
  const id = bytes().toString('hex')
  const active = makeSession(root(t), id, owner, owner.id)
  t.after(() => active.close())
  edit(active, seed)
  const before = active.store.load()
  assert.throws(() => active.apply(Buffer.from([255, 255, 255])))
  const malformed = new Y.Doc()
  malformed.getMap('unknown').set('key', 'value')
  assert.throws(() => active.apply(Y.encodeStateAsUpdate(malformed)), /Unknown document collection/)
  malformed.destroy()
  assert.deepEqual(active.store.load(), before)
})
