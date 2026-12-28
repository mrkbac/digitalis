// SPDX-License-Identifier: MPL-2.0

const path = require("node:path");
const vscode = require("vscode");

const { isValidRobot } = require("./robots");

const RECORDINGS = "**/*.{mcap,bag}";
const MAX_RECORDINGS = 1000;

/** The saved robots, in the user's or the project's settings. */
const savedRobots = () => vscode.workspace.getConfiguration("digitalis").get("robots", []);

/** Changes the list where it is saved: the project's settings if they have one, else the user's. */
async function updateRobots(change) {
  const settings = vscode.workspace.getConfiguration("digitalis");
  const { workspaceValue } = settings.inspect("robots") ?? {};
  await settings.update(
    "robots",
    change(savedRobots()),
    workspaceValue == undefined
      ? vscode.ConfigurationTarget.Global
      : vscode.ConfigurationTarget.Workspace,
  );
}

function registerRobots(context) {
  const changed = new vscode.EventEmitter();
  context.subscriptions.push(
    changed,
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("digitalis.robots")) {
        changed.fire();
      }
    }),
    vscode.window.registerTreeDataProvider("digitalis.robots", {
      onDidChangeTreeData: changed.event,
      getChildren: (robot) => (robot ? [] : savedRobots()),
      getTreeItem: (robot) => {
        const item = new vscode.TreeItem(robot.name ?? robot.url ?? "Robot");
        item.contextValue = "robot";
        if (!isValidRobot(robot)) {
          item.iconPath = new vscode.ThemeIcon("warning");
          item.description = "has no address like ws://robot:8765";
          return item;
        }
        item.iconPath = new vscode.ThemeIcon("broadcast");
        item.description =
          robot.name == undefined || robot.url.includes(robot.name) ? undefined : robot.url;
        item.command = {
          command: "digitalis.connect",
          title: "Connect",
          arguments: [robot],
        };
        return item;
      },
    }),
  );
}

const size = (bytes) =>
  bytes < 1e9
    ? `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`
    : `${(bytes / 1e9).toFixed(1)} GB`;

/** The recordings of the open folders, newest first. */
async function findRecordings() {
  const uris = await vscode.workspace.findFiles(RECORDINGS, undefined, MAX_RECORDINGS);
  const recordings = await Promise.all(
    uris.map(async (uri) => {
      try {
        const { size: bytes, mtime } = await vscode.workspace.fs.stat(uri);
        return { uri, bytes, mtime };
      } catch {
        // Deleted meanwhile
        return undefined;
      }
    }),
  );
  return recordings.filter(Boolean).sort((a, b) => b.mtime - a.mtime);
}

function registerRecordings(context) {
  const changed = new vscode.EventEmitter();
  let timer;
  // Copying a folder of recordings reports each file
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      changed.fire();
    }, 500);
  };
  const watcher = vscode.workspace.createFileSystemWatcher(RECORDINGS, false, true, false);
  context.subscriptions.push(
    changed,
    watcher,
    watcher.onDidCreate(refresh),
    watcher.onDidDelete(refresh),
    vscode.workspace.onDidChangeWorkspaceFolders(refresh),
    vscode.commands.registerCommand("digitalis.refreshRecordings", refresh),
    vscode.window.createTreeView("digitalis.recordings", {
      canSelectMany: true,
      treeDataProvider: {
        onDidChangeTreeData: changed.event,
        getChildren: async (recording) => (recording ? [] : await findRecordings()),
        getTreeItem: ({ uri, bytes, mtime }) => {
          const item = new vscode.TreeItem(uri);
          const folder = path.dirname(vscode.workspace.asRelativePath(uri));
          item.description = [folder === "." ? undefined : folder, size(bytes)]
            .filter(Boolean)
            .join(" · ");
          item.tooltip = `${uri.fsPath}\n${new Date(mtime).toLocaleString()}`;
          item.iconPath = vscode.ThemeIcon.File;
          // Only MCAP files can be opened together
          item.contextValue = /\.mcap$/i.test(uri.path) ? "recording.mcap" : "recording.bag";
          item.command = { command: "vscode.open", title: "Open", arguments: [uri] };
          return item;
        },
      },
    }),
  );
}

module.exports = { registerRecordings, registerRobots, savedRobots, updateRobots };
