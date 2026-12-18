// SPDX-License-Identifier: MPL-2.0

// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";

import {
  hostPanelWindow,
  useAnyPanelWindowOpen,
  waitForPanelWindow,
} from "@digitalis/suite-base/components/panelWindowStore";

describe("panelWindowStore", () => {
  it("counts a window from opening until its panel lets go, with no gap at the handoff", () => {
    const child = new EventTarget() as Window;
    const { result } = renderHook(() => useAnyPanelWindowOpen());
    expect(result.current).toBe(false);

    const values: boolean[] = [];
    const { result: tracked } = renderHook(() => {
      const open = useAnyPanelWindowOpen();
      values.push(open);
      return open;
    });

    let release = (): void => {};
    act(() => {
      waitForPanelWindow(child);
    });
    act(() => {
      release = hostPanelWindow(child);
    });
    expect(tracked.current).toBe(true);
    act(() => {
      release();
    });
    expect(tracked.current).toBe(false);
    // false, true (waiting), true (hosted), false: never false between waiting and hosted
    expect(values.slice(1, -1).every(Boolean)).toBe(true);
  });

  it("drops a waiting window when it closes or is cancelled, but not a hosted one", () => {
    const { result } = renderHook(() => useAnyPanelWindowOpen());
    const closed = new EventTarget() as Window;
    act(() => {
      waitForPanelWindow(closed);
    });
    expect(result.current).toBe(true);
    act(() => {
      closed.dispatchEvent(new Event("pagehide"));
    });
    expect(result.current).toBe(false);

    const hosted = new EventTarget() as Window;
    let cancel = (): void => {};
    let release = (): void => {};
    act(() => {
      cancel = waitForPanelWindow(hosted);
      release = hostPanelWindow(hosted);
      cancel();
    });
    expect(result.current).toBe(true);
    act(() => {
      release();
    });
    expect(result.current).toBe(false);
  });

  it("keeps a window handed to another panel listed while the old panel lets go", () => {
    const { result } = renderHook(() => useAnyPanelWindowOpen());
    const child = new EventTarget() as Window;
    let releaseOld = (): void => {};
    let releaseNew = (): void => {};
    act(() => {
      releaseOld = hostPanelWindow(child); // the old panel shows in it
      waitForPanelWindow(child); // handed to a replacing panel
      releaseOld(); // the old panel unmounts
    });
    expect(result.current).toBe(true);
    act(() => {
      releaseNew = hostPanelWindow(child); // the replacing panel shows in it
    });
    expect(result.current).toBe(true);
    act(() => {
      releaseNew();
    });
    expect(result.current).toBe(false);
  });
});
