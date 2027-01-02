/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, render, screen } from "@testing-library/react";
import { createRef } from "react";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import type { FindState } from "@digitalis/suite-base/components/PlaybackControls/PinnedState/types";

import { TopicGaps } from "./TopicGaps";

vi.mock("@digitalis/suite-base/hooks/useElementSize", () => ({
  useElementSize: () => ({ width: 100, ref: vi.fn() }),
}));

const COVERAGE: Record<string, { start: number; end: number; count: number }[] | undefined> = {
  "/camera": [
    { start: 100, end: 140, count: 400 },
    { start: 150, end: 200, count: 500 },
  ],
  "/unknown": undefined,
};

it("draws a topic's gaps and names the one under the pointer", async () => {
  const findStateRef = createRef() as React.RefObject<FindState | undefined>;
  const tree = (topic: string) => (
    <MockMessagePipelineProvider
      startTime={{ sec: 100, nsec: 0 }}
      endTime={{ sec: 200, nsec: 0 }}
      getTopicCoverage={async (args) => COVERAGE[args.topic]}
    >
      <TopicGaps topic={topic} findStateRef={findStateRef} />
    </MockMessagePipelineProvider>
  );
  const path = () => screen.getByTestId("topic-gaps").querySelector("path")?.getAttribute("d");

  const { rerender } = render(tree("/camera"));
  await act(async () => {});
  expect(path()).toBe("M40 0H50v2H40zM40 4H50v2H40z");
  expect(findStateRef.current?.(0.45)).toEqual({
    name: "/camera",
    label: "No messages for 10.0 s",
  });
  expect(findStateRef.current?.(0.3)).toBeUndefined();

  rerender(tree("/unknown"));
  expect(path()).toBe("");
  await act(async () => {});
  expect(path()).toBe("");
  expect(findStateRef.current?.(0.45)).toBeUndefined();
});
