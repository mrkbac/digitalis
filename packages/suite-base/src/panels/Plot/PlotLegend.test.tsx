/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom/vitest";
import { BasicBuilder } from "@lichtblick/test-builders";
import { act, render, screen } from "@testing-library/react";
import userEvent, { PointerEventsCheckLevel } from "@testing-library/user-event";
import EventEmitter from "eventemitter3";
import { Profiler, useMemo } from "react";
import type { Mock } from "vitest";

import { PanelVisibleContext } from "@digitalis/suite-base/components/DockPanelContext";
import PanelContext from "@digitalis/suite-base/components/PanelContext";
import { useSelectedPanels } from "@digitalis/suite-base/context/CurrentLayoutContext";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import type { PlotCoordinator } from "./PlotCoordinator";
import { PlotLegend } from "./PlotLegend";

const defaultProps = {
  saveConfig: vi.fn(),
  sidebarDimension: BasicBuilder.number(),
  paths: [],
  supportsStreamModifiers: true,
};

const getContextValue = () => ({
  type: "foo",
  id: "bar",
  title: "Foo Panel",
  config: {},
  saveConfig: vi.fn(),
  updatePanelConfigs: vi.fn(),
  exitFullscreen: vi.fn(),
  setHasFullscreenDescendant: vi.fn(),
  isFullscreen: false,
  connectToolbarDragHandle: vi.fn(),
  setMessagePathDropConfig: vi.fn(),
  openSiblingPanel: vi.fn(),
  replacePanel: vi.fn(),
  enterFullscreen: vi.fn(),
});

const TestWrapper = ({ children }: { children: React.ReactNode }) => {
  const contextValue = useMemo(getContextValue, []);
  return (
    <ThemeProvider isDark>
      <PanelContext.Provider value={contextValue}>
        <div>{children}</div>
      </PanelContext.Provider>
    </ThemeProvider>
  );
};

const setup = (overrides = {}) => {
  const props = { ...defaultProps, ...overrides };
  return render(
    <PanelContext.Provider value={getContextValue()}>
      <TestWrapper>
        <PlotLegend
          coordinator={undefined}
          legendDisplay="floating"
          onClickPath={vi.fn()}
          showValues={false}
          {...props}
        />
      </TestWrapper>
    </PanelContext.Provider>,
  );
};

vi.mock("@digitalis/suite-base/PanelAPI", () => ({
  useDataSourceInfo: () => ({
    topics: ["/a", "/b", "/c"].map((name) => ({ name, schemaName: "pkg/Xy" })),
    datatypes: new Map([
      [
        "pkg/Xy",
        {
          definitions: [
            { name: "x", type: "float64" },
            { name: "y", type: "float64" },
          ],
        },
      ],
    ]),
  }),
}));

vi.mock("@digitalis/suite-base/components/MessagePathSyntax/MessagePathInput", () => ({
  default: ({ path, onChange }: { path: string; onChange: (value: string) => void }) => (
    <input
      aria-label="Message path"
      value={path}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  ),
}));

vi.mock("@digitalis/suite-base/panels/shared/useSeriesDrag", () => ({
  useSeriesDrag: () => ({ dragRef: undefined, isDragging: false }),
}));

vi.mock("@digitalis/hooks", () => ({
  useGuaranteedContext: vi.fn(() => ({
    setState: vi.fn(),
    state: {},
  })),
  useSetState: vi.fn(),
  useContext: vi.fn(),
}));

vi.mock("@digitalis/suite-base/context/CurrentLayoutContext", () => ({
  useCurrentLayoutActions: vi.fn(() => ({
    getCurrentLayoutState: vi.fn(),
    setCurrentLayout: vi.fn(),
  })),
  useSelectedPanels: vi.fn(() => []),
}));

