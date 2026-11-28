# NotionButBetter

**Alternativa P2P, de código aberto e totalmente gratuita ao Notion e a ferramentas semelhantes.** O NotionButBetter é um aplicativo desktop para Windows x64. [Baixe o instalador ou o executável portátil no GitHub](https://github.com/Cecato/NotionButBetter/releases/tag/v2.0.0-beta.2). Os dois incluem as dependências necessárias para executar o aplicativo.

Depois de instalar, abra um projeto e use **Equipe e sincronização** para gerar um convite por dispositivo. O dono aprova ou recusa as solicitações de entrada nessa tela. Todos devem usar a mesma versão do protocolo. As [instruções de instalação](INSTALLATION.md) incluem os passos de convite.

NotionButBetter is a local-first collaborative desktop workspace built with Electron, React, Yjs and Hyperswarm. It includes nested pages and folders, a plain-text block editor, templates, task boards, live presence, attachments, local customization, databases, rich block types, page history, comments and Markdown, HTML, JSON or Notion ZIP exchange.

The secure Windows beta uses persistent device identities, owner-approved invitations, encrypted project files and password-protected backups. A team can work offline and resume collaboration after refreshing authorization with the owner.

- [Install on Windows and invite a teammate](INSTALLATION.md)
- [Migrate, back up and recover projects](BACKUP_AND_RECOVERY.md)
- [Review what syncs](SYNC_MATRIX.md)
- [Architecture](ARCHITECTURE.md) and [protocol](P2P_PROTOCOL.md)
- [Security](SECURITY.md) and [baseline audit](SECURITY_AUDIT.md)
- [Development status](DEVELOPMENT_STATUS.md) and [test report](TEST_REPORT.md)

## Develop

Use Node.js 24. Run `npm ci`, then `npm start` to build the UI and launch Electron. Use `npm test` to run the automated suite. On Windows, `npm run dist` builds the installer, portable binary and unpacked application. `npm run checksums` generates the artifact manifest. `npm run test:packaged` tests the unpacked and portable targets.

The Windows beta is unsigned and has no production qualification. See the development status for tested scenarios and limits.

## License

MIT
