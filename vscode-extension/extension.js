// SPDX-License-Identifier: MPL-2.0

const vscode = require("vscode");

const { App } = require("./app");
const { Login } = require("./login");
const { uniqueNames } = require("./names");
const { registerRobots, savedRobots, updateRobots } = require("./robotList");
const { isValidRobot, parseRobotAddress } = require("./robots");

const TAB = "digitalis.app";
// Switching tabs must not reload the recording
const TAB_OPTIONS = { retainContextWhenHidden: true };

function filePath(uri) {
  if (uri.scheme !== "file") {
    throw new Error("Digitalis can only open recordings on a disk.");
  }
  return uri.fsPath;
}

/** Asks for a robot that isn't saved yet, and saves it. */
async function addRobot() {
  const typed = await vscode.window.showInputBox({
    title: "Connect to Robot",
    prompt:
      vscode.env.remoteName == undefined
        ? "Address of its foxglove_bridge or rosbridge"
        : "Address of its foxglove_bridge or rosbridge, as seen from the machine you are connected to",
    value: "ws://localhost:8765",
    valueSelection: [5, 14],
    validateInput: (value) => {
      try {
        parseRobotAddress({ url: value });
        return undefined;
      } catch (error) {
        return error.message;
      }
    },
  });
  if (typed == undefined) {
    return undefined;
  }
  const { url, host } = parseRobotAddress({ url: typed });
  const known = savedRobots()
    .filter(isValidRobot)
    .find((robot) => parseRobotAddress(robot).url === url);
  if (known) {
    return known;
  }
  const robot = { name: host, url };
  await updateRobots((robots) => [...robots, robot]);
  return robot;
}

/** Lets the user pick a saved robot or add one. */
async function pickRobot() {
  const robots = savedRobots().filter(isValidRobot);
  if (robots.length === 0) {
    return await addRobot();
  }
  const picked = await vscode.window.showQuickPick(
    [
      ...robots.map((robot) => ({
        label: `$(broadcast) ${robot.name ?? robot.url}`,
        description: robot.url,
        robot,
      })),
      { label: "$(add) New Robot…" },
    ],
    { title: "Connect to Robot", matchOnDescription: true },
  );
  return picked && (picked.robot ?? (await addRobot()));
}

exports.activate = (context) => {
  const app = new App(context, new Login(context));

  const openTab = async (title, source) => {
    const panel = vscode.window.createWebviewPanel(
      TAB,
      title,
      vscode.ViewColumn.Active,
      TAB_OPTIONS,
    );
    panel.iconPath = vscode.Uri.joinPath(context.extensionUri, "app/trace-icon-192.png");
    try {
      await app.show(panel, source);
    } catch (error) {
      panel.dispose();
      throw error;
    }
  };

  /** Opens the recordings selected in the file list in one tab. */
  const openSelected = async (clicked, selected, isCompared) => {
    const files = (selected ?? [clicked]).filter(Boolean).map(filePath);
    const isAll = (type) => files.every((file) => type.test(file));
    if (files.length < 2 || !(isAll(/\.mcap$/i) || (isAll(/\.db3$/i) && !isCompared))) {
      throw new Error(
        "Select two or more .mcap files. The .db3 files of one bag can be opened together, too.",
      );
    }
    await openTab(uniqueNames(files).join(isCompared ? " vs " : ", "), { files, isCompared });
  };

  registerRobots(context);

  // The second one is for tables, which open as text unless the user asks for Digitalis
  for (const viewType of ["digitalis.recording", "digitalis.table"]) {
    context.subscriptions.push(
      vscode.window.registerCustomEditorProvider(
        viewType,
        {
          openCustomDocument: (uri) => ({ uri, dispose: () => {} }),
          resolveCustomEditor: async ({ uri }, panel) => {
            await app.show(panel, { files: [filePath(uri)] });
          },
        },
        { webviewOptions: TAB_OPTIONS, supportsMultipleEditorsPerDocument: true },
      ),
    );
  }

  context.subscriptions.push(
    vscode.window.registerWebviewPanelSerializer(TAB, {
      deserializeWebviewPanel: async (panel, source) => {
        await app.show(panel, source ?? {});
      },
    }),
    vscode.commands.registerCommand("digitalis.open", async () => {
      await openTab("Digitalis", {});
    }),
    vscode.commands.registerCommand("digitalis.openSample", async () => {
      await openTab("Sample Recording", { sample: true });
    }),
    vscode.commands.registerCommand("digitalis.openTable", async (uri) => {
      await vscode.commands.executeCommand("vscode.openWith", uri, "digitalis.table");
    }),
    vscode.commands.registerCommand("digitalis.openTogether", async (clicked, selected) => {
      await openSelected(clicked, selected, false);
    }),
    vscode.commands.registerCommand("digitalis.compare", async (clicked, selected) => {
      await openSelected(clicked, selected, true);
    }),
    vscode.commands.registerCommand("digitalis.connect", async (saved) => {
      const robot = saved ?? (await pickRobot());
      if (robot) {
        await openTab(robot.name ?? robot.url, { robot });
      }
    }),
    vscode.commands.registerCommand("digitalis.addRobot", async () => {
      const robot = await addRobot();
      if (robot) {
        await openTab(robot.name ?? robot.url, { robot });
      }
    }),
    vscode.commands.registerCommand("digitalis.removeRobot", async (removed) => {
      await updateRobots((robots) =>
        robots.filter(({ name, url }) => name !== removed.name || url !== removed.url),
      );
    }),
    vscode.commands.registerCommand("digitalis.editRobots", async () => {
      const { workspaceValue } = vscode.workspace.getConfiguration("digitalis").inspect("robots");
      await vscode.commands.executeCommand(
        workspaceValue == undefined
          ? "workbench.action.openSettingsJson"
          : "workbench.action.openWorkspaceSettingsFile",
        { revealSetting: { key: "digitalis.robots", edit: true } },
      );
    }),
    vscode.commands.registerCommand("digitalis.openInBrowser", async (clicked) => {
      const uri = clicked ?? vscode.window.tabGroups.activeTabGroup.activeTab?.input?.uri;
      if (!uri) {
        return;
      }
      // The browser tab may stay open for long: the recording is served until this window closes
      const { url } = await app.open({ files: [filePath(uri)] });
      // As text: a Uri decodes the address, which breaks file names with "&" or "#"
      await vscode.env.openExternal(url);
    }),
  );
};
