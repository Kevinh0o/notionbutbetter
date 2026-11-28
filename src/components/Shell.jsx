import NodeIcon, { defaultNodeGlyph } from './NodeIcon'
// Workspace screen: sidebar (nav, favorites, tree, people) + top bar (breadcrumbs, actions) + content of the open item (or Settings).
import React, { useEffect, useState } from 'react'
import Team from './Team'
import {
  AlertCircle, ArrowDown, ArrowLeft, ArrowUp, BookOpen, Bookmark, ChevronsUpDown, Copy, Download, Expand, FilePlus, FolderInput, History, House, ImagePlus, LayoutTemplate,
  Lock, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Pencil, Plus, Search, Settings2, Share2, SquarePen, Star, Trash2, Unlock
} from 'lucide-react'
import { A } from '../lib/appdata'
import { useConfig, useT, useUI, useWsEvent } from '../hooks'
import { Avatar, IconPickerContent } from './overlays'
import Tree from './Tree'
import NodeView from './NodeView'
import Settings from './Settings'
import {
  CoverDialog, DiscussionDialog, HelpDialog, HistoryDialog, ImportExportDialog, PagePicker, QuickDialog, SearchDialog, TemplatesDialog, TrashDialog
} from './Dialogs'

const ls = (k, d) => { try { return localStorage.getItem(k) ?? d } catch { return d } }

