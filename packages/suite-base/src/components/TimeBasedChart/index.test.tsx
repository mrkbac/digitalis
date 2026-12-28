/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen } from "@testing-library/react";

import type {
  ChartScales,
  HoverElement,
  UpdateAction,
  UpdatedBounds,
} from "@digitalis/suite-base/panels/Plot/types";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import TimeBasedChart from "./index";
import classes from "./index.module.css";
import type { ChartDatasets } from "./types";

const mocks = vi.hoisted(() => ({
  tooltipRenders: 0,
  setScales: () => {},
  provided: [],
  timeline: { globalBounds: undefined as undefined | object, setGlobalBounds: vi.fn() },
}));

const scales = (min: number, max: number): ChartScales => ({
  x: { min, max, left: 0, right: 100 },
  y: { min: 0, max: 1, top: 0, bottom: 100 },
});
const mockRenderer = {
  scales: scales(0, 10),
  update: vi.fn(async (_action: UpdateAction): Promise<UpdatedBounds | undefined> => undefined),
  updateDatasets: vi.fn(async () => mockRenderer.scales),
  getScales: vi.fn(async () => mockRenderer.scales),
  getElementsAtPixel: vi.fn(async (): Promise<HoverElement[]> => []),
};
vi.mock("@digitalis/suite-base/panels/Plot/hooks/useRenderer", async () => {
  const { useMemo } = await import("react");
  // One per theme, like the real one
  function useRenderer(element: HTMLElement | null, theme: object) {
    return useMemo(() => (element ? { ...mockRenderer, theme } : undefined), [element, theme]);
  }
  return { default: useRenderer };
});
vi.mock("@digitalis/suite-base/ui", async (importOriginal) => {
  const ui = await importOriginal<typeof import("@digitalis/suite-base/ui")>();
  return {
    ...ui,
    Tooltip: (props: Parameters<typeof ui.Tooltip>[0]) => {
      mocks.tooltipRenders++;
      return <ui.Tooltip {...props} />;
    },
  };
});
vi.mock("./HoverBar", () => ({ __esModule: true, default: () => <div /> }));
vi.mock("./useDownsampler", () => ({
  __esModule: true,
  default: () => ({ provided: mocks.provided, setScales: mocks.setScales }),
}));
vi.mock("@digitalis/suite-base/PanelAPI", () => ({
  usePublishPanelTimeRange: () => mockPublishTimeRange,
}));
const mockPublishTimeRange = vi.fn();
/** Frames of the message pipeline that wait for the chart */
const waitingFrames = new Set<object>();
const mockPauseFrame = () => {
  const frame = {};
  waitingFrames.add(frame);
  return () => waitingFrames.delete(frame);
};
vi.mock("@digitalis/suite-base/components/MessagePipeline", () => ({
  useMessagePipeline: (selector: (ctx: unknown) => unknown) =>
    selector({ pauseFrame: mockPauseFrame }),
}));
const mockNoop = () => {};
vi.mock(
  "@digitalis/suite-base/context/TimelineInteractionStateContext",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@digitalis/suite-base/context/TimelineInteractionStateContext")
    >()),
    useTimelineInteractionState: (selector: (state: unknown) => unknown) =>
      selector(mocks.timeline),
    useSetHoverValue: () => mockNoop,
    useClearHoverValue: () => mockNoop,
  }),
);

const DATASETS: ChartDatasets = [];
const DATA_BOUNDS = { min: 0, max: 10 };
const MOVED = { x: { min: 1, max: 9 }, y: { min: 0, max: 1 }, isMoved: true };
const onClick = vi.fn();

