import React, { useState } from 'react'
import { ArchiveRestore, ArrowUpRight, BookOpen, FolderOpen, Link2, MoreHorizontal, Plus, Settings2 } from 'lucide-react'
import { A, rememberProject, saveProfile } from '../lib/appdata'
import BackupDialog from './BackupDialog'
import { useConfig, useForce, useT, useUI } from '../hooks'
import Settings from './Settings'

export const TEMPLATES = ['default', 'gamedev', 'blank'] // labels: tpl.<id>

export default function Home ({ onOpen }) {
  const t = useT()
  const ui = useUI()
  const { config } = useConfig()
  const force = useForce()
  const [showSettings, setShowSettings] = useState(false)
  const [pname, setPname] = useState('')
  const [tpl, setTpl] = useState(config.defaultTemplate)
  const [code, setCode] = useState('')
  const [mode, setMode] = useState('')
  const [recent, setRecent] = useState(() => { try { return JSON.parse(localStorage.getItem('nbb.recentProjects')) || {} } catch { return {} } })
  const [busy, setBusy] = useState(false)
  const profile = A.settings.profile

  if (showSettings) return <Settings onBack={() => setShowSettings(false)} />

  const needName = () => { if (!profile.name.trim()) { ui.toast(t('home.needName')); return true } return false }

  const run = async action => {
    if (needName() || busy) return
    setBusy(true)
    try { await action() } catch (error) { ui.toast(error.message) } finally { setBusy(false) }
  }
  const open = async (p, creator = false) => {
    if (!p) return
    rememberProject(p); force()
    const opened = await onOpen(p, creator, tpl)
    if (opened) {
      const next = { ...recent, [p.id]: Date.now() }
      setRecent(next)
      try { localStorage.setItem('nbb.recentProjects', JSON.stringify(next)) } catch {}
    }
  }
  const create = () => run(async () => {
    if (!pname.trim()) { ui.toast(t('home.needProjectName')); return }
    await open(await window.nbb.create(pname.trim()), true)
  })
  const join = () => run(async () => open(await window.nbb.join(code.trim())))
  const migrate = () => run(async () => open(await window.nbb.migrate()))
  const restore = () => {
    if (needName()) return
    ui.openModal(close => <BackupDialog close={close} operation={async password => open(await window.nbb.restore(null, password))} />)
  }
  const remove = p => {
    if (confirm(t('home.removeConfirm', { name: p.name, file: p.file }))) {
      window.nbb.hide(p.id).then(() => { A.settings.projects = A.settings.projects.filter(x => x !== p); force() }).catch(error => ui.toast(error.message))
    }
  }

  const projects = [...A.settings.projects].sort((a, b) => (recent[b.id] || 0) - (recent[a.id] || 0))
  const projectMenu = (event, project) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    ui.showMenu(bounds.left, bounds.bottom, [
      { label: t('home.revealTip'), run: () => window.nbb.revealProject(project.id).catch(error => ui.toast(error.message)) },
      { label: t('secure.recover'), run: () => run(async () => open(await window.nbb.recover(project.id))) },
      { label: t('home.remove'), danger: true, run: () => remove(project) }
    ])
  }
  return (
    <div className="home" aria-busy={busy}>
      <aside className="home-nav">
        <div className="home-brand"><span className="workspace-mark"><BookOpen size={18} /></span><strong>NotionButBetter</strong></div>
        <label className="home-profile"><span className="small">{t('home.profile')}</span>
          <input className="field" maxLength={160} placeholder={t('home.namePlaceholder')} value={profile.name}
            onChange={e => { profile.name = e.target.value; saveProfile().catch(error => ui.toast(error.message)); force() }} />
        </label>
        <button className="sideRow" onClick={() => setShowSettings(true)}><Settings2 size={16} />{t('set.title')}</button>
      </aside>
      <main className="home-body">
        <header className="home-header">
          <h1>{t('home.yourProjects')}</h1>
          <div className="row">
            <button className="btn" aria-expanded={mode === 'join'} onClick={() => setMode(mode === 'join' ? '' : 'join')}><Link2 />{t('home.join')}</button>
            <button className="btn primary" data-ui="create-project" aria-expanded={mode === 'create'} onClick={() => setMode(mode === 'create' ? '' : 'create')}><Plus />{t('home.create')}</button>
          </div>
        </header>
        {mode === 'create' && <form className="project-form" onSubmit={event => { event.preventDefault(); create() }}>
          <label><span>{t('home.projectName')}</span><input className="field" autoFocus data-ui="project-name" maxLength={160} required value={pname} onChange={e => setPname(e.target.value)} /></label>
          <label><span>{t('home.templateHint')}</span><select value={tpl} onChange={e => setTpl(e.target.value)}>{TEMPLATES.map(id => <option key={id} value={id}>{t('tpl.' + id)}</option>)}</select></label>
          <div className="row"><button className="btn primary" data-ui="confirm-create" disabled={busy}>{t('home.create')}</button><button type="button" className="btn" onClick={() => setMode('')}>{t('common.close')}</button></div>
        </form>}
        {mode === 'join' && <form className="project-form" onSubmit={event => { event.preventDefault(); join() }}>
          <label><span>{t('home.joinTitle')}</span><input className="field" autoFocus maxLength={1024} required placeholder="nbb4-..." value={code} onChange={e => setCode(e.target.value)} /></label>
          <div className="row"><button className="btn primary" disabled={busy}>{t('home.join')}</button><button type="button" className="btn" onClick={() => setMode('')}>{t('common.close')}</button></div>
        </form>}
        <ul className="home-projects">
          {!projects.length && <li className="empty home-empty"><FolderOpen size={24} /><span>{t('home.noProjects')}</span></li>}
          {projects.map(project => <li className="proj" key={project.id}>
            <button className="project-open" disabled={busy} onClick={() => run(() => open(project))}>
              <FolderOpen size={19} aria-hidden="true" /><span className="nm"><div>{project.name}</div><div className="dim small" title={project.file}>{recent[project.id] ? new Date(recent[project.id]).toLocaleString() : project.file}</div></span><ArrowUpRight size={15} aria-hidden="true" />
            </button>
            <button className="tool" title={t('tree.options')} aria-label={t('tree.options') + ': ' + project.name} onClick={event => projectMenu(event, project)}><MoreHorizontal /></button>
          </li>)}
        </ul>
        <details className="home-import">
          <summary>{t('home.openTitle')}</summary>
          <p className="dim small">{t('secure.importHint')}</p>
          <div className="row"><button className="btn" onClick={migrate} disabled={busy}>{t('secure.migrate')}</button><button className="btn" onClick={restore} disabled={busy}><ArchiveRestore />{t('secure.restore')}</button></div>
          {A.legacy.map((p, index) => <p className="dim small" key={index}>{p.name} ? {p.file}</p>)}
        </details>
      </main>
    </div>
  )
}
