const { performance } = require('node:perf_hooks')
const { bytes, hex, sign, verify } = require('./crypto')
const { LEASE_MS } = require('./authority')

const VERSION = 4
const FRAME_MAX = 256 * 1024
const QUEUE_MAX = 18 * 1024 * 1024
const AUTH_TIMEOUT = 20_000
const TYPE = Object.freeze({ HELLO: 1, PROOF: 2, INVITE: 3, ROSTER: 4, READY: 5, AUTH: 6, ADMISSION: 7, DIRTY: 8, VECTOR: 9, UPDATE: 10, ACK: 11, PRESENCE: 12, WANT: 13, CHUNK: 14, ERROR: 15 })
const known = new Set(Object.values(TYPE))

function json (body, limit = 8192) {
  if (!body.length || body.length > limit) throw new Error('Invalid control frame size')
  try { return JSON.parse(body.toString('utf8')) } catch { throw new Error('Invalid control JSON') }
}
function frame (type, data) {
  if (!known.has(type) || data.length + 1 > FRAME_MAX) throw new Error('Invalid outgoing frame')
  const result = Buffer.alloc(data.length + 5)
  result.writeUInt32BE(data.length + 1)
  result[4] = type
  data.copy(result, 5)
  return result
}

class Framed {
  constructor (socket, onFrame, onError) {
    this.socket = socket
    this.queue = []
    this.queued = 0
    this.header = Buffer.alloc(4)
    this.offset = 0
    this.body = null
    this.started = performance.now()
    this.byteCount = 0
    this.frameCount = 0
    socket.on('data', incoming => {
      try { this.read(incoming, onFrame) } catch (e) { this.fail(e) }
    })
    socket.on('drain', () => { this.blocked = false; this.pump() })
    socket.on('error', e => this.fail(e))
    socket.on('close', () => { this.closed = true; clearTimeout(this.frameTimer); this.queue.length = 0 })
    this.onError = onError
  }
  read (incoming, onFrame) {
    if (this.closed) return
    const input = Buffer.from(incoming.buffer, incoming.byteOffset, incoming.byteLength)
    const now = performance.now()
    if (now - this.started >= 10_000) { this.started = now; this.byteCount = 0; this.frameCount = 0 }
    this.byteCount += input.length
    if (this.byteCount > 48 * 1024 * 1024) throw new Error('Peer byte rate exceeded')
    for (let i = 0; i < input.length && !this.closed;) {
      const target = this.body || this.header
      const n = Math.min(target.length - this.offset, input.length - i)
      input.copy(target, this.offset, i, i + n)
      this.offset += n
      i += n
      if (this.offset !== target.length) continue
      this.offset = 0
      if (!this.body) {
        const len = this.header.readUInt32BE()
        if (!len || len > FRAME_MAX) throw new Error('Invalid frame length')
        this.body = Buffer.alloc(len)
        clearTimeout(this.frameTimer)
        this.frameTimer = setTimeout(() => this.fail(new Error('Incomplete frame timeout')), 15_000)
        this.frameTimer.unref()
      } else {
        clearTimeout(this.frameTimer)
        this.body = null
        if (++this.frameCount > 1200 || !known.has(target[0])) throw new Error('Invalid message type or rate')
        onFrame(target[0], target.subarray(1))
      }
    }
  }
  send (type, body = Buffer.alloc(0)) {
    if (this.closed) return
    const data = frame(type, Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body)))
    if (data.length + this.queued > QUEUE_MAX) { this.fail(new Error('Peer write queue exceeded')); return }
    this.queue.push(data)
    this.queued += data.length
    this.pump()
  }
  pump () {
    while (this.queue.length && !this.blocked && !this.closed) {
      const item = this.queue.shift()
      this.queued -= item.length
      if (this.authorize && !this.authorize(item[4])) { this.close(); return }
      try { this.blocked = !this.socket.write(item) } catch (e) { this.fail(e) }
    }
  }
  fail (error) {
    if (this.closed) return
    this.onError(error)
    this.close()
  }
  close () {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.frameTimer)
    this.queue.length = 0
    this.socket.destroy()
  }
}

