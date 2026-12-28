/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { fromMillis, toMillis, type Time } from "@foxglove/rostime";
import { act, renderHook } from "@testing-library/react";

import type { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";

import { useMessageStep } from "./useMessageStep";

const mocks = vi.hoisted(() => ({
  pipeline: {} as { current?: MessagePipelineContext },
  listeners: new Set<() => void>(),
  cut: {} as { end?: Time },
}));

vi.mock("@digitalis/suite-base/components/MessagePipeline", () => ({
  useMessagePipelineGetter: () => () => mocks.pipeline.current,
  useMessagePipelineSubscribe: () => (listener: () => void) => {
    mocks.listeners.add(listener);
    return () => mocks.listeners.delete(listener);
  },
}));
vi.mock("@digitalis/suite-base/util/broadcast/useBroadcast", () => ({
  usePostBroadcast: () => () => {},
}));
vi.mock("@digitalis/suite-base/components/ExportRecordingDialog/trimStore", () => ({
  useTrimStoreApi: () => ({ getState: () => mocks.cut }),
  clampTimeToCut: (time: Time, { end }: { end?: Time }) =>
    end && toMillis(time) > toMillis(end) ? end : time,
}));

/** A player with messages at the given times that moves as soon as it is told to */
function setup({ messages, at, isPlaying = false, capabilities = [], onRead }: Setup) {
  const activeData = {
    currentTime: fromMillis(at),
    startTime: fromMillis(0),
    endTime: fromMillis(100_000),
    isPlaying,
    lastSeekTime: 0,
    topicStats: new Map(),
    topics: [
      { name: "/a", schemaName: undefined },
      { name: "/alias", schemaName: undefined, aliasedFromName: "/a" },
    ],
  };
  const update = (change: Partial<typeof activeData>) => {
    Object.assign(activeData, change);
    for (const listener of mocks.listeners) {
      listener();
    }
  };
  const iterate = async function* (topics: string[], range?: { start?: Time; end?: Time }) {
    onRead?.(update);
    for (const ms of messages) {
      if (
        topics.includes("/a") &&
        ms >= (range?.start ? toMillis(range.start) : 0) &&
        ms <= (range?.end ? toMillis(range.end) : Infinity)
      ) {
        yield { type: "message-event", msgEvent: { topic: "/a", receiveTime: fromMillis(ms) } };
      }
    }
  };
  mocks.pipeline.current = {
    playerState: { playerId: "1", capabilities, activeData },
    getInspectionIterator: iterate,
    getBatchIterator: () => undefined,
    getLastMessages: () => [],
    getMessageAtTime: async () => undefined,
  } as unknown as MessagePipelineContext;
  const moves: string[] = [];
  const move = (name: string) => (time: Time) => {
    moves.push(`${name} ${time.sec * 1000 + time.nsec / 1e6}`);
    update({ currentTime: time });
  };
  const pause = vi.fn(() => {
    update({ isPlaying: false });
  });
  const play = vi.fn(move("play"));
  const { result } = renderHook(() => useMessageStep({ play, pause, seek: move("seek") }));
  return { step: result.current, moves, play, pause, update };
}
type Update = (change: { currentTime?: Time; isPlaying?: boolean; lastSeekTime?: number }) => void;
type Setup = {
  messages: number[];
  at: number;
  isPlaying?: boolean;
  capabilities?: string[];
  /** Called when a step starts to read */
  onRead?: (update: Update) => void;
};

describe("useMessageStep", () => {
  afterEach(() => {
    delete mocks.cut.end;
    mocks.listeners.clear();
  });

  it("plays to a message close by and seeks to one far away", async () => {
    const { step, moves } = setup({ messages: [100, 180, 20_000], at: 100 });
    act(() => {
      step("/a", "forward");
      step("/a", "forward");
    });
    await vi.waitFor(() => {
      expect(moves).toEqual(["play 180", "seek 20000"]);
    });
  });

  it("steps to a panel's moments, within the cut", async () => {
    const { step, moves } = setup({ messages: [], at: 100 });
    mocks.cut.end = fromMillis(10_000);
    const found = [150, 5000, 20_000];
    const find = vi.fn(async () => fromMillis(found.shift()!));
    act(() => {
      step({ kind: "changes" as const, label: "/robot.mode", find }, "forward");
      step({ kind: "changes" as const, label: "/robot.mode", find }, "forward");
      step({ kind: "changes" as const, label: "/robot.mode", find }, "forward");
    });
    await vi.waitFor(() => {
      expect(find).toHaveBeenCalledTimes(3);
    });
    expect(moves).toEqual(["play 150", "seek 5000"]);
    expect(find.mock.lastCall).toEqual([fromMillis(5000), "forward", expect.any(AbortSignal)]);
  });

  it("counts every press, but not a held key's repeats while a step is under way", async () => {
    const { step, moves } = setup({ messages: [100, 180, 260, 340], at: 340 });
    act(() => {
      step("/a", "backward");
      step("/a", "backward", { repeat: true });
      step("/a", "backward", { repeat: false });
    });
    await vi.waitFor(() => {
      expect(moves).toEqual(["seek 260", "seek 180"]);
    });
  });

  it("pauses first and steps from where playback stopped", async () => {
    const { step, moves, pause, update } = setup({
      messages: [100, 180, 260],
      at: 100,
      isPlaying: true,
    });
    pause.mockImplementation(() => {
      update({ currentTime: fromMillis(200), isPlaying: false });
    });
    act(() => {
      step("/a", "forward");
    });
    await vi.waitFor(() => {
      expect(moves).toEqual(["play 260"]);
    });
  });

  it("gives way when the user goes elsewhere while it reads", async () => {
    let hasGone = false;
    const { step, moves } = setup({
      messages: [100, 180, 260],
      at: 100,
      onRead: (update) => {
        if (!hasGone) {
          hasGone = true;
          update({ currentTime: fromMillis(50) });
        }
      },
    });
    act(() => {
      step("/a", "forward");
      step("/a", "forward");
    });
    // The user's move ends both; the next press starts from there
    await vi.waitFor(() => {
      expect(hasGone).toBe(true);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(moves).toEqual([]);
    act(() => {
      step("/a", "forward");
    });
    await vi.waitFor(() => {
      expect(moves).toEqual(["play 100"]);
    });
  });

  it("does not stop playback the user started between steps, or one with nowhere to go", async () => {
    const { step, moves, pause, update } = setup({ messages: [100, 180, 260], at: 260 });
    const onArrival = () => {
      if (moves.length === 1) {
        mocks.listeners.delete(onArrival);
        update({ isPlaying: true });
      }
    };
    mocks.listeners.add(onArrival);
    act(() => {
      step("/a", "backward");
      step("/a", "backward");
    });
    await vi.waitFor(() => {
      expect(moves).toEqual(["seek 180"]);
    });
    update({ currentTime: fromMillis(300) });
    act(() => {
      step("/a", "forward");
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(moves).toEqual(["seek 180"]);
    expect(pause).not.toHaveBeenCalled();
  });

  it("shows a live message at the end shown, not the newest data", async () => {
    const { step, moves } = setup({
      messages: [100, 100_000],
      at: 100,
      capabilities: [PLAYER_CAPABILITIES.liveHistory],
    });
    const seen: Time[] = [];
    mocks.listeners.add(() => {
      seen.push(mocks.pipeline.current!.playerState.activeData!.currentTime);
    });
    act(() => {
      step("/a", "forward");
    });
    await vi.waitFor(() => {
      expect(moves).toEqual(["seek 100000.000001"]);
    });
    expect(seen).toEqual([{ sec: 100, nsec: 1 }]);
  });

  it("keeps following live data when asked for the next message", async () => {
    const { step, moves, pause } = setup({
      messages: [100_000, 100_100],
      at: 100_000,
      isPlaying: true,
      capabilities: [PLAYER_CAPABILITIES.liveHistory],
    });
    act(() => {
      step("/a", "forward");
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(moves).toEqual([]);
    expect(pause).not.toHaveBeenCalled();
  });

  it("reads an aliased topic by its name in the recording", async () => {
    const { step, moves } = setup({ messages: [100, 180], at: 100 });
    act(() => {
      step("/alias", "forward");
    });
    await vi.waitFor(() => {
      expect(moves).toEqual(["play 180"]);
    });
  });

  it("steps again right after the user paused a step that was still loading", async () => {
    const { step, moves, play, update } = setup({ messages: [100, 180], at: 100 });
    play.mockImplementationOnce(() => {
      update({ isPlaying: true });
    });
    act(() => {
      step("/a", "forward");
    });
    await vi.waitFor(() => {
      expect(play).toHaveBeenCalledTimes(1);
    });
    await act(async () => {
      update({ isPlaying: false });
    });
    act(() => {
      step("/a", "forward", { repeat: true });
    });
    await vi.waitFor(() => {
      expect(moves).toEqual(["play 180"]);
    });
  });

  it("leaves playback alone when the user seeks while the first step reads", async () => {
    const { step, moves, pause } = setup({
      messages: [100, 180, 260],
      at: 100,
      isPlaying: true,
      onRead: (update) => {
        update({ currentTime: fromMillis(50), lastSeekTime: 1 });
      },
    });
    act(() => {
      step("/a", "forward");
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(pause).not.toHaveBeenCalled();
    expect(moves).toEqual([]);
  });

  it("does not leave the cut", async () => {
    const { step, moves } = setup({ messages: [100, 180, 260], at: 180 });
    mocks.cut.end = fromMillis(200);
    act(() => {
      step("/a", "forward");
      step("/a", "backward");
    });
    await vi.waitFor(() => {
      expect(moves).toEqual(["seek 100"]);
    });
  });
});
