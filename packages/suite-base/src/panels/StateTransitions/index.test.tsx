/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom/vitest";
import { BasicBuilder } from "@lichtblick/test-builders";
import { fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import type { Mock } from "vitest";

import {
  PathSample,
  PathSampleColumns,
  toPathSample,
} from "@digitalis/suite-base/components/MessagePathSyntax/PathSampleColumns";
import { MessagePathDataItem } from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";
import { usePathSampleHistory } from "@digitalis/suite-base/components/MessagePathSyntax/usePathSampleHistory";
import { panelMenuItems } from "@digitalis/suite-base/components/PanelToolbar/panelMenuItems";
import { panelIdsByTopic, usePanelTopicsStore } from "@digitalis/suite-base/components/panelTopics";
import { MAX_SAMPLES_PER_PATH } from "@digitalis/suite-base/panels/StateTransitions/constants";
import { SamplesByPath } from "@digitalis/suite-base/panels/StateTransitions/types";
import { copyPng, downloadPng } from "@digitalis/suite-base/panels/shared/imageExport";
import { MessageEvent } from "@digitalis/suite-base/players/types";
import MessageEventBuilder from "@digitalis/suite-base/testing/builders/MessageEventBuilder";

import { chartToPng } from "./chartImage";
import { useDecodedMessageRange } from "./hooks/useDecodedMessageRange";
import { usePanelSettings } from "./hooks/usePanelSettings";
import StateTransitionsPanelWithHoc from "./index";
import { StateTransitionConfig } from "./types";

const sample = ({
  messageEvent,
  queriedData,
}: {
  messageEvent: MessageEvent;
  queriedData: MessagePathDataItem[];
}): PathSample => toPathSample(messageEvent, queriedData);

// The Panel HOC is mocked to return the inner component, which takes config and saveConfig directly
const StateTransitionsPanel = StateTransitionsPanelWithHoc as unknown as React.ComponentType<{
  config: StateTransitionConfig;
  saveConfig: (config: Partial<StateTransitionConfig>) => void;
}>;

vi.mock("@digitalis/suite-base/components/Panel", () => ({
  __esModule: true,
  default: (Component: React.ComponentType) =>
    Object.assign(Component, { panelType: "StateTransitions", defaultConfig: {} }),
}));

vi.mock(
  "@digitalis/suite-base/components/MessagePathSyntax/usePathSampleHistory",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@digitalis/suite-base/components/MessagePathSyntax/usePathSampleHistory")
    >()),
    usePathSampleHistory: vi.fn(),
  }),
);
vi.mock("@digitalis/suite-base/panels/StateTransitions/hooks/useDecodedMessageRange");
vi.mock("@digitalis/suite-base/panels/StateTransitions/hooks/useConstantItems", () => {
  const constantItems = {};
  return { hasTopic: () => true, useConstantItems: () => constantItems };
});
vi.mock("@digitalis/suite-base/panels/StateTransitions/hooks/useStateStepMoments", () => ({
  useStateStepMoments: () => {},
}));
let mockCurrentTime = 0;
let mockMatchesApproximate = false;
vi.mock("@digitalis/suite-base/panels/StateTransitions/hooks/useStateTransitionsTime", () => ({
  __esModule: true,
  default: () => ({
    startTime: { sec: 0, nsec: 0 },
    currentTimeSinceStart: mockCurrentTime,
    endTimeSinceStart: 10,
  }),
}));
// The same objects on every render, as the hook keeps them while the data is unchanged
const mockData = vi.hoisted(() => ({
  data: { datasets: [{ data: [{ x: 1, y: 0, value: "A" }] }] },
  datasetPathIndexes: [0],
}));
vi.mock("@digitalis/suite-base/panels/StateTransitions/hooks/useStateTransitionsData", () => ({
  __esModule: true,
  // One point at x=1 so the mocked chart's click (below) lands on real data.
  default: () => ({
    pathState: [],
    data: mockData.data,
    datasetPathIndexes: mockData.datasetPathIndexes,
    minY: 0,
    rows: [],
    matchStarts: [1, 5],
    matchesApproximate: mockMatchesApproximate,
  }),
}));
const mockChartElement = vi.hoisted((): { current: HTMLElement | undefined } => ({
  current: undefined,
}));
vi.mock("./chartImage", () => ({ chartToPng: vi.fn() }));
vi.mock("@digitalis/suite-base/panels/shared/imageExport", () => ({
  copyPng: vi.fn().mockResolvedValue(undefined),
  downloadPng: vi.fn().mockResolvedValue(undefined),
}));
const mockContextMenu = vi.hoisted(() => ({ getItems: new Set<unknown>() }));
vi.mock("@digitalis/suite-base/components/PanelContextMenu", () => ({
  PanelContextMenu: ({ getItems }: { getItems: unknown }) => {
    mockContextMenu.getItems.add(getItems);
    return <></>;
  },
}));
vi.mock("@digitalis/suite-base/panels/StateTransitions/hooks/useChartScalesAndBounds", () => ({
  __esModule: true,
  default: () => ({
    databounds: { min: 0, max: 10 },
    width: 800,
    sizeRef: vi.fn(),
    sizeElement: mockChartElement.current,
  }),
}));
vi.mock("@digitalis/suite-base/components/PanelContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@digitalis/suite-base/components/PanelContext")>()),
  default: React.createContext({ id: "StateTransitions!test" }),
  usePanelContext: () => ({ setMessagePathDropConfig: vi.fn() }),
}));
vi.mock("@digitalis/suite-base/panels/StateTransitions/hooks/usePanelSettings");
const mockSeekPlayback = vi.fn();
vi.mock("@digitalis/suite-base/components/MessagePipeline", () => ({
  useMessagePipeline: (selector: (ctx: unknown) => unknown) =>
    selector({ playerState: { presence: "PRESENT" } }),
  useMessagePipelineGetter: () => mockGetPipeline,
}));
// The same getter on every render, as the real hook returns
const mockGetPipeline = () => ({
  seekPlayback: mockSeekPlayback,
  playerState: { activeData: { startTime: { sec: 0, nsec: 0 } } },
});
const mockRenders = vi.hoisted(() => ({
  toolbar: 0,
  chartClickHandlers: new Set<unknown>(),
  legendRows: new Set<unknown>(),
}));
vi.mock("@digitalis/suite-base/components/PanelToolbar", () => ({
  __esModule: true,
  default: ({ additionalIcons }: { additionalIcons: React.ReactNode }) => {
    mockRenders.toolbar++;
    return <div data-testid="panel-toolbar">{additionalIcons}</div>;
  },
}));
vi.mock("@digitalis/suite-base/components/TimeBasedChart", () => ({
  __esModule: true,
  default: ({ annotations, onClick }: { annotations: unknown[]; onClick: (x: number) => void }) => {
    mockRenders.chartClickHandlers.add(onClick);
    return (
      <button
        data-testid="time-based-chart"
        data-annotation-count={annotations.length}
        onClick={() => {
          onClick(1);
        }}
      />
    );
  },
}));
vi.mock("@digitalis/suite-base/panels/StateTransitions/PathLegend", () => ({
  PathLegend: ({ rows }: { rows: object }) => {
    mockRenders.legendRows.add(rows);
    return <div data-testid="path-legend" />;
  },
}));
const mockUsePathSampleHistory = usePathSampleHistory as Mock;
const mockUseDecodedMessageRange = useDecodedMessageRange as Mock;

