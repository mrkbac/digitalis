/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { type Time, compare, fromSec, toSec } from "@foxglove/rostime";
import { act, renderHook } from "@testing-library/react";

import type { SubscribePayload } from "@digitalis/suite-base/players/types";

import { useLiveStateSamples } from "./useLiveStateSamples";

const mocks = vi.hoisted(() => ({
  history: [] as { sec: number; mode: string }[],
  end: 0,
  reads: [] as [topic: string, startSec: number][],
  setSubscriptions: vi.fn<(id: string, subscriptions: SubscribePayload[]) => void>(),
}));

vi.mock("@digitalis/suite-base/components/MessagePipeline", () => {
  const getPipeline = () => ({
    playerState: {
      activeData: {
        startTime: { sec: 0, nsec: 0 },
        endTime: { sec: mocks.end, nsec: 0 },
        topicStats: new Map([["/state", { numMessages: 1 }]]),
      },
    },
    async *getBatchIterator(topic: string, { start }: { start: Time }) {
      mocks.reads.push([topic, start.sec]);
      for (const { sec, mode } of [...mocks.history]) {
        const receiveTime = fromSec(sec);
        if (compare(receiveTime, start) >= 0) {
          yield { type: "message-event", msgEvent: { topic, receiveTime, message: { mode } } };
        }
      }
    },
  });
  return {
    useMessagePipeline: () => mocks.setSubscriptions,
    useMessagePipelineGetter: () => getPipeline,
  };
});
vi.mock(
  "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems",
  () => ({
    useCachedGetMessagePathDataItems:
      () =>
      (path: string, { message }: { message: { mode: string } }) => [{ path, value: message.mode }],
  }),
);
vi.mock("@digitalis/suite-base/hooks/useGlobalVariables", () => ({
  default: () => ({ globalVariables: {} }),
}));

const PATHS = ["/state.mode"];

describe("useLiveStateSamples", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("subscribes, adds what arrives once each, and starts over when the clock went back", async () => {
    mocks.history = [
      { sec: 1, mode: "IDLE" },
      { sec: 2, mode: "RUN" },
    ];
    mocks.end = 20;
    const { result, unmount } = renderHook(() => useLiveStateSamples(PATHS));
    const seen = () =>
      result.current?.byPath["/state.mode"]
        ?.toArray()
        .map(({ receiveTime, value }) => [toSec(receiveTime), value]);
    const tick = async () => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1100);
      });
    };
    await tick();
    expect(mocks.setSubscriptions.mock.calls[0]?.[1].map(({ topic }) => topic)).toEqual(["/state"]);
    expect(seen()?.map(([sec]) => sec)).toEqual([1, 2]);

    mocks.history.push({ sec: 20, mode: "ERROR" });
    await tick();
    expect(seen()?.map(([sec]) => sec)).toEqual([1, 2, 20]);

    mocks.history = [{ sec: 3, mode: "IDLE" }];
    mocks.end = 3;
    await tick();
    expect(seen()?.map(([sec]) => sec)).toEqual([3]);

    unmount();
    expect(mocks.setSubscriptions.mock.lastCall?.[1]).toEqual([]);
  });

  it("runs a script over the whole history each time, and reads the topics a path takes as arguments", async () => {
    mocks.history = [{ sec: 1, mode: "IDLE" }];
    mocks.end = 20;
    const paths = ["/script_output.mode", "/state.mode.@sub(/other.value)"];
    const { result } = renderHook(() => useLiveStateSamples(paths));
    mocks.reads = [];
    mocks.setSubscriptions.mockClear();
    for (let i = 0; i < 2; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1100);
      });
    }
    const startsOf = (name: string) =>
      mocks.reads.filter(([topic]) => topic === name).map(([, startSec]) => startSec);
    expect(new Set(startsOf("/script_output"))).toEqual(new Set([0]));
    expect(startsOf("/state").at(-1)).toBe(1);
    expect(startsOf("/other").at(-1)).toBe(1);
    expect(result.current?.byPath["/script_output.mode"]?.size()).toBe(1);
  });
});
