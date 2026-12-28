// SPDX-License-Identifier: MPL-2.0

const { randomBytes } = require("node:crypto");
const path = require("node:path");
const vscode = require("vscode");

const { openMessages } = require("./dist/messages");
const { Server } = require("./server");

const PORT_KEY = "port";
/** Layouts and settings belong to the server's address, so the first window keeps its port. */
const FIRST_PORT = 47616;

async function loadLz4() {
  const decompress = require("./dist/lz4");
  await decompress.isLoaded;
  return decompress;
}

/** Starts the server with the first recording. */
function createServerStarter(context) {
  let started;
  const start = async () => {
    const server = new Server(path.join(context.extensionPath, "app"), async (file) =>
      openMessages(file, loadLz4),
    );
    context.subscriptions.push({
      dispose: () => {
        server.close();
      },
    });
    const saved = context.globalState.get(PORT_KEY);
    const port = await server.listen(saved ?? FIRST_PORT);
    if (saved == undefined) {
      await context.globalState.update(PORT_KEY, port);
    }
    return { server, port };
  };
  return async () => {
    started ??= start();
    try {
      return await started;
    } catch (error) {
      // The next recording tries again
      started = undefined;
      throw error;
    }
  };
}

/** The app's address with a recording open, reachable from the user's computer. */
async function openRecording(getServer, uri) {
  if (uri.scheme !== "file") {
    throw new Error("Digitalis can only open recordings on a disk.");
  }
  const { server, port } = await getServer();
  // In a remote window (SSH, container) this forwards the port to the user's computer
  const base = await vscode.env.asExternalUri(vscode.Uri.parse(`http://127.0.0.1:${port}/`));
  const route = server.add(uri.fsPath);
  const recordingUrl = new URL(route.slice(1), base.toString(true)).href;
  const url = new URL(base.toString(true));
  url.searchParams.set("ds", "remote-file");
  url.searchParams.set("ds.url", recordingUrl);
  url.searchParams.set("ds.name", path.basename(uri.fsPath));
  if (vscode.env.remoteName != undefined && /\.mcap$/i.test(uri.fsPath)) {
    // The network is slower than this machine's disk: send only what the panels show
    url.searchParams.set("ds.messagePages", "true");
  }
  return {
    url: url.href,
    dispose: () => {
      server.remove(route);
    },
  };
}

function editorHtml(url) {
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
      .vscode-light iframe, .vscode-high-contrast-light iframe { color-scheme: light; }
    </style>
  </head>
  <body>
    <iframe src="${src}" allow="autoplay; clipboard-read; clipboard-write; fullscreen"></iframe>
    <script nonce="${nonce}">
      // VS Code takes the shortcuts it sees in this page, and the app sends those it doesn't use (keys.js)
      const app = document.querySelector("iframe").contentWindow;
      window.addEventListener("message", ({ source, data }) => {
        if (source === app && data?.unusedKey) {
          const { type, init } = data.unusedKey;
          window.dispatchEvent(new KeyboardEvent(type, init));
        }
      });
    </script>
  </body>
</html>`;
}

exports.activate = (context) => {
  const getServer = createServerStarter(context);
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(
      "digitalis.recording",
      {
        openCustomDocument: (uri) => ({ uri, dispose: () => {} }),
        resolveCustomEditor: async (document, panel) => {
          let isClosed = false;
          let recording;
          panel.onDidDispose(() => {
            isClosed = true;
            recording?.dispose();
          });
          recording = await openRecording(getServer, document.uri);
          if (isClosed) {
            recording.dispose();
            return;
          }
          panel.webview.options = { enableScripts: true };
          panel.webview.html = editorHtml(recording.url);
        },
      },
      // Switching tabs must not reload the recording
      {
        webviewOptions: { retainContextWhenHidden: true },
        supportsMultipleEditorsPerDocument: true,
      },
    ),
    vscode.commands.registerCommand("digitalis.openInBrowser", async (clicked) => {
      const uri = clicked ?? vscode.window.tabGroups.activeTabGroup.activeTab?.input?.uri;
      if (!uri) {
        return;
      }
      // The browser tab may stay open for long: the recording is served until this window closes
      const { url } = await openRecording(getServer, uri);
      // As text: a Uri decodes the address, which breaks file names with "&" or "#"
      await vscode.env.openExternal(url);
    }),
  );
};
