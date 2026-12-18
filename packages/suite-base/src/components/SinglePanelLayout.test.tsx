/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";

import { CompareCopyContext } from "@digitalis/suite-base/components/Compare/ComparedPanel";
import { MessagePipelineProvider } from "@digitalis/suite-base/components/MessagePipeline";
import Panel from "@digitalis/suite-base/components/Panel";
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
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";
import ExtensionCatalogProvider from "@digitalis/suite-base/providers/ExtensionCatalogProvider/ExtensionCatalogProvider";
import { PanelStateContextProvider } from "@digitalis/suite-base/providers/PanelStateContextProvider";
import WorkspaceContextProvider from "@digitalis/suite-base/providers/WorkspaceContextProvider";
import { makeMockAppConfiguration } from "@digitalis/suite-base/util/makeMockAppConfiguration";

import SinglePanelLayout from "./SinglePanelLayout";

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

const panels = [textPanel("A"), textPanel("B"), copyPanel];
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
  );
}

describe("SinglePanelLayout", () => {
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
});
