/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, renderHook, waitFor } from "@testing-library/react";

import { useRecentTransforms } from "./useRecentTransforms";

const pipeline = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("@digitalis/suite-base/components/MessagePipeline", () => ({
  useMessagePipeline: (selector: (ctx: unknown) => unknown) => selector(pipeline.current),
  useMessagePipelineGetter: () => getPipeline,
}));
const getPipeline = () => pipeline.current;

const TOPICS = ["/tf"];

function transform(child: string, sec: number) {
  const time = { sec, nsec: 0 };
  return {
    type: "message-event",
    msgEvent: {
      topic: "/tf",
      schemaName: "foxglove.FrameTransform",
      receiveTime: time,
      sizeInBytes: 0,
      message: {
        timestamp: time,
        parent_frame_id: "map",
        child_frame_id: child,
        translation: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
    },
  };
}

function seekTo(sec: number, getBatchIterator: unknown) {
  pipeline.current = {
    playerState: {
      playerId: "player",
      activeData: {
        startTime: { sec: 0, nsec: 0 },
        currentTime: { sec, nsec: 0 },
        lastSeekTime: sec,
      },
    },
    getBatchIterator,
  };
}

describe("useRecentTransforms", () => {
  it("reads the frames of every publisher just before the current time", async () => {
    const getBatchIterator = vi.fn(async function* () {
      yield transform("odom", 9);
      yield transform("base_link", 10);
    });
    seekTo(10, getBatchIterator);
    const { result } = renderHook(() => useRecentTransforms(TOPICS));

    await waitFor(() => {
      expect([...result.current.entries.keys()]).toEqual(["odom", "base_link"]);
    });
    expect(getBatchIterator).toHaveBeenCalledExactlyOnceWith("/tf", {
      start: { sec: 8, nsec: 0 },
      end: { sec: 10, nsec: 0 },
    });
  });

  it("cancels a waiting read on a seek and drops what came before it", async () => {
    seekTo(10, async function* () {
      yield transform("odom", 9);
    });
    const { result, rerender, unmount } = renderHook(() => useRecentTransforms(TOPICS));
    await waitFor(() => {
      expect(result.current.entries.size).toBe(1);
    });

    const cancel = vi.fn(async () => ({ done: true, value: undefined }));
    const waiting = {
      next: async () => await new Promise(() => {}),
      return: cancel,
      [Symbol.asyncIterator]: () => waiting,
    };
    seekTo(5, () => waiting);
    act(() => {
      rerender();
    });
    expect(result.current.entries.size).toBe(0);
    expect(cancel).not.toHaveBeenCalled();

    unmount();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("has nothing for a live source", () => {
    seekTo(10, () => undefined);
    const { result } = renderHook(() => useRecentTransforms(TOPICS));
    expect(result.current.entries.size).toBe(0);
  });
});