class Peer {
  constructor (socket, session) {
    this.session = session
    this.own = [VERSION, session.id, session.device.id, bytes().toString('hex')]
    this.binding = Buffer.from(socket.handshakeHash || []).toString('hex')
    if (!hex(this.binding, 64)) throw new Error('Missing Noise session binding')
    this.wire = new Framed(socket, (type, body) => this.receive(type, body), e => session.error('peer', e))
    this.wire.authorize = type => type < TYPE.DIRTY || (type === TYPE.ERROR && !this.ready) || (this.ready && session.authorized(this))
    this.timer = setTimeout(() => {
      if (this.proved) this.wire.close()
      else this.wire.fail(new Error('Authentication timeout'))
    }, AUTH_TIMEOUT)
    this.timer.unref()
    socket.on('close', () => {
      clearTimeout(this.timer)
      this.wire.close()
      session.detach(this)
    })
  }
  get id () { return this.remote?.[2] }
  send (type, value) { this.wire.send(type, value) }
  start () { this.send(TYPE.HELLO, this.own) }
  receive (type, body) {
    if (type === TYPE.HELLO && !this.remote) {
      const remote = json(body, 512)
      if (!Array.isArray(remote) || remote.length !== 4 || remote[0] !== VERSION || remote[1] !== this.own[1] ||
          !hex(remote[2]) || remote[2] === this.own[2] || !hex(remote[3])) throw new Error('Invalid peer hello')
      this.remote = remote
      this.send(TYPE.PROOF, sign(this.session.device, 'session', [this.binding, this.own, remote]))
      return
    }
    if (type === TYPE.PROOF && this.remote && !this.proved) {
      if (!verify(this.id, 'session', [this.binding, this.remote, this.own], json(body, 140))) throw new Error('Invalid peer proof')
      this.proved = true
      this.session.proved(this)
      return
    }
    if (!this.proved) throw new Error('Peer authentication required')
    if (type === TYPE.ERROR && !this.ready) throw new Error('Peer rejected admission')
    if (type === TYPE.INVITE && !this.inviteReceived && !this.ready) {
      this.inviteReceived = true
      try { this.session.requestAdmission(this, json(body, 1024)) } catch (e) {
        this.send(TYPE.ERROR, 'Admission rejected')
        throw e
      }
      return
    }
    if (type === TYPE.ADMISSION && this.id === this.session.owner && !this.ready) {
      const decision = json(body, 32)
      if (!['pending', 'approved', 'rejected', 'unavailable'].includes(decision)) throw new Error('Invalid admission status')
      this.session.admission = decision
      this.session.changed()
      return
    }
    if (type === TYPE.AUTH && this.session.authority.isOwner) {
      const challenge = json(body, 80)
      if (!hex(challenge)) throw new Error('Invalid authorization challenge')
      this.remoteChallenge = challenge
      this.announce()
      return
    }
    if (type === TYPE.ROSTER) {
      const response = json(body)
      if (this.id !== this.session.owner || !Array.isArray(response) || response.length !== 2) throw new Error('Invalid authorization response')
      const [challenge, roster] = response
      let requestedAt = null
      if (challenge !== null) {
        if (challenge !== this.challenge?.id) return
        requestedAt = this.challenge.at
        this.challenge = null
        if (performance.now() - requestedAt >= AUTH_TIMEOUT) return
        this.ownerRosterReceived = true
      } else if (!this.ownerRosterReceived) {
        return
      }
      this.session.roster(this, roster, requestedAt)
      return
    }
    if (type === TYPE.READY && !this.remoteReady && !body.length) {
      this.remoteReady = true
      this.checkReady()
      return
    }
    this.checkReady()
    if (!this.ready || !this.session.authorized(this)) throw new Error('Project membership required')
    this.session.message(this, type, body)
  }
  requestAuthorization () {
    const authority = this.session.authority
    if (!this.proved || this.id !== this.session.owner || authority.isOwner ||
        (this.ownerRosterReceived && authority.remaining > LEASE_MS / 2)) return
    const at = performance.now()
    if (this.challenge && at - this.challenge.at < AUTH_TIMEOUT) return
    this.challenge = { id: bytes().toString('hex'), at }
    this.send(TYPE.AUTH, this.challenge.id)
  }
  announce () {
    if (!this.proved) return
    if (this.session.authority.isOwner) {
      const roster = this.session.authority.roster
      const challenge = this.session.authorized(this) ? this.remoteChallenge : null
      if (challenge || (this.sentRoster != null && this.sentRoster !== roster.body[2])) {
        this.sentRoster = roster.body[2]
        if (challenge) this.remoteChallenge = null
        this.send(TYPE.ROSTER, [challenge || null, roster])
      }
      if (this.sentRoster == null) return
    }
    if (!this.session.authorized(this)) return
    if (!this.localReady) { this.localReady = true; this.send(TYPE.READY) }
    this.checkReady()
  }
  checkReady () {
    if (this.ready || !this.localReady || !this.remoteReady || !this.session.authorized(this)) return
    this.ready = true
    clearTimeout(this.timer)
    this.session.connected(this)
  }
}
module.exports = { Framed, Peer, VERSION, TYPE, FRAME_MAX, frame, json }
