/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import { SettingsTree } from "@digitalis/suite";
import { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";
import { CurrentLayoutActions, LayoutID } from "@digitalis/suite-base/context/CurrentLayoutContext";
import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { PanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import { markUnanswered } from "@digitalis/suite-base/providers/helpers/extensionSandbox/unansweredSettings";
import { setPanelDropConfig } from "@digitalis/suite-base/services/messagePathDragging/panelDropRegistry";
import { PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";

import { useClipPanels } from "./ClipPanels";
import { recordClip } from "./capturePanel";
import { createHealthTool } from "./healthTool";
import { createLayoutTools, LayoutChange, LayoutToolDeps, trackLayoutChanges } from "./layoutTools";
import { createTfTools } from "./tfTool";
import { createAgentTools } from "./tools";
import { createWatchTools } from "./watchTools";

vi.mock("./capturePanel", () => ({ capturePanel: vi.fn(), recordClip: vi.fn() }));

/** For tools tests that open no other layout */
const noLayouts = {
  getLayout: async () => undefined,
  getLayouts: async () => [],
  saveNewLayout: vi.fn(),
  updateLayout: vi.fn(),
} as unknown as LayoutToolDeps["layoutManager"];
const sidebarActions = {} as LayoutToolDeps["sidebarActions"];

const data: LayoutData = {
  configById: { "Plot!a": { title: "Speed" }, "3D!b": {} },
  layout: { direction: "row", children: [{ panels: ["Plot!a"] }, { panels: ["3D!b"] }] },
  globalVariables: {},
  playbackConfig: { speed: 1 },
};

const settingsTree: SettingsTree = {
  actionHandler: () => undefined,
  nodes: {
    general: {
      label: "General",
      fields: {
        showLegend: { label: "Show legend", input: "boolean", value: true, help: "Legend" },
      },
      children: { axis: { label: "Axis", visible: false } },
    },
  },
};

function setup(layout: LayoutData = data) {
  const showSetting = vi.fn();
  // A layout history like the app's: closing a panel adds a step, undo moves between steps.
  const history = { entries: [{ data: layout, savedAt: 0 }], index: 0, loading: false };
  // Saved layouts like the app's: opening one starts its own history.
  const saved: { id: string; name: string; data: LayoutData; permission?: string }[] = [
    { id: "l", name: "Main", data: layout, permission: "CREATOR_WRITE" },
  ];
  let selectedId = "l";
  const layoutManager = {
    getLayout: async () => undefined,
    // A fresh list each read, as the app's
    getLayouts: async () => [...saved],
    saveNewLayout: vi.fn(async ({ name, data: savedData }: { name: string; data: LayoutData }) => {
      const created = {
        id: `new${saved.length}`,
        name,
        data: savedData,
        permission: "CREATOR_WRITE",
      };
      saved.push(created);
      return created;
    }),
    updateLayout: vi.fn(async ({ id, name }: { id: string; name?: string }) => {
      const found = saved.find((l) => l.id === id)!;
      found.name = name ?? found.name;
      return found;
    }),
  };
  const sidebars = { left: { setOpen: vi.fn() }, right: { setOpen: vi.fn() } };
  const actions = {
    getCurrentLayoutState: () => ({
      selectedLayout: {
        id: selectedId,
        name: saved.find((l) => l.id === selectedId)!.name,
        data: history.entries[history.index]!.data,
        loading: history.loading,
      },
    }),
    setSelectedLayoutId: vi.fn((id: string) => {
      selectedId = id;
      history.entries = [{ data: saved.find((l) => l.id === id)!.data, savedAt: 0 }];
      history.index = 0;
    }),
    savePanelConfigs: vi.fn(),
    changePanelLayout: vi.fn(),
    closePanel: vi.fn(({ id }: { id: string }) => {
      const current = history.entries[history.index]!.data;
      const { [id]: _closed, ...configById } = current.configById;
      history.entries = [
        ...history.entries.slice(0, history.index + 1),
        { data: { ...current, configById }, savedAt: 0 },
      ];
      history.index = history.entries.length - 1;
    }),
    addPanel: vi.fn(),
    getLayoutHistory: () => history,
    // Like the app's: it moves nothing while a layout loads.
    goToLayoutHistory: vi.fn((index: number) => {
      if (!history.loading) {
        history.index = index;
      }
    }),
  } as unknown as CurrentLayoutActions;
  const changes: LayoutChange[] = [];
  const panelCatalog: PanelCatalog = {
    getPanels: () => [],
    getPanelByType: (type) => ({
      type,
      title: type,
      module:
        type === "Gauge"
          ? async () => ({ default: { defaultConfig: { path: "", maxValue: 1 } } }) as never
          : vi.fn(),
      openIn:
        type === "Gauge"
          ? undefined
          : type === "Plot" || type === "Indicator"
            ? { kind: "field" as const, multiple: type === "Plot" }
            : { kind: "path" as const },
    }),
  };
  const tools = trackLayoutChanges(
    createLayoutTools({
      actions,
      panelCatalog,
      getPipeline: () =>
        ({ sortedTopics: [{ name: "/a", schemaName: "S" }] }) as unknown as MessagePipelineContext,
      subscribePipeline: () => () => undefined,
      layoutManager: layoutManager as unknown as LayoutToolDeps["layoutManager"],
      getScriptDiagnostics: () => undefined,
      vision: false,
      getSettingsTree: (id) => (id === "Plot!a" ? settingsTree : undefined),
      showSetting,
      sidebarActions: sidebars as unknown as LayoutToolDeps["sidebarActions"],
    }),
    actions,
    changes,
  );
  const run = async (name: string, input: Record<string, unknown>) =>
    await tools.find((tool) => tool.name === name)!.run(input, new AbortController().signal);
  return {
    actions,
    changes,
    history,
    layoutManager,
    run,
    saved,
    showSetting,
    sidebars,
    tools,
  };
}

describe("layout tools", () => {
  it("describes every parameter, so small models know what to pass", () => {
    const getPipeline = () => ({}) as MessagePipelineContext;
    const tools = [
      ...setup().tools,
      ...createAgentTools(getPipeline),
      createHealthTool(getPipeline),
      ...createTfTools(getPipeline, {} as CurrentLayoutActions),
      ...createWatchTools(getPipeline, () => false),
    ];
    const undescribed = tools.flatMap((tool) =>
      Object.entries(tool.inputSchema.properties)
        .filter(([, schema]) => (schema as { description?: string }).description == undefined)
        .map(([name]) => `${tool.name}.${name}`),
    );
    expect(undescribed).toEqual([]);
  });

  it("offers look_at_panel to every model, and says so when it can't see", async () => {
    const { tools, run } = setup();
    expect(tools.map((tool) => tool.name)).toContain("look_at_panel");
    await expect(run("look_at_panel", { panel_id: "Plot!a" })).resolves.toMatch(
      "This model can't see images",
    );
  });

  it("asks before every change, never before reading", () => {
    const { tools } = setup();
    const writes = tools.filter((tool) => tool.confirm).map((tool) => tool.name);
    expect(writes).not.toContain("get_layout");
    expect(writes).toContain("close_panel");
    expect(tools.find((t) => t.name === "close_panel")!.confirm!({ panel_id: "Plot!a" })).toEqual({
      summary: "Close Plot",
    });
  });

  it("undoes the agent's own latest changes through the layout history", async () => {
    const { actions, changes, history, run, tools } = setup();
    const undo = tools.find((tool) => tool.name === "undo_changes")!;
    // Before the user is asked: nothing to approve.
    expect(() => undo.confirm!({})).toThrow("no changes left to undo");
    await run("close_panel", { panel_id: "Plot!a" });
    await run("get_layout", {});
    await run("close_panel", { panel_id: "3D!b" });
    // Reads and failed changes leave no entry.
    await expect(run("close_panel", { panel_id: "Plot!zzz" })).rejects.toThrow();
    expect(changes).toHaveLength(2);
    // The approval names what was asked for, so changes made before it runs can't stretch it.
    expect(undo.confirm!({ steps: 5 })).toEqual({
      summary: "Undo up to the agent's last 5 changes",
    });

    await expect(run("undo_changes", {})).resolves.toBe("Undid 1 change; 1 more can be undone.");
    expect(history.index).toBe(1);
    // Undo isn't logged as a change, so the next undo goes further back instead of redoing.
    await expect(run("undo_changes", { steps: 5 })).resolves.toBe("Undid 1 change.");
    expect(actions.getCurrentLayoutState().selectedLayout?.data).toBe(data);
    expect(changes).toHaveLength(0);
  });

  it("never redoes a change the user already undid", async () => {
    const { actions, changes, history, run } = setup();
    await run("close_panel", { panel_id: "Plot!a" });
    await run("close_panel", { panel_id: "3D!b" });
    // The user undoes the last change themselves: only the first is left to undo.
    history.index = 1;
    await expect(run("undo_changes", { steps: 2 })).resolves.toBe("Undid 1 change.");
    expect(actions.goToLayoutHistory).toHaveBeenLastCalledWith(0);
    expect(changes).toHaveLength(0);

    // Back before both: nothing of the agent's is left, and nothing moves.
    await run("close_panel", { panel_id: "Plot!a" });
    history.index = 0;
    await expect(run("undo_changes", {})).rejects.toThrow("no changes left to undo");
    expect(history.index).toBe(0);
  });

  it("undoes a change whose step was folded into the next one together with it", async () => {
    const { changes, history, run } = setup();
    await run("close_panel", { panel_id: "Plot!a" });
    await run("close_panel", { panel_id: "3D!b" });
    // Two edits within COALESCE_MS make one step: the layout between them is no step of its own.
    history.entries = [history.entries[0]!, history.entries[2]!];
    history.index = 1;
    await expect(run("undo_changes", {})).resolves.toBe("Undid 2 changes.");
    expect(history.index).toBe(0);
    expect(changes).toHaveLength(0);
  });

  it("leaves a change the user undid and then edited over", async () => {
    const { actions, run } = setup();
    await run("close_panel", { panel_id: "Plot!a" });
    // The user undoes it and edits something else: the close is gone from the history.
    actions.goToLayoutHistory(0);
    actions.closePanel({ id: "3D!b" });
    await expect(run("undo_changes", {})).rejects.toThrow("no changes left to undo");
  });

  it("doesn't take what the user edits during a screen capture for the agent's change", () => {
    const { tools } = setup();
    const capture = tools.filter((tool) => tool.keepsLayout === true).map((tool) => tool.name);
    expect(capture.sort()).toEqual([
      "create_layout",
      "look_at_panel",
      "record_clip",
      "rename_layout",
      "set_sidebars",
      "switch_layout",
    ]);
  });

  it("keeps the log while a layout loads, when nothing moved", async () => {
    const { changes, history, run, tools } = setup();
    await run("close_panel", { panel_id: "Plot!a" });
    history.loading = true;
    const undo = tools.find((tool) => tool.name === "undo_changes")!;
    expect(() => undo.confirm!({})).toThrow("still loading");
    expect(changes).toHaveLength(1);
  });

  it("keeps the log when going back in the history didn't happen", async () => {
    const { actions, changes, run } = setup();
    await run("close_panel", { panel_id: "Plot!a" });
    vi.mocked(actions.goToLayoutHistory).mockImplementationOnce(() => undefined);
    await expect(run("undo_changes", {})).rejects.toThrow("didn't change back");
    expect(changes).toHaveLength(1);
  });

  it("says so when the layout history no longer has the step", async () => {
    const { changes, history, run } = setup();
    await run("close_panel", { panel_id: "Plot!a" });
    history.entries = history.entries.slice(1);
    history.index = 0;
    await expect(run("undo_changes", {})).rejects.toThrow("no longer goes back that far");
    expect(changes).toHaveLength(1);
  });

  it("rearranges only the panels that are there", async () => {
    const { actions, run } = setup();
    await expect(
      run("arrange_layout", { layout: { panels: ["Plot!a", "Plot!zzz"] } }),
    ).rejects.toThrow("exactly these panels");
    await run("arrange_layout", {
      layout: { direction: "column", children: [{ panels: ["3D!b"] }, { panels: ["Plot!a"] }] },
    });
    expect(actions.changePanelLayout).toHaveBeenCalledTimes(1);
  });

  it("never puts a panel in two places, and says how to make tabs instead", async () => {
    const { actions, run } = setup();
    const tabs = (ids: string[]) => ({
      activeTabIdx: 0,
      tabs: [{ title: "Overview", layout: { panels: ids } }],
    });
    // Copying open panels into a new Tab panel: the step that broke the layout.
    await expect(run("add_panel", { panel_type: "Tab", config: tabs(["Plot!a"]) })).rejects.toThrow(
      /Plot!a would be in two[\s\S]*move_panel/,
    );
    expect(actions.addPanel).not.toHaveBeenCalled();
    await run("add_panel", { panel_type: "Tab", config: tabs([]) });
    expect(actions.addPanel).toHaveBeenCalledTimes(1);
  });

  it("puts panels into a tab of a Tab panel, or a new tab one past the last", async () => {
    const { actions, run } = setup({
      ...data,
      configById: { ...data.configById, "Tab!t": { activeTabIdx: 0, tabs: [{ title: "A" }] } },
      layout: {
        direction: "row",
        children: [{ panels: ["Plot!a", "3D!b"] }, { panels: ["Tab!t"] }],
      },
    });
    await run("move_panel", { panel_id: "Plot!a", tab_id: "Tab!t", tab_index: 1 });
    expect(actions.addPanel).toHaveBeenCalledWith(
      expect.objectContaining({ id: "Plot!a", tabId: "Tab!t", tabIndex: 1 }),
    );
    await expect(
      run("move_panel", { panel_id: "Plot!a", tab_id: "Tab!t", tab_index: 2 }),
    ).rejects.toThrow("must be 0 to 1");
    await expect(run("move_panel", { panel_id: "Plot!a", tab_id: "3D!b" })).rejects.toThrow(
      "not a Tab or Stack panel",
    );
    await expect(run("move_panel", { panel_id: "Tab!t", tab_id: "Tab!t" })).rejects.toThrow(
      "into itself",
    );
    await expect(run("move_panel", { panel_id: "Plot!a", tab_index: 0 })).rejects.toThrow(
      "tab_index needs tab_id",
    );
  });

  it("won't move a Tab or Stack panel into its own tabs", async () => {
    const { actions, run } = setup({
      ...data,
      configById: {
        ...data.configById,
        "Tab!t": { activeTabIdx: 0, tabs: [{ title: "A", layout: { panels: ["Stack!s"] } }] },
        "Stack!s": { tabs: [{ title: "", layout: { panels: ["Map!m"] } }] },
      },
      layout: { direction: "row", children: [{ panels: ["Plot!a"] }, { panels: ["Tab!t"] }] },
    });
    await expect(run("move_panel", { panel_id: "Tab!t", next_to: "Map!m" })).rejects.toThrow(
      "inside Tab!t",
    );
    await expect(run("move_panel", { panel_id: "Tab!t", tab_id: "Stack!s" })).rejects.toThrow(
      "inside Tab!t",
    );
    expect(actions.addPanel).not.toHaveBeenCalled();
  });

  it("takes a panel id without its type, when only one panel has that suffix", async () => {
    const { actions, run, tools } = setup({
      ...data,
      configById: { ...data.configById, "Map!b": {} },
      layout: {
        direction: "row",
        children: [{ panels: ["Plot!a", "3D!b"] }, { panels: ["Map!b"] }],
      },
    });
    await run("close_panel", { panel_id: "a" });
    expect(actions.closePanel).toHaveBeenCalledWith({ id: "Plot!a" });
    expect(tools.find((t) => t.name === "close_panel")!.confirm!({ panel_id: "a" })).toEqual({
      summary: "Close Plot",
    });
    await expect(run("close_panel", { panel_id: "b" })).rejects.toThrow("No panel b");
  });

  it("opens a new panel inside a Tab panel passed as panel_id", async () => {
    const { actions, run } = setup({
      ...data,
      configById: { ...data.configById, "Tab!t": { activeTabIdx: 0, tabs: [{ title: "A" }] } },
      layout: { direction: "row", children: [{ panels: ["Plot!a"] }, { panels: ["Tab!t"] }] },
    });
    await run("open_in_panel", {
      paths: ["/a.x"],
      panel_type: "Plot",
      panel_id: "t",
      tab_index: 0,
    });
    expect(actions.addPanel).toHaveBeenCalledWith(
      expect.objectContaining({ tabId: "Tab!t", tabIndex: 0 }),
    );
  });

  it("answers a field written with a slash with the path written with a dot", async () => {
    const { actions, run } = setup();
    await expect(run("open_in_panel", { paths: ["/a/x/y"] })).rejects.toThrow(
      "not a slash: /a.x.y",
    );
    await expect(run("open_in_panel", { paths: ["/b/x"] })).rejects.toThrow(
      "not a message path on a topic",
    );
    expect(actions.addPanel).not.toHaveBeenCalled();
  });

  it("reshapes tabs only into valid trees of the panels they hold now", async () => {
    const { actions, run } = setup({
      ...data,
      configById: {
        ...data.configById,
        "Tab!t": {
          activeTabIdx: 0,
          tabs: [{ title: "A", layout: { panels: ["Map!m", "Map!n"] } }],
        },
      },
      layout: { direction: "row", children: [{ panels: ["Plot!a"] }, { panels: ["Tab!t"] }] },
    });
    const tabs = [
      { title: "A", layout: { direction: "row", children: [{ panels: ["Map!m"] }] } },
      { title: "B", layout: { panels: ["Map!n"] } },
      { title: "C" },
    ];
    await run("update_panel_config", { panel_id: "Tab!t", config: { tabs } });
    expect(actions.savePanelConfigs).toHaveBeenCalledWith({
      configs: [{ id: "Tab!t", config: { tabs } }],
    });
    // The old string form would be dropped, and the Tab panel's panels with it.
    await expect(
      run("update_panel_config", {
        panel_id: "Tab!t",
        config: { tabs: [{ title: "A", layout: { first: "Map!m", second: "Map!n" } }] },
      }),
    ).rejects.toThrow("not a valid tree");
    await expect(
      run("update_panel_config", {
        panel_id: "Tab!t",
        config: { tabs: [{ title: "A", layout: { panels: ["Map!m", "Map!o"] } }] },
      }),
    ).rejects.toThrow("exactly these panels: Map!m, Map!n");
    // get_layout cuts long lists; sending one back would lose what was cut.
    await expect(
      run("update_panel_config", {
        panel_id: "Tab!t",
        config: {
          tabs: [{ title: "A", layout: { panels: ["Map!m", "Map!n", "…(2 more, 12 total)"] } }],
        },
      }),
    ).rejects.toThrow("cut");
    expect(actions.savePanelConfigs).toHaveBeenCalledTimes(1);
    await expect(
      run("update_panel_config", { panel_id: "Tab!t", config: { title: "abc…(523 chars)" } }),
    ).rejects.toThrow("cut");
    // A title that only looks like a cut is the user's own.
    await run("update_panel_config", { panel_id: "Tab!t", config: { title: "…" } });
    expect(actions.savePanelConfigs).toHaveBeenCalledTimes(2);
  });

  it("still changes a layout that already holds a panel twice", async () => {
    const { actions, run } = setup({
      ...data,
      layout: { direction: "row", children: [{ panels: ["Plot!a"] }, { panels: ["Plot!a"] }] },
    });
    await run("update_panel_config", { panel_id: "Plot!a", config: { title: "Speed" } });
    expect(actions.savePanelConfigs).toHaveBeenCalledTimes(1);
  });

  it("refuses paths a panel type can't show, saying what it takes", async () => {
    const { actions, run } = setup();
    await expect(run("open_in_panel", { paths: ["/a"], panel_type: "Indicator" })).rejects.toThrow(
      "shows a field, not a whole message: name one, e.g. /a.value",
    );
    expect(actions.addPanel).not.toHaveBeenCalled();
  });

  it("opens a panel with every path when its type shows several, and says what one left out", async () => {
    const { run } = setup();
    const several = await run("open_in_panel", { paths: ["/a.x", "/a.y"], panel_type: "Plot" });
    expect(several).not.toContain("not added");
    const one = await run("open_in_panel", { paths: ["/a.x", "/a.y"], panel_type: "Table" });
    expect(one).toContain("shows one path at a time; 1 not added");
  });

  it("names the panels it opens", async () => {
    const { actions, run } = setup();
    await run("open_in_panel", { paths: ["/a.x"], panel_type: "Plot", title: " Speed " });
    await run("add_panel", { panel_type: "SourceInfo", title: "Source" });
    await run("add_panel", { panel_type: "SourceInfo" });
    const configs = vi.mocked(actions.addPanel).mock.calls.map(([payload]) => payload.config);
    expect(configs).toEqual([
      { [PANEL_TITLE_CONFIG_KEY]: "Speed" },
      { [PANEL_TITLE_CONFIG_KEY]: "Source" },
      undefined,
    ]);
  });

  it("changes and closes only existing panels", async () => {
    const { actions, run } = setup();
    await expect(run("close_panel", { panel_id: "Map!x" })).rejects.toThrow("No panel Map!x");
    await run("update_panel_config", { panel_id: "Plot!a", config: { title: "Velocity" } });
    expect(actions.savePanelConfigs).toHaveBeenCalledWith({
      configs: [{ id: "Plot!a", config: { title: "Velocity" } }],
    });
  });

  it("lists a panel's settings rows and points only at rows that exist", async () => {
    const { run, showSetting } = setup();
    expect(await run("get_panel_settings", { panel_id: "Plot!a" })).toBe(
      [
        "Settings of Plot (Plot!a):",
        '["general"] General',
        '["general","showLegend"] General › Show legend = true (true or false): Legend',
        '["general","axis"] General › Axis (hidden)',
        '["general","axis","visible"] shown = false (true or false)',
      ].join("\n"),
    );
    await expect(
      run("show_setting", { panel_id: "Plot!a", path: ["general", "nope"] }),
    ).rejects.toThrow("get_panel_settings lists its rows");
    await expect(run("show_setting", { panel_id: "3D!b", path: ["general"] })).rejects.toThrow(
      "has no setting",
    );
    await run("show_setting", { panel_id: "Plot!a", path: ["general", "showLegend"] });
    await run("show_setting", { panel_id: "Plot!a", path: ["general", "axis"] });
    expect(showSetting.mock.calls).toEqual([
      ["Plot!a", ["general", "showLegend"]],
      ["Plot!a", ["general", "axis"]],
    ]);
  });
});

/**
 * A stand-in 3D-like panel: its settings tree is drawn from its config, its handler changes the
 * config, and it reads only grid layers in its own format, like a real panel ignoring the rest.
 */
function fakePanel() {
  type Layer = { layerId: string; size: number; position: [number, number, number] };
  const layout: LayoutData = {
    configById: { "3D!c": { distance: 20, layers: {} } },
    layout: { panels: ["3D!c"] },
    globalVariables: {},
    playbackConfig: { speed: 1 },
  };
  const config = () =>
    layout.configById["3D!c"]! as { distance: number; layers: Record<string, Layer> };
  const save = (change: Record<string, unknown>) => {
    // Like the reducer: an unchanged config stays the same object, and nothing redraws
    if (Object.entries(change).every(([key, value]) => _.isEqual(config()[key as never], value))) {
      return;
    }
    layout.configById["3D!c"] = { ...config(), ...change };
    tree = draw();
  };
  const draw = (): SettingsTree => ({
    actionHandler: (action) => {
      if (action.action === "perform-node-action" && action.payload.id === "add-grid") {
        save({
          layers: { ...config().layers, g1: { layerId: "grid", size: 10, position: [0, 0, 0] } },
        });
      } else if (action.action === "update") {
        const [, key, field] = action.payload.path;
        if (key === "distance") {
          // Like a panel that drops a value it can't use, without saying so
          if (action.payload.value !== 99) {
            save({ distance: action.payload.value });
          }
        } else if (key != undefined && field != undefined) {
          const layer = config().layers[key]!;
          save({
            layers: { ...config().layers, [key]: { ...layer, [field]: action.payload.value } },
          });
        }
      }
    },
    nodes: {
      view: {
        label: "View",
        fields: {
          distance: { label: "Distance", input: "number", min: 0, value: config().distance },
          // Shows only from a distance, like a sliding window's width
          ...(config().distance > 25 && {
            far: {
              label: "Far",
              input: "number" as const,
              value: (config() as { far?: number }).far,
            },
          }),
        },
      },
      layers: {
        label: "Custom layers",
        actions: [
          { type: "action", id: "add-grid", label: "Add grid" },
          { type: "action", id: "forget-saved", label: "Forget saved sources" },
          { type: "action", id: "clear-offline-maps", label: "Clear offline maps" },
        ],
        children: Object.fromEntries(
          Object.entries(config().layers)
            .filter(([, layer]) => layer.layerId === "grid")
            .map(([key, layer]) => [
              key,
              {
                label: "Grid",
                fields: {
                  size: { label: "Size", input: "number" as const, min: 0, value: layer.size },
                  position: { label: "Position", input: "vec3" as const, value: layer.position },
                },
              },
            ]),
        ),
      },
    },
  });
  let tree = draw();
  let layoutId = "l";
  const openLayout = (id: string) => {
    layoutId = id;
  };
  const actions = {
    getCurrentLayoutState: () => ({ selectedLayout: { id: layoutId, data: layout } }),
    savePanelConfigs: vi.fn(
      ({ configs }: { configs: { config: Record<string, unknown>; override?: boolean }[] }) => {
        const [{ config: change, override = false }] = configs as [
          { config: Record<string, unknown>; override?: boolean },
        ];
        if (override) {
          layout.configById["3D!c"] = change;
          tree = draw();
        } else {
          save(change);
        }
      },
    ),
  } as unknown as CurrentLayoutActions;
  const tools = createLayoutTools({
    actions,
    panelCatalog: {
      getPanels: () => [],
      getPanelByType: (type) => ({
        type,
        title: type,
        module: async () => ({ default: { defaultConfig: { distance: 20, layers: {} } } }) as never,
      }),
    },
    getPipeline: () => ({ sortedTopics: [] }) as unknown as MessagePipelineContext,
    subscribePipeline: () => () => undefined,
    layoutManager: noLayouts,
    getScriptDiagnostics: () => undefined,
    vision: false,
    getSettingsTree: () => tree,
    showSetting: vi.fn(),
    sidebarActions,
  });
  const run = async (name: string, input: Record<string, unknown>) =>
    await tools.find((tool) => tool.name === name)!.run(input, new AbortController().signal);
  /** Shows a distance as if the person had just typed it in a sandboxed panel's settings */
  const enterDistance = (value: number) => {
    const nodes = _.cloneDeep(tree.nodes);
    (nodes.view!.fields!.distance as { value: number }).value = value;
    markUnanswered(nodes);
    tree = { ...tree, nodes };
  };
  const answer = () => {
    tree = draw();
  };
  return { run, config, actions, tools, enterDistance, answer, openLayout };
}

describe("layouts", () => {
  it("builds a whole dashboard in one create_layout call and opens it", async () => {
    vi.useFakeTimers();
    const { actions, layoutManager, run } = setup();
    const running = run("create_layout", {
      name: " Dashboard ",
      layout: {
        direction: "row",
        sizes: [60, 40],
        children: [
          { paths: ["/a.x", "/a.y"], panel_type: "Plot", title: "Speed" },
          {
            direction: "column",
            children: [
              {
                panels: [
                  {
                    panel_type: "Gauge",
                    config: { maxValue: 5 },
                    title: "Load",
                  },
                ],
              },
              { paths: ["/a"] },
            ],
          },
        ],
      },
    });
    await vi.advanceTimersByTimeAsync(100);

    const { name, data: created } = layoutManager.saveNewLayout.mock.calls[0]![0];
    expect(name).toBe("Dashboard");
    const [plot, gauge, view] = Object.keys(created.configById);
    expect(created.layout).toEqual({
      direction: "row",
      sizes: [60, 40],
      children: [
        { panels: [plot] },
        {
          direction: "column",
          children: [{ panels: [gauge] }, { panels: [view] }],
        },
      ],
    });
    expect(plot).toMatch(/^Plot!/);
    expect(created.configById[plot!]).toEqual({
      [PANEL_TITLE_CONFIG_KEY]: "Speed",
    });
    // Stored with its defaults, so the path it takes later counts as an edit and is saved.
    expect(created.configById[gauge!]).toEqual({
      path: "",
      maxValue: 5,
      [PANEL_TITLE_CONFIG_KEY]: "Load",
    });
    expect(actions.setSelectedLayoutId).toHaveBeenCalledWith("new1");
    expect(actions.getCurrentLayoutState().selectedLayout?.id).toBe("new1");

    // A panel without an openIn config gets its paths once it loads, as open_in_panel's do.
    const handleDrop = vi.fn();
    setPanelDropConfig(plot!, {
      getDropStatus: () => ({ canDrop: true }),
      handleDrop,
    });
    expect(handleDrop.mock.calls[0]![0].map((p: { path: string }) => p.path)).toEqual([
      "/a.x",
      "/a.y",
    ]);
    expect(layoutManager.updateLayout).not.toHaveBeenCalled();
    // The view never loads: after a while the layout is stored with what the panels took.
    await vi.advanceTimersByTimeAsync(5_000);
    const result = (await running) as string;
    vi.useRealTimers();
    // The app skips storing the first save after opening, so the panels' setup is stored here.
    expect(layoutManager.updateLayout).toHaveBeenCalledWith({ id: "new1", data: created });
    expect(result).toContain(
      `Panels: ${plot}, ${gauge}, ${view}. ${view} did not take their paths`,
    );
    expect(result).toContain("undo_changes takes back changes made in it from now on");
  });

  it("says which paths a panel of the new layout left out", async () => {
    vi.useFakeTimers();
    const { layoutManager, run } = setup();
    const running = run("create_layout", {
      name: "D",
      layout: { paths: ["/a.x", "/a.y", "/a.z"], panel_type: "RawMessages" },
    });
    await vi.advanceTimersByTimeAsync(6_000);
    const result = await running;
    vi.useRealTimers();
    const [id] = Object.keys(layoutManager.saveNewLayout.mock.calls[0]![0].data.configById);
    expect(result).toContain(`${id} shows one path at a time; 2 not added.`);
  });

  it("saves nothing when one panel of the tree is wrong", async () => {
    const { actions, layoutManager, run } = setup();
    await expect(
      run("create_layout", {
        name: "D",
        layout: {
          direction: "row",
          children: [{ panel_type: "Gauge" }, { paths: ["/nope"] }],
        },
      }),
    ).rejects.toThrow("/nope is not a message path");
    await expect(
      run("create_layout", { name: "D", layout: { panels: ["Plot!a"] } }),
    ).rejects.toThrow("Each panel must be an object");
    expect(layoutManager.saveNewLayout).not.toHaveBeenCalled();
    expect(actions.setSelectedLayoutId).not.toHaveBeenCalled();
  });

  it("undoes edits in the new layout, not across the switch", async () => {
    const { run } = setup();
    await run("close_panel", { panel_id: "Plot!a" });
    await run("create_layout", { name: "D", layout: { panel_type: "Gauge" } });
    const [gauge] = ((await run("get_layout", {})) as string).match(/Gauge![\w-]+/)!;
    await run("close_panel", { panel_id: gauge });
    await expect(run("undo_changes", {})).resolves.toBe("Undid 1 change.");
    expect(await run("get_layout", {})).toContain(gauge);
    // The close in the first layout stays in that layout's own history.
    await expect(run("undo_changes", {})).rejects.toThrow("no changes left to undo");
  });

  it("undoes only this layout's changes when asked for more than it has", async () => {
    const { run } = setup();
    await run("close_panel", { panel_id: "Plot!a" });
    await run("create_layout", { name: "D", layout: { panel_type: "Gauge" } });
    const [gauge] = ((await run("get_layout", {})) as string).match(/Gauge![\w-]+/)!;
    await run("close_panel", { panel_id: gauge });
    await expect(run("undo_changes", { steps: 2 })).resolves.toBe("Undid 1 change.");
    expect(await run("get_layout", {})).toContain(gauge);
  });

  it("skips a change the user undid and edited over when asked for more", async () => {
    const { actions, history, run } = setup();
    await run("close_panel", { panel_id: "Plot!a" });
    // The user undoes it and edits instead: the agent's step leaves the history.
    actions.goToLayoutHistory(history.index - 1);
    actions.closePanel({ id: "3D!b" });
    await run("close_panel", { panel_id: "Plot!a" });
    await expect(run("undo_changes", { steps: 2 })).resolves.toBe("Undid 1 change.");
    // The user's edit stays.
    const layout = history.entries[history.index]!.data;
    expect(Object.keys(layout.configById)).toEqual(["Plot!a"]);
  });

  it("renames the open layout in place, so its changes can still be undone", async () => {
    const { actions, layoutManager, run } = setup();
    await run("close_panel", { panel_id: "Plot!a" });
    const opened = vi.mocked(actions.setSelectedLayoutId).mock.calls.length;
    await expect(run("rename_layout", { name: "Overview" })).resolves.toBe(
      'Renamed it to "Overview".',
    );
    // The name only: the open layout's data is never read across the lookup's wait.
    expect(layoutManager.updateLayout).toHaveBeenLastCalledWith({ id: "l", name: "Overview" });
    expect(actions.setSelectedLayoutId).toHaveBeenCalledTimes(opened);
    await expect(run("undo_changes", {})).resolves.toBe("Undid 1 change.");
  });

  it("lists, switches and renames layouts by id or name", async () => {
    const { actions, layoutManager, run, tools } = setup();
    await run("create_layout", { name: "Second" });
    await expect(run("list_layouts", {})).resolves.toBe("Main (l)\nSecond (new1) (open)");
    await expect(run("switch_layout", { layout: "main" })).resolves.toContain(
      'Opened the layout "Main"',
    );
    expect(actions.getCurrentLayoutState().selectedLayout?.id).toBe("l");
    await expect(run("switch_layout", { layout: "Nope" })).rejects.toThrow("No layout is named");

    const rename = tools.find((tool) => tool.name === "rename_layout")!;
    expect(rename.confirm!({ name: "Overview" })).toEqual({
      summary: 'Rename the layout "Main" to "Overview"',
    });
    await run("rename_layout", { name: "Overview" });
    expect(layoutManager.updateLayout).toHaveBeenLastCalledWith({ id: "l", name: "Overview" });
    await expect(run("rename_layout", { layout: "new1", name: "Detail" })).resolves.toBe(
      'Renamed it to "Detail".',
    );
    await expect(run("list_layouts", {})).resolves.toBe("Overview (l) (open)\nDetail (new1)");
  });

  it("stores no other layout's data when the user opens another one while panels set up", async () => {
    vi.useFakeTimers();
    const { actions, layoutManager, run } = setup();
    const running = run("create_layout", { name: "D", layout: { paths: ["/a.x"] } });
    await vi.advanceTimersByTimeAsync(100);
    actions.setSelectedLayoutId("l" as LayoutID);
    await vi.advanceTimersByTimeAsync(5_000);
    const result = (await running) as string;
    vi.useRealTimers();
    expect(layoutManager.updateLayout).not.toHaveBeenCalled();
    expect(result).toContain("Another layout was opened before its panels were set up");
  });

  it("still stores its own layout when the call is cancelled while panels set up", async () => {
    vi.useFakeTimers();
    const { layoutManager, tools } = setup();
    const controller = new AbortController();
    const running = tools
      .find((tool) => tool.name === "create_layout")!
      .run({ name: "D", layout: { paths: ["/a.x"] } }, controller.signal);
    await vi.advanceTimersByTimeAsync(100);
    controller.abort();
    await vi.advanceTimersByTimeAsync(200);
    const result = (await running) as string;
    vi.useRealTimers();
    expect(layoutManager.updateLayout).toHaveBeenCalledWith(
      expect.objectContaining({ id: "new1" }),
    );
    expect(result).not.toContain("Another layout was opened");
  });

  it("refuses tab layouts in a panel spec, with or without paths", async () => {
    const { layoutManager, run } = setup();
    const tabs = { tabs: [{ title: "A", layout: { panels: ["Plot!x"] } }] };
    for (const spec of [
      { panel_type: "Tab", config: tabs },
      { paths: ["/a"], config: tabs },
    ]) {
      await expect(run("create_layout", { name: "D", layout: spec })).rejects.toThrow(
        "takes tab titles only",
      );
    }
    expect(layoutManager.saveNewLayout).not.toHaveBeenCalled();
  });

  it("renames while a layout loads, and asks before renaming a shared one", async () => {
    const { history, layoutManager, run, saved, tools } = setup();
    // Only names change, never data, so a loading layout's data can't land under another id.
    history.loading = true;
    await run("rename_layout", { name: "Main" });
    expect(layoutManager.updateLayout).toHaveBeenCalledWith({ id: "l", name: "Main" });
    layoutManager.updateLayout.mockClear();
    history.loading = false;

    const rename = tools.find((tool) => tool.name === "rename_layout")!;
    expect(rename.confirm!({ name: "Overview" })).toEqual({
      summary: 'Rename the layout "Main" to "Overview"',
    });
    // Shared after the tools last read the layouts: the rename is refused until the user is asked.
    saved.push({ id: "s", name: "Team", data, permission: "ORG_WRITE" });
    const approvedStale = { layout: "team", name: "T" };
    expect(rename.confirm!(approvedStale)?.ask).toBeUndefined();
    await expect(run("rename_layout", { layout: "team", name: "T" })).rejects.toThrow(
      '"Team" is shared',
    );
    // The layouts were read again since, but the approval never said it was shared.
    await expect(run("rename_layout", approvedStale)).rejects.toThrow('"Team" is shared');
    expect(rename.confirm!({ layout: "team", name: "T" })).toEqual({
      summary: 'Rename the layout "Team" to "T", for everyone it is shared with',
      ask: true,
    });
    expect(layoutManager.updateLayout).not.toHaveBeenCalled();
  });

  it("renames only the layout the approval was for", async () => {
    const { layoutManager, run, tools } = setup();
    const rename = tools.find((tool) => tool.name === "rename_layout")!;
    const input = { name: "Overview" };
    rename.confirm!(input);
    // The user opens another layout while the approval card waits.
    await run("create_layout", { name: "Other" });
    await expect(run("rename_layout", input)).rejects.toThrow(
      'changed while waiting for approval (now "Other")',
    );
    expect(layoutManager.updateLayout).not.toHaveBeenCalled();
  });

  it("renames only the name of the layout that was open when another one opens while it reads the layouts", async () => {
    const { actions, layoutManager, run, saved } = setup();
    saved.push({
      id: "o",
      name: "Other",
      data: { ...data, configById: {} },
      permission: "CREATOR_WRITE",
    });
    const read = layoutManager.getLayouts;
    layoutManager.getLayouts = async () => {
      // The user opens another layout while the list is read.
      actions.setSelectedLayoutId("o" as LayoutID);
      return await read();
    };
    await expect(run("rename_layout", { name: "Overview" })).resolves.toBe(
      'Renamed it to "Overview".',
    );
    // No panels go along, and the layout the user opened stays open.
    expect(layoutManager.updateLayout).toHaveBeenCalledWith({ id: "l", name: "Overview" });
    expect(vi.mocked(actions.setSelectedLayoutId)).toHaveBeenCalledTimes(1);
  });

  it("opens and closes the sidebars, asking first", async () => {
    const { run, sidebars, tools } = setup();
    const tool = tools.find((t) => t.name === "set_sidebars")!;
    expect(tool.confirm!({ left: false, right: false })).toEqual({
      summary: "Close the left sidebar, Close the right sidebar",
    });
    expect(() => tool.confirm!({})).toThrow("Give left, right or both");
    await run("set_sidebars", { left: false, right: true });
    expect(sidebars.left.setOpen).toHaveBeenCalledWith(false);
    expect(sidebars.right.setOpen).toHaveBeenCalledWith(true);
  });
});

describe("changing panels through their settings", () => {
  it("lists value kinds and buttons, presses buttons and sets checked values", async () => {
    const { run, config } = fakePanel();
    const rows = (await run("get_panel_settings", { panel_id: "3D!c" })) as string;
    expect(rows).toContain('["view","distance"] View › Distance = 20 (number 0 to …)');
    expect(rows).toContain('["layers"] buttons: "add-grid" (Add grid)');

    const added = await run("run_setting_action", {
      panel_id: "3D!c",
      path: ["layers"],
      action: "Add grid",
    });
    expect(added).toContain('["layers","g1","position"]');

    await run("change_settings", {
      panel_id: "3D!c",
      changes: [
        { path: ["layers", "g1", "position"], value: [1, 2, 0] },
        // As text, the way the schema asks for it
        { path: ["layers", "g1", "size"], value: "4" },
      ],
    });
    // Both changes land: each goes through the tree drawn after the one before.
    expect(config().layers.g1).toMatchObject({ size: 4, position: [1, 2, 0] });
  });

  it("tells the panel's answer from what the person is typing", async () => {
    vi.useFakeTimers();
    try {
      const { run, config, enterDistance, answer, openLayout } = fakePanel();
      // The distance goes back to the panel's own value while each tool waits
      enterDistance(21);
      const raw = run("update_panel_config", { panel_id: "3D!c", config: { unread: 1 } }).catch(
        (err: unknown) => err,
      );
      await vi.advanceTimersByTimeAsync(200);
      expect(config()).not.toHaveProperty("unread");
      answer();
      await vi.runAllTimersAsync();
      expect(String(await raw)).toContain("Undone unread");

      enterDistance(21);
      const pressed = run("run_setting_action", {
        panel_id: "3D!c",
        path: ["layers"],
        action: "forget-saved",
      });
      await vi.advanceTimersByTimeAsync(200);
      answer();
      await vi.runAllTimersAsync();
      expect(await pressed).not.toContain("distance");

      // The value to compare with is the panel's own, not the one being typed
      enterDistance(99);
      const refused = run("change_settings", {
        panel_id: "3D!c",
        changes: [{ path: ["view", "distance"], value: "99" }],
      });
      await vi.advanceTimersByTimeAsync(200);
      answer();
      await vi.runAllTimersAsync();
      expect(await refused).toContain('["view","distance"] still shows 20');

      // Another layout opens while the tool waits
      enterDistance(21);
      const late = run("update_panel_config", {
        panel_id: "3D!c",
        config: { distance: 40 },
      }).catch((err: unknown) => err);
      openLayout("other");
      await vi.runAllTimersAsync();
      expect(String(await late)).toContain("Nothing was changed");
      expect(config().distance).toBe(20);
      answer();

      // Typing goes on for longer than the tool waits
      const changed = run("change_settings", {
        panel_id: "3D!c",
        changes: [{ path: ["view", "distance"], value: "99" }],
      });
      enterDistance(99);
      await vi.runAllTimersAsync();
      expect(await changed).toContain('["view","distance"] got no answer from the panel yet');
    } finally {
      vi.useRealTimers();
    }
  });

  it("says when the panel didn't take a change instead of reporting it changed", async () => {
    vi.useFakeTimers();
    try {
      const { run, config } = fakePanel();
      const result = run("change_settings", {
        panel_id: "3D!c",
        changes: [{ path: ["view", "distance"], value: "99" }],
      });
      await vi.runAllTimersAsync();
      await expect(result).resolves.toContain(
        'Changed 0 settings of 3D.\nNot taken by the panel: ["view","distance"] still shows 20',
      );
      expect(config().distance).toBe(20);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks before pressing buttons whose effect Undo can't take back", () => {
    const { tools } = fakePanel();
    const confirm = tools.find((tool) => tool.name === "run_setting_action")!.confirm!;
    const press = (action: string) => confirm({ panel_id: "3D!c", path: ["layers"], action })!;
    expect(press("add-grid").ask).toBeUndefined();
    expect(press("forget-saved").ask).toBe(true);
    expect(press("clear-offline-maps").ask).toBe(true);
    // Not there yet, but it may be once the button is pressed.
    expect(press("Appears later").ask).toBe(true);
    // Named by its label, it is the same button.
    expect(press("Forget saved sources").ask).toBe(true);
  });

  it("refuses values a row doesn't take, and changes nothing then", async () => {
    const { run, config } = fakePanel();
    await expect(
      run("change_settings", {
        panel_id: "3D!c",
        changes: [
          { path: ["view", "distance"], value: 5 },
          { path: ["view", "distance"], value: -1 },
        ],
      }),
    ).rejects.toThrow('["view","distance"] takes number 0 to …, not -1');
    await expect(
      run("change_settings", { panel_id: "3D!c", changes: [{ path: ["view"], value: 1 }] }),
    ).rejects.toThrow("that's a group");
    await expect(
      run("run_setting_action", { panel_id: "3D!c", path: ["layers"], action: "add-plane" }),
    ).rejects.toThrow('its buttons: "add-grid" (Add grid)');
    expect(config().distance).toBe(20);
  });

  it("refuses raw config of another kind, and undoes keys the panel doesn't read", async () => {
    const { run, config, tools } = fakePanel();
    await expect(
      run("update_panel_config", { panel_id: "3D!c", config: { distance: "far" } }),
    ).rejects.toThrow('distance is a number like 20, not "far"');

    await expect(
      run("update_panel_config", {
        panel_id: "3D!c",
        config: { planes: { plane: { type: "grid", size: [10, 10] } }, distance: 30 },
      }),
    ).rejects.toThrow(
      /^Undone planes: new top-level keys that .* doesn't read .* The other keys were saved\..*change_settings/,
    );
    // Only the new key is undone, gone from the config: a known key sent with it stays
    expect(config()).not.toHaveProperty("planes");
    expect(config().distance).toBe(30);

    // A new key that shows only once a known key sent with it is set stays
    await run("update_panel_config", { panel_id: "3D!c", config: { distance: 20 } });
    await run("update_panel_config", { panel_id: "3D!c", config: { distance: 40, far: 5 } });
    expect(config()).toMatchObject({ distance: 40, far: 5 });

    // Known values that don't change redraw nothing: the new key goes in without waiting
    await run("update_panel_config", { panel_id: "3D!c", config: { distance: 30 } });
    delete (config() as { far?: number }).far;
    const start = Date.now();
    await run("update_panel_config", { panel_id: "3D!c", config: { distance: 30, far: 6 } });
    expect(Date.now() - start).toBeLessThan(1000);
    expect(config()).toMatchObject({ distance: 30, far: 6 });

    // Cancelled while the known keys redraw: they stay, the new key isn't written
    delete (config() as { far?: number }).far;
    const cancelled = new AbortController();
    cancelled.abort();
    await expect(
      tools
        .find((tool) => tool.name === "update_panel_config")!
        .run({ panel_id: "3D!c", config: { distance: 50, far: 7 } }, cancelled.signal),
    ).rejects.toThrow();
    expect(config()).toMatchObject({ distance: 50 });
    expect(config()).not.toHaveProperty("far");

    // Entries of a known key stay even when the panel doesn't draw them (yet), like a topic
    // whose messages haven't loaded.
    await run("update_panel_config", {
      panel_id: "3D!c",
      config: { layers: { later: { layerId: "unloaded", size: 3, position: [0, 0, 0] } } },
    });
    expect(Object.keys(config().layers)).toEqual(["later"]);
  });

  it("tells how to change a panel in its guide, with its raw config keys", async () => {
    const { run } = fakePanel();
    const docs = (await run("get_panel_docs", { panel_type: "3D" })) as string;
    expect(docs).toContain("In this layout: 3D!c.");
    expect(docs).toContain("distance: number, layers: object");
  });
});

describe("record_clip", () => {
  it("records panels made just for the clip outside the layout and reports what each got", async () => {
    const layout: LayoutData = {
      ...data,
      configById: { "Plot!a": { paths: [{ value: "/odom.speed" }] } },
      layout: { panels: ["Plot!a"] },
    };
    const actions = {
      getCurrentLayoutState: () => ({ selectedLayout: { id: "l", data: layout } }),
      savePanelConfigs: vi.fn(),
      addPanel: vi.fn(),
    } as unknown as CurrentLayoutActions;
    const setSubscriptions = vi.fn();
    let emit: ((state: MessagePipelineContext) => void) | undefined;
    const tools = createLayoutTools({
      actions,
      panelCatalog: {
        getPanels: () => [],
        getPanelByType: (type) => ({ type, title: type, module: vi.fn() }),
      },
      getPipeline: () =>
        ({
          sortedTopics: [
            { name: "/odom", schemaName: "Odom" },
            { name: "/camera", schemaName: "Image" },
          ],
          playerState: { activeData: { isPlaying: false } },
          startPlayback: vi.fn(),
          pausePlayback: vi.fn(),
          setSubscriptions,
        }) as unknown as MessagePipelineContext,
      subscribePipeline: (fn) => {
        emit = fn;
        return () => {
          emit = undefined;
        };
      },
      layoutManager: noLayouts,
      getScriptDiagnostics: () => undefined,
      vision: false,
      getSettingsTree: () => undefined,
      showSetting: vi.fn(),
      sidebarActions,
    });
    // What ClipPanels draws: the clip's own panels in the page.
    const drawn: HTMLElement[] = [];
    const unsubscribe = useClipPanels.subscribe(({ layout: clipLayout }) => {
      for (const id of Object.keys(clipLayout?.configById ?? {})) {
        const element = document.createElement("div");
        element.dataset.panelId = id;
        document.body.append(element);
        drawn.push(element);
      }
    });
    let clipConfigs: Record<string, unknown> | undefined;
    vi.mocked(recordClip).mockImplementation(async (_stage, { onStart }) => {
      clipConfigs = useClipPanels.getState().layout?.configById;
      onStart();
      emit!({
        playerState: {
          activeData: {
            messages: [
              { topic: "/odom", message: { speed: 4.2 } },
              { topic: "/odom", message: { speed: 4.5 } },
            ],
          },
        },
      } as unknown as MessagePipelineContext);
      return new Blob();
    });

    const result = (await tools
      .find((tool) => tool.name === "record_clip")!
      .run(
        {
          panels: [
            { paths: ["/camera"], panel_type: "Image", title: "Front" },
            { panel_id: "Plot!a" },
          ],
          format: "9:16",
        },
        new AbortController().signal,
      )) as { text: string };
    unsubscribe();
    drawn.forEach((element) => {
      element.remove();
    });

    // The clip's panel had a layout of its own, and the user's layout was never touched.
    const [madeId] = Object.keys(clipConfigs ?? {});
    expect(madeId).toMatch(/^Image!/);
    expect(clipConfigs?.[madeId!]).toEqual({ [PANEL_TITLE_CONFIG_KEY]: "Front" });
    expect(actions.addPanel).not.toHaveBeenCalled();
    expect(actions.savePanelConfigs).not.toHaveBeenCalled();
    expect(useClipPanels.getState().layout).toBeUndefined();
    expect(vi.mocked(recordClip).mock.calls[0]![0]).toEqual({
      format: "9:16",
      arrangement: "vertical",
      panelIds: [madeId, "Plot!a"],
    });
    // The panels' topics flowed while recording, and stopped after.
    expect(setSubscriptions.mock.calls.map(([, subs]) => subs)).toEqual([
      [
        { topic: "/camera", preloadType: "partial" },
        { topic: "/odom", preloadType: "partial" },
      ],
      [],
    ]);
    expect(result.text).toContain("The panels made for it are gone again.");
    expect(result.text).toContain(
      [
        "What each panel got during the clip:",
        "- Front (made for the clip): /camera: no messages during the clip, so it showed no new data",
        "- Plot (Plot!a): /odom.speed: 2 messages, last 4.5",
      ].join("\n"),
    );
  });
});