function buildMessageAndData(path: string) {
  const topic = path.split(".")[0]!;
  return sample({
    messageEvent: MessageEventBuilder.messageEvent({ topic }),
    queriedData: [{ path, value: BasicBuilder.string() }],
  });
}

describe("StateTransitions", () => {
  const defaultConfig: StateTransitionConfig = {
    paths: [],
    isSynced: true,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockCurrentTime = 0;
    mockMatchesApproximate = false;
    mockContextMenu.getItems.clear();
    mockRenders.legendRows.clear();
    mockUseDecodedMessageRange.mockReturnValue([{}]);
    mockUsePathSampleHistory.mockReturnValue({});
  });

  function renderPanel(config: Partial<StateTransitionConfig> = {}) {
    const saveConfig = vi.fn();
    return {
      ...render(
        <StateTransitionsPanel config={{ ...defaultConfig, ...config }} saveConfig={saveConfig} />,
      ),
    };
  }

  it("should render the panel", () => {
    const { getByTestId } = renderPanel();
    expect(getByTestId("time-based-chart")).toBeDefined();
    expect(getByTestId("path-legend")).toBeDefined();
  });

  it("should pass pathStrings to usePathSampleHistory when no range data", () => {
    mockUseDecodedMessageRange.mockReturnValue([{}]);
    const topicA = BasicBuilder.string();
    const topicB = BasicBuilder.string();

    renderPanel({
      paths: [
        { value: topicA, timestampMethod: "receiveTime" },
        { value: topicB, timestampMethod: "receiveTime" },
      ],
    });

    expect(mockUsePathSampleHistory).toHaveBeenCalledWith(
      [topicA, topicB],
      MAX_SAMPLES_PER_PATH,
      [],
      [],
    );
  });

  it("should remove marker annotations when a path timestamp source changes", () => {
    // Given
    const topic = BasicBuilder.string();
    const { rerender } = renderPanel({
      paths: [{ value: topic, timestampMethod: "receiveTime" }],
    });
    fireEvent.click(screen.getByTestId("state-transitions-measure-mode-toggle"));
    fireEvent.click(screen.getByTestId("time-based-chart"));
    expect(screen.getByTestId("time-based-chart")).toHaveAttribute("data-annotation-count", "1");

    // When
    rerender(
      <StateTransitionsPanel
        config={{
          ...defaultConfig,
          paths: [{ value: topic, timestampMethod: "headerStamp" }],
        }}
        saveConfig={vi.fn()}
      />,
    );

    // Then
    expect(screen.getByTestId("time-based-chart")).toHaveAttribute("data-annotation-count", "0");
  });

  it("counts as a reader of its topics when range data is active", () => {
    mockUseDecodedMessageRange.mockReturnValue([
      { "/a.x": PathSampleColumns.from([buildMessageAndData("/a.x")]) },
    ]);

    const { unmount } = renderPanel({
      paths: [{ value: "/a.x", timestampMethod: "receiveTime" }],
    });

    const topics = () => [...panelIdsByTopic(usePanelTopicsStore.getState().readers).keys()];
    expect(topics()).toEqual(["/a"]);
    unmount();
    expect(topics()).toEqual([]);
  });

  it("should pass empty array to usePathSampleHistory when range data is active", () => {
    const topic = BasicBuilder.string();
    const decodedMessages: SamplesByPath[] = [
      { [topic]: PathSampleColumns.from([buildMessageAndData(topic)]) },
    ];
    mockUseDecodedMessageRange.mockReturnValue(decodedMessages);

    renderPanel({
      paths: [{ value: topic, timestampMethod: "receiveTime" }],
    });

    expect(mockUsePathSampleHistory).toHaveBeenCalledWith([], MAX_SAMPLES_PER_PATH, [], []);
  });

  it("should pass pathStrings when decodedMessages has matching paths but empty arrays", () => {
    const topic = BasicBuilder.string();
    const decodedMessages: SamplesByPath[] = [{ [topic]: PathSampleColumns.from([]) }];
    mockUseDecodedMessageRange.mockReturnValue(decodedMessages);

    renderPanel({
      paths: [{ value: topic, timestampMethod: "receiveTime" }],
    });

    expect(mockUsePathSampleHistory).toHaveBeenCalledWith([topic], MAX_SAMPLES_PER_PATH, [], []);
  });

  it("should skip usePathSampleHistory when any path has range data", () => {
    const topicA = BasicBuilder.string();
    const topicB = BasicBuilder.string();
    const decodedMessages: SamplesByPath[] = [
      {
        [topicA]: PathSampleColumns.from([buildMessageAndData(topicA)]),
        [topicB]: PathSampleColumns.from([]),
      },
    ];
    mockUseDecodedMessageRange.mockReturnValue(decodedMessages);

    renderPanel({
      paths: [
        { value: topicA, timestampMethod: "receiveTime" },
        { value: topicB, timestampMethod: "receiveTime" },
      ],
    });

    expect(mockUsePathSampleHistory).toHaveBeenCalledWith([], MAX_SAMPLES_PER_PATH, [], []);
  });

  it.each([undefined, "=> 2"])("hides match navigation for condition %s", (condition) => {
    renderPanel({ paths: [{ value: "/a.b", condition, timestampMethod: "receiveTime" }] });
    expect(screen.queryByTestId("state-transitions-match-count")).toBeNull();
  });

  it("keeps the toolbar and the chart's click handler between playback ticks", () => {
    const config = {
      ...defaultConfig,
      paths: [{ value: "/a.b", condition: "> 2", timestampMethod: "receiveTime" as const }],
    };
    const saveConfig = vi.fn();
    const { rerender } = render(<StateTransitionsPanel config={config} saveConfig={saveConfig} />);
    const toolbarRenders = mockRenders.toolbar;
    const clickHandlers = mockRenders.chartClickHandlers.size;

    // A tick that passes no match
    mockCurrentTime = 0.5;
    rerender(<StateTransitionsPanel config={config} saveConfig={saveConfig} />);
    expect(mockRenders.toolbar).toBe(toolbarRenders);
    expect(mockRenders.chartClickHandlers.size).toBe(clickHandlers);

    // Passing the first match updates the count and enables the previous button
    mockCurrentTime = 2;
    rerender(<StateTransitionsPanel config={config} saveConfig={saveConfig} />);
    expect(screen.getByTestId("state-transitions-match-count")).toHaveTextContent("1/2");
    expect(screen.getByTestId("state-transitions-previous-match")).toBeEnabled();
    fireEvent.click(screen.getByTestId("state-transitions-next-match"));
    expect(mockSeekPlayback).toHaveBeenLastCalledWith({ sec: 5, nsec: 0 });
  });

  it("keeps the legend's rows and the settings while new data changes neither", () => {
    const config = {
      ...defaultConfig,
      paths: [{ value: "/a.b", timestampMethod: "receiveTime" as const }],
    };
    const { rerender } = render(<StateTransitionsPanel config={config} saveConfig={vi.fn()} />);
    mockUsePathSampleHistory.mockReturnValue({});
    rerender(<StateTransitionsPanel config={config} saveConfig={vi.fn()} />);

    expect(mockRenders.legendRows.size).toBe(1);
    const pathStates = vi.mocked(usePanelSettings).mock.calls.map((args) => args[2]);
    expect(pathStates.length).toBeGreaterThan(1);
    expect(new Set(pathStates).size).toBe(1);
  });

  it("indicates when the match count and navigation are approximate", () => {
    mockMatchesApproximate = true;
    renderPanel({ paths: [{ value: "/a.b", condition: "> 2", timestampMethod: "receiveTime" }] });

    const count = screen.getByTestId("state-transitions-match-count");
    expect(count).toHaveTextContent("≈0/2");
    expect(count).toHaveAttribute("title", expect.stringContaining("navigation may miss matches"));
  });

  it("shows the match count and seeks between matches with buttons and N / Shift+N", () => {
    renderPanel({
      paths: [{ value: "/a.b", condition: "> 2", timestampMethod: "receiveTime" }],
    });

    expect(screen.getByTestId("state-transitions-match-count")).toHaveTextContent("0/2");
    expect(screen.getByTestId("state-transitions-previous-match")).toBeDisabled();

    fireEvent.click(screen.getByTestId("state-transitions-next-match"));
    expect(mockSeekPlayback).toHaveBeenLastCalledWith({ sec: 1, nsec: 0 });

    fireEvent.keyDown(document, { key: "n" });
    expect(mockSeekPlayback).toHaveBeenCalledTimes(2);
    expect(mockSeekPlayback).toHaveBeenLastCalledWith({ sec: 1, nsec: 0 });

    // Nothing before the playhead (t=0), so Shift+N does not seek.
    fireEvent.keyDown(document, { key: "N", shiftKey: true });
    expect(mockSeekPlayback).toHaveBeenCalledTimes(2);
  });

  it("copies and saves the chart from the menu", async () => {
    const png = new Blob(["png"]);
    vi.mocked(chartToPng).mockResolvedValue(png);
    mockChartElement.current = document.createElement("div");
    const chart = mockChartElement.current.appendChild(document.createElement("canvas"));
    const paths = [{ value: "/a.b", timestampMethod: "receiveTime" as const }];
    renderPanel({ paths });

    const [copy, save] = panelMenuItems("StateTransitions!test");
    copy!.onClick();
    expect(chartToPng).toHaveBeenCalledWith(chart, expect.objectContaining({ paths }));
    await expect(vi.mocked(copyPng).mock.calls[0]![0]).resolves.toBe(png);
    save!.onClick();
    expect(downloadPng).toHaveBeenCalledWith(expect.any(Promise), "state_transitions.png");
  });

  it("keeps the same menu while new data arrives, so a long press is not cut off", () => {
    const paths = [{ value: "/a.b", timestampMethod: "receiveTime" as const }];
    const { rerender } = render(
      <StateTransitionsPanel config={{ paths, isSynced: true }} saveConfig={vi.fn()} />,
    );
    mockCurrentTime = 2;
    rerender(<StateTransitionsPanel config={{ paths, isSynced: true }} saveConfig={vi.fn()} />);
    expect(mockContextMenu.getItems.size).toBe(1);
  });

  it("with several condition panels, N only seeks in the hovered one", () => {
    const path = { value: "/a.b", condition: "> 2", timestampMethod: "receiveTime" as const };
    renderPanel({ paths: [path] });
    renderPanel({ paths: [path] });

    fireEvent.keyDown(document, { key: "n" });
    expect(mockSeekPlayback).not.toHaveBeenCalled();

    fireEvent.pointerEnter(screen.getAllByTestId("state-transitions-match-count")[1]!);
    fireEvent.keyDown(document, { key: "n" });
    expect(mockSeekPlayback).toHaveBeenCalledTimes(1);
  });

  it.each([
    [1, "1/2", true, false],
    [3, "1/2", false, false],
    [5, "2/2", false, true],
  ])("at t=%s shows %s with previous/next disabled = %s/%s", (time, count, noPrev, noNext) => {
    mockCurrentTime = time;
    renderPanel({ paths: [{ value: "/a.b", condition: "> 2", timestampMethod: "receiveTime" }] });

    expect(screen.getByTestId("state-transitions-match-count")).toHaveTextContent(count);
    expect(screen.getByTestId("state-transitions-previous-match").hasAttribute("disabled")).toBe(
      noPrev,
    );
    expect(screen.getByTestId("state-transitions-next-match").hasAttribute("disabled")).toBe(
      noNext,
    );
  });
});
