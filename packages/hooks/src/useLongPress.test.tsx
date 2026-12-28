/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";

import { useLongPress } from "./useLongPress";

function Button({ onLongPress }: { onLongPress: () => void }): React.JSX.Element {
  return <button {...useLongPress(onLongPress)}>press</button>;
}

/** Holds a finger on the button; returns whether the browser goes on to click when it lifts. */
function touchFor(ms: number): boolean {
  const button = screen.getByText("press");
  fireEvent.touchStart(button);
  act(() => {
    vi.advanceTimersByTime(ms);
  });
  const lift = createEvent.touchEnd(button, { touches: [] });
  fireEvent(button, lift);
  return !lift.defaultPrevented;
}

describe("useLongPress", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("leaves a tap to click", () => {
    const onLongPress = vi.fn();
    render(<Button onLongPress={onLongPress} />);
    expect(touchFor(100)).toBe(true);
    expect(onLongPress).not.toHaveBeenCalled();
  });

  it("calls back once a finger is held, and keeps its release from clicking", () => {
    const onLongPress = vi.fn();
    render(<Button onLongPress={onLongPress} />);
    expect(touchFor(400)).toBe(false);
    expect(onLongPress).toHaveBeenCalledOnce();
    // The next tap clicks again
    expect(touchFor(100)).toBe(true);
  });
});
