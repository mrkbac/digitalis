/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { act, render } from "@testing-library/react";

import { RpcScales } from "@digitalis/suite-base/components/Chart/types";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import TimeBasedChart from "./index";

const mocks = vi.hoisted(() => ({
  chartRenders: 0,
  tooltipRenders: 0,
  onScalesUpdate: undefined as
    | undefined
    | ((scales: RpcScales, opt: { userInteraction: boolean }) => void),
  setScales: () => {},
  provided: { data: { datasets: [] }, bounds: { x: { min: 0, max: 10 }, y: { min: 0, max: 1 } } },
}));

vi.mock("@digitalis/suite-base/components/Chart/index", () => ({
  __esModule: true,
  default: (props: { onScalesUpdate: typeof mocks.onScalesUpdate }) => {
    mocks.chartRenders++;
    mocks.onScalesUpdate = props.onScalesUpdate;
    return <div data-testid="chart" />;
  },
}));
vi.mock("@mui/material", async (importOriginal) => {
  const material = await importOriginal<typeof import("@mui/material")>();
  return {
    ...material,
    Tooltip: (props: Parameters<typeof material.Tooltip>[0]) => {
      mocks.tooltipRenders++;
      return <material.Tooltip {...props} />;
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
const mockPauseFrame = () => () => {};
vi.mock("@digitalis/suite-base/components/MessagePipeline", () => ({
  useMessagePipeline: (selector: (ctx: unknown) => unknown) =>
    selector({ pauseFrame: mockPauseFrame }),
}));
const mockNoop = () => {};
const mockTimelineState = { globalBounds: undefined, setGlobalBounds: mockNoop };
vi.mock(
  "@digitalis/suite-base/context/TimelineInteractionStateContext",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@digitalis/suite-base/context/TimelineInteractionStateContext")
    >()),
    useTimelineInteractionState: (selector: (state: unknown) => unknown) =>
      selector(mockTimelineState),
    useSetHoverValue: () => mockNoop,
    useClearHoverValue: () => mockNoop,
  }),
);

const DATA = { datasets: [] };
const X_AXES = {};
const Y_AXES = {};
const onClick = () => {};

function chart(currentTime: number) {
  return (
    <ThemeProvider isDark={false}>
      <TimeBasedChart
        width={200}
        height={100}
        data={DATA}
        xAxes={X_AXES}
        yAxes={Y_AXES}
        onClick={onClick}
        currentTime={currentTime}
      />
    </ThemeProvider>
  );
}

describe("TimeBasedChart", () => {
  it("moves the playback bar on a playback tick without rendering the tooltip or the chart again", () => {
    const { container, rerender } = render(chart(2));
    act(() => {
      mocks.onScalesUpdate?.(
        {
          x: { min: 0, max: 10, pixelMin: 0, pixelMax: 100 },
          y: { min: 0, max: 1, pixelMin: 0, pixelMax: 100 },
        },
        { userInteraction: false },
      );
    });
    const bar = container.querySelector<HTMLElement>('[class*="playbackBar"]')?.parentElement;
    expect(bar?.style.transform).toBe("translateX(20px)");
    const chartRenders = mocks.chartRenders;
    const tooltipRenders = mocks.tooltipRenders;

    rerender(chart(5));

    expect(bar?.style.transform).toBe("translateX(50px)");
    expect(mocks.chartRenders).toBe(chartRenders);
    expect(mocks.tooltipRenders).toBe(tooltipRenders);
  });
});
