# Test report

## Protocol 4

- The automated suite passed 20 tests on Windows. Three local Hyperswarm replicas used simulated wall-clock offsets of zero, three hours behind and four hours ahead. The test verified that guests receive no project content before approval and that approval persists across a guest restart. It also verified reconnection, synchronization and removal.
- Focused security tests covered declined and revoked invitations, replayed authorization, challenge matching and legacy membership migration.
- The UI build and an Electron smoke test with an isolated development profile passed. The smoke test created and revoked a protocol 4 invitation from the team panel.

## Main integration (beta.2)

- The merged build preserves the upstream v1.8 editor, databases, comments and history. The document and file regression tests cover database values, comments, ordered column blocks, restore as a new page, encrypted file blobs and v1.8 inline reads.
- `npm test` passed all 17 tests, including the three-process local DHT test using protocol 3.
- `npm run dist:dir` and the unpacked Windows smoke passed. The packaged app reopened the saved edit in a fresh process.
- The beta.1 installer and portable results below are historical. The beta.2 merge was validated with a rebuilt unpacked application.

Baseline secure branch (beta.1) validation on Windows 10 x64 with Node.js 24.14.1 and Electron 45.5.0.

| Command or test group | Result |
| --- | --- |
| Clean `npm ci` with the final lockfile | Passed |
| `npm test` | 15 passed, 0 failed in the final run |
| `npm run build:ui` | Passed |
| `npm audit --omit=dev` | Zero advisories reported. The full development audit reported six moderate findings in the packaging dependency tree |
| Windows unpacked smoke | Passed. Created a project and edited a block using the packaged interface. Reopened the saved edit in a fresh packaged process. Verified the sandboxed bridge, blocked navigation and blocked renderer fetch |
| Windows portable smoke | Passed. The portable executable reopened the project edited in the unpacked target using the same temporary profile |
| Windows NSIS smoke | Passed. Installed into a temporary directory, launched the installed app, reopened the edit, uninstalled, then reopened the same temporary profile from the unpacked app |
| Windows artifact integrity | Generated SHA-256 for 1,242 files and independently matched both executable hashes. Windows reported both executables as unsigned |

## Automated coverage

- Three Node processes running the production Hyperswarm adapter used real Noise streams through a local HyperDHT bootstrap network. Each replica confirmed durable sync. Concurrent offline edits to a block, block ordering and page placement converged after reconnection. Deletion, restoration, title, icon, task fields, and revocation propagation were exercised.
- Renderer-model tests verified stable block identity and deterministic projection of cyclic page moves.
- Security tests covered expired, revoked and reused invitations, forged and replayed peer proofs, unauthorized application data, invalid frame lengths, fragmented frames, and rejected malformed or structurally invalid Yjs updates.
- Storage tests covered authenticated project files, corruption protection, recovery copy, abrupt writer kill, legacy import without altering its source, identity mismatch, protected backups and relocation.
- Attachment tests covered content hashes, duplicate bytes, preview signatures, malformed offsets, a torn final write and resumable transfer over a new authenticated connection.

Initial bring-up found a mismatch between the Noise binding length in the first implementation and the real Hyperswarm stream. The corrected protocol was validated through the local three-process test. The torn attachment write test found that an append-only Windows handle could not truncate a partial record. The final implementation reopens with positional write access and the regression test passed. The application smoke also exposed a pre-existing settings lookup bug in automatic project reopen. The corrected packaged renderer reopened the saved project and edit.

Testing on a single host does not qualify NAT, CGNAT, distinct firewalls, adverse links or prolonged workloads. The Linux replica design was not executed. An upgrade over an existing release, independent security review, Authenticode signing and a run of the GitHub-hosted workflow remain unverified.
