# NotionButBetter

A local-first, peer-to-peer collaborative workspace for Windows. Write in blocks, organize pages and track tasks with your team, with no server and no account.

![NotionButBetter editor showing a project handbook page](docs/visual/editor-light-after.png)

## Download

Get the latest build from the [Releases page](https://github.com/Kevinh0o/notionbutbetter/releases/latest). Both packages are Windows x64 and bundle everything they need.

| Package | Use it when |
| --- | --- |
| `NotionButBetter-Setup-<version>.exe` | You want a regular installer and a Start menu entry |
| `NotionButBetter-Portable-<version>.exe` | You want to run it directly without installing |

The builds are unsigned, so Windows SmartScreen may show a warning. See [INSTALLATION.md](INSTALLATION.md) for profiles, checksums and teammate invitations.

## Features

- Nested pages and folders, with a block editor, templates and rich block types
- Task boards, databases, comments and page history
- Live presence and attachments shared between teammates
- Import and export through Markdown, HTML, JSON or a Notion ZIP
- Offline work that resumes syncing when authorized peers reconnect
- Local customization and a translated interface

## How collaboration works

NotionButBetter is built with Electron, React, Yjs and Hyperswarm. Devices connect directly to each other, so there is no central server to run or trust.

- Each device has a persistent identity.
- The project owner issues expiring, single-device invitations.
- Project files are encrypted on disk, and backups are password protected.
- All devices in a project must use the same protocol version.

To invite a teammate, open a project, choose **Team & sync**, create an invitation and send the code over a private channel. The teammate pastes it at **Join a friend's project**.

## Documentation

- [Install on Windows and invite a teammate](INSTALLATION.md)
- [Migrate, back up and recover projects](BACKUP_AND_RECOVERY.md)
- [What syncs](SYNC_MATRIX.md)
- [Architecture](ARCHITECTURE.md) and [protocol](P2P_PROTOCOL.md)
- [Security](SECURITY.md) and [baseline audit](SECURITY_AUDIT.md)
- [Development status](DEVELOPMENT_STATUS.md) and [test report](TEST_REPORT.md)

## Develop

Requires Node.js 24.

```sh
npm ci
npm start       # builds the UI and launches Electron
npm test        # runs the automated suite
npm run dist    # builds the installer, portable binary and unpacked app (Windows)
```

`npm run checksums` generates the artifact manifest, and `npm run test:packaged` tests the unpacked and portable builds. Use a different `--profile` for each test device. See [CLAUDE.md](CLAUDE.md) for contributor conventions.

## Status

This is a beta. It is unsigned and has no production qualification. See the development status for the tested scenarios and known limits.

## License

MIT
