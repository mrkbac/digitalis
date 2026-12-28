/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { subtract, toSec, type Time } from "@foxglove/rostime";
import { act, render, screen } from "@testing-library/react";
import type { Mock } from "vitest";

import { useMessagePipelineSubscribe } from "@digitalis/suite-base/components/MessagePipeline";
import { useHoverValue } from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { VerticalBars } from "./VerticalBars";
import "@testing-library/jest-dom/vitest";

vi.mock("@digitalis/suite-base/components/MessagePipeline", () => ({
  useMessagePipelineSubscribe: vi.fn(),
}));

vi.mock("@digitalis/suite-base/context/TimelineInteractionStateContext", () => ({
  useHoverValue: vi.fn(),
}));

function AppTheme({ children }: React.PropsWithChildren): React.JSX.Element {
  return <ThemeProvider isDark>{children}</ThemeProvider>;
}

describe("VerticalBars", () => {
  let mockSubscribe: Mock;
  let mockCoordinator: any;

  const setup = (props = {}) => {
    const defaultProps = {
      hoverComponentId: "test",
      xAxisIsPlaybackTime: true,
      coordinator: undefined,
    };
    const mergedProps = { ...defaultProps, ...props };
    return render(<VerticalBars {...mergedProps} />, { wrapper: AppTheme });
  };

  beforeEach(() => {
    mockSubscribe = vi.fn((callback) => {
      callback({ playerState: { activeData: undefined } });
      return vi.fn();
    });
    (useMessagePipelineSubscribe as Mock).mockImplementation(() => mockSubscribe);

    mockCoordinator = {
      on: vi.fn(),
      off: vi.fn(),
      renderer: vi.fn(),
      followingPlayheadFraction: vi.fn().mockReturnValue(undefined),
    };

    vi.clearAllMocks();
  });

  it("renders null without coordinator", () => {
    setup({ coordinator: undefined });
    expect(screen.queryByTestId("vertical-bars")).toBeDefined();
  });

  it("updates bar positions on xScale changes", () => {
    const { unmount } = setup({ coordinator: mockCoordinator });

    expect(mockCoordinator.on).toHaveBeenCalledWith("xScaleChanged", expect.any(Function));

    unmount();
    expect(mockCoordinator.off).toHaveBeenCalledWith("xScaleChanged", expect.any(Function));
  });

  it("renders bars correctly if a proper coordinator is defined", () => {
    (useHoverValue as Mock).mockReturnValue({ value: 5 });

    setup({ coordinator: mockCoordinator });

    const currentTimeBar = screen.getByTestId("vertical-bar");
    const hoverBar = screen.getByTestId("hover-bar");

    expect(currentTimeBar).toBeInTheDocument();
    expect(hoverBar).toBeInTheDocument();
  });

  it("handles unsubscriptions on unmount", () => {
    const { unmount } = setup({ coordinator: mockCoordinator });

    unmount();

    expect(mockCoordinator.off).toHaveBeenCalledWith("xScaleChanged", expect.any(Function));
  });

  it("handles undefined activeData correctly", () => {
    const latestCurrentTimeSinceStart = { current: undefined };

    setup({ coordinator: mockCoordinator });

    expect(mockSubscribe).toHaveBeenCalledTimes(1);
    expect(mockSubscribe).toHaveBeenCalledWith(expect.any(Function));
    expect(latestCurrentTimeSinceStart.current).toBeUndefined();
  });

  it("does not subscribe to messagePipeline when xAxisIsPlaybackTime is false", () => {
    setup({ coordinator: mockCoordinator, xAxisIsPlaybackTime: false });
    expect(mockSubscribe).not.toHaveBeenCalled();
  });

  describe("current-time bar", () => {
    // x values 1..5 map to pixels 10..110
    const xScale = { min: 1, max: 5, left: 10, right: 110 };
    const playerState = (startTime: Time, currentTime: Time) => ({
      playerState: { activeData: { startTime, currentTime } },
    });
    const at = (seconds: number) =>
      playerState({ sec: 100, nsec: 0 }, { sec: 100 + seconds, nsec: 0 });

    let emitPlayerState: (state: ReturnType<typeof at>) => void;
    const emitXScale = (scale: typeof xScale) => {
      const [, handler] = mockCoordinator.on.mock.calls.find(
        ([event]: [string]) => event === "xScaleChanged",
      );
      act(() => {
        handler(scale);
      });
    };
    const bar = () => screen.getByTestId("vertical-bar");

    beforeEach(() => {
      (useHoverValue as Mock).mockReturnValue(undefined);
      mockSubscribe.mockImplementation((callback) => {
        emitPlayerState = callback;
        return vi.fn();
      });
    });

    it("should hide the bar until there is an x-axis", () => {
      const { rerender } = setup();
      rerender(
        <VerticalBars hoverComponentId="test" xAxisIsPlaybackTime coordinator={mockCoordinator} />,
      );

      expect(bar().style.display).toBe("none");
    });

    it("should show the bar at the playback time when the x-axis does not follow it", () => {
      // GIVEN a plot whose x-axis is fixed at 1 s - 5 s
      setup({ coordinator: mockCoordinator });
      emitXScale(xScale);

      // WHEN playback reaches 3 s
      emitPlayerState(at(3));

      // THEN the bar is shown halfway across the plot
      expect(bar().style.display).toBe("block");
      expect(bar().style.transform).toBe("translateX(60px)");
    });

    it("should keep the bar on the right edge while the following x-axis catches up", () => {
      // GIVEN a plot whose x-axis window ends at the playback time, rendered up to 5 s
      mockCoordinator.followingPlayheadFraction.mockReturnValue(1);
      setup({ coordinator: mockCoordinator });
      emitPlayerState(at(5));
      emitXScale(xScale);

      // WHEN playback advances before the x-axis ending at the new time has rendered
      emitPlayerState(at(5.1));

      // THEN the bar stays on the right edge instead of vanishing
      expect(bar().style.display).toBe("block");
      expect(bar().style.transform).toBe("translateX(110px)");
    });

    it("should keep the bar on the right edge when the window end does not round-trip", () => {
      // GIVEN a following 4 s window at 0.1 s, whose min + width lands just past its max
      mockCoordinator.followingPlayheadFraction.mockReturnValue(1);
      setup({ coordinator: mockCoordinator });
      emitPlayerState(at(0.1));

      // WHEN the x-axis window ending at 0.1 s has been rendered
      emitXScale({ min: -3.9, max: 0.1, left: 10, right: 110 });

      // THEN the bar is on the right edge
      expect(bar().style.display).toBe("block");
      expect(bar().style.transform).toBe("translateX(110px)");
    });

    it("should keep the current time when the coordinator is replaced", () => {
      // GIVEN a paused plot showing the bar at 3 s
      const { rerender } = setup({ coordinator: mockCoordinator });
      emitPlayerState(at(3));

      // WHEN the coordinator is replaced (e.g. on a theme change) and renders the same x-axis
      mockCoordinator = { ...mockCoordinator, on: vi.fn(), off: vi.fn() };
      rerender(
        <VerticalBars hoverComponentId="test" xAxisIsPlaybackTime coordinator={mockCoordinator} />,
      );
      emitXScale(xScale);

      // THEN the bar is still shown at 3 s without a new player state
      expect(mockSubscribe).toHaveBeenCalledTimes(1);
      expect(bar().style.transform).toBe("translateX(60px)");
    });

    it("should keep the bar centered with a centered playhead", () => {
      // GIVEN a plot whose x-axis window is centered on the playback time, rendered around 3 s
      mockCoordinator.followingPlayheadFraction.mockReturnValue(0.5);
      setup({ coordinator: mockCoordinator });
      emitPlayerState(at(3));
      emitXScale(xScale);

      // WHEN playback advances before the new x-axis has rendered
      emitPlayerState(at(3.4));

      // THEN the bar stays in the middle of the plot
      expect(bar().style.transform).toBe("translateX(60px)");
    });

    it("should show the bar at the range end when the axis ends exactly at the playback time", () => {
      // GIVEN epoch timestamps where subtracting seconds rounds differently than subtracting times
      const startTime = { sec: 1_700_000_000, nsec: 476_583_993 };
      const currentTime = { sec: 1_700_000_003, nsec: 316_545_276 };
      const end = toSec(subtract(currentTime, startTime));
      setup({ coordinator: mockCoordinator });

      // WHEN the x-axis ends at the playback time, computed the way the plot computes it
      emitXScale({ min: end - 4, max: end, left: 10, right: 110 });
      emitPlayerState(playerState(startTime, currentTime));

      // THEN the bar is shown on the right edge
      expect(bar().style.display).toBe("block");
    });
  });
});
