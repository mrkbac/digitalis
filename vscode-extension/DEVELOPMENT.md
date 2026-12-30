# Working on the VS Code extension

`README.md` is the page in the extension stores, so notes for developers are here.

## How it works

- `server.js` serves the app and the open recordings on `127.0.0.1`, each recording at an address that
  can't be guessed.
- `app.js` builds the app's address for a source (recordings, a robot, the sample) and shows it in a tab.
  `tab.js` is the page around the app.
  VS Code forwards the server's port when the window is remote. Connections to a robot then go through a
  port of the remote machine, so any `ws://` address that works there works in the app.
  This tunnel only carries TCP. If the bridge offers WebTransport, the app also tries the robot's own
  address (`directHostOf` in `robots.js`) and moves there when it is reachable. Otherwise it stays on the
  tunnel. The remote process keeps the address of the connection that started it.
- `extension.js` has the commands and tabs, `robotList.js` the saved robots below the file list.
- `messages.ts` reads messages for the app in a remote window, instead of sending parts of the file. If
  that fails, the app reads the file itself.
- `keys.js` runs in the app's page and hands the shortcuts that the app doesn't use to VS Code.
- `links.js` runs there too and lets VS Code open links to web pages, which a frame can't. Links
  inside extension panels still do nothing.
- `loginHost.js` runs in the app's page too and lets the app log in through `login.js`: the login page opens
  in the browser and leads back to `vscode://mrkbac.digitalis/login`, which the organization server must
  allow (`EDITOR_REDIRECT_URIS`). All tabs share the tokens, which VS Code keeps in its secret storage. The
  app itself talks to the server, because a remote machine may have no internet.
- Layouts belong to the server's port. The first window always gets the same one.

## Build and install

```sh
pnpm web:build:prod
pnpm vscode:package
code --install-extension vscode-extension/digitalis.vsix
```

## Release

Raise `version` in `package.json`, merge, then run the workflow "Release VS Code extension". It publishes
to Open VSX and to the VS Code Marketplace without stored tokens: the trusted publisher on both names
`release-vscode.yml`, so register it again before renaming that file.
