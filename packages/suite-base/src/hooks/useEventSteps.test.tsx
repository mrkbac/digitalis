/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { type Time, fromSec, toSec } from "@foxglove/rostime";
import { act, renderHook } from "@testing-library/react";
import { useContext } from "react";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import { positionEvents } from "@digitalis/suite-base/components/TopicEventsSync";
import { EventsContext } from "@digitalis/suite-base/context/EventsContext";
import {
  EVENTS_STEP_ID,
  TimelineInteractionStateContext,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import EventsProvider from "@digitalis/suite-base/providers/EventsProvider";
import TimelineInteractionStateProvider from "@digitalis/suite-base/providers/TimelineInteractionStateProvider";

import { useEventSteps } from "./useEventSteps";

const START = fromSec(10);
const END = fromSec(20);
const EVENTS = positionEvents(
  [5, 12, 15, 15, 25].map((sec, i) => ({
    id: `${sec}#${i}`,
    startTime: fromSec(sec),
    endTime: fromSec(sec),
    durationNanos: "0",
    metadata: {},
  })),
  START,
  END,
);

function setup() {
  let currentTime: Time = START;
  const { result, rerender } = renderHook(
    () => {
      useEventSteps(EVENTS);
      return {
        interaction: useContext(TimelineInteractionStateContext)!.getState,
        events: useContext(EventsContext)!.getState,
      };
    },
    {
      wrapper: ({ children }) => (
        <TimelineInteractionStateProvider>
          <EventsProvider>
            <MockMessagePipelineProvider startTime={START} endTime={END} currentTime={currentTime}>
              {children}
            </MockMessagePipelineProvider>
          </EventsProvider>
        </TimelineInteractionStateProvider>
      ),
    },
  );
  return {
    result,
    goTo: (sec: number) => {
      currentTime = fromSec(sec);
      rerender();
    },
  };
}

describe("useEventSteps", () => {
  it("goes to the start of each event in the recording, both ways", async () => {
    const { result } = setup();
    const { find } = result.current.interaction().panelStepMoments.get(EVENTS_STEP_ID)!;
    const walk = async (from: number, direction: "forward" | "backward") => {
      const times: number[] = [];
      let at: Time | undefined = fromSec(from);
      while ((at = await find(at, direction, new AbortController().signal))) {
        times.push(toSec(at));
      }
      return times;
    };
    // Those at 5 and 25 start outside it; two start at 15
    expect(await walk(10, "forward")).toEqual([12, 15]);
    expect(await walk(20, "backward")).toEqual([15, 12]);
  });

  it("selects the event a step arrives at, only while steps go by events", () => {
    const { result, goTo } = setup();
    goTo(12);
    expect(result.current.events().selectedEventId).toBeUndefined();
    act(() => {
      result.current.interaction().focusEvents();
    });
    goTo(15);
    expect(result.current.events().selectedEventId).toBe("15#2");
    goTo(12);
    expect(result.current.events().selectedEventId).toBe("12#1");
    // A click on another event, before playback gets there
    act(() => {
      result.current.events().selectEvent("15#3");
    });
    expect(result.current.events().selectedEventId).toBe("15#3");
    goTo(15);
    expect(result.current.events().selectedEventId).toBe("15#3");
    act(() => {
      result.current.events().selectEvent(undefined);
    });
    expect(result.current.events().selectedEventId).toBeUndefined();
  });

  it("selects the event a step arrives at while the events are pinned", () => {
    const { result, goTo } = setup();
    act(() => {
      result.current.interaction().setPinnedStep({ panelId: EVENTS_STEP_ID });
    });
    goTo(12);
    expect(result.current.events().selectedEventId).toBe("12#1");
  });
});
