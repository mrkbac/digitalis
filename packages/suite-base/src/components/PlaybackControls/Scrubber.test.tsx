/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { PropsWithChildren, useEffect } from "react";

import { usePublishPanelTimeRange } from "@digitalis/suite-base/PanelAPI";
import Panel from "@digitalis/suite-base/components/Panel";
import { PanelTimeRange } from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import type { StateTransitionPath } from "@digitalis/suite-base/panels/StateTransitions/types";
import { Topic } from "@digitalis/suite-base/players/types";
import EventsProvider from "@digitalis/suite-base/providers/EventsProvider";
import PanelSetup from "@digitalis/suite-base/stories/PanelSetup";
import { SaveConfig } from "@digitalis/suite-base/types/panels";

import type { FindState } from "./PinnedState/types";
import Scrubber from "./Scrubber";

const eventsOverlayRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock("./EventsOverlay", async (importOriginal) => {
  const { EventsOverlay } = await importOriginal<typeof import("./EventsOverlay")>();
  return {
    EventsOverlay: () => {
      eventsOverlayRenders.count++;
      return <EventsOverlay />;
    },
  };
});

vi.mock("@digitalis/suite-base/hooks/useElementSize", () => ({
  useElementSize: () => ({ ref: undefined, width: 100 }),
}));

const pinnedState = vi.hoisted(() => ({ current: undefined as StateTransitionPath | undefined }));
vi.mock("./PinnedState/usePinnedState", () => ({ usePinnedState: () => pinnedState.current }));
vi.mock("./PinnedState/StateTrack", () => ({
  StateTrack: ({ findStateRef }: { findStateRef: React.RefObject<FindState | undefined> }) => {
    findStateRef.current = (fraction) => ({
      name: "Mode",
      label: fraction < 0.5 ? "IDLE" : "RUN",
    });
    return <div data-testid="state-track" />;
  },
}));

type TestConfig = { placeholder?: boolean };

function TestPanelBody({
  children,
}: PropsWithChildren<{
  config: TestConfig;
  saveConfig: SaveConfig<TestConfig>;
}>): React.JSX.Element {
  return <>{children}</>;
}
TestPanelBody.panelType = "Test";
TestPanelBody.defaultConfig = {};
const TestPanel = Panel(TestPanelBody);

function RangeControl({ range, label }: { range?: PanelTimeRange; label: string }) {
  const publish = usePublishPanelTimeRange();
  useEffect(() => {
    publish(range);
  }, [publish, range]);
  return <button>{label}</button>;
}

function TestWorkspace({
  showSecond = true,
  firstRange,
}: {
  showSecond?: boolean;
  firstRange: PanelTimeRange;
}) {
  return (
    <PanelSetup
      fixture={{
        activeData: {
          startTime: { sec: 1000, nsec: 0 },
          endTime: { sec: 1100, nsec: 0 },
        },
      }}
    >
      <TestPanel childId="Test!parent">
        <TestPanel childId="Test!first">
          <RangeControl label="First" range={firstRange} />
        </TestPanel>
        {showSecond && (
          <TestPanel childId="Test!second">
            <RangeControl label="Second" range={{ min: 70, max: 110 }} />
          </TestPanel>
        )}
      </TestPanel>
      <TestPanel childId="Test!other">
        <RangeControl label="Other" />
      </TestPanel>
      <EventsProvider>
        <Scrubber onSeek={vi.fn()} />
      </EventsProvider>
    </PanelSetup>
  );
}

describe("Scrubber focused panel range", () => {
  it("follows the innermost focused panel through viewport updates, switches, and removal", () => {
    const { rerender } = render(<TestWorkspace firstRange={{ min: 10, max: 30 }} />);
    const range = () => screen.queryByTestId("focused-panel-time-range");
    expect(range()).toBeNull();

    fireEvent.pointerDown(screen.getByRole("button", { name: "First" }));
    expect(range()).toHaveStyle({ left: "10%", width: "20%" });

    rerender(<TestWorkspace firstRange={{ min: 20, max: 35 }} />);
    expect(range()).toHaveStyle({ left: "20%", width: "15%" });

    fireEvent.wheel(screen.getByRole("button", { name: "Second" }));
    expect(range()).toHaveStyle({ left: "70%", width: "30%" });

    fireEvent.focus(screen.getByRole("button", { name: "Other" }));
    expect(range()).toBeNull();

    fireEvent.focus(screen.getByRole("button", { name: "Second" }));
    expect(range()).toBeInTheDocument();

    rerender(<TestWorkspace firstRange={{ min: 20, max: 35 }} showSecond={false} />);
    expect(range()).toBeNull();
  });
});

