// SPDX-License-Identifier: MPL-2.0

const vscode = require("vscode");

const { isValidRobot } = require("./robots");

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

module.exports = { registerRobots, savedRobots, updateRobots };
