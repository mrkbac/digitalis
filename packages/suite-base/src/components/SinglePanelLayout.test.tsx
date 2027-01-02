/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";

import { CompareCopyContext } from "@digitalis/suite-base/components/Compare/ComparedPanel";
import { MessagePipelineProvider } from "@digitalis/suite-base/components/MessagePipeline";
import Panel from "@digitalis/suite-base/components/Panel";
import PanelLayout from "@digitalis/suite-base/components/PanelLayout";
import PanelSettings from "@digitalis/suite-base/components/PanelSettings";
import PanelToolbar from "@digitalis/suite-base/components/PanelToolbar";
import AppConfigurationContext from "@digitalis/suite-base/context/AppConfigurationContext";
import {
  LayoutState,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
  useSelectedPanels,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import PanelCatalogContext, {
  PanelCatalog,
  PanelInfo,
} from "@digitalis/suite-base/context/PanelCatalogContext";
import {
  WorkspaceContextStore,
  useWorkspaceStore,
} from "@digitalis/suite-base/context/Workspace/WorkspaceContext";
import { useWorkspaceActions } from "@digitalis/suite-base/context/Workspace/useWorkspaceActions";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import ExtensionCatalogProvider from "@digitalis/suite-base/providers/ExtensionCatalogProvider/ExtensionCatalogProvider";
import { PanelStateContextProvider } from "@digitalis/suite-base/providers/PanelStateContextProvider";
import WorkspaceContextProvider from "@digitalis/suite-base/providers/WorkspaceContextProvider";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { getPanelIds } from "@digitalis/suite-base/util/layoutTree";
import { makeMockAppConfiguration } from "@digitalis/suite-base/util/makeMockAppConfiguration";

import SinglePanelLayout from "./SinglePanelLayout";

let narrowWindow = false;
vi.mock("@digitalis/suite-base/hooks/useNarrowWindow", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNarrowWindow: () => narrowWindow,
}));

function textPanel(type: string): PanelInfo {
  return {
    type,
    title: type,
    module: async () => ({
      default: Panel(
        Object.assign(
          () => (
            <>
              <PanelToolbar />
              <div>{`${type} content`}</div>
            </>
          ),
          { panelType: type, defaultConfig: {} },
        ),
      ),
    }),
  };
}

// A secondary compare copy, whose toolbar has controls and icons of its own
const copyPanel: PanelInfo = {
  type: "Copy",
  title: "Copy",
  module: async () => ({
    default: Panel(
      Object.assign(
        () => (
          <CompareCopyContext.Provider value={{ secondary: true }}>
            <PanelToolbar additionalIcons={<button>Copy icon</button>}>
              <span>Copy controls</span>
            </PanelToolbar>
          </CompareCopyContext.Provider>
        ),
        { panelType: "Copy", defaultConfig: {} },
      ),
    ),
  }),
};

const panels: PanelInfo[] = [
  textPanel("A"),
  { ...textPanel("B"), runsHidden: (config) => config.alerts === true },
  copyPanel,
];
const catalog: PanelCatalog = {
  getPanels: () => panels,
  getPanelByType: (type) => panels.find((info) => info.type === type),
};

// Panel B sits in the second tab of a Tab panel: it gets a tab all the same.
const layoutData: Partial<LayoutData> = {
  layout: { panels: ["A!1", "Tab!t"] },
  configById: {
    "Tab!t": {
      activeTabIdx: 0,
      tabs: [{ title: "One" }, { title: "Two", layout: { panels: ["B!1"] } }],
    },
  },
};

const selectSavedLayout = (state: LayoutState) => state.selectedLayout?.data?.layout;
let savedLayout: unknown;
let layoutActions: ReturnType<typeof useCurrentLayoutActions> | undefined;
let selectPanels: ((ids: string[]) => void) | undefined;
let selectedIds: readonly string[] = [];
function SavedLayoutSpy() {
  savedLayout = useCurrentLayoutSelector(selectSavedLayout);
  layoutActions = useCurrentLayoutActions();
  const selected = useSelectedPanels();
  selectPanels = selected.setSelectedPanelIds;
  selectedIds = selected.selectedPanelIds;
  return undefined;
}

