/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, renderHook } from "@testing-library/react";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";

import type { HoldableStore } from "./HoldableStore";
import { usePanelHoldControl } from "./PanelHold";

describe("usePanelHoldControl", () => {
  it("keeps the hold until every side of a comparison goes on", () => {
    const { result } = renderHook(usePanelHoldControl, {
      wrapper: ({ children }) => (
        <MockMessagePipelineProvider currentTime={{ sec: 5, nsec: 0 }}>
          {children}
        </MockMessagePipelineProvider>
      ),
    });
    const [a, b] = [{}, {}] as HoldableStore[];
    act(() => {
      result.current.toggleHold();
    });
    expect(result.current.hold).toEqual({ time: { sec: 5, nsec: 0 }, isResuming: false });
    act(() => {
      result.current.scopes.onHeld(a!);
      result.current.scopes.onHeld(b!);
      result.current.scopes.onReleased(a!);
    });
    expect(result.current.hold?.isResuming).toBe(true);
    act(() => {
      result.current.scopes.onReleased(b!);
    });
    expect(result.current.hold).toBeUndefined();
  });
});
