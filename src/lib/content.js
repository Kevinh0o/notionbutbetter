// Content helpers on top of Workspace: search, database field values, Markdown/HTML/JSON export, Markdown + Notion ZIP import.
import { unzipSync, strFromU8 } from 'fflate'
import { t } from './i18n'

// ---------- covers: built-in gradients (no external images) ----------
export const COVERS = {
  dawn: 'linear-gradient(135deg, #f6d6a8 0%, #e8a7a0 55%, #8f9ccf 100%)',
  forest: 'linear-gradient(135deg, #b8d8be 0%, #5f9b82 55%, #2f5d62 100%)',
  dusk: 'linear-gradient(135deg, #c8b6e2 0%, #7a77b9 55%, #3b3f78 100%)',
  night: 'linear-gradient(135deg, #36415f 0%, #1f2a44 55%, #0e1426 100%)',
  sand: 'linear-gradient(135deg, #f1e3c4 0%, #d9b98b 55%, #a9825a 100%)',
  sea: 'linear-gradient(135deg, #bfe3ea 0%, #6fb3c8 55%, #366d91 100%)'
}
export function coverStyle (ws, cover) {
  if (!cover) return null
  if (COVERS[cover]) return { backgroundImage: COVERS[cover] }
  if (cover.startsWith('file:')) { const u = ws.fileUrl(cover.slice(5)); return u ? { backgroundImage: `url(${u})` } : null }
  return null
}

// ---------- database field values ----------
export const FIELD_TYPES = ['text', 'number', 'select', 'multi', 'status', 'date', 'checkbox', 'url', 'email', 'person', 'file', 'formula', 'rollup', 'relation', 'created', 'updated', 'id']
const isoDay = ms => (ms ? new Date(ms).toISOString().slice(0, 10) : '')

export function fieldValue (ws, rec, f) {
  if (f.type === 'id') return rec.id
  if (f.type === 'created') return isoDay(rec.created)
  if (f.type === 'updated') return isoDay(rec.updated)
  if (f.type === 'formula') {
    const l = ws.getValue(rec.id, f.left); const r = ws.getValue(rec.id, f.right)
    if (l === '' || r === '') return ''
    const a = Number(l); const b = Number(r)
    const res = f.operator === '+' ? a + b : f.operator === '-' ? a - b : f.operator === '*' ? a * b : a / b
    return Number.isFinite(res) ? String(res) : t('db.undefined')
  }
  if (f.type === 'rollup') {
    const related = ws.records(f.source).filter(r => ws.getValue(r.id, f.relation) === rec.id)
    if (f.operator === 'count') return String(related.length)
    return String(related.reduce((n, r) => n + Number(ws.getValue(r.id, f.amount) || 0), 0))
  }
  return ws.getValue(rec.id, f.id)
}

// ---------- search ----------
export function searchPages (ws, query) {
  const q = query.trim().toLowerCase()
  const nodes = ws.allNodes().filter(n => !n.trashed && ws.isVisible(n.id))
  if (!q) return nodes.sort((a, b) => b.updated - a.updated).slice(0, 30).map(n => ({ node: n, snippet: '' }))
  const out = []
  for (const n of nodes) {
    if ((n.title || '').toLowerCase().includes(q)) { out.push({ node: n, snippet: '', score: 0 }); continue }
    if (ws.doc.share.has('b:' + n.id)) {
      for (const { block: m } of ws.blockItems(n.id)) {
        const s = m.get('text').toString()
        const i = s.toLowerCase().indexOf(q)
        if (i >= 0) { out.push({ node: n, snippet: s.slice(Math.max(0, i - 20), i + 60), score: 1 }); break }
      }
    }
  }
  return out.sort((a, b) => a.score - b.score).slice(0, 50)
}

