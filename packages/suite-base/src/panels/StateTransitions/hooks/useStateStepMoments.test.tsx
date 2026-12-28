/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { type Time, fromSec, toSec } from "@foxglove/rostime";
import { act, renderHook } from "@testing-library/react";

import { PathSampleColumns } from "@digitalis/suite-base/components/MessagePathSyntax/PathSampleColumns";
import type { PanelStepMoments } from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import type { SamplesByPath } from "@digitalis/suite-base/panels/StateTransitions/types";

import { useStateStepMoments } from "./useStateStepMoments";

const mocks = vi.hoisted(() => ({
  isLive: false,
  focusedPanelId: undefined as string | undefined,
  live: undefined as { byPath: SamplesByPath } | undefined,
  livePaths: [] as readonly string[],
  moments: undefined as PanelStepMoments | undefined,
}));
vi.mock("@digitalis/suite-base/components/MessagePipeline", () => ({
  useMessagePipeline: () => mocks.isLive,
}));
vi.mock("@digitalis/suite-base/components/PanelContext", () => ({
  usePanelContext: () => ({ id: "StateTransitions!a" }),
}));
vi.mock(
  "@digitalis/suite-base/components/PlaybackControls/PinnedState/useLiveStateSamples",
  () => ({
    useLiveStateSamples: (paths: readonly string[]) => {
      mocks.livePaths = paths;
      return mocks.live;
    },
  }),
);
vi.mock("@digitalis/suite-base/context/TimelineInteractionStateContext", () => ({
  useTimelineInteractionState: (selector: (store: object) => unknown) =>
    selector({ focusedPanelId: mocks.focusedPanelId }),
}));
vi.mock("@digitalis/suite-base/hooks/usePanelStepTopic", () => ({
  usePanelStepMoments: (moments: PanelStepMoments | undefined) => {
    mocks.moments = moments;
  },
}));

const PATH = "/robot.mode";
const samples = (values: [sec: number, value: string][]) =>
  PathSampleColumns.from(
    values.map(([sec, value]) => ({
      receiveTime: fromSec(sec),
      headerStamp: undefined,
      count: 1,
      value,
      constantName: undefined,
    })),
  );

function setup(initial: PathSampleColumns | undefined) {
  const pathStrings = [PATH];
  const paths = [{ value: PATH, timestampMethod: "receiveTime" as const }];
  const itemsPaths: string[] = [];
  const loadedPathsRef = { current: new Set<string>() };
  const { rerender } = renderHook(
    ({ recorded }: { recorded: readonly SamplesByPath[] }) => {
      useStateStepMoments({ paths, pathStrings, itemsPaths, recorded, loadedPathsRef });
    },
    { initialProps: { recorded: [{ [PATH]: initial }] } },
  );
  const signal = new AbortController().signal;
  return {
    loadAll: (columns: PathSampleColumns) => {
      loadedPathsRef.current.add(PATH);
      rerender({ recorded: [{ [PATH]: columns }] });
    },
    rerender: () => {
      rerender({ recorded: [{ [PATH]: initial }] });
    },
    find: async (sec: number, direction: "forward" | "backward") => {
      const time: Time | undefined = await mocks.moments!.find(fromSec(sec), direction, signal);
      return time && toSec(time);
    },
  };
}

describe("useStateStepMoments", () => {
  beforeEach(() => {
    Object.assign(mocks, { isLive: false, focusedPanelId: undefined, live: undefined });
  });

  it("waits for a change that isn't loaded yet, and doesn't stop where loading started", async () => {
    const { find, loadAll } = setup(
      samples([
        [50, "x"],
        [55, "y"],
        [60, "y"],
      ]),
    );
    expect(await find(52, "forward")).toBe(55);

    const backward = find(52, "backward");
    const all: [number, string][] = [
      [0, "x"],
      [10, "w"],
      [20, "x"],
      [50, "x"],
      [55, "y"],
      [60, "y"],
      [90, "z"],
    ];
    act(() => {
      loadAll(samples(all));
    });
    expect(await backward).toBe(20);
    expect(await find(10, "backward")).toBe(0);
    expect(await find(90, "forward")).toBeUndefined();
  });

  it("doesn't skip unloaded changes between the playhead and the loaded range", async () => {
    const { find, loadAll } = setup(
      samples([
        [50, "x"],
        [55, "y"],
      ]),
    );
    const forward = find(5, "forward");
    act(() => {
      loadAll(
        samples([
          [0, "a"],
          [10, "x"],
          [50, "x"],
          [55, "y"],
        ]),
      );
    });
    expect(await forward).toBe(10);
  });

  it("gives up after a while", async () => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const { find } = setup(undefined);
    const forward = find(5, "forward");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await forward).toBeUndefined();
  });

  it("reads the live history while the panel is focused", async () => {
    mocks.isLive = true;
    const { find, rerender } = setup(undefined);
    expect(mocks.livePaths).toEqual([]);
    mocks.focusedPanelId = "StateTransitions!a";
    mocks.live = {
      byPath: {
        [PATH]: samples([
          [1, "x"],
          [5, "y"],
          [9, "x"],
        ]),
      },
    };
    rerender();
    expect(mocks.livePaths).toEqual([PATH]);
    expect(await find(12, "backward")).toBe(9);
    expect(await find(9, "backward")).toBe(5);
    // Its oldest message isn't where the state began
    expect(await find(5, "backward")).toBeUndefined();
  });
});
