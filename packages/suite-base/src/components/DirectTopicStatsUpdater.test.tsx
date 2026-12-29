/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { render, waitFor } from "@testing-library/react";
import type { Mock } from "vitest";

import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import { selectTopicStatsOrEmpty } from "@digitalis/suite-base/components/MessagePipeline/selectors";

import { DirectTopicStatsUpdater } from "./DirectTopicStatsUpdater";

vi.mock("@digitalis/suite-base/components/MessagePipeline");
vi.mock("@digitalis/suite-base/hooks/useTopicPublishFrequences", () => {
  const frequencies = {};
  return { useTopicPublishFrequencies: () => frequencies };
});

const STATS = new Map([
  ["/imu", { numMessages: 1000 }],
  ["/rosout", { numMessages: 29 }],
]);

function Rows({ topic }: { topic: string }) {
  return (
    <div>
      <div>
        <span data-testid="count" data-topic={topic} data-topic-stat="count" />
      </div>
      <DirectTopicStatsUpdater />
    </div>
  );
}

it("shows the new topic's stats in a row reused for it while paused", async () => {
  (useMessagePipeline as Mock).mockImplementation((selector: unknown) =>
    selector === selectTopicStatsOrEmpty ? STATS : [],
  );
  const { getByTestId, rerender } = render(<Rows topic="/imu" />);
  expect(getByTestId("count").textContent).toBe((1000).toLocaleString());

  rerender(<Rows topic="/rosout" />);

  await waitFor(() => {
    expect(getByTestId("count").textContent).toBe("29");
  });
});

it("shows how old the last message is on a live topic without a rate", () => {
  const stats = new Map([["/map", { numMessages: 1, lastReceivedMs: Date.now() - 65_000 }]]);
  (useMessagePipeline as Mock).mockImplementation((selector: unknown) =>
    selector === selectTopicStatsOrEmpty ? stats : [],
  );
  const { getByTestId } = render(
    <div>
      <span data-testid="rate" data-topic="/map" data-topic-stat="frequency" />
      <DirectTopicStatsUpdater />
    </div>,
  );
  expect(getByTestId("rate").textContent).toMatch(/^1 ?m(in\.?)? ago$/);
  expect(getByTestId("rate").dataset.stale).toBe("false");
});
