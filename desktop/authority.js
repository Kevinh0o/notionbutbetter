const { performance } = require('node:perf_hooks')
const { bytes, hex, hash, sign, verify } = require('./crypto')

const LEASE_MS = 10 * 60_000
const PREFIX = 'nbb4-'
const MAX_MEMBERS = 64
const MAX_INVITES = 64

function validateInvite (ticket) {
  if (!Array.isArray(ticket?.body) || ticket.body.length !== 3) throw new Error('Invalid invitation')
  const [project, owner, token] = ticket.body
  if (![project, owner, token].every(value => hex(value)) ||
      !verify(owner, 'admission-request', ticket.body, ticket.sig)) throw new Error('Invalid invitation')
  return { body: ticket.body, sig: ticket.sig }
}
function parseInvite (code) {
  if (typeof code === 'string' && code.startsWith('nbb2-')) throw new Error('Ask the project owner for a new invitation')
  if (typeof code !== 'string' || code.length > 1024 || !/^nbb4-[\w-]+$/.test(code)) throw new Error('A secure invitation is required')
  return validateInvite(JSON.parse(Buffer.from(code.slice(PREFIX.length), 'base64url').toString()))
}
const inviteId = ticket => hash(ticket.body[2])

function validRoster (roster, project, owner, historical = false) {
  if (!Array.isArray(roster?.body) || roster.body.length !== 5) return false
  const [p, o, revision, legacyExpiry, members] = roster.body
  return p === project && o === owner && Number.isSafeInteger(revision) && revision >= 1 &&
    (legacyExpiry === 0 || (historical && Number.isSafeInteger(legacyExpiry) && legacyExpiry > 0)) &&
    Array.isArray(members) && members.length <= MAX_MEMBERS &&
    members.includes(owner) && members.every((id, index) => hex(id) && (!index || members[index - 1] < id)) &&
    verify(owner, legacyExpiry === 0 ? 'membership-v4' : 'roster', roster.body, roster.sig)
}

class Authority {
  constructor (device, project, owner, state, persist, now = () => performance.now()) {
    this.device = device
    this.project = project
    this.owner = owner
    this.persist = persist
    this.now = now
    this.validUntil = 0
    this.state = state || { roster: null, invites: {}, audit: [] }
    if (this.roster && !validRoster(this.roster, project, owner, true)) throw new Error('Invalid persisted roster')
    if (this.isOwner && this.roster?.body[3] !== 0) {
      this.commit({ roster: this.nextRoster(this.roster ? this.members : [owner]), invites: {} })
    }
  }
  get isOwner () { return this.device.id === this.owner }
  get roster () { return this.state.roster }
  get members () { return this.roster?.body[4] || [] }
  get remaining () { return this.isOwner ? LEASE_MS : Math.max(0, this.validUntil - this.now()) }
  allowed (id) { return this.remaining > 0 && this.members.includes(id) }
  commit (patch, entry) {
    const next = { ...this.state, ...patch }
    if (entry) next.audit = [...next.audit.slice(-999), { ...entry, at: Date.now() }]
    this.persist(next)
    this.state = next
  }
  nextRoster (members) {
    if (!this.isOwner) throw new Error('Owner access required')
    const body = [this.project, this.owner, (this.roster?.body[2] || 0) + 1, 0, [...members].sort()]
    return { body, sig: sign(this.device, 'membership-v4', body) }
  }
  adopt (roster, requestedAt = null) {
    if (!validRoster(roster, this.project, this.owner)) throw new Error('Invalid project membership')
    const revision = this.roster?.body[2] || 0
    if (this.isOwner || roster.body[2] < revision) return false
    if (roster.body[2] === revision && roster.sig !== this.roster.sig) throw new Error('Conflicting project membership')
    if (roster.body[2] > revision) this.commit({ roster })
    if (requestedAt !== null) this.validUntil = Math.max(this.validUntil, requestedAt + LEASE_MS)
    if (!this.members.includes(this.device.id)) this.validUntil = 0
    return true
  }
  issue () {
    if (!this.isOwner) throw new Error('Owner access required')
    const body = [this.project, this.owner, bytes().toString('hex')]
    const ticket = { body, sig: sign(this.device, 'admission-request', body) }
    const invites = this.state.invites
    if (Object.keys(invites).length >= MAX_INVITES) throw new Error('Too many outstanding invitations')
    const id = inviteId(ticket)
    this.commit({ invites: { ...invites, [id]: {} } }, { action: 'invite', id })
    return PREFIX + Buffer.from(JSON.stringify(ticket)).toString('base64url')
  }
  request (deviceId, candidate) {
    if (!this.isOwner || !hex(deviceId)) throw new Error('Owner access required')
    const ticket = validateInvite(candidate)
    const id = inviteId(ticket)
    const record = this.state.invites[id]
    if (ticket.body[0] !== this.project || ticket.body[1] !== this.owner) throw new Error('Invitation unavailable')
    if (this.members.includes(deviceId)) return { status: 'approved' }
    if (!record || (record.deviceId && record.deviceId !== deviceId)) return { status: 'unavailable' }
    if (!record.deviceId) this.commit({
      invites: { ...this.state.invites, [id]: { deviceId } }
    }, { action: 'request', id: deviceId })
    return { status: 'pending', id }
  }
  decide (id, deviceId, approved) {
    if (!this.isOwner || !hex(id) || !hex(deviceId) || typeof approved !== 'boolean' ||
        this.state.invites[id]?.deviceId !== deviceId) throw new Error('Pending request required')
    if (approved && !this.members.includes(deviceId) && this.members.length >= MAX_MEMBERS) throw new Error('Too many members')
    const invites = { ...this.state.invites }
    delete invites[id]
    const roster = approved && !this.members.includes(deviceId) ? this.nextRoster([...this.members, deviceId]) : this.roster
    this.commit({ invites, roster }, { action: approved ? 'admit' : 'reject', id: deviceId })
  }
  revokeInvite (id) {
    if (!this.isOwner || !hex(id) || !Object.hasOwn(this.state.invites, id)) throw new Error('Pending invitation required')
    const invites = { ...this.state.invites }
    delete invites[id]
    this.commit({ invites }, { action: 'revoke-invite', id })
  }
  remove (id) {
    if (!this.isOwner || id === this.owner || !this.members.includes(id)) throw new Error('Cannot remove device')
    const invites = Object.fromEntries(Object.entries(this.state.invites).filter(([, record]) => record.deviceId !== id))
    this.commit({ roster: this.nextRoster(this.members.filter(member => member !== id)), invites }, { action: 'remove', id })
  }
  summary () {
    return {
      owner: this.owner, isOwner: this.isOwner, members: this.members,
      invites: Object.entries(this.state.invites).map(([id, record]) => ({ id, deviceId: record.deviceId })),
      audit: this.state.audit.slice(-30)
    }
  }
}
module.exports = { Authority, parseInvite, LEASE_MS }
