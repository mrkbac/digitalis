/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";

import { acquireTopicThumbnail, cachedTopicThumbnail } from "./topicPreviews";
import { useTopicPreviews } from "./useTopicPreviews";

vi.mock("./topicPreviews", () => ({
  acquireTopicThumbnail: vi.fn(),
  cachedTopicThumbnail: vi.fn(),
  hasThumbnail: () => true,
  recordingTopicRates: () => new Map(),
}));

const FRONT = "/camera/front/image_raw";
const REAR = "/camera/rear/image_raw";
const REAR_FRAME = "data:image/jpeg;base64,REAR";

function wrapper({ children }: { children: ReactNode }) {
  return <MockMessagePipelineProvider>{children}</MockMessagePipelineProvider>;
}

describe("useTopicPreviews", () => {
  it("shows a frame read before while a topic above it still loads", async () => {
    vi.mocked(cachedTopicThumbnail).mockImplementation((_source, topic) =>
      topic === REAR ? REAR_FRAME : undefined,
    );
    // The first topic's frame never arrives while the list is open
    vi.mocked(acquireTopicThumbnail).mockReturnValue({
      thumbnail: new Promise(() => {}),
      release: () => {},
    });

    const { result } = renderHook(() => useTopicPreviews({ topics: [FRONT, REAR], isOpen: true }), {
      wrapper,
    });

    await waitFor(() => {
      expect(result.current.thumbnails.get(REAR)).toBe(REAR_FRAME);
    });
    expect(result.current.thumbnails.has(FRONT)).toBe(false);
  });
});
