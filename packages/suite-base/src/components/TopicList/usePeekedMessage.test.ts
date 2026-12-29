/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { renderHook, waitFor } from "@testing-library/react";

import { MessageEvent } from "@digitalis/suite";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";

import { usePeekedMessage } from "./usePeekedMessage";

const { pipeline } = vi.hoisted(() => ({
  pipeline: {
    playerState: { capabilities: [] as string[], activeData: { currentTime: { sec: 5, nsec: 0 } } },
    sortedTopics: [{ name: "/battery", schemaName: "Battery" }],
    setSubscriptions: vi.fn(),
    getLastMessages: vi.fn(),
    getMessageAtTime: vi.fn(),
    getBatchIterator: vi.fn(),
    getInspectionIterator: vi.fn(),
  },
}));
vi.mock("@digitalis/suite-base/components/MessagePipeline", () => {
  const getPipeline = () => pipeline;
  return { useMessagePipelineGetter: () => getPipeline };
});
vi.mock("@digitalis/suite-base/components/PlaybackControls/decodeThumbnail", () => ({
  decodeThumbnail: vi.fn(),
}));

const event: MessageEvent = {
  topic: "/battery",
  schemaName: "Battery",
  receiveTime: { sec: 4, nsec: 0 },
  message: { voltage: 24 },
  sizeInBytes: 8,
};

describe("usePeekedMessage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    pipeline.playerState.capabilities = [PLAYER_CAPABILITIES.playbackControl];
    pipeline.getLastMessages.mockReturnValue([]);
    pipeline.getMessageAtTime.mockResolvedValue(undefined);
  });

  it("reads a recording without subscribing", async () => {
    // Given
    pipeline.getMessageAtTime.mockImplementation(async () => ({ ...event }));

    // When
    const { result, unmount } = renderHook(() => usePeekedMessage("/battery", 100));

    // Then
    await waitFor(() => {
      expect(result.current?.event).toEqual(event);
    });
    unmount();
    expect(pipeline.setSubscriptions).not.toHaveBeenCalled();
  });

  it.each([
    ["a live topic", []],
    ["a topic that can't be read on the side", [PLAYER_CAPABILITIES.playbackControl]],
  ])("subscribes to %s until it closes", async (_name, capabilities) => {
    // Given
    pipeline.playerState.capabilities = capabilities;
    pipeline.setSubscriptions.mockImplementation((_id: string, payloads: unknown[]) => {
      pipeline.getLastMessages.mockReturnValue(payloads.length > 0 ? [event] : []);
    });

    // When
    const { result, unmount } = renderHook(() => usePeekedMessage("/battery", 100));

    // Then
    await waitFor(() => {
      expect(result.current?.event).toBe(event);
    });
    unmount();
    expect(pipeline.setSubscriptions.mock.calls.map(([, payloads]) => payloads)).toEqual([
      [{ topic: "/battery", preloadType: "partial" }],
      [],
    ]);
  });

  it("tells a slow read from a topic without a message, and tries a failed one again", async () => {
    // Given
    const read = Promise.withResolvers<MessageEvent | undefined>();
    pipeline.getInspectionIterator.mockReturnValue({});
    pipeline.getMessageAtTime.mockReturnValueOnce(read.promise).mockResolvedValue(event);
    const { result } = renderHook(() => usePeekedMessage("/battery", 100));
    await waitFor(() => {
      expect(result.current?.isLoading).toBe(true);
    });

    // When
    read.reject(new Error("connection lost"));

    // Then
    await waitFor(
      () => {
        expect(result.current?.event).toBe(event);
      },
      { timeout: 5000 },
    );
  });

  it("says when a recorded topic has no message, without subscribing", async () => {
    // Given
    pipeline.getInspectionIterator.mockReturnValue({});

    // When
    const { result } = renderHook(() => usePeekedMessage("/battery", 100));

    // Then
    expect(result.current).toBeUndefined();
    await waitFor(() => {
      expect(result.current).toEqual({ isLoading: false, event: undefined, picture: undefined });
    });
    expect(pipeline.setSubscriptions).not.toHaveBeenCalled();
    // It reads once while the time stands still
    expect(pipeline.getMessageAtTime).toHaveBeenCalledOnce();
  });
});
