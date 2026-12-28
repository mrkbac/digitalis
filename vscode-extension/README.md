# Digitalis for VS Code

Opens `.mcap` and `.bag` recordings in a VS Code editor tab with the whole Digitalis app.

- **Large files:** the app reads only the parts it needs, never the whole file into memory.
- **Remote folders:** with Remote - SSH, a container or WSL, the recording is read on that machine.
  Install the extension there too (VS Code offers it as "Install in SSH: …").
- **Offline:** the extension contains the app. Only map backgrounds need the internet.
- **Private:** recordings are served to this computer only and are never uploaded.

**Open in Browser with Digitalis** (tab bar and file menu) opens the same recording in your browser.
It works while the VS Code window stays open.

## How it works

`server.js` serves the app and the open recordings on `127.0.0.1`, each recording at an address that
can't be guessed. `extension.js` shows the app in a custom editor. VS Code forwards the server's port
when the window is remote.

## Limits

- Signing in doesn't work, so layouts stay on this computer.
- Layouts belong to the server's port. The first window always gets the same one; a second window
  open at the same time has its own layouts.
- A Plot loads its topics from the whole recording, which can be a lot of data over SSH.
- While the app has the keyboard, it gets the shortcuts, not VS Code.

## Build and install

```sh
pnpm web:build:prod
pnpm vscode:package
code --install-extension vscode-extension/digitalis.vsix
```
