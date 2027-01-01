/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { type Time, compare, fromMillis, toMillis } from "@foxglove/rostime";
import { act, renderHook, waitFor } from "@testing-library/react";

import type { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";

import { useGoTo } from "./useGoTo";

const mocks = vi.hoisted(() => ({
  pipeline: {} as { current: MessagePipelineContext },
  listeners: new Set<() => void>(),
  cut: {} as { start?: bigint; end?: bigint },
  variables: {} as Record<string, number>,
}));

vi.mock("@digitalis/suite-base/components/MessagePipeline", () => ({
  useMessagePipeline: (selector: (context: MessagePipelineContext) => unknown) =>
    selector(mocks.pipeline.current),
  useMessagePipelineGetter: () => () => mocks.pipeline.current,
  useMessagePipelineSubscribe: () => (listener: () => void) => {
    mocks.listeners.add(listener);
    return () => mocks.listeners.delete(listener);
  },
}));
vi.mock("@digitalis/suite-base/PanelAPI", () => ({
  useDataSourceInfo: () => mocks.pipeline.current.playerState.activeData,
}));
vi.mock("@digitalis/suite-base/hooks/usePathVariables", () => ({
  usePathVariables: () => mocks.variables,
}));
vi.mock("@digitalis/suite-base/hooks", () => ({ useAppTimeFormat: () => ({ timeZone: "UTC" }) }));
vi.mock("@digitalis/suite-base/util/broadcast/useBroadcast", () => ({
  usePostBroadcast: () => () => {},
}));
vi.mock("@digitalis/suite-base/components/ExportRecordingDialog/trimStore", () => ({
  useTrimStoreApi: () => ({ getState: () => mocks.cut }),
  clampTimeToCut: (time: Time) => time,
}));

type Setup = {
  text: string;
  /** Values of /a.x and /b.x, one message a second */
  a?: number[];
  b?: number[];
  at?: number;
  capabilities?: string[];
  /** Reads of the recording never get anything */
  isStuck?: boolean;
};

function setup({ text, a = [], b = [], at = 0, capabilities = [], isStuck = false }: Setup) {
  const activeData = {
    currentTime: fromMillis(at * 1000),
    startTime: fromMillis(0),
    endTime: fromMillis(100_000),
    isPlaying: false,
    lastSeekTime: 0,
    topicStats: new Map(),
    datatypes: new Map(),
    topics: [
      { name: "/a", schemaName: undefined },
      { name: "/b", schemaName: undefined },
      { name: "/alias", schemaName: undefined, aliasedFromName: "/a" },
    ],
  };
  const reads: { topic: string; start: number; end: number }[] = [];
  const endRead = vi.fn();
  const player = { isStuck };
  const getBatchIterator = (topic: string, range: { start: Time; end: Time }) => {
    reads.push({ topic, start: toMillis(range.start) / 1000, end: toMillis(range.end) / 1000 });
    if (player.isStuck) {
      return {
        next: async () => await new Promise<never>(() => {}),
        return: async () => {
          endRead();
          return { done: true, value: undefined };
        },
      };
    }
    return (async function* () {
      for (const [sec, x] of (topic === "/a" ? a : b).entries()) {
        const receiveTime = { sec, nsec: 0 };
        if (compare(receiveTime, range.start) >= 0 && compare(receiveTime, range.end) <= 0) {
          yield { type: "message-event", msgEvent: { topic, receiveTime, message: { x } } };
        }
      }
    })();
  };
  const setSubscriptions = vi.fn();
  mocks.pipeline.current = {
    playerState: { playerId: "1", capabilities, activeData },
    subscriptions: [],
    setSubscriptions,
    getBatchIterator,
  } as unknown as MessagePipelineContext;
  const moves: number[] = [];
  const move = (time: Time) => {
    moves.push(toMillis(time) / 1000);
    activeData.currentTime = time;
    for (const listener of mocks.listeners) {
      listener();
    }
  };
  const controls = { play: move, pause: () => {}, seek: move };
  const { result, rerender, unmount } = renderHook(({ path }) => useGoTo(path, controls), {
    initialProps: { path: text },
  });
  const go = (direction: "forward" | "backward") => {
    act(() => {
      result.current.go(direction);
    });
  };
  const status = async (type: string) => {
    await waitFor(() => {
      expect(result.current.status.type).toBe(type);
    });
  };
  return { go, status, result, rerender, unmount, moves, reads, endRead, player, setSubscriptions };
}

describe("useGoTo", () => {
  afterEach(() => {
    mocks.listeners.clear();
    mocks.cut = {};
    mocks.variables = {};
  });

  it("goes to the next and previous match, once per press", async () => {
    const { go, moves } = setup({ text: "/a.x > 1", a: [0, 2, 0, 2, 2, 0, 2] });
    go("forward");
    go("forward");
    await waitFor(() => {
      expect(moves).toEqual([1, 3]);
    });
    go("backward");
    await waitFor(() => {
      expect(moves).toEqual([1, 3, 1]);
    });
  });

  it("reads an alias under its name in the recording", async () => {
    const { go, moves, reads } = setup({ text: "/alias.x > 1", a: [0, 0, 2] });
    go("forward");
    await waitFor(() => {
      expect(moves).toEqual([2]);
    });
    expect(reads.every(({ topic }) => topic === "/a")).toBe(true);
  });

  it("fills in variables, also behind functions over time", async () => {
    mocks.variables = { limit: 2 };
    for (const text of ["/a.x > $limit", "/a.x.delta() > $limit", "/a.x.delta().mul($limit) > 5"]) {
      const { go, moves, unmount } = setup({ text, a: [0, 1, 2, 9] });
      go("forward");
      await waitFor(() => {
        expect(moves).toEqual([3]);
      });
      unmount();
    }
  });

  it("compares with another topic, read only as far as needed", async () => {
    const { go, moves, reads } = setup({
      text: "/a.x.sub(/b.x) > 5",
      a: [9, 9, 9, 9],
      b: [9, 1, 9, 9],
      at: 3,
    });
    go("backward");
    await waitFor(() => {
      expect(moves).toEqual([1]);
    });
    expect(reads[0]).toEqual({ topic: "/b", start: 0, end: 3 });
  });

  it("adds up from the start of the recording, but stays in the cut", async () => {
    mocks.cut.start = 2_000_000_000n;
    const a = [10, 10, 10, 10, 10, 10];
    const next = setup({ text: "/a.x.integral() > 35", a, at: 2 });
    next.go("forward");
    await waitFor(() => {
      expect(next.moves).toEqual([4]);
    });
    next.unmount();
    const previous = setup({ text: "/a.x.integral() > 5", a, at: 4 });
    previous.go("backward");
    await previous.status("none");
    expect(previous.moves).toEqual([]);
  });

  it("shows a slow read, and stops it at once", async () => {
    const { go, status, result, moves, endRead, player } = setup({
      text: "/a.x > 1",
      a: [0, 2],
      isStuck: true,
    });
    go("forward");
    await status("searching");
    act(() => {
      expect(result.current.stop()).toBe(true);
    });
    await status("idle");
    expect(endRead).toHaveBeenCalled();
    // The next search doesn't wait for it
    player.isStuck = false;
    go("forward");
    await waitFor(() => {
      expect(moves).toEqual([1]);
    });
  });

  it("drops the presses that wait when the text changes", async () => {
    const { go, status, rerender, moves } = setup({ text: "/a.x > 1", a: [0, 2], isStuck: true });
    go("forward");
    go("forward");
    await status("searching");
    rerender({ path: "/a.x > 2" });
    await status("idle");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await status("idle");
    expect(moves).toEqual([]);
  });

  it("subscribes to a live topic, and says that it has no history yet", async () => {
    const { go, status, result, setSubscriptions } = setup({
      text: "/a.x > 1",
      at: 5,
      capabilities: [PLAYER_CAPABILITIES.liveHistory],
    });
    go("backward");
    await status("problem");
    expect(result.current.status).toMatchObject({ problem: "notRecorded" });
    expect(setSubscriptions.mock.lastCall?.[1]).toMatchObject([{ topic: "/a" }]);
  });

  it("goes to a time, and says when it is outside", () => {
    const { go, moves, result, rerender } = setup({ text: "0:30" });
    go("forward");
    expect(moves).toEqual([30]);
    rerender({ path: "5:00" });
    go("forward");
    expect(result.current.status).toEqual({ type: "problem", problem: "outside" });
  });
});