function Wrapper({ children }: React.PropsWithChildren) {
  const [config] = useState(() => makeMockAppConfiguration());
  return (
    <ThemeProvider isDark>
      <WorkspaceContextProvider>
        <AppConfigurationContext.Provider value={config}>
          <MockCurrentLayoutProvider initialState={layoutData}>
            <MessagePipelineProvider>
              <PanelStateContextProvider>
                <ExtensionCatalogProvider loaders={[]}>
                  <PanelCatalogContext.Provider value={catalog}>
                    {children}
                  </PanelCatalogContext.Provider>
                </ExtensionCatalogProvider>
              </PanelStateContextProvider>
            </MessagePipelineProvider>
          </MockCurrentLayoutProvider>
        </AppConfigurationContext.Provider>
      </WorkspaceContextProvider>
    </ThemeProvider>
  );
}

describe("SinglePanelLayout", () => {
  afterEach(() => {
    narrowWindow = false;
  });

  beforeEach(() => {
    localStorage.clear();
    // jsdom can't parse the panels' @container CSS
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("shows one panel at a time, lists nested panels, and keeps the saved layout", async () => {
    render(
      <>
        <SavedLayoutSpy />
        <SinglePanelLayout />
      </>,
      { wrapper: Wrapper },
    );

    // Every panel gets a tab, Tab panels themselves don't
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["A", "B", "Add panel"]);
    await screen.findByText("A content");
    expect(screen.queryByText("B content")).toBeNull();

    fireEvent.click(tabs[1]!);

    await screen.findByText("B content");
    expect(localStorage.getItem("digitalis.singlePanelLayout.shown")).toBe('"B!1"');
    expect(savedLayout).toEqual(layoutData.layout);
  });

  it("runs a hidden panel that has to, and keeps it when it is shown", async () => {
    render(
      <>
        <SavedLayoutSpy />
        <SinglePanelLayout />
      </>,
      { wrapper: Wrapper },
    );
    await screen.findByText("A content");

    act(() => {
      layoutActions!.savePanelConfigs({ configs: [{ id: "B!1", config: { alerts: true } }] });
    });
    const content = await screen.findByText("B content");
    expect(screen.getByText("A content").closest("[class*=layout]")?.contains(content)).toBe(false);
    // Its controls stay out of the bar
    expect(screen.getAllByRole("button", { name: "More" })).toHaveLength(1);

    fireEvent.click(screen.getAllByRole("tab")[1]!);
    await waitFor(() => {
      expect(screen.queryByText("A content")).toBeNull();
    });
    // The same one, not mounted anew
    expect(screen.getByText("B content")).toBe(content);
    expect(savedLayout).toEqual(layoutData.layout);
  });

  it("keeps showing the same place when Change panel swaps the shown panel", async () => {
    render(
      <>
        <SavedLayoutSpy />
        <SinglePanelLayout />
      </>,
      { wrapper: Wrapper },
    );
    fireEvent.click(screen.getAllByRole("tab")[1]!);
    await screen.findByText("B content");

    act(() => {
      layoutActions!.swapPanel({ originalId: "B!1", type: "A", config: {} });
    });

    // The new panel replaced B in the second tab, not the first panel of the layout
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["A", "A", "Add panel"]);
    expect(tabs[1]!.getAttribute("aria-selected")).toBe("true");
    await waitFor(() => {
      expect(localStorage.getItem("digitalis.singlePanelLayout.shown")).not.toBe('"B!1"');
    });
  });

  it("puts the panel's controls in the bottom bar instead of a title row", async () => {
    render(<SinglePanelLayout />, { wrapper: Wrapper });
    await screen.findByText("A content");
    expect(screen.queryByTestId("mosaic-drag-handle")).toBeNull();
    expect(screen.getByTestId("panel-menu").closest("[role=tablist]")).toBeNull();
    expect(screen.getByRole("button", { name: "All panels" })).toBeTruthy();
  });

  it("has only the shown panel's controls in the bar, with Panel settings in More", async () => {
    render(<SinglePanelLayout />, { wrapper: Wrapper });
    await screen.findByText("A content");
    fireEvent.click(screen.getAllByRole("tab")[1]!);
    await screen.findByText("B content");

    // A keeps running for a moment after the switch (off screen), but its controls leave the bar
    expect(screen.getAllByTestId("panel-menu")).toHaveLength(1);
    // No gear in the bar: settings is the first item of More
    expect(screen.queryByRole("button", { name: "Panel settings" })).toBeNull();
    fireEvent.click(screen.getByTestId("panel-menu"));
    const items = await screen.findAllByRole("menuitem");
    expect(items[0]!.textContent).toBe("Panel settings");
  });

  it("selects the panel it shows, from a tab or the overview", async () => {
    render(
      <>
        <SavedLayoutSpy />
        <SinglePanelLayout />
      </>,
      { wrapper: Wrapper },
    );
    await screen.findByText("A content");
    act(() => {
      selectPanels!(["A!1"]);
    });

    // Selection stays in step, so the settings sidebar follows and selecting A shows A again
    fireEvent.click(screen.getAllByRole("tab")[1]!);
    await screen.findByText("B content");
    expect(selectedIds).toEqual(["B!1"]);

    fireEvent.click(screen.getByRole("button", { name: "All panels" }));
    fireEvent.click(await screen.findByRole("button", { name: "A" }));
    await screen.findByText("A content");
    expect(selectedIds).toEqual(["A!1"]);
  });

  describe("settings sidebar", () => {
    const shownTab = () => screen.getByRole("tab", { selected: true }).textContent;
    const app = ({ isSettingsOpen }: { isSettingsOpen: boolean }) => (
      <>
        <SavedLayoutSpy />
        {isSettingsOpen && <PanelSettings />}
        <SinglePanelLayout />
      </>
    );

    it("opens on the shown panel each time", async () => {
      const { rerender } = render(app({ isSettingsOpen: false }), { wrapper: Wrapper });
      fireEvent.click(screen.getAllByRole("tab")[1]!);
      await screen.findByText("B content");

      // Closing the sidebar deselects the panel, so the second time nothing is selected
      for (let i = 0; i < 2; i++) {
        rerender(app({ isSettingsOpen: true }));
        expect(selectedIds).toEqual(["B!1"]);
        expect(shownTab()).toBe("B");
        rerender(app({ isSettingsOpen: false }));
        expect(selectedIds).toEqual([]);
        expect(shownTab()).toBe("B");
      }
    });

    it("opens on the panel shown again after a reload", async () => {
      localStorage.setItem("digitalis.singlePanelLayout.shown", '"B!1"');
      const { rerender } = render(app({ isSettingsOpen: false }), { wrapper: Wrapper });
      await screen.findByText("B content");

      rerender(app({ isSettingsOpen: true }));
      expect(selectedIds).toEqual(["B!1"]);
      expect(shownTab()).toBe("B");
    });

    it("opens on the panel shown after another layout loads", async () => {
      const { rerender } = render(app({ isSettingsOpen: false }), { wrapper: Wrapper });
      fireEvent.click(screen.getAllByRole("tab")[1]!);
      await screen.findByText("B content");
      act(() => {
        layoutActions!.changePanelLayout({
          layout: { direction: "row", children: [{ panels: ["B!2"] }, { panels: ["A!2"] }] },
        });
        selectPanels!([]);
      });
      expect(shownTab()).toBe("A");

      rerender(app({ isSettingsOpen: true }));
      expect(selectedIds).toEqual(["A!2"]);
      expect(shownTab()).toBe("A");
    });

    it("leaves the settings of another layout, such as a guide demo's, on its own panel", async () => {
      const onSelect = vi.fn();
      function DemoSpy() {
        onSelect(useSelectedPanels().selectedPanelIds);
        return undefined;
      }
      const { rerender } = render(<>{app({ isSettingsOpen: false })}</>, { wrapper: Wrapper });
      await screen.findByText("A content");

      rerender(
        <>
          {app({ isSettingsOpen: false })}
          <MockCurrentLayoutProvider initialState={{ layout: { panels: ["A!demo"] } }}>
            <DemoSpy />
            <PanelSettings />
          </MockCurrentLayoutProvider>
        </>,
      );
      expect(onSelect).toHaveBeenLastCalledWith(["A!demo"]);
    });

    it("follows a panel selected while it is open", async () => {
      render(app({ isSettingsOpen: true }), { wrapper: Wrapper });
      await screen.findByText("A content");
      expect(selectedIds).toEqual(["A!1"]);

      act(() => {
        selectPanels!(["B!1"]);
      });
      await screen.findByText("B content");
      expect(selectedIds).toEqual(["B!1"]);
      expect(shownTab()).toBe("B");
    });
  });

  describe("under a sidebar", () => {
    let sidebars: WorkspaceContextStore["sidebars"] | undefined;
    let sidebarActions: ReturnType<typeof useWorkspaceActions>["sidebarActions"] | undefined;
    function SidebarSpy() {
      sidebars = useWorkspaceStore((store) => store.sidebars);
      ({ sidebarActions } = useWorkspaceActions());
      return undefined;
    }
    const renderUnder = async (open: () => void) => {
      render(
        <>
          <SavedLayoutSpy />
          <SidebarSpy />
          <SinglePanelLayout />
        </>,
        { wrapper: Wrapper },
      );
      await screen.findByText("A content");
      act(open);
    };
    const isOpen = () => sidebars!.left.open || sidebars!.right.open;
    const tapTab = (name: string) => {
      fireEvent.click(screen.getByRole("tab", { name }));
    };

    it("keeps the settings open for the next panel, and closes them on its second tap", async () => {
      await renderUnder(() => {
        sidebarActions!.right.setOpen(false);
        sidebarActions!.left.selectItem("panel-settings");
      });
      tapTab("B");
      expect(selectedIds).toEqual(["B!1"]);
      expect(sidebars!.left).toMatchObject({ open: true, item: "panel-settings" });

      tapTab("B");
      expect(isOpen()).toBe(false);
      expect(screen.getByRole("tab", { selected: true }).textContent).toBe("B");
    });

    it.each([
      {
        side: "left",
        open: () => {
          sidebarActions!.left.selectItem("topics");
        },
      },
      {
        side: "right",
        open: () => {
          sidebarActions!.left.setOpen(false);
          sidebarActions!.right.selectItem("variables");
        },
      },
    ])("closes another page of the $side sidebar to show the panel", async ({ open }) => {
      await renderUnder(open);
      expect(isOpen()).toBe(true);
      tapTab("B");
      expect(isOpen()).toBe(false);
      await screen.findByText("B content");
    });
  });

  it("puts the bar into its container", () => {
    const container = document.body.appendChild(document.createElement("div"));
    render(<SinglePanelLayout barContainer={container} />, { wrapper: Wrapper });
    expect(container.querySelectorAll("[role=tab]")).toHaveLength(3);
    container.remove();
  });

  it("shows the panel that was selected before the window got narrow", async () => {
    const { rerender } = render(<SavedLayoutSpy />, { wrapper: Wrapper });
    act(() => {
      selectPanels!(["B!1"]);
    });
    rerender(
      <>
        <SavedLayoutSpy />
        <SinglePanelLayout />
      </>,
    );
    await screen.findByText("B content");
    expect(selectedIds).toEqual(["B!1"]);
  });

  it("keeps a secondary compare copy's toolbar hidden", async () => {
    render(
      <>
        <SavedLayoutSpy />
        <SinglePanelLayout />
      </>,
      { wrapper: Wrapper },
    );
    await screen.findByText("A content");
    act(() => {
      layoutActions!.swapPanel({ originalId: "A!1", type: "Copy", config: {} });
    });
    const controls = await screen.findByText("Copy controls");
    expect(controls.closest("header")!.style.visibility).toBe("hidden");
  });

  it("keeps a panel's own icons next to its toolbar content", async () => {
    render(
      <>
        <SavedLayoutSpy />
        <SinglePanelLayout />
      </>,
      { wrapper: Wrapper },
    );
    await screen.findByText("A content");
    act(() => {
      layoutActions!.swapPanel({ originalId: "A!1", type: "Copy", config: {} });
    });
    const controls = await screen.findByText("Copy controls");
    expect(controls.closest("header")!.textContent).toContain("Copy icon");
  });

  it("shows a panel once it's selected, e.g. a newly added one", async () => {
    render(
      <>
        <SavedLayoutSpy />
        <SinglePanelLayout />
      </>,
      { wrapper: Wrapper },
    );
    await screen.findByText("A content");
    act(() => {
      selectPanels!(["B!1"]);
    });
    await screen.findByText("B content");
    expect(screen.getAllByRole("tab")[1]!.getAttribute("aria-selected")).toBe("true");
  });

  describe("overview drag to reorder", () => {
    // jsdom has no layout: a tile's x is its index times 100, in a list 300 wide and 100 high
    const tiles = () => [...document.querySelectorAll<HTMLElement>("[data-tile-id]")];
    const restores: (() => void)[] = [];
    function stub<K extends keyof HTMLElement>(key: K, get: (el: HTMLElement) => unknown) {
      const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, key);
      Object.defineProperty(HTMLElement.prototype, key, {
        configurable: true,
        get(this: HTMLElement) {
          return get(this);
        },
      });
      restores.push(() => {
        Object.defineProperty(HTMLElement.prototype, key, original!);
      });
    }
    const ids = () => tiles().map((tile) => tile.dataset.tileId);
    const at = (index: number) => ({ clientX: index * 100 + 50, clientY: 10 });
    const mouse = { pointerType: "mouse", pointerId: 1 };

    beforeEach(() => {
      HTMLElement.prototype.setPointerCapture = vi.fn();
      stub("offsetLeft", (el) => Math.max(tiles().indexOf(el), 0) * 100);
      stub("offsetTop", () => 0);
      stub("offsetWidth", () => 100);
      stub("offsetHeight", () => 20);
      // The list is the element holding the tiles
      const spy = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
        this: Element,
      ) {
        return this.querySelector("[data-tile-id]")
          ? new DOMRect(0, 0, 300, 100)
          : new DOMRect(0, 0, 0, 0);
      });
      restores.push(() => {
        spy.mockRestore();
      });
    });
    afterEach(() => {
      for (const restore of restores.splice(0)) {
        restore();
      }
    });

    async function openOverview(rootPanels = ["A!1", "A!2", "Tab!t"]) {
      render(
        <>
          <SavedLayoutSpy />
          <SinglePanelLayout />
        </>,
        { wrapper: Wrapper },
      );
      await screen.findByText("A content");
      // A second panel in the root tree, beside A and the Tab panel (which holds B)
      act(() => {
        layoutActions!.changePanelLayout({
          layout: {
            direction: "row",
            children: rootPanels.map((id) => ({ panels: [id] })),
          },
        });
      });
      fireEvent.click(screen.getByRole("button", { name: "All panels" }));
      await waitFor(() => {
        expect(ids()).toEqual(rootPanels.map((id) => (id === "Tab!t" ? "B!1" : id)));
      });
    }

    function drag(from: number, to: number, { release = true } = {}) {
      fireEvent.pointerDown(tiles()[from]!, { ...mouse, button: 0, buttons: 1, ...at(from) });
      fireEvent.pointerMove(tiles()[from]!, { ...mouse, buttons: 1, ...at(to) });
      if (release) {
        fireEvent.pointerUp(tiles()[to]!, { ...mouse, ...at(to) });
      }
    }

    it("moves a panel to the tile it's dropped on, keeping the shown panel", async () => {
      await openOverview();
      drag(1, 0);

      expect(getPanelIds(savedLayout as never)).toEqual(["A!2", "A!1", "Tab!t"]);
      expect(ids()).toEqual(["A!2", "A!1", "B!1"]);
      // Still A!1 shown, though A!2 is first now
      expect(localStorage.getItem("digitalis.singlePanelLayout.shown")).toBe('"A!1"');
      // The release's click doesn't also open the tile
      fireEvent.click(tiles()[0]!);
      expect(tiles()).toHaveLength(3);
    });

    it("shows the new order while dragging, and puts it back for a release outside", async () => {
      await openOverview();
      drag(1, 0, { release: false });
      // A!2 already sits first, before the drop
      expect(ids()).toEqual(["A!2", "A!1", "B!1"]);
      expect(getPanelIds(savedLayout as never)).toEqual(["A!1", "A!2", "Tab!t"]);

      fireEvent.pointerMove(tiles()[0]!, { ...mouse, buttons: 1, clientX: 5000, clientY: 10 });
      fireEvent.pointerUp(tiles()[0]!, { ...mouse, clientX: 5000, clientY: 10 });
      expect(ids()).toEqual(["A!1", "A!2", "B!1"]);
      expect(getPanelIds(savedLayout as never)).toEqual(["A!1", "A!2", "Tab!t"]);
    });

    it("moves a panel into and out of a tab", async () => {
      await openOverview();
      drag(0, 2); // A!1 onto B!1, which is inside the Tab panel
      expect(getPanelIds(savedLayout as never)).toEqual(["A!2", "Tab!t"]);
      expect(ids()).toEqual(["A!2", "B!1", "A!1"]);

      drag(2, 0);
      expect(getPanelIds(savedLayout as never)).toEqual(["A!1", "A!2", "Tab!t"]);
      expect(ids()).toEqual(["A!1", "A!2", "B!1"]);
    });

    it("shifts a tile inside a tab when dragging past it", async () => {
      await openOverview(["A!1", "Tab!t", "A!2"]);
      drag(0, 2, { release: false });
      expect(ids()).toEqual(["B!1", "A!2", "A!1"]);
      fireEvent.pointerUp(tiles()[2]!, { ...mouse, ...at(2) });
      expect(getPanelIds(savedLayout as never)).toEqual(["Tab!t", "A!2", "A!1"]);
      expect(ids()).toEqual(["B!1", "A!2", "A!1"]);
    });

    it("drops nothing for a drag released outside, and the next click opens a tile", async () => {
      await openOverview();
      drag(1, 0, { release: false });
      // The button came up outside the window: the next move has no buttons pressed
      fireEvent.pointerMove(tiles()[0]!, { ...mouse, buttons: 0, ...at(0) });
      fireEvent.pointerUp(tiles()[2]!, { ...mouse, ...at(2) });
      expect(getPanelIds(savedLayout as never)).toEqual(["A!1", "A!2", "Tab!t"]);

      fireEvent.click(tiles()[2]!);
      await screen.findByText("B content");
    });

    it("doesn't open the tile after a long press released in place", async () => {
      await openOverview();
      const touch = { identifier: 1, target: tiles()[2]!, ...at(2) };
      fireEvent.touchStart(tiles()[2]!, { touches: [touch], changedTouches: [touch] });
      // Past the long press (400 ms)
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 450));
      });
      fireEvent.touchEnd(tiles()[2]!, { touches: [], changedTouches: [touch] });
      fireEvent.click(tiles()[2]!);
      expect(screen.queryByText("B content")).toBeNull();
      expect(tiles()).toHaveLength(3);
      // Let the button's touch ripple finish
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 600));
      });
    });

    it("leaves the next tap alone after a long press lifted off the tiles", async () => {
      await openOverview();
      const touch = { identifier: 1, target: tiles()[2]!, ...at(2) };
      fireEvent.touchStart(tiles()[2]!, { touches: [touch], changedTouches: [touch] });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 450));
      });
      const lifted = { ...touch, clientX: 5000 };
      fireEvent.touchEnd(tiles()[2]!, { touches: [], changedTouches: [lifted] });
      fireEvent.click(tiles()[2]!);
      expect(await screen.findByText("B content")).toBeTruthy();
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 600));
      });
    });

    it("leaves the next click alone after a drag released off the tiles", async () => {
      await openOverview();
      drag(1, 0, { release: false });
      fireEvent.pointerMove(tiles()[1]!, { ...mouse, buttons: 1, clientX: 5000, clientY: 10 });
      fireEvent.pointerUp(tiles()[1]!, { ...mouse, clientX: 5000, clientY: 10 });
      expect(getPanelIds(savedLayout as never)).toEqual(["A!1", "A!2", "Tab!t"]);

      fireEvent.click(tiles()[2]!);
      await screen.findByText("B content");
    });
  });

  it("draws no selection border in the bottom bar layout, but does in a narrow window that tiles", async () => {
    // A narrow window tiles while a pop-out is open: the selection must stay visible there
    narrowWindow = true;
    const selectedClass = (id: string) =>
      document.querySelector(`[data-panel-id="${id}"]`)?.className.includes("rootSelected");

    const { unmount } = render(
      <>
        <SavedLayoutSpy />
        <SinglePanelLayout />
      </>,
      { wrapper: Wrapper },
    );
    await screen.findByText("A content");
    act(() => {
      selectPanels!(["A!1"]);
    });
    expect(selectedIds).toEqual(["A!1"]);
    expect(selectedClass("A!1")).toBe(false);
    unmount();

    render(
      <>
        <SavedLayoutSpy />
        <PanelLayout />
      </>,
      { wrapper: Wrapper },
    );
    await screen.findByText("A content");
    act(() => {
      selectPanels!(["A!1"]);
    });
    await waitFor(() => {
      expect(selectedClass("A!1")).toBe(true);
    });
  });
});
