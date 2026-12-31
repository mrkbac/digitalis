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

  describe("coming back to a panel", () => {
    const row = (path: string) => screen.queryByTestId(`settings__nodeHeaderToggle__${path}`);
    const topics = (...names: string[]) => ({
      topics: {
        label: "Topics",
        enableVisibilityFilter: true,
        enableTopicNameTree: true,
        children: Object.fromEntries(
          names.map((name) => [
            name,
            {
              label: name,
              defaultExpansionState: "collapsed" as const,
              children: { inner: { label: "inner" } },
            },
          ]),
        ),
      },
    });
    const show = (
      id: string,
      nodes: SettingsTreeEditorProps["settings"]["nodes"],
      focusedPath?: readonly string[],
    ) => {
      (useSelectedPanels as Mock).mockReturnValue({
        selectedPanelIds: [id],
        setSelectedPanelIds: mockSetSelectedPanelIds,
      });
      const ui = (settingsNodes: typeof nodes) => (
        <div data-testid="scroller" style={{ overflowY: "auto" }}>
          <SettingsTreeEditor
            variant="panel"
            settings={{ actionHandler: vi.fn(), nodes: settingsNodes, focusedPath }}
          />
        </div>
      );
      const { rerender, unmount } = render(ui(nodes));
      return {
        unmount,
        update: (settingsNodes: typeof nodes) => {
          rerender(ui(settingsNodes));
        },
      };
    };

    it("keeps unfolded nodes and list filters per panel", () => {
      // Given a topic unfolded in one panel, and its list filtered
      const first = show("3D!nodes-a", topics("/a", "/b"));
      fireEvent.click(row("topics-/a")!);
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "/a" } });
      expect(row("topics-/a-inner")).toBeInTheDocument();
      expect(row("topics-/b")).not.toBeInTheDocument();
      first.unmount();

      // Then another panel has its own
      const second = show("3D!nodes-b", topics("/a", "/b"));
      expect(row("topics-/a-inner")).not.toBeInTheDocument();
      expect(row("topics-/b")).toBeInTheDocument();
      second.unmount();

      // And the first one is as it was left, also with a topic that came meanwhile
      show("3D!nodes-a", topics("/a", "/ab", "/b"));
      expect(row("topics-/a-inner")).toBeInTheDocument();
      expect(row("topics-/ab")).toBeInTheDocument();
      expect(row("topics-/b")).not.toBeInTheDocument();
    });

    it("starts anew for a node added after one with the same path was removed", () => {
      const { update } = show("3D!removed", topics("/a", "/b"));
      fireEvent.click(row("topics-/b")!);
      expect(row("topics-/b-inner")).toBeInTheDocument();
      update(topics("/a"));
      update(topics("/a", "/b"));
      expect(row("topics-/b-inner")).not.toBeInTheDocument();
    });

    it("keeps a namespace folded that a filter opened", () => {
      const nodes = topics("/a/one", "/a/two");
      const first = show("3D!namespace", nodes);
      fireEvent.click(screen.getByRole("button", { name: "Group topics by name" }));
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "o" } });
      expect(row("topics-/a/one")).toBeInTheDocument();
      fireEvent.click(row("topics-namespace:/a")!);
      expect(row("topics-/a/one")).not.toBeInTheDocument();
      first.unmount();

      show("3D!namespace", nodes);
      expect(row("topics-namespace:/a")).toBeInTheDocument();
      expect(row("topics-/a/one")).not.toBeInTheDocument();
    });

    it("keeps the scroll position, but goes to a row that is pointed at anew", () => {
      const scrollTo = vi.fn();
      HTMLElement.prototype.scrollTo = scrollTo;
      const scroller = () => screen.getByTestId("scroller");
      const nodes = topics("/a", "/b");

      // Given a row that was pointed at, folded and scrolled away again
      const path = ["topics", "/a"];
      const first = show("3D!scroll", nodes, path);
      expect(scrollTo).toHaveBeenCalled();
      fireEvent.click(row("topics-/a")!);
      scroller().scrollTop = 120;
      first.unmount();
      scrollTo.mockClear();

      // Then it stays so
      const second = show("3D!scroll", nodes, path);
      expect(scroller().scrollTop).toBe(120);
      expect(row("topics-/a-inner")).not.toBeInTheDocument();
      expect(scrollTo).not.toHaveBeenCalled();
      second.unmount();

      // Until the same row is pointed at again
      show("3D!scroll", nodes, [...path]);
      expect(row("topics-/a-inner")).toBeInTheDocument();
      expect(scrollTo).toHaveBeenCalled();
      expect(scroller().scrollTop).toBe(0);
    });
  });
});