describe("PlotLegend", () => {
  const mockSetSelectedPanelIds = vi.fn();
  const path = BasicBuilder.string();
  const secondPath = BasicBuilder.string();

  beforeEach(() => {
    (useSelectedPanels as Mock).mockReturnValue({
      setSelectedPanelIds: mockSetSelectedPanelIds,
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("renders PlotLegend without crashing", () => {
    setup();
    expect(screen.getByTitle("Add series")).toBeDefined();
  });

  it("renders paths from props", () => {
    const paths = [
      { value: path, enabled: true },
      { value: secondPath, enabled: true },
    ];
    setup({ paths });

    expect(screen.getByText(path)).toBeDefined();
    expect(screen.getByText(secondPath)).toBeDefined();
  });

  it("opens the series settings from the settings button", async () => {
    const mockOnClickPath = vi.fn();
    const paths = [{ value: path, enabled: true }];

    setup({ paths, onClickPath: mockOnClickPath });

    await userEvent.setup().click(screen.getByTestId("series-settings"));

    expect(mockOnClickPath).toHaveBeenCalledWith(0);
  });

  it("edits a series path inline", async () => {
    const saveConfig = vi.fn();
    const user = userEvent.setup();
    setup({ paths: [{ value: "/a.x", enabled: true }], saveConfig });

    await user.click(screen.getByText("/a.x"));
    const input = screen.getByLabelText("Message path");
    await user.clear(input);
    await user.type(input, "/a.y{Enter}");

    expect(saveConfig).toHaveBeenCalledWith({ paths: [{ value: "/a.y", enabled: true }] });
    expect(screen.queryByLabelText("Message path")).toBeNull();
  });

  it("keeps the series when an incomplete path is left", async () => {
    const saveConfig = vi.fn();
    const user = userEvent.setup();
    setup({ paths: [{ value: "/a.x", enabled: true }], saveConfig });

    await user.click(screen.getByText("/a.x"));
    const input = screen.getByLabelText("Message path");
    await user.clear(input);
    await user.type(input, "/a.");
    await user.click(document.body);

    expect(saveConfig).not.toHaveBeenCalled();
    expect(screen.getByText("/a.x")).toBeDefined();
  });

  it("expands a message into one series per field, keeping the timestamp settings", async () => {
    const saveConfig = vi.fn();
    const user = userEvent.setup();
    const series = {
      value: "/a.x",
      enabled: true,
      timestampMethod: "customField" as const,
      timestampPath: ".stamp",
    };
    setup({ paths: [series], saveConfig });

    await user.click(screen.getByText("/a.x"));
    const input = screen.getByLabelText("Message path");
    await user.clear(input);
    await user.type(input, "/b{Enter}");

    expect(saveConfig).toHaveBeenCalledWith({
      paths: [
        { ...series, value: "/b.x" },
        { ...series, value: "/b.y" },
      ],
    });
  });

  it("adds a series inline and cancels with Escape", async () => {
    const saveConfig = vi.fn();
    // The button takes clicks while the legend is hovered, which jsdom doesn't apply to styles
    const user = userEvent.setup({ pointerEventsCheck: PointerEventsCheckLevel.Never });
    setup({ paths: [{ value: "/a.x", enabled: true }], saveConfig });

    await user.click(screen.getByText("Add series"));
    await user.type(screen.getByLabelText("Message path"), "/b.x{Enter}");
    expect(saveConfig).toHaveBeenCalledWith({
      paths: [
        { value: "/a.x", enabled: true },
        { value: "/b.x", enabled: true, timestampMethod: "receiveTime" },
      ],
    });

    saveConfig.mockClear();
    await user.click(screen.getByText("Add series"));
    await user.type(screen.getByLabelText("Message path"), "/c.x{Escape}");
    expect(saveConfig).not.toHaveBeenCalled();
  });

  it("does not re-render when the mismatched-length paths are re-emitted unchanged", () => {
    const coordinator = new EventEmitter();
    const onRender = vi.fn();
    render(
      <TestWrapper>
        <Profiler id="legend" onRender={onRender}>
          <PlotLegend
            {...defaultProps}
            coordinator={coordinator as unknown as PlotCoordinator}
            legendDisplay="floating"
            onClickPath={vi.fn()}
            paths={[{ value: path, enabled: true, timestampMethod: "receiveTime" }]}
            showValues={false}
          />
        </Profiler>
      </TestWrapper>,
    );
    const renders = onRender.mock.calls.length;

    act(() => {
      coordinator.emit("pathsWithMismatchedDataLengthsChanged", []);
      coordinator.emit("pathsWithMismatchedDataLengthsChanged", []);
    });
    expect(onRender).toHaveBeenCalledTimes(renders);

    act(() => {
      coordinator.emit("pathsWithMismatchedDataLengthsChanged", [path]);
    });
    expect(onRender.mock.calls.length).toBeGreaterThan(renders);
  });

  it("updates a hidden panel's values once per interval and catches up when shown", () => {
    vi.useFakeTimers();
    let values: unknown[] = [1.5];
    const coordinator = Object.assign(new EventEmitter(), { getCurrentValues: () => values });
    const legend = ({ visible }: { visible: boolean }) => (
      <TestWrapper>
        <PanelVisibleContext.Provider value={visible}>
          <PlotLegend
            {...defaultProps}
            coordinator={coordinator as unknown as PlotCoordinator}
            legendDisplay="floating"
            onClickPath={vi.fn()}
            paths={[{ value: path, enabled: true, timestampMethod: "receiveTime" }]}
            showValues
          />
        </PanelVisibleContext.Provider>
      </TestWrapper>
    );
    const { rerender } = render(legend({ visible: false }));
    expect(screen.getByText("1.5000")).toBeInTheDocument();

    const emit = (value: number) => {
      values = [value];
      act(() => {
        coordinator.emit("currentValuesChanged", values);
      });
    };
    emit(2.5);
    expect(screen.queryByText("2.5000")).not.toBeInTheDocument();
    vi.advanceTimersByTime(1000);
    emit(3.5);
    expect(screen.getByText("3.5000")).toBeInTheDocument();
    emit(4.5);
    rerender(legend({ visible: true }));
    expect(screen.getByText("4.5000")).toBeInTheDocument();
    emit(5.5);
    expect(screen.getByText("5.5000")).toBeInTheDocument();
    vi.useRealTimers();
  });
  describe("resize handle", () => {
    // jsdom has no PointerEvent or pointer capture: a MouseEvent with a pointerId stands in.
    function pointer(target: Element, type: string, clientX: number, pointerId = 1): void {
      act(() => {
        target.dispatchEvent(
          Object.assign(new MouseEvent(type, { bubbles: true, clientX }), { pointerId }),
        );
      });
    }

    beforeEach(() => {
      Element.prototype.setPointerCapture = vi.fn();
      Element.prototype.releasePointerCapture = vi.fn();
      Element.prototype.hasPointerCapture = vi.fn(() => true);
    });

    it("resizes a side legend by dragging, until the drag is cancelled", () => {
      const saveConfig = vi.fn();
      setup({ legendDisplay: "left", sidebarDimension: 200, saveConfig });
      const handle = screen.getByTestId("plot-legend-resize");

      pointer(handle, "pointerdown", 100);
      pointer(handle, "pointermove", 130);
      expect(saveConfig).toHaveBeenLastCalledWith({ sidebarDimension: 230 });

      // The browser took the touch (e.g. for a system gesture): later moves don't resize
      pointer(handle, "pointercancel", 130);
      saveConfig.mockClear();
      pointer(handle, "pointermove", 160);
      expect(saveConfig).not.toHaveBeenCalled();
    });

    it("follows only the pointer that started the drag", () => {
      const saveConfig = vi.fn();
      setup({ legendDisplay: "left", sidebarDimension: 200, saveConfig });
      const handle = screen.getByTestId("plot-legend-resize");

      pointer(handle, "pointerdown", 100, 1);
      pointer(handle, "pointermove", 150, 2);
      pointer(handle, "pointerup", 150, 2);
      expect(saveConfig).not.toHaveBeenCalled();
      pointer(handle, "pointermove", 90, 1);
      expect(saveConfig).toHaveBeenLastCalledWith({ sidebarDimension: 190 });
    });

    it("keeps the drag when a second finger presses the handle", () => {
      const saveConfig = vi.fn();
      setup({ legendDisplay: "left", sidebarDimension: 200, saveConfig });
      const handle = screen.getByTestId("plot-legend-resize");

      pointer(handle, "pointerdown", 100, 1);
      pointer(handle, "pointerdown", 300, 2);
      pointer(handle, "pointermove", 350, 2);
      expect(saveConfig).not.toHaveBeenCalled();
      pointer(handle, "pointermove", 130, 1);
      expect(saveConfig).toHaveBeenLastCalledWith({ sidebarDimension: 230 });
    });
  });
});
