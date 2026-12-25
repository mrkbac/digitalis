/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

/* eslint-disable @typescript-eslint/unbound-method */

import { BasicBuilder } from "@lichtblick/test-builders";
import { act, renderHook } from "@testing-library/react";
import { useContext } from "react";
import type { Mock } from "vitest";

import {
  SyncBounds,
  TimelineInteractionStateContext,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import { PlotCoordinator } from "@digitalis/suite-base/panels/Plot/PlotCoordinator";
import TimelineInteractionStateProvider from "@digitalis/suite-base/providers/TimelineInteractionStateProvider";

import useGlobalSync from "./useGlobalSync";

describe("useGlobalSync", () => {
  let coordinator: PlotCoordinator | undefined;
  let setCanReset: Mock;
  const subscriberId = BasicBuilder.string();
  const otherBounds: SyncBounds = { min: 1, max: 2, sourceId: "other", userInteraction: true };

  const renderUseGlobalSync = (options: { shouldSync: boolean }) => {
    let renders = 0;
    const view = renderHook(
      () => {
        renders += 1;
        useGlobalSync(coordinator, setCanReset, options, subscriberId);
        return useContext(TimelineInteractionStateContext)!;
      },
      { wrapper: TimelineInteractionStateProvider },
    );
    return {
      ...view,
      getRenders: () => renders,
      getGlobalBounds: () => view.result.current.getState().globalBounds,
      setGlobalBounds: (bounds: SyncBounds | undefined) => {
        act(() => {
          view.result.current.getState().setGlobalBounds(bounds);
        });
      },
    };
  };

  beforeEach(() => {
    coordinator = {
      setGlobalBounds: vi.fn(),
      on: vi.fn(),
      off: vi.fn(),
    } as unknown as PlotCoordinator;
    setCanReset = vi.fn();
  });

  it("passes bounds of other panels to the coordinator without rendering the panel", () => {
    const { setGlobalBounds, getRenders } = renderUseGlobalSync({ shouldSync: true });
    const before = getRenders();

    setGlobalBounds(otherBounds);
    expect(coordinator!.setGlobalBounds).toHaveBeenLastCalledWith(otherBounds);

    setGlobalBounds(undefined);
    expect(coordinator!.setGlobalBounds).toHaveBeenLastCalledWith(undefined);
    expect(getRenders()).toBe(before);
  });

  it("passes on the bounds set before the coordinator existed", () => {
    const created = coordinator;
    coordinator = undefined;
    const { setGlobalBounds, rerender } = renderUseGlobalSync({ shouldSync: true });
    setGlobalBounds(otherBounds);

    coordinator = created;
    rerender();

    expect(coordinator!.setGlobalBounds).toHaveBeenCalledExactlyOnceWith(otherBounds);
  });

  it("does not repeat bounds when something else in the store changes", () => {
    const { setGlobalBounds, result } = renderUseGlobalSync({ shouldSync: true });
    setGlobalBounds(otherBounds);
    (coordinator!.setGlobalBounds as Mock).mockClear();

    act(() => {
      result.current.getState().setFocusedPanel("Plot!a");
    });

    expect(coordinator!.setGlobalBounds).not.toHaveBeenCalled();
  });

  it("ignores bounds that no user zoomed or panned to", () => {
    const { setGlobalBounds } = renderUseGlobalSync({ shouldSync: true });
    (coordinator!.setGlobalBounds as Mock).mockClear();

    setGlobalBounds({ ...otherBounds, userInteraction: false });

    expect(coordinator!.setGlobalBounds).not.toHaveBeenCalled();
  });

  it("should not set global bounds on coordinator if shouldSync is false", () => {
    const { setGlobalBounds } = renderUseGlobalSync({ shouldSync: false });
    setGlobalBounds(otherBounds);

    expect(coordinator!.setGlobalBounds).not.toHaveBeenCalled();
  });

  it("should not set global bounds on coordinator if sourceId is the same", () => {
    const { setGlobalBounds } = renderUseGlobalSync({ shouldSync: true });
    (coordinator!.setGlobalBounds as Mock).mockClear();

    setGlobalBounds({ ...otherBounds, sourceId: subscriberId });

    expect(coordinator!.setGlobalBounds).not.toHaveBeenCalled();
  });

  it("should add and remove event listeners on coordinator", () => {
    const { unmount } = renderUseGlobalSync({ shouldSync: true });

    expect(coordinator!.on).toHaveBeenCalledWith("timeseriesBounds", expect.any(Function));
    expect(coordinator!.on).toHaveBeenCalledWith("viewportChange", setCanReset);

    unmount();

    expect(coordinator!.off).toHaveBeenCalledWith("timeseriesBounds", expect.any(Function));
    expect(coordinator!.off).toHaveBeenCalledWith("viewportChange", setCanReset);
  });

  it("should call setGlobalBounds on timeseriesBounds event", () => {
    const newBounds = { min: 10, max: 90 };

    const { getGlobalBounds } = renderUseGlobalSync({ shouldSync: true });
    const timeseriesBoundsHandler = (coordinator!.on as Mock).mock.calls.find(
      ([event]) => event === "timeseriesBounds",
    )![1];

    act(() => {
      timeseriesBoundsHandler(newBounds);
    });

    expect(getGlobalBounds()).toEqual({
      min: newBounds.min,
      max: newBounds.max,
      sourceId: subscriberId,
      userInteraction: true,
    });
  });

  it("should not call setGlobalBounds when coordinator is undefined", () => {
    coordinator = undefined;

    const { getGlobalBounds } = renderUseGlobalSync({ shouldSync: true });

    expect(getGlobalBounds()).toBeUndefined();
  });
});
