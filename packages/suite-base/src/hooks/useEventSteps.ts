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
  useTimelineInteractionState,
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

  const isSteppedBy = useTimelineInteractionState(selectSteppedByEvents);
  const reachedId = useMessagePipeline(
    useCallback(
      (ctx: MessagePipelineContext) => {
        const time = isSteppedBy ? ctx.playerState.activeData?.currentTime : undefined;
        if (!time) {
          return undefined;
        }
        const isAt = ({ event }: TimelinePositionedEvent) => compare(event.startTime, time) === 0;
        const selectedId = eventsStore?.getState().selectedEventId;
        // Several can start at once: the clicked one stays selected
        const reached =
          events.find((event) => event.event.id === selectedId && isAt(event)) ?? events.find(isAt);
        return reached?.event.id;
      },
      [events, eventsStore, isSteppedBy],
    ),
  );
  useEffect(() => {
    if (reachedId != undefined) {
      eventsStore?.getState().selectEvent(reachedId);
    }
  }, [eventsStore, reachedId]);
}
