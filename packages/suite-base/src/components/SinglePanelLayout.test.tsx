/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

import { MessagePipelineProvider } from "@digitalis/suite-base/components/MessagePipeline";
import Panel from "@digitalis/suite-base/components/Panel";
import AppConfigurationContext from "@digitalis/suite-base/context/AppConfigurationContext";
import {
  LayoutState,
  useCurrentLayoutSelector,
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
        Object.assign(() => <div>{`${type} content`}</div>, { panelType: type, defaultConfig: {} }),
      ),
    }),
  };
}

const panels = [textPanel("A"), textPanel("B")];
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
function SavedLayoutSpy() {
  savedLayout = useCurrentLayoutSelector(selectSavedLayout);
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
    expect(tabs.map((tab) => tab.textContent)).toEqual(["A", "B"]);
    await screen.findByText("A content");
    expect(screen.queryByText("B content")).toBeNull();

    fireEvent.click(tabs[1]!);

    await screen.findByText("B content");
    expect(localStorage.getItem("digitalis.singlePanelLayout.shown")).toBe('"B!1"');
    expect(savedLayout).toEqual(layoutData.layout);
  });
});
