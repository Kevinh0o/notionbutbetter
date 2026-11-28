import { matchesTranslation } from './i18n'

// Values stored in the existing shared icon string.
export const DEFAULT_ICONS = {
  folder: 'lucide:folder', page: 'lucide:file-text', board: 'lucide:kanban', database: 'lucide:database'
}

export const SEED_ICONS = {
  welcome: ['👋', 'book-open', 'page'], docs: ['📚', 'library', 'folder'], projects: ['🚀', 'rocket', 'folder'],
  notes: ['📝', 'notebook-pen', 'page'], meetings: ['🗓️', 'calendar-days', 'page'], gameDesign: ['🎮', 'gamepad-2', 'folder'],
  art: ['🎨', 'palette', 'folder'], code: ['💻', 'laptop', 'folder'], audio: ['🔊', 'volume-2', 'folder'],
  gdd: ['📜', 'scroll-text', 'page'], mechanics: ['⚙️', 'settings-2', 'page'], references: ['🖼️', 'image', 'page'],
  architecture: ['🧩', 'puzzle', 'page']
}

const OLD_DEFAULTS = { folder: '📁', page: '📄', board: '✅', database: '🗃️' }
const emojiKey = value => value.replace(/[\uFE0E\uFE0F]/g, '')
const LEGACY_SEED_ICONS = new Map(Object.entries(SEED_ICONS).map(([key, [icon, name, type]]) => [emojiKey(icon), { key, name, type }]))
const LEGACY_ICONS = new Set([...Object.values(OLD_DEFAULTS).map(emojiKey), ...LEGACY_SEED_ICONS.keys()])

export function displayNodeIcon ({ type, icon, title }) {
  const defaultIcon = DEFAULT_ICONS[type] || DEFAULT_ICONS.page
  if (typeof icon !== 'string' || !icon) return defaultIcon
  if (icon.startsWith('lucide:') || icon.startsWith('emoji:')) return icon
  const key = emojiKey(icon)
  if (OLD_DEFAULTS[type] && key === emojiKey(OLD_DEFAULTS[type])) return defaultIcon
  const seed = LEGACY_SEED_ICONS.get(key)
  if (seed && seed.type === type && matchesTranslation('seed.' + seed.key, title)) return 'lucide:' + seed.name
  return icon
}

export const customEmojiIcon = value => LEGACY_ICONS.has(emojiKey(value)) ? 'emoji:' + value : value