describe("Scrubber playhead", () => {
  function Playback({ currentSec }: { currentSec: number }) {
    return (
      <PanelSetup
        fixture={{
          topics: TOPICS,
          // New ranges with every state, as the read-ahead moves during playback
          progress: { fullyLoadedFractionRanges: [{ start: 0, end: (currentSec - 1000) / 100 }] },
          activeData: {
            startTime: START_TIME,
            currentTime: { sec: currentSec, nsec: 0 },
            endTime: END_TIME,
          },
        }}
      >
        {scrubber}
      </PanelSetup>
    );
  }
  // One object each for the whole playback, as players send them
  const START_TIME = { sec: 1000, nsec: 0 };
  const END_TIME = { sec: 1100, nsec: 0 };
  const TOPICS: Topic[] = [];
  // The same element in every render, so only the pipeline's state can render the scrubber again
  const scrubber = (
    <EventsProvider>
      <Scrubber onSeek={vi.fn()} />
    </EventsProvider>
  );

  it("moves with the current time without rendering the rest of the scrubber", () => {
    const { rerender } = render(<Playback currentSec={1025} />);
    const playhead = () => screen.getByTestId("playhead").style.getPropertyValue("--playhead");
    expect(playhead()).toBe("0.25");
    expect(screen.getByTestId("played")).toBeInTheDocument();

    const rendersBefore = eventsOverlayRenders.count;
    rerender(<Playback currentSec={1050} />);
    expect(playhead()).toBe("0.5");
    expect(eventsOverlayRenders.count).toBe(rendersBefore);
  });

  it("follows live data, whose time range moves, without rendering the rest of the scrubber", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 100, 20),
    );
    const onSeek = vi.fn();
    const liveScrubber = (
      <EventsProvider>
        <Scrubber onSeek={onSeek} />
      </EventsProvider>
    );
    const live = (startSec: number, currentSec: number) => (
      <PanelSetup
        fixture={{
          topics: TOPICS,
          activeData: {
            startTime: { sec: startSec, nsec: 0 },
            currentTime: { sec: currentSec, nsec: 0 },
            endTime: { sec: startSec + 100, nsec: 0 },
          },
        }}
      >
        {liveScrubber}
      </PanelSetup>
    );
    const { rerender } = render(live(1000, 1100));

    const rendersBefore = eventsOverlayRenders.count;
    rerender(live(1020, 1070));
    expect(screen.getByTestId("playhead").style.getPropertyValue("--playhead")).toBe("0.5");
    expect(eventsOverlayRenders.count).toBe(rendersBefore);

    // Seeks within the newest range
    const slider = screen.getByTestId("playback-slider").firstElementChild!;
    fireEvent.pointerDown(slider, { clientX: 25 });
    expect(onSeek).toHaveBeenCalledExactlyOnceWith({ sec: 1045, nsec: 0 });
    vi.restoreAllMocks();
  });

  it("names the pinned state under the pointer", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 1000, 20),
    );
    pinnedState.current = { value: "/state.mode", timestampMethod: "receiveTime" };
    render(<Playback currentSec={1025} />);
    await screen.findByTestId("state-track");
    // It would cover the colors of the states
    expect(screen.queryByTestId("played")).not.toBeInTheDocument();

    const slider = screen.getByTestId("playback-slider").firstElementChild!;
    for (const [clientX, label] of [
      [400, "IDLE"],
      [600, "RUN"],
    ] as const) {
      fireEvent.pointerMove(slider, { clientX });
      expect(await screen.findByText(label)).toBeInTheDocument();
    }
    pinnedState.current = undefined;
    vi.restoreAllMocks();
  });
});
