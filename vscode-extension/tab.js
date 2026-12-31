// SPDX-License-Identifier: MPL-2.0

const { randomBytes } = require("node:crypto");

/** Text that is safe inside a `<script>` */
const toScript = (value) => JSON.stringify(value).replaceAll("<", "\\u003c");

/** The page of a tab: a frame with the app at `url`, and what the app and VS Code tell each other. */
function tabHtml(url, source) {
  const { origin } = new URL(url);
  const src = url.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  const nonce = randomBytes(16).toString("hex");
  return `<!doctype html>
<html>
  <head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; frame-src ${origin};" />
    <style>
      html, body, iframe { width: 100%; height: 100%; margin: 0; padding: 0; border: 0; display: block; overflow: hidden; }
      /* The app's "system" color scheme follows the frame's, which is VS Code's */
      iframe { color-scheme: dark; }
      /* The app's own background (theme.css), until the app draws */
      body { background: #1a1b1f; }
      body.vscode-light, body.vscode-high-contrast-light { background: #e4e7ed; }
      .vscode-light iframe, .vscode-high-contrast-light iframe { color-scheme: light; }
    </style>
  </head>
  <body>
    <iframe src="${src}" allow="autoplay; clipboard-read; clipboard-write; fullscreen"></iframe>
    <script nonce="${nonce}">
      // VS Code opens the tab with it again after a restart
      const vscode = acquireVsCodeApi();
      vscode.setState(${toScript(source)});
      const app = document.querySelector("iframe").contentWindow;
      window.addEventListener("message", ({ source, origin, data }) => {
        if (origin === window.origin) {
          // The extension's answer to a loginRequest. Frames inside the app can post here, too.
          app.postMessage({ loginAnswer: data }, ${toScript(origin)});
        } else if (source !== app || origin !== ${toScript(origin)}) {
          return;
        } else if (data?.unusedKey) {
          // VS Code takes the shortcuts it sees in this page, and the app sends those it doesn't use (keys.js)
          const { type, init } = data.unusedKey;
          window.dispatchEvent(new KeyboardEvent(type, init));
        } else if (data?.openLink) {
          vscode.postMessage({ openLink: data.openLink });
        } else if (data?.loginRequest) {
          vscode.postMessage(data.loginRequest);
        }
      });
    </script>
  </body>
</html>`;
}

module.exports = { tabHtml };
