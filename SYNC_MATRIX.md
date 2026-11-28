# Synchronization matrix

| Data | Baseline | Protocol 4 |
| --- | --- | --- |
| Folders, pages, boards and types | Yjs | Synchronized |
| Titles, icons and project name | Yjs fields | Synchronized. Concurrent scalar changes resolve to one CRDT value |
| Page hierarchy and position | Independent parent and order fields | Synchronized atomic placement. A deterministic projection cuts one edge per cycle |
| Block identity, ordering, type and checkbox | Array deletes and inserts on reorder | Synchronized stable block. Order is separate from identity and content |
| Block text | Y.Text | Synchronized concurrent text edits, including columns |
| Databases and records | Introduced upstream in v1.8 | Synchronized record properties, field definitions and views |
| Page metadata, comments and history | Introduced upstream in v1.8 | Synchronized covers, descriptions, favorites, lock, templates, quick links, comments and bounded page history |
| Page, folder and board soft deletion | Yjs flag, no restore screen | Synchronized delete and restore |
| Tasks and task soft deletion | Yjs fields | Synchronized status, priority, assignee, due date, ordering, delete and restore |
| Task description | Y.Text | Synchronized concurrent text edits |
| Deleted blocks | Removed from array | Synchronized tombstone. No user-facing block restore |
| Attachment name, page, size and digest | Not implemented | Synchronized Yjs metadata |
| Attachment binary | Not implemented | Partially synchronized until a verified copy is received. Independent of text confirmation |
| Profile display names and colors | Yjs members plus local profile | Local profile. Display metadata copied into Yjs, with device-bound presence and an independent signed roster |
| Current page and online status | Yjs Awareness | Ephemeral and partially synchronized among connected authorized peers. Local page selection is also stored separately |
| Authorized devices and owner | Permanent topic key | Owner-signed membership roster synchronized among authorized peers. Local device identity |
| Pending tokens and admission records | Not implemented | Owner-local ledger. Signed ticket delivered out of band, transiently held by invitee until redemption |
| Last save and acknowledgement | Local save and peer count | Exclusively local. Peer reports of committed revisions are received through the protocol |
| Sync logs and transfer progress | No durable acknowledgement | Exclusively local |
| Project catalog, storage path and device secret | Local | Exclusively local |
| Preferences, language, CSS and theme | Local | Exclusively local |
| Tree expansion, last page, task filters and board view | Local | Exclusively local |
| Backup passphrases and exported files | Local | Exclusively local. Exported backups contain content and attachments but no membership secrets |
| Automatic merging from cloud folder watchers | Plaintext file watcher | Retired. Use P2P or explicit, identity-checked protected backup merge |
| Reader permissions and remote data erasure | Not implemented | Not implemented |
