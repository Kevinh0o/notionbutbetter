import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { DEFAULT_ICONS, SEED_ICONS, customEmojiIcon } from '../lib/node-icons'
import NodeIcon, { EXTRA_NODE_ICONS } from './NodeIcon'
import { t } from '../lib/i18n'

export const EMOJIS = '📁 📂 📄 📝 📜 📚 📌 🎮 🕹️ 👾 🎯 🏆 ⚔️ 🛡️ 🏹 🧙 🐉 👹 💀 🚀 🌍 🗺️ 🏰 🌲 🎨 🖌️ 🖼️ 🎬 🎞️ 🎭 🔊 🎵 🎧 🎹 💻 ⚙️ 🧩 🔧 🛠️ 🐛 🔬 🧪 💡 ⭐ 🔥 ❤️ ✅ ❌ ⚠️ 📅 ⏱️ 💰 📈 📊 🧠 💬 🔒 🔗 📦 🧱 🧮 🎲'.split(' ')

// Floating menu. items: { label, run, danger } | '-'. `extra` = React content above the items.
export function Menu ({ x, y, items, extra, onClose }) {
  const ref = useRef()
  const previousFocus = useRef(document.activeElement)
  const [pos, setPos] = useState({ left: x, top: y })
  useLayoutEffect(() => {
    const r = ref.current.getBoundingClientRect()
    setPos({ left: Math.max(4, Math.min(x, innerWidth - r.width - 4)), top: Math.max(4, Math.min(y, innerHeight - r.height - 4)) })
    if (!extra) ref.current.querySelector('button')?.focus()
  }, [x, y, extra])
  useEffect(() => {
    const down = e => { if (ref.current && !ref.current.contains(e.target)) onClose() }
    const key = e => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); previousFocus.current?.focus() }
      if (!extra && ['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
        e.preventDefault()
        const rows = [...ref.current.querySelectorAll('button')]
        const at = rows.indexOf(document.activeElement)
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length
        rows[next]?.focus()
      }
    }
    document.addEventListener('mousedown', down, true); document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('mousedown', down, true); document.removeEventListener('keydown', key, true) }
  }, [])
  return (
    <div className="menu" role={extra ? undefined : 'menu'} ref={ref} style={pos}>
      {extra}
      {items.map((it, i) => it === '-'
        ? <hr role="separator" key={i} />
        : <button key={i} role={extra ? undefined : 'menuitem'} className={it.danger ? 'danger' : ''} onClick={() => { onClose(); previousFocus.current?.focus(); it.run() }}>{it.label}</button>)}
    </div>
  )
}

const PICKER_ICONS = [
  ...Object.entries(DEFAULT_ICONS).map(([type, icon]) => ['node.def' + type[0].toUpperCase() + type.slice(1), icon]),
  ...Object.entries(SEED_ICONS).map(([key, [, name]]) => ['seed.' + key, 'lucide:' + name]),
  ...EXTRA_NODE_ICONS.map(name => ['icon.' + name, 'lucide:' + name])
]

export function IconPickerContent ({ onPick }) {
  const [custom, setCustom] = useState('')
  return (
    <div>
      <div className="emojis">{PICKER_ICONS.map(([label, icon], index) => <button type="button" key={icon} autoFocus={index === 0} title={t(label)} aria-label={t(label)} onClick={() => onPick(icon)}><NodeIcon node={{ icon }} size={20} /></button>)}</div>
      <details className="iconPickerExtras">
        <summary>{t('emoji.more')}</summary>
        <input className="field" aria-label={t('emoji.paste')} placeholder={t('emoji.paste')} style={{ margin: 4, width: 'calc(100% - 8px)' }} value={custom}
          onChange={e => setCustom(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && custom.trim()) onPick(customEmojiIcon(custom.trim().slice(0, 4))) }} />
        <div className="emojis">{EMOJIS.map(e => <button type="button" key={e} onClick={() => onPick(customEmojiIcon(e))}>{e}</button>)}</div>
      </details>
    </div>
  )
}

export function Modal ({ active, trigger, onClose, children }) {
  const panel = useRef()
  useEffect(() => {
    if (!active) return
    const current = document.activeElement
    const heading = panel.current.querySelector('h2, h3')
    if (heading?.textContent) panel.current.setAttribute('aria-label', heading.textContent)
    if (!panel.current.contains(current)) panel.current.focus()
    const esc = e => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return }
      if (e.key !== 'Tab' || document.querySelector('.menu')) return
      const fields = [...panel.current.querySelectorAll('button, input, select, textarea, summary, [tabindex="0"]')]
        .filter(el => !el.disabled && el.getClientRects().length)
      const first = fields[0]; const last = fields.at(-1)
      if (!first) { e.preventDefault(); return }
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { e.preventDefault(); last.focus() }
      if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('keydown', esc); if (!panel.current && trigger?.isConnected) trigger.focus() }
  }, [active, trigger])
  return (
    <div className="overlay" inert={!active} onMouseDown={e => { if (active && e.target === e.currentTarget) onClose() }}>
      <div className="modal" ref={panel} tabIndex={-1} role="dialog" aria-modal={active} aria-label={t('tree.options')}>{children(onClose)}</div>
    </div>
  )
}

export function Avatar ({ user, size, outline }) {
  const st = { background: user.color || 'var(--tag4)' }
  if (size) { st.width = size; st.height = size }
  if (outline) st.outline = '2px solid var(--bg)'
  return <span className="av" title={user.name} style={st}>{(user.name || '?').trim().charAt(0).toUpperCase()}</span>
}
