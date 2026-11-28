import React from 'react'
import {
  Bookmark, BookOpen, Boxes, Bug, CalendarDays, Camera, ClipboardList, Compass, Database,
  FileText, Flag, FlaskConical, Folder, Gamepad2, GitBranch, Headphones, Image, Kanban,
  Laptop, Library, Lightbulb, ListChecks, LockKeyhole, Map as MapIcon, Mic, NotebookPen,
  Palette, Pin, Puzzle, Rocket, ScrollText, Settings2, Shield, Sparkles, Star, Target,
  Terminal, Timer, Trophy, Video, Volume2
} from 'lucide-react'
import { DEFAULT_ICONS, displayNodeIcon } from '../lib/node-icons'

const EXTRA_GLYPHS = {
  'clipboard-list': ClipboardList, 'list-checks': ListChecks, timer: Timer, flag: Flag,
  target: Target, pin: Pin, bookmark: Bookmark, star: Star, lightbulb: Lightbulb,
  sparkles: Sparkles, map: MapIcon, compass: Compass, boxes: Boxes, trophy: Trophy,
  terminal: Terminal, 'git-branch': GitBranch, bug: Bug, 'flask-conical': FlaskConical,
  shield: Shield, 'lock-keyhole': LockKeyhole, camera: Camera, video: Video,
  mic: Mic, headphones: Headphones
}

export const EXTRA_NODE_ICONS = Object.keys(EXTRA_GLYPHS)

const NODE_GLYPHS = new Map([
  ['folder', Folder], ['file-text', FileText], ['kanban', Kanban], ['database', Database],
  ['book-open', BookOpen], ['library', Library], ['rocket', Rocket], ['notebook-pen', NotebookPen],
  ['calendar-days', CalendarDays], ['gamepad-2', Gamepad2], ['palette', Palette], ['laptop', Laptop],
  ['volume-2', Volume2], ['scroll-text', ScrollText], ['settings-2', Settings2], ['image', Image],
  ['puzzle', Puzzle],
  ...Object.entries(EXTRA_GLYPHS)
])

export const defaultNodeGlyph = type => NODE_GLYPHS.get((DEFAULT_ICONS[type] || DEFAULT_ICONS.page).slice(7))

export default function NodeIcon ({ node, size = 16 }) {
  const value = displayNodeIcon(node)
  if (value.startsWith('lucide:')) {
    const Glyph = NODE_GLYPHS.get(value.slice(7)) || defaultNodeGlyph(node.type)
    return <Glyph className="nodeGlyph" size={size} aria-hidden="true" />
  }
  return <span className="nodeGlyph" aria-hidden="true">{value.startsWith('emoji:') ? value.slice(6) : value}</span>
}
