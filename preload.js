const { contextBridge, ipcRenderer } = require('electron')

const invoke = (channel, ...args) => ipcRenderer.invoke('nbb:' + channel, ...args)
function subscribe (name, callback) {
  const channel = 'nbb:' + name
  const handler = (_event, data) => callback(data)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}
contextBridge.exposeInMainWorld('nbb', {
  catalog: () => invoke('catalog'),
  profile: (name, color) => invoke('profile', name, color),
  config: () => invoke('config'),
  writeConfig: text => invoke('writeConfig', text),
  revealConfig: () => invoke('revealConfig'),
  revealProjects: () => invoke('revealProjects'),
  revealProject: id => invoke('revealProject', id),
  create: name => invoke('create', name),
  join: code => invoke('join', code),
  hide: id => invoke('hide', id),
  open: id => invoke('open', id),
  close: id => invoke('close', id),
  update: (id, update) => invoke('update', id, update),
  presence: (id, page) => invoke('presence', id, page),
  invite: id => invoke('invite', id),
  revoke: (id, token) => invoke('revoke', id, token),
  decideAdmission: (id, token, device, approved) => invoke('decideAdmission', id, token, device, approved),
  removeMember: (id, member) => invoke('removeMember', id, member),
  finishClose: (id, proceed) => invoke('finishClose', id, proceed),
  addFile: (id, name, mime, data) => invoke('addFile', id, name, mime, data),
  exportPage: (id, title, extension, content) => invoke('exportPage', id, title, extension, content),
  previewAttachment: (id, item) => invoke('previewAttachment', id, item),
  attach: (id, page) => invoke('attach', id, page),
  exportAttachment: (id, attachment) => invoke('exportAttachment', id, attachment),
  backup: (id, password) => invoke('backup', id, password),
  restore: (id, password) => invoke('restore', id, password),
  relocate: id => invoke('relocate', id),
  migrate: () => invoke('migrate'),
  recover: id => invoke('recover', id),
  copy: text => invoke('copy', text),
  onWorkspace: callback => subscribe('workspace', callback),
  onClosing: callback => subscribe('closing', callback)
})