export default function Shell ({ ws, onLeave }) {
  const t = useT()
  const ui = useUI()
  const { config } = useConfig()
  useWsEvent(ws, ['tree', 'status', 'members', 'meta', 'change'])
  const pid = ws.project.id
  useEffect(() => { if (ws.meta.get('name')) ws.project.name = ws.name }, [ws, ws.name])
  const [current, setCurrent] = useState(() => localStorage.getItem('cur:' + pid))
  const [expanded, setExpanded] = useState(() => { try { return new Set(JSON.parse(localStorage.getItem('exp:' + pid) || '[]')) } catch { return new Set() } })
  const [view, setView] = useState('node') // 'node' | 'settings'
  const [focusId, setFocusId] = useState(null) // item whose title input should receive focus
  const [sideOpen, setSideOpen] = useState(() => innerWidth > 760)
  const [sideW, setSideW] = useState(() => Number(ls('sw', 0)) || null)

  const node = current && ws.isVisible(current) ? ws.nodeData(current) : null

  const select = id => {
    setCurrent(id); setView('node'); ws.setPage(id)
    if (id) localStorage.setItem('cur:' + pid, id); else localStorage.removeItem('cur:' + pid)
    if (id && innerWidth < 761) setSideOpen(false)
  }
  const setExp = fn => setExpanded(prev => { const n = new Set(prev); fn(n); localStorage.setItem('exp:' + pid, JSON.stringify([...n])); return n })

  // initial selection / when content arrives through sync
  useEffect(() => {
    if (!node) { const first = ws.children(null)[0]; if (first) select(first.id); else ws.setPage(null) } else ws.setPage(current)
  })

  // version history: snapshot the open page now and then (only when its content changed)
  useEffect(() => {
    if (!node || node.type !== 'page') return
    const id = setInterval(() => ws.snapshot(node.id), 60 * 1000)
    return () => { clearInterval(id); if (!ws.closed) ws.snapshot(node.id) }
  }, [node && node.id])

  const createNode = (type, parent) => {
    const id = ws.addNode({ type, parent })
    if (parent) setExp(s => s.add(parent))
    select(id); setFocusId(id)
  }
  const deleteNode = n => {
    const hasKids = ws.children(n.id).length > 0
    if (config.confirmDelete && !confirm(t(hasKids ? 'confirm.deleteNodeKids' : 'confirm.deleteNode', { title: n.title }))) return
    ws.trashNode(n.id)
    if (current === n.id) select(n.parent && ws.isVisible(n.parent) ? n.parent : null)
  }
  const dlg = render => ui.openModal(close => render(close))
  const openSearch = () => dlg(close => <SearchDialog ws={ws} close={close} select={select} commands={[
    { label: t('cmd.newPage'), run: () => createNode('page', null) },
    { label: t('cmd.settings'), run: () => setView('settings') },
    { label: t('cmd.templates'), run: () => openTemplates() },
    { label: t('cmd.trash'), run: () => openTrash() }
  ]} />)
  const openTemplates = () => dlg(close => <TemplatesDialog ws={ws} close={close} select={select} onNew={() => createNode('page', null)} />)
  const openTrash = () => dlg(close => <TrashDialog ws={ws} close={close} />)
  const openTeam = () => dlg(close => <Team ws={ws} close={close} />)

  // global shortcuts
  useEffect(() => {
    const key = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openSearch() }
      if ((e.ctrlKey || e.metaKey) && e.key === '\\') { e.preventDefault(); setSideOpen(v => !v) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  const menuItem = (Icon, label, run, danger) => ({ label: <span className="mi"><Icon size={16} />{label}</span>, run, danger })
  const newMenu = (x, y, parent) => ui.showMenu(x, y, [
    menuItem(defaultNodeGlyph('folder'), t('menu.newFolder'), () => createNode('folder', parent)),
    menuItem(defaultNodeGlyph('page'), t('menu.newPage'), () => createNode('page', parent)),
    menuItem(defaultNodeGlyph('board'), t('menu.newBoard'), () => createNode('board', parent)),
    menuItem(defaultNodeGlyph('database'), t('menu.newDatabase'), () => createNode('database', parent))
  ])
  const pickIcon = (x, y, id) => ui.showMenu(x, y, [], <IconPickerContent onPick={ic => { ui.closeMenu(); ws.setNode(id, 'icon', ic) }} />)
  const duplicate = n => { const id = ws.duplicateNode(n.id, undefined, t('menu.copySuffix')); if (id) select(id) }
  const movePicker = n => dlg(close => <PagePicker ws={ws} title={t('move.title')} close={close} exclude={n.id} rootOption onPick={target => { if (target) { ws.moveNode(n.id, target, 'inside'); setExp(s => s.add(target)) } else ws.moveNode(n.id, null) }} />)
  const nodeMenu = (x, y, n) => {
    const items = []
    if (n.type !== 'board' && n.type !== 'database') items.push(
      menuItem(defaultNodeGlyph('folder'), t('menu.newFolderHere'), () => createNode('folder', n.id)),
      menuItem(defaultNodeGlyph('page'), t('menu.newPageHere'), () => createNode('page', n.id)),
      menuItem(defaultNodeGlyph('board'), t('menu.newBoardHere'), () => createNode('board', n.id)),
      menuItem(defaultNodeGlyph('database'), t('menu.newDatabaseHere'), () => createNode('database', n.id)), '-')
    items.push(
      menuItem(Pencil, t('menu.rename'), () => { select(n.id); setFocusId(n.id) }),
      menuItem(Pencil, t('menu.icon'), () => pickIcon(x, y, n.id)),
      { label: t('menu.duplicate'), run: () => duplicate(n) },
      { label: t('menu.moveTo'), run: () => movePicker(n) },
      { label: n.favorite ? t('menu.unfavorite') : t('menu.favorite'), run: () => ws.setNode(n.id, 'favorite', !n.favorite) }, '-',
      menuItem(Trash2, t('menu.delete'), () => deleteNode(n), true))
    ui.showMenu(x, y, items)
  }
  const ctx = { ws, current, select, expanded, setExp, createNode, newMenu, nodeMenu, pickIcon, focusId, clearFocus: () => setFocusId(null) }

  // page "⋯" menu (top bar)
  const pageMenu = e => {
    const r = e.currentTarget.getBoundingClientRect(); const n = node; if (!n) return
    ui.showMenu(r.right - 220, r.bottom + 4, [
      ...(n.type !== 'board' && n.type !== 'database' ? [menuItem(FilePlus, t('menu.newSubpage'), () => createNode('page', n.id))] : []),
      menuItem(Copy, t('menu.duplicate'), () => duplicate(n)),
      menuItem(FolderInput, t('menu.moveTo'), () => movePicker(n)),
      menuItem(ArrowUp, t('menu.moveUp'), () => ws.shiftNode(n.id, -1)),
      menuItem(ArrowDown, t('menu.moveDown'), () => ws.shiftNode(n.id, 1)), '-',
      menuItem(ImagePlus, t('menu.cover'), () => dlg(close => <CoverDialog ws={ws} id={n.id} close={close} />)),
      menuItem(Pencil, t('menu.icon'), () => pickIcon(r.left, r.bottom, n.id)),
      menuItem(Expand, t('menu.wide'), () => ws.setNode(n.id, 'wide', !n.wide)),
      ...(n.type === 'page' ? [menuItem(n.locked ? Unlock : Lock, n.locked ? t('menu.unlock') : t('menu.lock'), () => ws.setNode(n.id, 'locked', !n.locked))] : []),
      menuItem(Bookmark, n.template ? t('menu.unTemplate') : t('menu.asTemplate'), () => ws.setNode(n.id, 'template', !n.template)),
      menuItem(Pencil, t('menu.quick'), () => dlg(close => <QuickDialog ws={ws} id={n.id} close={close} />)),
      ...(n.type === 'page' ? [menuItem(History, t('menu.history'), () => dlg(close => <HistoryDialog ws={ws} id={n.id} close={close} select={select} />))] : []),
      menuItem(Download, t('menu.importExport'), () => dlg(close => <ImportExportDialog ws={ws} id={n.id} close={close} select={select} />)), '-',
      menuItem(Trash2, t('menu.delete'), () => deleteNode(n), true)
    ])
  }

  const resize = e => {
    const el = e.currentTarget; el.setPointerCapture(e.pointerId)
    const move = ev => { const w = Math.min(460, Math.max(200, ev.clientX)); setSideW(w); localStorage.setItem('sw', String(w)) }
    const end = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', end)
  }

  return (
    <div className="ws" style={sideW ? { '--sidebar-w': sideW + 'px' } : undefined}>
      {sideOpen && <>
        <div className="mobileShade" onClick={() => setSideOpen(false)} />
        <Sidebar {...ctx} onTeam={openTeam} onLeave={onLeave} onSettings={() => setView('settings')} settingsOpen={view === 'settings'} onSearch={openSearch}
          onTemplates={openTemplates} onTrash={openTrash} collapse={() => setSideOpen(false)} onResize={resize}
          onHome={() => { const f = ws.children(null)[0]; if (f) select(f.id) }} onNewPage={() => createNode('page', null)} />
      </>}
      <div className="mainwrap">
        <Topbar ws={ws} node={view === 'node' ? node : null} select={select} sideOpen={sideOpen} openSide={() => setSideOpen(true)}
          onInvite={openTeam} onMenu={pageMenu} onSearch={openSearch}
          onDiscuss={() => node && dlg(close => <DiscussionDialog ws={ws} id={node.id} close={close} select={select} />)} />
        <div className="main">
          {view === 'settings'
            ? <Settings ws={ws} onBack={() => setView('node')} />
            : <NodeView key={node ? node.id : 'none'} {...ctx} node={node} dlg={dlg} />}
        </div>
      </div>
      <button className="help" title={t('help.title')} onClick={() => dlg(close => <HelpDialog close={close} />)}>?</button>
    </div>
  )
}

function Person ({ u, label, on }) {
  return (
    <div className={'person' + (on ? '' : ' off')}>
      <Avatar user={u} /><span className="pn">{u.name}</span>{label && <span className="pl">{label}</span>}<i className={'pdot' + (on ? ' on' : '')} />
    </div>
  )
}

function Sidebar ({ ws, onTeam, onLeave, onSettings, settingsOpen, onSearch, onTemplates, onTrash, collapse, onResize, onHome, onNewPage, createNode, newMenu, ...tree }) {
  const t = useT()
  const { config } = useConfig()
  const profile = A.settings.profile
  const online = ws.online
  const onlineIds = new Set(online.map(u => u.id))
  const known = []
  ws.members.forEach((v, k) => { if (k !== profile.id) known.push({ id: k, name: v.name, color: v.color }) })
  known.sort((x, y) => (onlineIds.has(y.id) - onlineIds.has(x.id)) || x.name.localeCompare(y.name))
  const favorites = ws.allNodes().filter(n => n.favorite && !n.trashed && ws.isVisible(n.id))
  const n = ws.status.connections
  const warning = ws.saveError || ws.status.error
  return (
    <aside className="side">
      <div className="brand">
        <button onClick={onSettings} title={t('btn.settings')}>
          <span className="logo"><BookOpen size={18} /></span><b className="nm">{ws.name}</b><ChevronsUpDown size={13} />
        </button>
        <button className="tool" title={t('side.collapse')} onClick={collapse}><PanelLeftClose size={17} /></button>
      </div>
      <div className="sideScroll">
        <nav>
          <button onClick={onSearch}><Search />{t('side.search')}<kbd>Ctrl K</kbd></button>
          <button onClick={onHome}><House />{t('side.home')}</button>
          <button onClick={onNewPage}><SquarePen />{t('side.newPage')}</button>
        </nav>
        {favorites.length > 0 && <section>
          <h4>{t('side.favorites')}</h4>
          {favorites.map(f => (
            <div key={f.id} className={'sideRow' + (f.id === tree.current ? ' current' : '')} onClick={() => tree.select(f.id)}>
              <span className="ico"><NodeIcon node={f} /></span><span className="tt">{f.title || t('common.untitled')}</span>
            </div>
          ))}
        </section>}
        <section className="treeSec">
          <h4>{t('sec.pages')}<button className="tool" title={t('tree.newInside')} onClick={e => newMenu(e.clientX, e.clientY, null)}><Plus size={14} /></button></h4>
          <Tree ws={ws} online={online} createNode={createNode} newMenu={newMenu} {...tree} />
        </section>
        {config.showPeopleSection && <section>
          <h4>{t('sec.people')}</h4>
          <div className="people">
            <Person u={profile} label={t('people.you')} on />
            {known.map(u => { const o = online.find(x => x.id === u.id); const pg = o && o.page && ws.nodeData(o.page); return <Person key={u.id} u={u} on={!!o} label={pg ? '· ' + pg.title : ''} /> })}
          </div>
        </section>}
        <div className="sideUtilities">
          <nav>
            <button onClick={onTemplates}><LayoutTemplate />{t('side.templates')}</button>
            <button className={settingsOpen ? 'current' : ''} onClick={onSettings}><Settings2 />{t('btn.settings')}</button>
            <button onClick={onTrash}><Trash2 />{t('side.trash')}</button>
          </nav>
        </div>
      </div>
      <div className="sideFoot">
        <button className="sideStatus tool" onClick={onTeam} aria-invalid={Boolean(warning)} title={warning || t('secure.team')}>
          {warning ? <AlertCircle size={15} /> : <i className={n ? 'on' : ''} />}
          <span>{warning ? t('secure.error') : t('secure.state.' + ws.status.state)}</span>
        </button>
        <button className="tool" title={t('btn.projects')} onClick={onLeave}><ArrowLeft size={17} /></button>
      </div>
      <div className="resize" onPointerDown={onResize} />
    </aside>
  )
}

function Topbar ({ ws, node, select, sideOpen, openSide, onInvite, onMenu, onSearch, onDiscuss }) {
  const t = useT()
  const online = ws.online
  const team = ws.status.team
  const requestCount = team?.isOwner ? team.invites.filter(invite => invite.deviceId).length : 0
  const crumbs = []
  let c = node && node.parent ? ws.nodeData(node.parent) : null; let g = 0
  while (c && g++ < 50) { crumbs.unshift(c); c = c.parent ? ws.nodeData(c.parent) : null }
  const nc = node ? ws.comments.size && ws.pageComments(node.id).filter(x => !x.resolved).length : 0
  return (
    <header className="topbar">
      <div className="crumbs">
        {!sideOpen && <button className="tool" title={t('side.open')} onClick={openSide}><PanelLeftOpen size={18} /></button>}
        <button onClick={onSearch}>{ws.name}</button>
        {crumbs.map(x => <span key={x.id}><span className="sep">›</span><button onClick={() => select(x.id)}><NodeIcon node={x} size={14} /> {x.title || t('common.untitled')}</button></span>)}
        {node && <span><span className="sep">›</span><span className="currentCrumb"><NodeIcon node={node} size={14} /> {node.title || t('common.untitled')}</span></span>}
      </div>
      <div className="topActions">
        {(ws.saveError || ws.status.error) && <button className="tool sync-warning" title={ws.saveError || ws.status.error} aria-label={t('secure.error')} onClick={onInvite}><AlertCircle size={16} /></button>}
        <div className="presence">{online.map(u => <Avatar key={u.id} user={u} />)}</div>
        {node && <button className="tool" title={t('disc.title')} onClick={onDiscuss}><Bookmark size={16} />{nc > 0 && <span className="badge">{nc}</span>}</button>}
        <button className="share" onClick={onInvite} title={requestCount ? t('secure.requests') : undefined}>
          <Share2 size={14} />{t('secure.team')}{requestCount > 0 && <span>({requestCount})</span>}
        </button>
        {node && <button className="tool" title={node.favorite ? t('menu.unfavorite') : t('menu.favorite')} onClick={() => ws.setNode(node.id, 'favorite', !node.favorite)}><Star size={18} className={node.favorite ? 'gold' : ''} /></button>}
        {node && <button className="tool" title={t('tree.options')} onClick={onMenu}><MoreHorizontal size={20} /></button>}
      </div>
    </header>
  )
}
