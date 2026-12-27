/** @jest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";
import { act, fireEvent, render, screen } from "@testing-library/react";

import { usePanelGuideStore } from "@digitalis/suite-base/components/PanelDocs/PanelGuide";
import {
  CurrentLayoutActions,
  SelectedPanelActions,
  useCurrentLayoutActions,
  useSelectedPanels,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { PanelCatalog, PanelInfo } from "@digitalis/suite-base/context/PanelCatalogContext";
import {
  TimelineInteractionStateStore,
  useTimelineInteractionState,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import PanelSetup, { Fixture } from "@digitalis/suite-base/stories/PanelSetup";

import PanelSettings from ".";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@digitalis/suite-base/hooks", async () => ({
  ...(await vi.importActual("@digitalis/suite-base/hooks")),
  useAppConfigurationValue: vi.fn().mockReturnValue([true, vi.fn()]),
}));

const panelType = BasicBuilder.string();
const panelId = `${panelType}!${BasicBuilder.string()}`;

const defaultPanels: readonly PanelInfo[] = [
  {
    title: BasicBuilder.string(),
    type: panelType,
    module: async () => await new Promise(() => {}),
    docs: async () => ({ default: { intro: "Displays example data." } }),
  },
];

class MockPanelCatalog implements PanelCatalog {
  public getPanels(): readonly PanelInfo[] {
    return defaultPanels;
  }
  public getPanelByType(type: string): PanelInfo | undefined {
    return defaultPanels.find((panel) => panel.type === type);
  }
}

const baseFixture: Fixture = {
  topics: [],
  datatypes: new Map(),
  frame: {},
  layout: { panels: [panelId] },
};

function setup(selectedPanelIdsForTests: readonly string[], fixture: Fixture = baseFixture) {
  return render(
    <PanelSetup panelCatalog={new MockPanelCatalog()} fixture={fixture}>
      <PanelSettings selectedPanelIdsForTests={selectedPanelIdsForTests} />
    </PanelSetup>,
  );
}

describe("PanelSettings", () => {
  it("shows empty state when no panel is selected", () => {
    // Given
    setup([]);
    // Then
    expect(screen.getByText("selectAPanelToEditItsSettings")).toBeDefined();
  });

  it("shows loading state when panel is selected but config is not yet available", () => {
    // Given/When
    setup([panelId]);
    // Then
    expect(screen.getByText("loadingPanelSettings")).toBeDefined();
  });

  it("renders the settings tree editor when panel has a settings tree", () => {
    // Given/When
    setup([panelId], {
      ...baseFixture,
      savedProps: { [panelId]: { someKey: "someVal" } },
      panelState: {
        settingsTrees: {
          [panelId]: {
            actionHandler: () => undefined,
            nodes: {},
          },
        },
      },
    });
    // Then
    expect(screen.queryByText("panelDoesNotHaveSettings")).toBeNull();
    expect(screen.queryByText("loadingPanelSettings")).toBeNull();
  });

  it("shows no-settings message when panel has config but no settings tree", () => {
    // Given/When
    // Use an unknown panel type so panelInfo is undefined (showTitleField = false)
    const unknownPanelId = "UnknownType!xyz";
    setup([unknownPanelId], {
      ...baseFixture,
      savedProps: { [unknownPanelId]: { someKey: "someVal" } },
    });
    // Then
    expect(screen.getByText("panelDoesNotHaveSettings")).toBeDefined();
  });

  it("opens the selected panel's guide from the settings header", () => {
    setup([panelId], { ...baseFixture, savedProps: { [panelId]: {} } });

    fireEvent.click(screen.getByRole("button", { name: "panelInfo" }));
    expect(usePanelGuideStore.getState()).toMatchObject({ open: true, panelType });
    usePanelGuideStore.getState().hide();
  });
});

describe("PanelSettings after another sidebar page", () => {
  const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => `${panelType}!${id}`) as [
    string,
    string,
    string,
    string,
  ];
  // a | b | a Tab panel with c in its first tab and d in its second
  const fixture: Fixture = {
    ...baseFixture,
    layout: {
      direction: "row",
      children: [{ panels: [a] }, { panels: [b] }, { panels: ["Tab!t"] }],
    },
    savedProps: {
      [a]: {},
      [b]: {},
      [c]: {},
      [d]: {},
      "Tab!t": {
        activeTabIdx: 0,
        tabs: [
          { title: "One", layout: { panels: [c] } },
          { title: "Two", layout: { panels: [d] } },
        ],
      },
    },
  };

  let selection: SelectedPanelActions;
  let layoutActions: CurrentLayoutActions;
  let timeline: TimelineInteractionStateStore;
  function Capture() {
    selection = useSelectedPanels();
    layoutActions = useCurrentLayoutActions();
    timeline = useTimelineInteractionState((store) => store);
    return undefined;
  }

  function setupSidebar() {
    const catalog = new MockPanelCatalog();
    const ui = ({ isOpen }: { isOpen: boolean }) => (
      <PanelSetup panelCatalog={catalog} fixture={fixture}>
        <Capture />
        {isOpen && <PanelSettings />}
      </PanelSetup>
    );
    const { rerender } = render(ui({ isOpen: false }));
    return {
      showSettings: () => {
        rerender(ui({ isOpen: true }));
      },
      showTopics: () => {
        rerender(ui({ isOpen: false }));
      },
    };
  }

  const select = (id: string) => {
    act(() => {
      selection.setSelectedPanelIds([id]);
    });
  };
  const touch = (id: string) => {
    act(() => {
      timeline.setFocusedPanel(id);
    });
  };

  it("shows the first panel when none was used yet", () => {
    const { showSettings } = setupSidebar();
    showSettings();
    expect(selection.selectedPanelIds).toEqual([a]);
  });

  it.each([b, c])("goes back to the panel shown before (%#)", (id) => {
    // Given the settings of a panel that isn't the first one
    const { showSettings, showTopics } = setupSidebar();
    select(id);
    showSettings();
    expect(selection.selectedPanelIds).toEqual([id]);

    // When another page shows, Then no panel is selected
    showTopics();
    expect(selection.selectedPanelIds).toEqual([]);

    // When the settings show again, Then they are of the same panel, also the second time
    showSettings();
    expect(selection.selectedPanelIds).toEqual([id]);
    showTopics();
    showSettings();
    expect(selection.selectedPanelIds).toEqual([id]);
  });

  it("shows the panel touched while another page was open", () => {
    const { showSettings, showTopics } = setupSidebar();
    touch(b);
    select(b);
    showSettings();
    showTopics();

    touch(c);
    showSettings();
    expect(selection.selectedPanelIds).toEqual([c]);
  });

  it("shows the visible panel of the tab when the panel shown before is hidden", () => {
    // Given the settings of the panel in the first tab
    const { showSettings, showTopics } = setupSidebar();
    select(c);
    showSettings();
    showTopics();

    // When the second tab is picked while another page is open
    act(() => {
      layoutActions.savePanelConfigs({ configs: [{ id: "Tab!t", config: { activeTabIdx: 1 } }] });
    });
    showSettings();
    expect(selection.selectedPanelIds).toEqual([d]);
  });

  it("goes back to the panel shown before when a panel out of view was touched", () => {
    const { showSettings, showTopics } = setupSidebar();
    select(b);
    showSettings();
    showTopics();

    // A panel in a window of its own shares the focus with this window
    touch(d);
    showSettings();
    expect(selection.selectedPanelIds).toEqual([b]);
  });
});