// ---------- export ----------
export function pageToMarkdown (ws, id) {
  const n = ws.nodeData(id)
  const lines = ['# ' + (n.title || t('common.untitled')), '']
  if (n.description) lines.push(n.description, '')
  for (const b of ws.pageBlocks(id)) {
    const x = b.text
    switch (b.type) {
      case 'h1': lines.push('# ' + x); break
      case 'h2': lines.push('## ' + x); break
      case 'h3': lines.push('### ' + x); break
      case 'bullet': lines.push('- ' + x); break
      case 'todo': lines.push('- [' + (b.checked ? 'x' : ' ') + '] ' + x); break
      case 'quote': lines.push('> ' + x); break
      case 'callout': lines.push('> [!TIP]', x.split('\n').map(line => '> ' + line).join('\n')); break
      case 'code': lines.push('```', x, '```'); break
      case 'divider': lines.push('---'); break
      case 'equation': lines.push('$$', x, '$$'); break
      case 'columns': lines.push(x, '', b.text2); break
      case 'pagelink': { const p = ws.nodeData(b.ref); lines.push('[' + (p ? p.title : b.ref) + '](nbb:' + b.ref + ')'); break }
      case 'toc': lines.push('[TOC]'); break
      default: lines.push(x)
    }
    if (!['bullet', 'todo'].includes(b.type)) lines.push('')
  }
  return lines.join('\n')
}
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
// Lucide Lightbulb, embedded so standalone HTML exports inherit the viewer's text color.
const CALLOUT_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>'
export function pageToHtml (ws, id) {
  const n = ws.nodeData(id); const out = [`<h1>${esc(n.title)}</h1>`]
  for (const b of ws.pageBlocks(id)) {
    const x = esc(b.text)
    out.push({ h1: `<h2>${x}</h2>`, h2: `<h3>${x}</h3>`, h3: `<h4>${x}</h4>`, bullet: `<ul><li>${x}</li></ul>`, todo: `<p>${b.checked ? '☑' : '☐'} ${x}</p>`, quote: `<blockquote>${x}</blockquote>`, callout: `<blockquote>${CALLOUT_ICON} ${x}</blockquote>`, code: `<pre>${x}</pre>`, divider: '<hr>', equation: `<pre>${x}</pre>` }[b.type] || `<p>${x}</p>`)
  }
  return `<!doctype html><meta charset="utf-8"><title>${esc(n.title)}</title>${out.join('\n')}`
}
export function pageToJson (ws, id) {
  const n = ws.nodeData(id)
  return JSON.stringify({ title: n.title, icon: n.icon, description: n.description, blocks: ws.pageBlocks(id) }, null, 2)
}

