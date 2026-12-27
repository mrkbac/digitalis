/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, renderHook } from "@testing-library/react";

import { MessageEvent, Topic } from "@digitalis/suite";
import { BuiltinPanelExtensionContext } from "@digitalis/suite-base/components/PanelExtensionAdapter";

import { GpsLinker } from "./gpsLink";
import { useGpsLinker } from "./useGpsLinker";

const topics: Topic[] = [
  { name: "/gps", schemaName: "sensor_msgs/NavSatFix" },
  { name: "/tf", schemaName: "tf2_msgs/TFMessage" },
  { name: "/other", schemaName: "std_msgs/String" },
];

const fix: MessageEvent = {
  topic: "/gps",
  schemaName: "sensor_msgs/NavSatFix",
  receiveTime: { sec: 1, nsec: 0 },
  sizeInBytes: 0,
  message: { header: { frame_id: "gps" }, latitude: 1, longitude: 2 },
};

type Source = "recording" | "live" | "live with history";

function setup(source: Source) {
  type Args = Parameters<BuiltinPanelExtensionContext["unstable_subscribeMessageRange"]>[0];
  const queues = new Map<string, { finish: (messages: MessageEvent[] | Error) => void }>();
  const context = {
    // Some live sources can be told to seek, too
    seekPlayback: () => {},
    unstable_subscribeMessageRange: (args: Args) => {
      const { promise, resolve } = Promise.withResolvers<MessageEvent[] | Error>();
      queues.set(args.topic, { finish: resolve });
      if (source !== "live") {
        void args.onNewRangeIterator(
          (async function* () {
            const messages = await promise;
            if (messages instanceof Error) {
              throw messages;
            }
            yield messages;
          })(),
          { liveHistory: source === "live with history" },
        );
      }
      return () => queues.delete(args.topic);
    },
  } as unknown as BuiltinPanelExtensionContext;
  const read = async (topic: string, messages: MessageEvent[] | Error) => {
    await act(async () => {
      queues.get(topic)!.finish(messages);
    });
  };
  return { context, reads: queues, read };
}

const problemOf = (state: ReturnType<typeof useGpsLinker>) => {
  const link = state.current?.linker.linkOf("odom");
  return link && "problem" in link ? link.problem : undefined;
};

describe("useGpsLinker", () => {
  it("reads nothing until it is enabled", () => {
    const { context, reads } = setup("recording");
    const { result, rerender } = renderHook(
      ({ isEnabled }) => useGpsLinker(context, topics, { isEnabled }),
      { initialProps: { isEnabled: false } },
    );
    expect(reads.size).toBe(0);
    rerender({ isEnabled: true });
    expect([...reads.keys()]).toEqual(["/gps", "/tf"]);
    expect(result.current.liveTopics).toEqual([]);
    rerender({ isEnabled: false });
    expect(reads.size).toBe(0);
  });

  it("has a recording's link once every topic is read", async () => {
    const { context, read } = setup("recording");
    const { result } = renderHook(() => useGpsLinker(context, topics, { isEnabled: true }));
    await read("/gps", [fix]);
    expect(result.current.current).toBeUndefined();
    await read("/tf", []);
    expect(problemOf(result.current)).toMatch(/No transform connects/);
  });

  it("updates with live messages", () => {
    vi.useFakeTimers();
    try {
      const { context } = setup("live");
      const { result } = renderHook(() => useGpsLinker(context, topics, { isEnabled: true }));
      expect(result.current.liveTopics.map((topic) => topic.name)).toEqual(["/gps", "/tf"]);
      const before = result.current.current;
      expect(problemOf(result.current)).toMatch(/no GPS fixes/);
      act(() => {
        result.current.addLive([fix]);
        vi.runAllTimers();
      });
      expect(result.current.current).not.toBe(before);
      expect(problemOf(result.current)).toMatch(/No transform connects/);
    } finally {
      vi.useRealTimers();
    }
  });

  it("doesn't count a recording's messages again while it plays", async () => {
    const { context, read } = setup("recording");
    const { result } = renderHook(() => useGpsLinker(context, topics, { isEnabled: true }));
    await read("/gps", []);
    await read("/tf", []);
    act(() => {
      result.current.addLive([fix]);
    });
    expect(problemOf(result.current)).toMatch(/no GPS fixes/);
  });

  it("places nothing by a recording that couldn't be read to its end", async () => {
    const { context, read } = setup("recording");
    const { result } = renderHook(() => useGpsLinker(context, topics, { isEnabled: true }));
    await read("/gps", [fix]);
    await read("/tf", new Error("offline"));
    expect(problemOf(result.current)).toMatch(/Reading \/tf failed/);
    expect(console.error).toHaveBeenCalled();
    vi.mocked(console.error).mockClear();
  });

  it("goes on from the history of a live session, using each message once", async () => {
    const { context, read } = setup("live with history");
    const addFixes = vi.spyOn(GpsLinker.prototype, "addFixes");
    const { result } = renderHook(() => useGpsLinker(context, topics, { isEnabled: true }));
    expect(result.current.liveTopics.map((topic) => topic.name)).toEqual(["/gps", "/tf"]);
    const later = { ...fix, receiveTime: { sec: 2, nsec: 0 } };
    act(() => {
      result.current.addLive([fix, later]);
    });
    await read("/gps", [fix]);
    expect(addFixes.mock.calls.flatMap(([events]) => events)).toEqual([fix, later]);
    addFixes.mockRestore();
  });

  it("updates in time after its topics changed", () => {
    vi.useFakeTimers();
    try {
      const { context } = setup("live");
      const { result, rerender } = renderHook(
        ({ shown }) => useGpsLinker(context, shown, { isEnabled: true }),
        { initialProps: { shown: topics } },
      );
      act(() => {
        result.current.addLive([fix]);
      });
      rerender({ shown: topics.slice(0, 1) });
      const before = result.current.current;
      act(() => {
        result.current.addLive([fix]);
        vi.runAllTimers();
      });
      expect(result.current.current).not.toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });
});
