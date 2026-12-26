/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, renderHook } from "@testing-library/react";

import { MessageEvent, Topic } from "@digitalis/suite";
import { BuiltinPanelExtensionContext } from "@digitalis/suite-base/components/PanelExtensionAdapter";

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

function setup({ seekPlayback }: { seekPlayback?: () => void }) {
  type Args = Parameters<BuiltinPanelExtensionContext["unstable_subscribeMessageRange"]>[0];
  const reads = new Map<string, Args>();
  const context = {
    seekPlayback,
    unstable_subscribeMessageRange: (args: Args) => {
      reads.set(args.topic, args);
      return () => reads.delete(args.topic);
    },
  } as unknown as BuiltinPanelExtensionContext;
  const read = async (topic: string, batch: MessageEvent[]) => {
    await act(async () => {
      await reads.get(topic)!.onNewRangeIterator(
        (async function* () {
          yield batch;
        })(),
      );
    });
  };
  return { context, reads, read };
}

const problemOf = (state: ReturnType<typeof useGpsLinker>) => {
  const link = state.current?.linker.linkOf("odom");
  return link && "problem" in link ? link.problem : undefined;
};

describe("useGpsLinker", () => {
  it("reads nothing until it is enabled", () => {
    const { context, reads } = setup({ seekPlayback: () => {} });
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
    const { context, read } = setup({ seekPlayback: () => {} });
    const { result } = renderHook(() => useGpsLinker(context, topics, { isEnabled: true }));
    await read("/gps", [fix]);
    expect(result.current.current).toBeUndefined();
    await read("/tf", []);
    expect(problemOf(result.current)).toMatch(/No transform connects/);
  });

  it("updates with live messages", () => {
    vi.useFakeTimers();
    try {
      const { context } = setup({});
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
});
