/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Mock } from "vitest";
import "@testing-library/jest-dom/vitest";

import SettingsTreeEditor from "@digitalis/suite-base/components/SettingsTreeEditor";
import { SettingsHighlightContext } from "@digitalis/suite-base/components/SettingsTreeEditor/settingsHighlight";
import { SettingsTreeEditorProps } from "@digitalis/suite-base/components/SettingsTreeEditor/types";
import { useSelectedPanels } from "@digitalis/suite-base/context/CurrentLayoutContext";

vi.mock("@digitalis/suite-base/hooks/useGlobalVariables");
vi.mock("@digitalis/suite-base/context/PanelCatalogContext", () => ({
  usePanelCatalog: () => ({ getPanelByType: () => undefined }),
}));
vi.mock("@digitalis/suite-base/context/PanelStateContext");

vi.mock("@digitalis/suite-base/PanelAPI", () => ({
  useDataSourceInfo: () => ({
    datatypes: new Map(),
    topics: [],
  }),
  useMessageReducer: () => undefined,
  useConfigById: vi.fn(() => [{}, vi.fn()]),
}));

vi.mock("@digitalis/suite-base/context/CurrentLayoutContext", () => ({
  useSelectedPanels: vi.fn(() => ({
    selectedPanelIds: [],
    setSelectedPanelIds: vi.fn(),
  })),
}));

describe("SettingsTreeEditor", () => {
  const mockSetSelectedPanelIds = vi.fn();

  const renderComponent = async (overrides: Partial<SettingsTreeEditorProps> = {}) => {
    const defaultProps: SettingsTreeEditorProps = {
      variant: "panel",
      settings: { actionHandler: vi.fn(), nodes: {} },
      ...overrides,
    };

    const ui: React.ReactElement = (
      <SettingsTreeEditor variant={defaultProps.variant} settings={defaultProps.settings} />
    );

    return {
      ...render(ui),
      user: userEvent.setup(),
      props: defaultProps,
    };
  };

  beforeEach(() => {
    (useSelectedPanels as Mock).mockReturnValue({
      selectedPanelIds: [],
      setSelectedPanelIds: mockSetSelectedPanelIds,
    });
    vi.clearAllMocks();
  });

  it("should render SettingsTreeEditor, apply a filter and only show filtered nodes", async () => {
    const nodeLabel = BasicBuilder.string();
    const nodeLabel2 = BasicBuilder.string();

    const { props } = await renderComponent({
      settings: {
        actionHandler: vi.fn(),
        enableFilter: true,
        nodes: {
          firstNode: { label: nodeLabel },
          secondNode: { label: nodeLabel2 },
        },
      },
    });
    const inputField = screen.getByTestId(`${props.variant}-settings-filter-input`);
    fireEvent.change(inputField, { target: { value: nodeLabel } });

    expect(screen.getByText(nodeLabel)).toBeInTheDocument();
    expect(screen.queryByText(nodeLabel2)).not.toBeInTheDocument();
  });

  it("should filter for something and then clear the filter", async () => {
    const nodeLabel = BasicBuilder.string();

    const { props } = await renderComponent({
      settings: {
        actionHandler: vi.fn(),
        enableFilter: true,
        nodes: { firstNode: { label: nodeLabel } },
      },
    });
    const inputField = screen.getByTestId(`${props.variant}-settings-filter-input`);
    fireEvent.change(inputField, { target: { value: nodeLabel } });

    expect(inputField).toHaveValue(nodeLabel);

    const clearButton = screen.getByTestId("clear-filter-button");
    await userEvent.click(clearButton);

    expect(inputField).toHaveValue("");
  });

  it("clears a filter that hides the highlighted row, but not one typed afterwards", async () => {
    // Given a filter that hides a nested row
    const settings = {
      actionHandler: vi.fn(),
      enableFilter: true,
      nodes: { topics: { label: "Topics", children: { a: { label: "row" } } } },
    };
    const ui = (path: readonly string[] | undefined) => (
      <SettingsHighlightContext.Provider value={path}>
        <SettingsTreeEditor variant="panel" settings={settings} />
      </SettingsHighlightContext.Provider>
    );
    const { rerender } = render(ui(undefined));
    const input = screen.getByTestId("panel-settings-filter-input");
    fireEvent.change(input, { target: { value: "nothing" } });
    expect(screen.queryByText("row")).not.toBeInTheDocument();

    // When the row is highlighted, Then it shows
    const path = ["topics", "a"];
    rerender(ui(path));
    expect(input).toHaveValue("");
    expect(screen.getByText("row")).toBeInTheDocument();

    // And typing works while it is still highlighted
    fireEvent.change(input, { target: { value: "nothing" } });
    expect(input).toHaveValue("nothing");

    // And a filter that keeps the next highlighted row stays
    fireEvent.change(input, { target: { value: "row" } });
    rerender(ui([...path]));
    expect(input).toHaveValue("row");
    fireEvent.change(input, { target: { value: "" } });
  });

  it("keeps each panel's filter when switching panels and back", async () => {
    const settings = { actionHandler: vi.fn(), enableFilter: true, nodes: {} };
    const selectPanel = (id: string) => {
      (useSelectedPanels as Mock).mockReturnValue({
        selectedPanelIds: [id],
        setSelectedPanelIds: mockSetSelectedPanelIds,
      });
    };
    const input = () => screen.getByTestId("panel-settings-filter-input");

    selectPanel("3D!a");
    const first = await renderComponent({ settings });
    fireEvent.change(input(), { target: { value: "pointcloud" } });
    first.unmount();

    selectPanel("3D!b");
    const second = await renderComponent({ settings });
    expect(input()).toHaveValue("");
    second.unmount();

    selectPanel("3D!a");
    await renderComponent({ settings });
    expect(input()).toHaveValue("pointcloud");
  });
});
