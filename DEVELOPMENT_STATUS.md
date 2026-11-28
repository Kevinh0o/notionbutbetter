# Development status

The Windows beta integrates the security branch with upstream v1.8.0. Protocol 4 adds owner-approved admission and monotonic authorization.

| Area | Status |
| --- | --- |
| Electron boundary and packaged UI | Implemented with restricted, validated IPC and local app resources |
| Device authentication, signed invites and owner revocation | Implemented. Leases cap stale authorization while peers are disconnected |
| Document convergence and remote persistence | Implemented. Document and attachment status are independent |
| Attachments | Implemented with 64 KiB transfer records, resumable download, integrity verification, storage and backup |
| Backup, recovery and migration | Implemented for version 1 project snapshots. Recovery copies create a new authority |
| Windows distribution | Installer, portable and unpacked targets. CI is configured for test, packaging and artifact upload |
| Headless Linux or Docker replica | Design only in [ARCHITECTURE.md](ARCHITECTURE.md) |
| Real cross-network qualification | Pending. Local multi-process DHT tests do not establish NAT, CGNAT or firewall compatibility |
| Signing and independent review | Pending. Unsigned builds and development-tool advisory noted in the security audit |

Known limits include an owner who must renew the roster, a single owner, eight active application connections per local session, a 16 MiB Yjs state cap, 16 MiB per attachment, a 64 MiB project blob budget and up to 256 attachment entries. The team catalog supports at most 64 devices, though workloads beyond three were not qualified. Backup copies do not retain membership and automatic multiwriter file-watch merging was retired. The block and task editor retain plain-text editing and CRDT conflict behavior. New controls are translated into English and Portuguese, with English wording in the other language dictionaries.

See [SYNC_MATRIX.md](SYNC_MATRIX.md), [TEST_REPORT.md](TEST_REPORT.md) and [SECURITY.md](SECURITY.md) before a team trial.
