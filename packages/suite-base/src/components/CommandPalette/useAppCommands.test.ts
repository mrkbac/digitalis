/** @jest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";

import { AppMenu } from "@digitalis/suite-base/components/AppBar/AppMenu";
import {
  APP_SHORTCUTS,
  PLAYBACK_SHORTCUTS,
} from "@digitalis/suite-base/components/KeyboardShortcuts/appShortcuts";
import {
  MessagePipelineContext,
  useMessagePipeline,
} from "@digitalis/suite-base/components/MessagePipeline";
import {
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
  useSelectedPanels,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { ChangePanelLayoutPayload } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { useLayoutManager } from "@digitalis/suite-base/context/LayoutManagerContext";
import { PanelInfo, usePanelCatalog } from "@digitalis/suite-base/context/PanelCatalogContext";
import { usePlayerSelection } from "@digitalis/suite-base/context/PlayerSelectionContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import { useInstallPrompt } from "@digitalis/suite-base/hooks/useInstallPrompt";
import { useLayoutTransfer } from "@digitalis/suite-base/hooks/useLayoutTransfer";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import { LayoutNode } from "@digitalis/suite-base/types/layouts";
import { findGroup, getPanelIds } from "@digitalis/suite-base/util/layoutTree";

import { Command, rankCommands } from "./commands";
import { Confirm, useAppCommands } from "./useAppCommands";

vi.mock("@digitalis/suite-base/components/MessagePipeline");
vi.mock("@digitalis/suite-base/context/CurrentLayoutContext");
vi.mock("@digitalis/suite-base/context/LayoutManagerContext");
vi.mock("@digitalis/suite-base/context/PanelCatalogContext");
vi.mock("@digitalis/suite-base/context/PlayerSelectionContext");
vi.mock("@digitalis/suite-base/hooks/useCheckForUpdates", () => ({
  useCheckForUpdates: () => vi.fn(),
}));
vi.mock("@digitalis/suite-base/hooks/useInstallPrompt");
vi.mock("@digitalis/suite-base/components/ExportRecordingDialog/exportSource", () => ({
  useExportSource: () => ({}),
}));
vi.mock("@digitalis/suite-base/hooks/useShareLink", () => ({
  useShareLink: () => ({ availability: "none", copyLink: async () => {} }),
}));
vi.mock("@digitalis/suite-base/context/Workspace/WorkspaceContext");
vi.mock("@digitalis/suite-base/context/Workspace/useWorkspaceActions");
vi.mock("@digitalis/suite-base/hooks/useAddPanel");
vi.mock("@digitalis/suite-base/components/LayoutTemplates", () => ({
  useLayoutTemplateCommands: () => [],
}));
vi.mock("@digitalis/suite-base/hooks/useLayoutTransfer");
vi.mock("@digitalis/suite-base/components/ColorSchemeThemeProvider", () => ({
  useToggleColorScheme: () => vi.fn(),
}));

// Two tabs in one group; the Plot panel's tab is in the background
const layout: LayoutNode = {
  direction: "row",
  children: [{ panels: ["Plot!a"] }, { panels: ["Log!b", "Plot!c"], active: "Log!b" }],
};

describe("useAppCommands", () => {
  const setSelectedLayoutId = vi.fn();
  const changePanelLayout = vi.fn<(payload: ChangePanelLayoutPayload) => void>();
  const setSelectedPanelIds = vi.fn();
  const addLayoutPanel = vi.fn();
  const closePanel = vi.fn();
  const savePanelConfigs = vi.fn();
  const swapPanel = vi.fn();
  const openPanelSettings = vi.fn();
  const confirm = vi.fn<Confirm>();
  // The layout at the time a command runs
  let currentLayout: LayoutNode;
  let currentConfigs: Record<string, Record<string, unknown>>;

  beforeEach(() => {
    vi.clearAllMocks();
    currentLayout = layout;
    currentConfigs = {};
    vi.mocked(usePlayerSelection).mockReturnValue({
      availableSources: [],
      recentSources: [],
      selectRecent: vi.fn(),
    } as unknown as ReturnType<typeof usePlayerSelection>);
    vi.mocked(useWorkspaceActions).mockReturnValue({
      dialogActions: { openFile: { open: vi.fn() }, dataSource: { open: vi.fn() } },
      sidebarActions: { left: { selectItem: vi.fn() } },
      openPanelSettings,
    } as unknown as ReturnType<typeof useWorkspaceActions>);
    vi.mocked(useCurrentLayoutActions).mockReturnValue({
      setSelectedLayoutId,
      changePanelLayout,
      addPanel: addLayoutPanel,
      closePanel,
      savePanelConfigs,
      swapPanel,
      getCurrentLayoutState: () => ({
        selectedLayout: { data: { layout: currentLayout, configById: currentConfigs } },
      }),
    } as unknown as ReturnType<typeof useCurrentLayoutActions>);
    vi.mocked(useLayoutManager).mockReturnValue({
      // Still loading, which the other commands don't wait for
      getLayouts: async () => await new Promise(() => {}),
    } as unknown as ReturnType<typeof useLayoutManager>);
    vi.mocked(useSelectedPanels).mockReturnValue({
      selectedPanelIds: ["Plot!a"],
      setSelectedPanelIds,
    } as unknown as ReturnType<typeof useSelectedPanels>);
    vi.mocked(useCurrentLayoutSelector).mockReturnValue({
      data: { layout, configById: {} },
    });
    vi.mocked(usePanelCatalog).mockReturnValue({
      getPanels: () => [],
      getPanelByType: () => undefined,
    });
    vi.mocked(useLayoutTransfer).mockReturnValue(
      {} as unknown as ReturnType<typeof useLayoutTransfer>,
    );
  });

  async function renderCommands() {
    const { result } = renderHook(() => useAppCommands({ confirm }));
    // Loads the layouts and the selected panel's buttons
    await act(async () => {});
    return result;
  }

  async function pick(parentId: string, panelId: string, beforeRun = () => {}) {
    const result = await renderCommands();
    const parent = result.current.commands.find((command) => command.id === parentId)!;
    const children = await parent.children!();
    const child = children.find((command: Command) => command.id === `${parentId}.${panelId}`)!;
    beforeRun();
    child.run!();
  }

  it("offers every layout at the root once something is typed", async () => {
    vi.mocked(useLayoutManager).mockReturnValue({
      getLayouts: async () => [
        { id: "2", name: "Perception" },
        { id: "1", name: "Localization" },
      ],
    } as unknown as ReturnType<typeof useLayoutManager>);
    const result = await renderCommands();
    const titles = (query: string) =>
      rankCommands(result.current.commands, query, []).map(({ command }) => command.title);
    await waitFor(() => {
      expect(titles("percep")[0]).toBe("Perception");
    });
    expect(titles("")).not.toContain("Perception");

    result.current.commands.find(({ title }) => title === "Perception")!.run!();
    expect(setSelectedLayoutId).toHaveBeenCalledExactlyOnceWith("2");
  });

  it.each(["panel.focus", "panel.settings"])(
    "%s brings a panel in a background tab to front",
    async (command) => {
      await pick(command, "Plot!c");

      const newLayout = vi.mocked(changePanelLayout).mock.lastCall?.[0].layout;
      expect(findGroup(newLayout, "Plot!c")?.active).toBe("Plot!c");
      expect(getPanelIds(newLayout)).toEqual(getPanelIds(layout));
      expect(setSelectedPanelIds).toHaveBeenLastCalledWith(["Plot!c"]);
    },
  );

  it("uses the layout at the time the panel is picked", async () => {
    const withNewPanel: LayoutNode = {
      direction: "row",
      children: [{ panels: ["Plot!a", "Map!d"] }, { panels: ["Log!b", "Plot!c"], active: "Log!b" }],
    };
    await pick("panel.focus", "Plot!c", () => {
      currentLayout = withNewPanel;
    });
    const newLayout = vi.mocked(changePanelLayout).mock.lastCall?.[0].layout;
    expect(getPanelIds(newLayout)).toContain("Map!d");
    expect(findGroup(newLayout, "Plot!c")?.active).toBe("Plot!c");
  });

  it.each(["panel.focus", "panel.settings"])(
    "%s does nothing for a panel removed meanwhile",
    async (command) => {
      await pick(command, "Plot!c", () => {
        currentLayout = { panels: ["Plot!a"] };
      });
      expect(changePanelLayout).not.toHaveBeenCalled();
      expect(setSelectedPanelIds).not.toHaveBeenCalled();
      expect(openPanelSettings).not.toHaveBeenCalled();
    },
  );

  it("opens what's new in settings", async () => {
    const openPreferences = vi.fn();
    vi.mocked(useWorkspaceActions).mockReturnValue({
      dialogActions: {
        openFile: { open: vi.fn() },
        dataSource: { open: vi.fn() },
        preferences: { open: openPreferences },
      },
      sidebarActions: { left: { selectItem: vi.fn() } },
      openPanelSettings,
    } as unknown as ReturnType<typeof useWorkspaceActions>);
    const result = await renderCommands();

    result.current.commands.find((command) => command.id === "help.whatsNew")!.run!();

    expect(openPreferences).toHaveBeenCalledWith("changelog");
  });

  it("opens settings for a revealed panel", async () => {
    await pick("panel.settings", "Plot!c");
    expect(openPanelSettings).toHaveBeenCalledTimes(1);
  });

  it("offers to add a panel next to the selected panel", async () => {
    // Given a catalog with a Map panel while the Plot!a panel is selected
    vi.mocked(usePanelCatalog).mockReturnValue({
      getPanels: () => [{ type: "map", title: "Map", module: vi.fn() }],
      getPanelByType: () => undefined,
    });
    const result = await renderCommands();

    // When picking "to the right of" from the root add-panel command's actions
    const add = result.current.commands.find((cmd) => cmd.id === "panel.add.map")!;
    const place = add.actions!().find((cmd) => cmd.id === "panel.add.map.place.right-of")!;
    place.run!();

    // Then the panel is added next to the selected one
    expect(addLayoutPanel).toHaveBeenCalledWith(
      expect.objectContaining({ position: "right", targetPanelId: "Plot!a" }),
    );
    expect(addLayoutPanel.mock.lastCall?.[0].id).toMatch(/^map!/);
  });

  it("keeps the panel selected after pressing one of its buttons", async () => {
    vi.mocked(usePanelCatalog).mockReturnValue({
      getPanels: () => [],
      getPanelByType: () =>
        ({
          title: "Map",
          docs: async () => ({
            default: { buttons: [{ id: "mapZoomIn", placement: "overlay", icon: () => null }] },
          }),
        }) as unknown as PanelInfo,
    });
    const press = vi.fn();
    render(
      createElement(
        "div",
        { "data-panel-id": "Plot!a" },
        createElement("button", { "aria-label": "Zoom in", onClick: press }),
      ),
    );
    const result = await renderCommands();
    result.current.commands.find(({ id }) => id === "panel.button.mapZoomIn")!.run!();

    expect(press).toHaveBeenCalledOnce();
    expect(setSelectedPanelIds).toHaveBeenLastCalledWith(["Plot!a"]);
  });

  it("closes a panel from its actions", async () => {
    const result = await renderCommands();
    const focus = result.current.commands.find((cmd) => cmd.id === "panel.focus")!;
    const panel = (await focus.children!()).find((cmd) => cmd.id === "panel.focus.Plot!c")!;

    panel.actions!().find((cmd) => cmd.id.endsWith(".close"))!.run!();

    expect(closePanel).toHaveBeenCalledWith({ id: "Plot!c" });
  });

  it("shows a topic in the selected panel of the same type", async () => {
    // Given a selected Image panel showing another topic, and an image topic in the data
    vi.mocked(useSelectedPanels).mockReturnValue({
      selectedPanelIds: ["Image!a"],
      setSelectedPanelIds,
    } as unknown as ReturnType<typeof useSelectedPanels>);
    vi.mocked(useMessagePipeline).mockImplementation((selector) =>
      selector({
        playerState: {
          activeData: { topics: [{ name: "/cam", schemaName: "sensor_msgs/msg/Image" }] },
        },
      } as unknown as MessagePipelineContext),
    );
    currentConfigs = { "Image!a": { imageMode: { imageTopic: "/old", calibrationTopic: "/c" } } };
    const result = await renderCommands();

    // When picking the topic in the Image panel
    const open = result.current.commands.find((cmd) => cmd.id === "topic.open")!;
    const items = await open.children!();
    items.find((cmd) => cmd.id === "topic.open.Image./cam")!.run!();

    // Then the selected panel is replaced in place with the new topic, keeping its other
    // settings (the Image panel only reads its config on mount), and stays selected
    const swap = swapPanel.mock.lastCall?.[0];
    expect(swap).toMatchObject({
      originalId: "Image!a",
      type: "Image",
      config: { imageMode: { imageTopic: "/cam", calibrationTopic: "/c" } },
    });
    expect(setSelectedPanelIds).toHaveBeenLastCalledWith([swap.newId]);
    expect(addLayoutPanel).not.toHaveBeenCalled();
  });

  describe("current layout", () => {
    const overwriteLayout = vi.fn(async () => {});
    const revertLayout = vi.fn(async () => {});

    async function renderWithChangedLayout(permission: string) {
      const saved = {
        id: "1",
        name: "Perception",
        permission,
        baseline: { data: {} },
        working: { data: {} },
      };
      vi.mocked(useLayoutManager).mockReturnValue({
        isOnline: true,
        getLayouts: async () => [saved],
        overwriteLayout,
        revertLayout,
      } as unknown as ReturnType<typeof useLayoutManager>);
      vi.mocked(useCurrentLayoutSelector).mockReturnValue({
        id: "1",
        data: { layout, configById: {} },
      });
      const { commands } = (await renderCommands()).current;
      return async (id: string) => {
        await act(async () => {
          commands.find((command) => command.id === id)!.run!();
        });
      };
    }

    it("reverts changes only once confirmed", async () => {
      const run = await renderWithChangedLayout("CREATOR_WRITE");
      confirm.mockResolvedValueOnce("cancel");
      await run("layout.revert");
      expect(revertLayout).not.toHaveBeenCalled();

      confirm.mockResolvedValueOnce("ok");
      await run("layout.revert");
      expect(revertLayout).toHaveBeenCalledExactlyOnceWith({ id: "1" });
    });

    it("saves a personal layout at once and asks for a shared one", async () => {
      const savePersonal = await renderWithChangedLayout("CREATOR_WRITE");
      await savePersonal("layout.save");
      expect(confirm).not.toHaveBeenCalled();
      expect(overwriteLayout).toHaveBeenCalledTimes(1);
      cleanup();

      const saveShared = await renderWithChangedLayout("ORG_WRITE");
      confirm.mockResolvedValueOnce("cancel");
      await saveShared("layout.save");
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(overwriteLayout).toHaveBeenCalledTimes(1);
    });
  });

  /**
   * Whatever has a menu item or a keyboard shortcut should be in the palette too. When one of these
   * tests fails for a new action, add a command for it here or say why it has none.
   */
  describe("covers", () => {
    const MENU_COMMANDS: Record<string, string> = {
      open: "open.dialog",
      "open-local-file": "open.file",
      "compare-recordings": "open.compare",
      "export-recording": "open.export",
      "live-recordings": "open.live-recordings",
      "recent-1": "open.recent",
      "import-layout": "layout.import",
      "export-layout": "layout.export",
      "keyboard-shortcuts": "help.shortcuts",
      "panel-guide": "help.panelGuide",
      settings: "view.settings",
      extensions: "view.extensions",
      demo: "open.demo",
      "whats-new": "help.whatsNew",
      about: "help.about",
      "check-for-updates": "help.checkForUpdates",
      "install-app": "help.installApp",
    };
    // `offeredBy` a component with useContributeCommands, tested there
    const SHORTCUT_COMMANDS: Record<
      string,
      string | { offeredBy: string } | { notNeeded: string }
    > = {
      "app.commandPalette": { notNeeded: "opens the palette itself" },
      "app.showShortcuts": "help.shortcuts",
      "app.openFile": "open.file",
      "app.openConnection": "open.dialog",
      "app.toggleLeftSidebar": "view.left-sidebar",
      "app.toggleRightSidebar": "view.right-sidebar",
      "app.focusAgent": { offeredBy: "Workspace" },
      "app.togglePanelSettings": "view.panel-settings",
      "app.toggleTheme": "view.toggle-theme",
      "app.selectAllPanels": "panel.select-all",
      "app.panelQuickActions": { notNeeded: "held down while clicking panels" },
      "app.exitFullscreen": { notNeeded: "Escape closes the palette first" },
      "app.nextCompareSide": { offeredBy: "CompareProvider" },
      "playback.playPause": "playback.toggle",
      "playback.stepBackward": { offeredBy: "PlaybackControls" },
      "playback.stepForward": { offeredBy: "PlaybackControls" },
      "playback.stepSmall": { notNeeded: "typing +0.01 seeks by any time" },
      "playback.stepBig": { notNeeded: "typing +1 seeks by any time" },
      "playback.slower": "playback.speed",
      "playback.faster": "playback.speed",
      "playback.seekStart": "playback.start",
      "playback.seekEnd": "playback.end",
      "playback.goTo": { offeredBy: "GoToHost" },
      "playback.goToPrevious": { notNeeded: "only while the Go to box is open" },
      "playback.trimIn": { offeredBy: "PlaybackControls" },
      "playback.trimOut": { offeredBy: "PlaybackControls" },
    };

    beforeEach(() => {
      vi.mocked(useInstallPrompt).mockReturnValue(vi.fn());
      vi.mocked(usePlayerSelection).mockReturnValue({
        availableSources: [],
        recentSources: [{ id: "1", title: "example.mcap" }],
        selectRecent: vi.fn(),
      } as unknown as ReturnType<typeof usePlayerSelection>);
      const time = { sec: 0, nsec: 0 };
      vi.mocked(useMessagePipeline).mockImplementation((selector) =>
        selector({
          playerState: {
            presence: PlayerPresence.PRESENT,
            activeData: { startTime: time, currentTime: time, endTime: time },
          },
          startPlayback: vi.fn(),
          pausePlayback: vi.fn(),
          seekPlayback: vi.fn(),
          setPlaybackSpeed: vi.fn(),
        } as unknown as MessagePipelineContext),
      );
    });

    it("every item of the app menu", async () => {
      const ids = new Set((await renderCommands()).current.commands.map(({ id }) => id));
      render(createElement(AppMenu, { open: true, handleClose: vi.fn() }));
      const missing = screen
        .getAllByTestId(/^menu-item-/)
        .map((element) => element.dataset.testid!.slice("menu-item-".length))
        // Undo and redo have the same id in both
        .filter((key) => key !== "command-palette" && !ids.has(MENU_COMMANDS[key] ?? key));
      expect(missing).toEqual([]);
    });

    it("every keyboard shortcut", async () => {
      const ids = new Set((await renderCommands()).current.commands.map(({ id }) => id));
      const missing = [...APP_SHORTCUTS, ...PLAYBACK_SHORTCUTS]
        .map(({ id }) => id)
        .filter((id) => {
          const command = SHORTCUT_COMMANDS[id];
          return command == undefined || (typeof command === "string" && !ids.has(command));
        });
      expect(missing).toEqual([]);
    });
  });
});
