// SPDX-License-Identifier: MPL-2.0

import { type Time, compare } from "@foxglove/rostime";
import { useCallback, useContext, useEffect, useMemo } from "react";

import {
  type MessagePipelineContext,
  useMessagePipeline,
} from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectEndTime,
  selectStartTime,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import {
  EventsContext,
  type TimelinePositionedEvent,
} from "@digitalis/suite-base/context/EventsContext";
import {
  EVENTS_STEP_ID,
  type PanelStepMoments,
  TimelineInteractionStateContext,
  type TimelineInteractionStateStore,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";

/** The start of the closest event after (or before) `from`, among `times` in order. */
export function findEventTime(
  times: readonly Time[],
  from: Time,
  direction: "forward" | "backward",
): Time | undefined {
  return direction === "forward"
    ? times.find((time) => compare(time, from) > 0)
    : times.findLast((time) => compare(time, from) < 0);
}

const isAt = ({ event }: TimelinePositionedEvent, time: Time) =>
  compare(event.startTime, time) === 0;

const selectSteppedByEvents = ({ areEventsFocused, pinnedStep }: TimelineInteractionStateStore) =>
  areEventsFocused ||
  (pinnedStep != undefined && "panelId" in pinnedStep && pinnedStep.panelId === EVENTS_STEP_ID);

/**
 * Lets the playback bar step from event to event, once one is clicked or the events are pinned.
 * The event a step arrives at becomes the selected one. `events` are in order of their start.
 */
export function useEventSteps(events: readonly TimelinePositionedEvent[]): void {
  const start = useMessagePipeline(selectStartTime);
  const end = useMessagePipeline(selectEndTime);
  const interaction = useContext(TimelineInteractionStateContext);
  const eventsStore = useContext(EventsContext);

  const moments = useMemo((): PanelStepMoments | undefined => {
    if (!start || !end) {
      return undefined;
    }
    // Playback can't go to an event that starts outside the recording
    const times = events
      .map(({ event }) => event.startTime)
      .filter((time) => compare(time, start) >= 0 && compare(time, end) <= 0);
    return times.length > 0
      ? {
          kind: "events",
          label: undefined,
          find: async (from, direction) => findEventTime(times, from, direction),
        }
      : undefined;
  }, [end, events, start]);
  useEffect(() => {
    interaction?.getState().setPanelStepMoments(EVENTS_STEP_ID, moments);
    return () => {
      interaction?.getState().setPanelStepMoments(EVENTS_STEP_ID, undefined);
    };
  }, [interaction, moments]);

  const reachedId = useMessagePipeline(
    useCallback(
      (ctx: MessagePipelineContext) => {
        const time = ctx.playerState.activeData?.currentTime;
        return time && events.find((event) => isAt(event, time))?.event.id;
      },
      [events],
    ),
  );
  // Only on arrival, so that a click on another event or on the selected one is left alone
  useEffect(() => {
    const reached = events.find(({ event }) => event.id === reachedId);
    if (
      !reached ||
      !interaction ||
      !eventsStore ||
      !selectSteppedByEvents(interaction.getState())
    ) {
      return;
    }
    const { selectedEventId, selectEvent } = eventsStore.getState();
    const selected = events.find(({ event }) => event.id === selectedEventId);
    // Several can start at once: the clicked one stays selected
    if (!selected || !isAt(selected, reached.event.startTime)) {
      selectEvent(reached.event.id);
    }
  }, [events, eventsStore, interaction, reachedId]);
}