// ---------- import ----------
export function markdownToBlocks (md) {
  const blocks = []; const lines = md.replace(/\r/g, '').split('\n')
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (/^```/.test(l)) { const buf = []; i++; while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]); blocks.push({ type: 'code', text: buf.join('\n') }); continue }
    if (/^\$\$\s*$/.test(l)) { const buf = []; i++; while (i < lines.length && !/^\$\$\s*$/.test(lines[i])) buf.push(lines[i++]); blocks.push({ type: 'equation', text: buf.join('\n') }); continue }
    let m
    if (!l.trim()) continue
    if ((m = /^(#{1,3}) (.*)$/.exec(l))) blocks.push({ type: 'h' + m[1].length, text: m[2] })
    else if ((m = /^\s*[-*] \[( |x|X)\] (.*)$/.exec(l))) blocks.push({ type: 'todo', text: m[2], checked: m[1] !== ' ' })
    else if ((m = /^\s*[-*+] (.*)$/.exec(l))) blocks.push({ type: 'bullet', text: m[1] })
    else if (/^> ?\[!TIP\]\s*$/i.test(l)) {
      const body = []
      while (lines[i + 1]?.startsWith('>')) body.push(lines[++i].replace(/^> ?/, ''))
      blocks.push({ type: 'callout', text: body.join('\n') })
    } else if ((m = /^> 💡 ?(.*)$/.exec(l))) blocks.push({ type: 'callout', text: m[1] })
    else if ((m = /^> ?(.*)$/.exec(l))) blocks.push({ type: 'quote', text: m[1] })
    else if (/^(-{3,}|\*{3,})\s*$/.test(l)) blocks.push({ type: 'divider', text: '' })
    else if (/^\[TOC\]\s*$/i.test(l)) blocks.push({ type: 'toc', text: '' })
    else blocks.push({ type: 'text', text: l })
  }
  return blocks.length ? blocks : [{ type: 'text', text: '' }]
}

function fillPage (ws, id, blocks) {
  const arr = ws.blocks(id); ws.doc.transact(() => arr.delete(0, arr.length))
  blocks.forEach((b, i) => ws.addBlockData(id, i, b))
}

// Imports one Markdown/JSON file into a NEW page under `parent`.
export async function importTextFile (ws, file, parent) {
  const text = await file.text()
  let title = file.name.replace(/\.(md|markdown|json)$/i, ''); let blocks; let icon
  if (/\.json$/i.test(file.name)) {
    const j = JSON.parse(text); title = j.title || title; icon = j.icon; blocks = Array.isArray(j.blocks) ? j.blocks : markdownToBlocks('')
  } else {
    const lines = text.replace(/\r/g, '').split('\n')
    if (lines[0] && lines[0].startsWith('# ')) title = lines.shift().slice(2)
    blocks = markdownToBlocks(lines.join('\n'))
  }
  const id = ws.addNode({ type: 'page', parent, title, icon })
  fillPage(ws, id, blocks)
  return 1
}

const MAX_ZIP = 48 * 1024 * 1024
// Imports a Notion "Markdown & CSV" export: page hierarchy from paths, internal links become link blocks, images become image blocks.
export async function importNotionZip (ws, file, parent) {
  let total = 0
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter (e) {
      if (e.name.startsWith('__MACOSX/') || e.name.endsWith('/')) return false
      total += e.originalSize
      if (total > MAX_ZIP) throw new Error(t('imp.tooBig'))
      return true
    }
  })
  const paths = Object.keys(entries).filter(p => !p.startsWith('/') && !p.split('/').some(k => k === '..' || k === '.'))
  const docs = paths.filter(p => /\.md$/i.test(p)).sort((a, b) => a.split('/').length - b.split('/').length)
  if (!docs.length) throw new Error(t('imp.noMarkdown'))
  const ids = new Map()
  for (const p of docs) ids.set(p, ws.addNode({ type: 'page', parent, title: '…' }))
  const MIMES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf' }
  const fileIds = new Map()
  const resolve = (from, target) => {
    try { return decodeURIComponent(new URL(target, 'https://x.invalid/' + from.split('/').map(encodeURIComponent).join('/')).pathname.slice(1)) } catch { return null }
  }
  for (const p of docs) {
    const raw = strFromU8(entries[p]).replace(/\r/g, '').split('\n')
    const parts = p.split('/')
    const title = raw[0] && raw[0].startsWith('# ') ? raw.shift().slice(2) : parts[parts.length - 1].replace(/(?: [0-9a-f]{32})?\.md$/i, '')
    const blocks = []
    for (const b of markdownToBlocks(raw.join('\n'))) {
      const link = /^!?\[[^\]]*\]\(([^)]+)\)\s*$/.exec(b.text)
      if (b.type === 'text' && link && !/^(?:[a-z]+:|#)/i.test(link[1])) {
        const target = resolve(p, link[1])
        if (target && ids.has(target)) { blocks.push({ type: 'pagelink', ref: ids.get(target) }); continue }
        if (target && entries[target]) {
          if (!fileIds.has(target)) {
            const name = target.split('/').pop(); const ext = name.split('.').pop().toLowerCase()
            fileIds.set(target, await ws.addFile(name, MIMES[ext] || 'application/octet-stream', entries[target]))
          }
          blocks.push({ type: 'file', ref: fileIds.get(target) }); continue
        }
      }
      blocks.push(b)
    }
    let par = parent
    for (let n = parts.length - 1; n > 0; n--) { const anc = ids.get(parts.slice(0, n).join('/') + '.md'); if (anc) { par = anc; break } }
    const id = ids.get(p)
    ws.setNode(id, 'title', title); ws.setNode(id, 'parent', par)
    fillPage(ws, id, blocks.length ? blocks : [{ type: 'text', text: '' }])
  }
  return docs.length
}
