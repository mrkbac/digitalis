/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useContext } from "react";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import AppConfigurationContext from "@digitalis/suite-base/context/AppConfigurationContext";
import { EventsContext } from "@digitalis/suite-base/context/EventsContext";
import { TimelineInteractionStateContext } from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import EventsProvider from "@digitalis/suite-base/providers/EventsProvider";
import TimelineInteractionStateProvider from "@digitalis/suite-base/providers/TimelineInteractionStateProvider";
import { makeMockAppConfiguration } from "@digitalis/suite-base/util/makeMockAppConfiguration";

import { EventsList } from "./EventsList";
import { positionEvents } from "./TopicEventsSync";

describe("EventsList", () => {
  it("makes the playback bar step by events while a clicked event is selected", () => {
    let interaction: React.ContextType<typeof TimelineInteractionStateContext>;
    const areEventsFocused = () => interaction!.getState().areEventsFocused;
    let events: React.ContextType<typeof EventsContext>;
    function Probe() {
      interaction = useContext(TimelineInteractionStateContext);
      events = useContext(EventsContext);
      return <></>;
    }
    const seekPlayback = vi.fn();
    const config = makeMockAppConfiguration();
    const ui = (
      <AppConfigurationContext.Provider value={config}>
        <TimelineInteractionStateProvider>
          <EventsProvider>
            <MockMessagePipelineProvider seekPlayback={seekPlayback}>
              <EventsList />
              <Probe />
            </MockMessagePipelineProvider>
          </EventsProvider>
        </TimelineInteractionStateProvider>
      </AppConfigurationContext.Provider>
    );
    render(ui);
    act(() => {
      const event = {
        id: "a",
        startTime: fromSec(12),
        endTime: fromSec(12),
        durationNanos: "0",
        metadata: {},
      };
      events!
        .getState()
        .setEvents({ loading: false, value: positionEvents([event], fromSec(10), fromSec(20)) });
    });
    expect(areEventsFocused()).toBe(false);

    fireEvent.click(screen.getByTestId("sidebar-event"));
    expect(areEventsFocused()).toBe(true);
    expect(seekPlayback).toHaveBeenCalledWith(fromSec(12));

    // Still selected after a click on a panel: the next click steps by events again
    act(() => {
      interaction!.getState().setFocusedPanel("Image!a");
    });
    fireEvent.click(screen.getByTestId("sidebar-event"));
    expect(areEventsFocused()).toBe(true);
    expect(events!.getState().selectedEventId).toBe("a");

    fireEvent.click(screen.getByTestId("sidebar-event"));
    expect(areEventsFocused()).toBe(false);
    expect(events!.getState().selectedEventId).toBeUndefined();
  });
});
