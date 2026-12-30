// SPDX-License-Identifier: MPL-2.0

const path = require("node:path");
const vscode = require("vscode");

const { openMessages } = require("./dist/messages");
const { forwardTo } = require("./forward");
const { uniqueNames } = require("./names");
const { directHostOf, parseRobotAddress } = require("./robots");
const { Server } = require("./server");
const { tabHtml } = require("./tab");

const PORT_KEY = "port";
/** Layouts and settings belong to the server's address, so the first window keeps its port. */
const FIRST_PORT = 47616;

/** As in SampleBoreasDataSourceFactory.ts */
const SAMPLE_URL = "https://pub-28ff7cafca60457aa0fb10e79c70ff4b.r2.dev/boreas-showcase-v2.mcap";

async function loadLz4() {
  const decompress = require("./dist/lz4");
  await decompress.isLoaded;
  return decompress;
}

/**
 * The app with something open in it, for a tab or the browser. What is open is a "source":
 *
 * - `{ files, isCompared }`: recordings on the disk of this machine
 * - `{ robot: { name, url, protocol } }`: a live connection, see robots.js
 * - `{ sample: true }`: the website's sample recording
 * - `{}`: the app's own start page
 */
class App {
  #context;
  #started;
  /** By address, the server that passes it on to the user's computer */
  #forwards = new Map();

  #login;

  constructor(context, login) {
    this.#context = context;
    this.#login = login;
  }

  /** The app's address with the source open, reachable from the user's computer. */
  async open(source) {
    const { server, port } = await this.#getServer();
    // In a remote window (SSH, container) this forwards the port to the user's computer
    const base = (
      await vscode.env.asExternalUri(vscode.Uri.parse(`http://127.0.0.1:${port}/`))
    ).toString(true);
    const url = new URL(base);
    const { searchParams: params } = url;
    // The sample's host only answers the website, so this machine passes it on
    const files = source.sample ? [SAMPLE_URL] : (source.files ?? []);
    const routes = files.map((file) => server.add(file));
    const names = source.sample ? ["Sample: a drive in Toronto"] : uniqueNames(files);
    for (const route of routes) {
      params.append("ds.url", new URL(route.slice(1), base).href);
    }
    if (files.length > 0) {
      params.set("ds", "remote-file");
      params.set("ds.name", names.join(", "));
    }
    if (files.length > 1 && source.isCompared) {
      params.set("ds.compareNames", names.map((name) => encodeURIComponent(name)).join(","));
    }
    if (
      files.length === 1 &&
      !source.sample &&
      vscode.env.remoteName != undefined &&
      /\.mcap$/i.test(files[0])
    ) {
      // The network is slower than this machine's disk: send only what the panels show
      params.set("ds.messagePages", "true");
    }
    if (source.robot) {
      const { url: robotUrl, dataSource } = parseRobotAddress(source.robot);
      params.set("ds", dataSource);
      params.set("ds.url", await this.#reachable(robotUrl));
      const directHost = directHostOf(robotUrl, vscode.env.remoteName, process.env.SSH_CONNECTION);
      if (directHost != undefined) {
        params.set("ds.directHost", directHost);
      }
    }
    return {
      url: url.href,
      dispose: () => {
        for (const route of routes) {
          server.remove(route);
        }
      },
    };
  }

  /** Shows a source in a tab, also after the window was reloaded. */
  async show(panel, source) {
    const closed = new AbortController();
    let opened;
    panel.onDidDispose(() => {
      closed.abort();
      opened?.dispose();
    });
    opened = await this.open(source);
    if (closed.signal.aborted) {
      opened.dispose();
      return;
    }
    panel.webview.options = { enableScripts: true };
    panel.webview.onDidReceiveMessage(async ({ openLink, id, method, argument }) => {
      if (openLink != undefined) {
        if (/^(https?|mailto):/.test(openLink)) {
          // As text, because VS Code changes the escapes of a Uri
          await vscode.env.openExternal(openLink);
        }
        return;
      }
      const answer = await this.#login.answer(method, argument, closed.signal);
      if (!closed.signal.aborted) {
        await panel.webview.postMessage({ id, ...answer });
      }
    });
    panel.webview.html = tabHtml(opened.url, source);
  }

  async #getServer() {
    this.#started ??= this.#start();
    try {
      return await this.#started;
    } catch (error) {
      // The next tab tries again
      this.#started = undefined;
      throw error;
    }
  }

  async #start() {
    const { extensionPath, globalState, subscriptions } = this.#context;
    const server = new Server(path.join(extensionPath, "app"), async (file) =>
      openMessages(file, loadLz4),
    );
    subscriptions.push({
      dispose: () => {
        server.close();
      },
    });
    const saved = globalState.get(PORT_KEY);
    const port = await server.listen(saved ?? FIRST_PORT);
    if (saved == undefined) {
      await globalState.update(PORT_KEY, port);
    }
    return { server, port };
  }

  /**
   * The robot's address for the user's computer. In a remote window it means what it means on that
   * machine, so `localhost` is the robot the user is logged in to.
   */
  async #reachable(address) {
    const { protocol, hostname, port, pathname, search } = new URL(address);
    // A certificate is only valid for the robot's own name
    if (vscode.env.remoteName == undefined || protocol !== "ws:") {
      return address;
    }
    const target = { host: hostname.replace(/^\[|\]$/g, ""), port: Number(port || 80) };
    const key = `${hostname}:${target.port}`;
    let forward = this.#forwards.get(key);
    if (!forward) {
      forward = forwardTo(target);
      this.#forwards.set(key, forward);
      forward.catch(() => this.#forwards.delete(key));
    }
    const server = await forward;
    if (!this.#context.subscriptions.includes(server)) {
      this.#context.subscriptions.push(server);
    }
    const external = await vscode.env.asExternalUri(
      vscode.Uri.parse(`http://127.0.0.1:${server.port}/`),
    );
    const scheme = external.scheme === "https" ? "wss" : "ws";
    return `${scheme}://${external.authority}${pathname}${search}`;
  }
}

module.exports = { App };
