/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { render, screen } from "@testing-library/react";
import { createRef } from "react";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import MockCurrentLayoutProvider from "@digitalis/suite-base/providers/CurrentLayoutProvider/MockCurrentLayoutProvider";

import { StateTrack } from "./StateTrack";

vi.mock("@digitalis/suite-base/hooks/useElementSize", () => ({
  useElementSize: () => ({ width: 100, height: 4, ref: vi.fn() }),
}));

it.each([
  ["2 * 4", 1],
  ["/missing.mode", 0],
])("draws %s if it has values", (value, tracks) => {
  render(
    <MockCurrentLayoutProvider>
      <MockMessagePipelineProvider startTime={{ sec: 1, nsec: 0 }} endTime={{ sec: 9, nsec: 0 }}>
        <StateTrack
          path={{ value, timestampMethod: "receiveTime" }}
          findStateRef={createRef() as React.RefObject<undefined>}
        />
      </MockMessagePipelineProvider>
    </MockCurrentLayoutProvider>,
  );
  expect(screen.queryAllByTestId("state-track")).toHaveLength(tracks);
});
