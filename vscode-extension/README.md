# Digitalis for VS Code

Opens `.mcap` and `.bag` recordings in a VS Code editor tab with the whole Digitalis app.

- **Large files:** the app reads only the parts it needs, never the whole file into memory.
- **Remote folders:** with Remote - SSH, a container or WSL, the recording is read on that machine.
  Install the extension there too (VS Code offers it as "Install in SSH: …").
- **Over a network:** for `.mcap` files in a remote window, that machine unpacks the recording and sends
  only the topics that the open panels show.
- **Offline:** the extension contains the app. Only map backgrounds need the internet.
- **Private:** recordings are served to this computer only and are never uploaded.

**Open in Browser with Digitalis** (tab bar and file menu) opens the same recording in your browser.
It works while the VS Code window stays open.

## How it works

`server.js` serves the app and the open recordings on `127.0.0.1`, each recording at an address that
can't be guessed. In a remote window the app asks it for messages (`messages.ts`) instead of parts of
the file; if that fails, the app reads the file itself. `extension.js` shows the app in a custom editor. VS Code forwards the server's port
when the window is remote.

## Limits

- Signing in doesn't work, so layouts stay on this computer.
- Layouts belong to the server's port. The first window always gets the same one; a second window
  open at the same time has its own layouts.
- Playing camera images and point clouds over SSH needs a connection as fast as their data. `.bag`
  files are always sent with all their topics.
- While the app has the keyboard, it gets the shortcuts, not VS Code.

## Build and install

```sh
pnpm web:build:prod
pnpm vscode:package
code --install-extension vscode-extension/digitalis.vsix
```

## Release

Raise `version` in `package.json`, merge, then run the workflow "Release VS Code extension". It publishes
to Open VSX if the secret `OVSX_PAT` is set, and to the VS Code Marketplace if you tick its box. The
Marketplace needs a Trusted Publishing policy for `release-vscode.yml`.