function chart(
  props: { width?: number; currentTime?: number; isSynced?: boolean; isDark?: boolean } = {},
) {
  const { isDark = false, ...chartProps } = props;
  return (
    <ThemeProvider isDark={isDark}>
      <TimeBasedChart
        width={200}
        height={100}
        datasets={DATASETS}
        dataBounds={DATA_BOUNDS}
        onClick={onClick}
        {...chartProps}
      />
    </ThemeProvider>
  );
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** The element that takes the mouse */
function chartArea(container: HTMLElement) {
  return container.querySelector<HTMLElement>(`.${classes.chart}`)!;
}

const sentXBounds = () =>
  mockRenderer.update.mock.calls.flatMap(([{ xBounds }]) => (xBounds ? [xBounds] : []));

describe("TimeBasedChart", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRenderer.scales = scales(0, 10);
    waitingFrames.clear();
  });

  it("moves the playback bar on a playback tick without rendering the tooltip again", async () => {
    const { container, rerender } = render(chart({ currentTime: 2 }));
    await settle();
    const bar = container.querySelector<HTMLElement>('[class*="playbackBar"]')?.parentElement;
    expect(bar?.style.transform).toBe("translateX(20px)");
    const tooltipRenders = mocks.tooltipRenders;
    mockRenderer.update.mockClear();

    rerender(chart({ currentTime: 5 }));
    await settle();

    expect(bar?.style.transform).toBe("translateX(50px)");
    expect(mocks.tooltipRenders).toBe(tooltipRenders);
    expect(mockRenderer.update).not.toHaveBeenCalled();
  });

  it("keeps the first zoom step of a chart that isn't synced", async () => {
    const { container } = render(chart({ isSynced: false }));
    await settle();
    mockRenderer.update.mockClear();

    mockRenderer.scales = scales(1, 9);
    mockRenderer.update.mockResolvedValueOnce(MOVED);
    fireEvent.wheel(chartArea(container), { deltaY: -100 });
    await settle();

    expect(mockRenderer.update.mock.calls[0]![0].interactionEvents).toHaveLength(1);
    expect(sentXBounds()).toEqual([]);

    fireEvent.doubleClick(chartArea(container));
    await settle();
    expect(sentXBounds()).toEqual([DATA_BOUNDS]);
  });

  it("keeps the zoom when the theme changes", async () => {
    const { container, rerender } = render(chart({ isSynced: false }));
    await settle();
    mockRenderer.scales = scales(1, 9);
    mockRenderer.update.mockResolvedValueOnce(MOVED);
    fireEvent.wheel(chartArea(container), { deltaY: -100 });
    await settle();
    mockRenderer.update.mockClear();

    rerender(chart({ isSynced: false, isDark: true }));
    await settle();

    expect(sentXBounds()).toEqual([expect.objectContaining({ min: 1, max: 9 })]);
  });

  it("reports the clicked time, but not at the end of a drag", async () => {
    const { container } = render(chart());
    await settle();
    const area = chartArea(container);

    fireEvent.click(area, { clientX: 30 });
    expect(onClick.mock.calls).toEqual([[3]]);

    const pointer = { pointerId: 1, isPrimary: true, button: 0, buttons: 1 };
    fireEvent.pointerDown(area, { ...pointer, clientX: 30 });
    fireEvent.pointerMove(area, { ...pointer, clientX: 60 });
    fireEvent.pointerUp(area, { ...pointer, clientX: 60 });
    fireEvent.click(area, { clientX: 60 });
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("holds playback while it draws, but not while it is hidden", async () => {
    const { rerender } = render(chart());
    await settle();
    await vi.waitFor(() => {
      expect(waitingFrames.size).toBe(0);
    });

    // The worker is gone before it answers
    mockRenderer.update.mockReturnValueOnce(new Promise(() => {}));
    rerender(chart({ width: 300 }));
    await settle();
    expect(waitingFrames.size).toBe(1);
    mockRenderer.update.mockClear();

    rerender(chart({ width: 0 }));
    await settle();
    await vi.waitFor(() => {
      expect(waitingFrames.size).toBe(0);
    });
    expect(mockRenderer.update).not.toHaveBeenCalled();
  });

  it("shows the states under the mouse, unless it left while they were looked up", async () => {
    const { container } = render(chart());
    await settle();
    const area = chartArea(container);
    mockRenderer.getElementsAtPixel.mockResolvedValue([
      { configIndex: 0, data: { x: 1, y: 0, states: ["idle", "driving"] } },
    ]);

    fireEvent.mouseMove(area, { clientX: 30 });
    fireEvent.mouseOut(area);
    await settle();
    expect(screen.queryByText("idle, driving")).toBeNull();

    fireEvent.mouseMove(area, { clientX: 30 });
    await settle();
    expect(screen.getByText("idle, driving")).not.toBeNull();
  });
});
