# Installation

The beta targets Windows x64. Download the installer, portable executable or the complete unpacked folder from a trusted build or from the Windows workflow artifact.

| Package | How to run |
| --- | --- |
| `NotionButBetter-Setup-2.0.0-beta.2.exe` | Run the NSIS installer. Launch NotionButBetter from the Start menu |
| `NotionButBetter-Portable-2.0.0-beta.2.exe` | Run the executable directly |
| `win-unpacked/NotionButBetter.exe` | Extract the entire folder before launching it |

Windows packages include Electron and all runtime dependencies. Node.js, npm and Git are only needed by developers. Check the artifact SHA-256 against the supplied `SHA256SUMS.txt`. For example, use `Get-FileHash -Algorithm SHA256 .\NotionButBetter-Setup-2.0.0-beta.2.exe` in PowerShell. The builds are unsigned, so Windows may show a SmartScreen warning. Obtain the hash separately from the builder when you distribute the files outside the artifact channel.

The installed, portable and unpacked builds use the same data profile for the same Windows account by default. The default secured files are under `%APPDATA%\notionbutbetter\secure-v2`. The installer is configured to preserve user data. To run several separate devices on one machine, add a different trusted profile switch to each shortcut, for example `NotionButBetter.exe --profile testing-bob`. Named profiles live under the normal app-data folder in `profiles/<name>`. The same profile has one active instance. All profiles depend on OS-protected credentials.

## Invite a teammate

1. Open or create a project as the owner. For an old project, use **Import legacy project** first.
2. Open **Team & sync** and select **Create invitation**. The invitation stays valid until used or revoked.
3. Copy and send the invitation to the intended teammate over a private channel. Use one invitation per device. Keep the project open on the owner device.
4. On the teammate's device, set a profile name, paste the complete `nbb4-` code at **Join a friend's project**, and select **Join**.
5. In **Team & sync**, compare the requested device ID with the ID the teammate can copy from the same panel. Choose **Approve** or **Decline**. Check that approved devices appear in **Authorized devices**, where you can remove access later.
6. Use **Last remote persistence confirmation** and **Pending revisions** to monitor document sync. Check attachment downloads independently.

All devices in a project must use the same protocol version. Update the whole team to protocol 4 before resuming sync and generate fresh codes for outstanding invitations.

Add a third device by repeating these steps with a new invitation. If a code reaches the wrong person, revoke the invitation or decline the request and issue another. After reopening a project or losing authorization, members need to reach the owner to sync again. The app keeps already downloaded work available offline.

## Development builds

Use Node.js 24 and run `npm ci`, `npm test`, `npm run dist`, `npm run test:packaged` and `npm run checksums` on Windows. The `--install` smoke option installs and removes a test build and is intended for an isolated Windows runner. The workflow publishes temporary build artifacts without creating a GitHub release.
