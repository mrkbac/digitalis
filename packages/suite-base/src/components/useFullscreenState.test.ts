/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, renderHook } from "@testing-library/react";

import { type FullscreenState, useFullscreenState } from "./useFullscreenState";

it("goes through every step, and back into fullscreen while it still leaves", () => {
  vi.useFakeTimers();
  try {
    const onExited = vi.fn();
    const states: FullscreenState[] = [];
    const { rerender } = renderHook(
      ({ isFullscreen }) => {
        const state = useFullscreenState({
          isFullscreen,
          root: { current: null },
          exitDuration: 100,
          onExited,
        });
        if (states.at(-1) !== state) {
          states.push(state);
        }
      },
      { initialProps: { isFullscreen: false } },
    );
    const wait = (ms: number) => {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    };
    rerender({ isFullscreen: true });
    rerender({ isFullscreen: false });
    wait(50);
    rerender({ isFullscreen: true });
    wait(200);
    expect(onExited).not.toHaveBeenCalled();
    rerender({ isFullscreen: false });
    wait(100);
    expect(onExited).toHaveBeenCalledTimes(1);
    expect(states).toEqual([
      "exited",
      "entering",
      "entered",
      "exiting",
      "entering",
      "entered",
      "exiting",
      "exited",
    ]);
  } finally {
    vi.useRealTimers();
  }
});
