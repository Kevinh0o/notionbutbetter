import React, { useState } from 'react'
import { Activity, Copy, Link2, X } from 'lucide-react'
import { Avatar } from './overlays'
import { useT, useUI, useWsEvent } from '../hooks'

const time = value => value ? new Date(value).toLocaleString() : '—'
export default function Team ({ ws, close }) {
  const t = useT()
  const ui = useUI()
  useWsEvent(ws, ['status', 'members'])
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const { team, state, version, online, lastSaved, lastConfirmed, pending, transfers, error, admission } = ws.status
  const project = ws.project.id
  const run = async action => {
    if (busy) return
    setBusy(true)
    try { await action() } catch (e) { ui.toast(e.message) } finally { setBusy(false) }
  }
  if (!team) return null
  const warning = ws.saveError || error
  return <section className="team-panel">
    <header className="team-head"><h2>{t('secure.team')}</h2><button className="tool" title={t('common.close')} aria-label={t('common.close')} onClick={close}><X /></button></header>
    {warning && <p role="alert" className="sync-warning">{warning}</p>}
    <h3>{t('secure.members')}</h3>
    {!team.members.includes(ws.profile.id) && <p role="status">{t(admission ? 'secure.admission.' + admission : 'secure.waitingAdmission')}</p>}
    <div className="srow">
      <span>{t('secure.deviceId')}</span>
      <button className="btn small" onClick={() => run(async () => { await window.nbb.copy(ws.profile.id); ui.toast(t('secure.deviceIdCopied')) })}><Copy />{t('secure.copyDeviceId')}</button>
    </div>
    {team.members.map(id => {
      const device = online.find(person => person.id === id)
      const self = id === ws.profile.id
      const name = self ? ws.profile.name : device?.name || ws.members.get(id)?.name || id.slice(0, 12)
      return <div className="srow" key={id}>
        <span className="team-member" title={id}><Avatar user={{ name, color: self ? ws.profile.color : device?.color || ws.members.get(id)?.color }} /><span><strong>{name}</strong><small>{t(id === team.owner ? 'secure.owner' : 'secure.editor')} / {t(self || device ? 'secure.online' : 'secure.offline')}</small></span></span>
        {team.isOwner && !self && <button className="btn danger small" disabled={busy} onClick={() => {
          if (confirm(t('secure.removeConfirm'))) run(() => window.nbb.removeMember(project, id))
        }}>{t('secure.remove')}</button>}
      </div>
    })}
    {team.isOwner && <>
      <h3>{t('secure.invites')}</h3>
      <p className="dim small">{t('secure.inviteHelp')}</p>
      <form className="row" onSubmit={event => {
        event.preventDefault()
        run(async () => setCode(await window.nbb.invite(project)))
      }}>
        <button className="btn primary" disabled={busy}><Link2 />{t('secure.issue')}</button>
      </form>
      {code && <div className="row" style={{ margin: '8px 0' }}>
        <input className="field" aria-label={t('secure.invites')} readOnly value={code} />
        <button className="btn" onClick={() => run(async () => { await window.nbb.copy(code); ui.toast(t('invite.copied')) })}><Copy />{t('invite.copy')}</button>
      </div>}
      {team.invites.filter(invite => !invite.deviceId).map(invite => <div className="srow" key={invite.id}>
        <span title={invite.id}>{invite.id.slice(0, 12)}</span>
        <button className="btn small danger" disabled={busy} onClick={() => run(async () => {
          await window.nbb.revoke(project, invite.id)
          setCode('')
        })}>{t('secure.revoke')}</button>
      </div>)}
      <h3>{t('secure.requests')}</h3>
      <p className="dim small">{t('secure.requestHelp')}</p>
      {team.invites.filter(invite => invite.deviceId).map(invite => <div key={invite.id}>
        <code style={{ overflowWrap: 'anywhere' }}>{invite.deviceId}</code>
        <div className="row">
          <button className="btn small primary" disabled={busy} onClick={() => run(async () => {
            await window.nbb.decideAdmission(project, invite.id, invite.deviceId, true)
            setCode('')
          })}>{t('secure.approve')}</button>
          <button className="btn small danger" disabled={busy} onClick={() => run(async () => {
            await window.nbb.decideAdmission(project, invite.id, invite.deviceId, false)
            setCode('')
          })}>{t('secure.reject')}</button>
        </div>
      </div>)}
      {!!team.audit.length && <details>
        <summary>{t('secure.audit')}</summary>
        <ul className="small">{team.audit.map((entry, index) => <li key={index}>{time(entry.at)} · {t('secure.audit.' + entry.action)} · {entry.id.slice(0, 12)}</li>)}</ul>
      </details>}
    </>}
    <details className="team-diagnostics"><summary><Activity size={14} /> {t('visual.diagnostics')}</summary>
    <dl className="small">
      <dt>{t('secure.connection')}</dt><dd>{t('secure.state.' + state)}</dd>
      <dt>{t('secure.protocol')}</dt><dd>{version}</dd>
      <dt>{t('secure.lastConfirmed')}</dt><dd>{time(lastConfirmed)}</dd>
      <dt>{t('secure.pending')}</dt><dd>{pending + (ws.pending.length || 0)}</dd>
      <dt>{t('secure.lastSaved')}</dt><dd>{time(lastSaved?.at)}</dd>
    </dl>
    {!!transfers.length && <><h3>{t('secure.transfers')}</h3>{transfers.map(transfer => <div className="srow" key={transfer.hash}><code>{transfer.hash.slice(0, 12)}</code><progress aria-label={t('secure.transfers')} value={transfer.offset} max={transfer.size} /></div>)}</>}
    </details>
  </section>
}
