// SPDX-License-Identifier: MPL-2.0

import { SettingsTree } from "@lichtblick/suite";
import { MessagePipelineContext } from "@lichtblick/suite-base/components/MessagePipeline";
import { CurrentLayoutActions } from "@lichtblick/suite-base/context/CurrentLayoutContext";
import { LayoutData } from "@lichtblick/suite-base/context/CurrentLayoutContext/actions";
import { PanelCatalog } from "@lichtblick/suite-base/context/PanelCatalogContext";
import { PANEL_TITLE_CONFIG_KEY } from "@lichtblick/suite-base/util/layout";

import { createLayoutTools } from "./layoutTools";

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
  const actions = {
    getCurrentLayoutState: () => ({ selectedLayout: { id: "l", data: layout } }),
    savePanelConfigs: vi.fn(),
    changePanelLayout: vi.fn(),
    closePanel: vi.fn(),
    addPanel: vi.fn(),
  } as unknown as CurrentLayoutActions;
  const panelCatalog: PanelCatalog = {
    getPanels: () => [],
    getPanelByType: (type) => ({ type, title: type, module: vi.fn() }),
  };
  const tools = createLayoutTools({
    actions,
    panelCatalog,
    getPipeline: () =>
      ({ sortedTopics: [{ name: "/a", schemaName: "S" }] }) as unknown as MessagePipelineContext,
    getScriptDiagnostics: () => undefined,
    vision: false,
    getSettingsTree: (id) => (id === "Plot!a" ? settingsTree : undefined),
    showSetting,
  });
  const run = async (name: string, input: Record<string, unknown>) =>
    await tools.find((tool) => tool.name === name)!.run(input, new AbortController().signal);
  return { actions, run, showSetting, tools };
}

describe("layout tools", () => {
  it("asks before every change, never before reading", () => {
    const { tools } = setup();
    const writes = tools.filter((tool) => tool.confirm).map((tool) => tool.name);
    expect(writes).not.toContain("get_layout");
    expect(writes).toContain("close_panel");
    expect(tools.find((t) => t.name === "close_panel")!.confirm!({ panel_id: "Plot!a" })).toEqual({
      summary: "Close Plot",
    });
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

  it("still changes a layout that already holds a panel twice", async () => {
    const { actions, run } = setup({
      ...data,
      layout: { direction: "row", children: [{ panels: ["Plot!a"] }, { panels: ["Plot!a"] }] },
    });
    await run("update_panel_config", { panel_id: "Plot!a", config: { title: "Speed" } });
    expect(actions.savePanelConfigs).toHaveBeenCalledTimes(1);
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
        '["general","showLegend"] General › Show legend = true: Legend',
        '["general","axis"] General › Axis (hidden)',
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
