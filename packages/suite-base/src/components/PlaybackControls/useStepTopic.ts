// SPDX-License-Identifier: MPL-2.0

import { useCallback, useMemo } from "react";

import {
  MessagePipelineContext,
  useMessagePipeline,
} from "@digitalis/suite-base/components/MessagePipeline";
import {
  getTopicToSchemaNameMap,
  selectHasLiveHistory,
  selectInspectionIterator,
  selectPlayerId,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { useShownPanelStore } from "@digitalis/suite-base/components/shownPanelStore";
import {
  LayoutState,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import {
  EVENTS_STEP_ID,
  type PanelStepMoments,
  type PinnedStep,
  TimelineInteractionStateStore,
  useTimelineInteractionState,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { getVisiblePanelIds } from "@digitalis/suite-base/util/tabLayout";

const selectFocusedPanelId = (store: TimelineInteractionStateStore) => store.focusedPanelId;
const selectEventsFocused = (store: TimelineInteractionStateStore) =>
  store.areEventsFocused && store.panelStepMoments.has(EVENTS_STEP_ID);
const selectPinned = (store: TimelineInteractionStateStore) => store.pinnedStep;
const selectMomentsOf = (panelId: string | undefined) => (store: TimelineInteractionStateStore) =>
  panelId != undefined ? store.panelStepMoments.get(panelId) : undefined;
const selectHasTopics = (ctx: MessagePipelineContext) => ctx.sortedTopics.length > 0;
const selectLayoutData = (state: LayoutState) => state.selectedLayout?.data;

export type StepSource = {
  /** Step by this topic's messages */
  topic?: string;
  /** Step by these moments of a panel instead */
  moments?: PanelStepMoments;
  momentsPanelId?: string;
  isPinned: boolean;
};

/** What to pin to keep stepping by `source`; undefined when it steps by time. */
export function pinnableStep({ topic, momentsPanelId }: StepSource): PinnedStep | undefined {
  if (topic != undefined) {
    return { topic };
  }
  return momentsPanelId != undefined ? { panelId: momentsPanelId } : undefined;
}

const BY_TIME: StepSource = Object.freeze({ isPinned: false });

/**
 * What the playback bar steps by: the pinned topic or panel, or else what the focused panel is
 * about, or the events after a click on one. Neither a topic nor moments: step by time.
 */
export function useStepTopic(): StepSource {
  const lastTouched = useTimelineInteractionState(selectFocusedPanelId);
  // A phone shows one panel at a time: that is the focused one, touched or not
  const shownPanelId = useShownPanelStore((state) => state.shownPanelId);
  const narrow = useNarrowWindow();
  const areEventsFocused = useTimelineInteractionState(selectEventsFocused) && !narrow;
  const panelId = areEventsFocused ? EVENTS_STEP_ID : (shownPanelId ?? lastTouched);
  const pinnedStep = useTimelineInteractionState(selectPinned);
  const pinned = pinnedStep && "topic" in pinnedStep ? pinnedStep.topic : undefined;
  const pinnedPanelId = pinnedStep && "panelId" in pinnedStep ? pinnedStep.panelId : undefined;
  const ofPanel = useTimelineInteractionState(
    useCallback(
      (store: TimelineInteractionStateStore) =>
        panelId != undefined ? store.panelStepTopics.get(panelId) : undefined,
      [panelId],
    ),
  );
  const layoutData = useCurrentLayoutSelector(selectLayoutData);
  const isVisible = useMemo(
    () =>
      areEventsFocused ||
      (panelId != undefined &&
        (!layoutData?.layout || getVisiblePanelIds(layoutData).includes(panelId))),
    [areEventsFocused, layoutData, panelId],
  );

  const candidate = isVisible ? ofPanel : undefined;
  // A pinned topic waits while the open recording doesn't have it, while no panel subscribes to it
  // on a live connection (its history doesn't grow then), and while a phone's bar can't show it
  const topic = useMessagePipeline(
    useCallback(
      (ctx: MessagePipelineContext) => {
        const known = getTopicToSchemaNameMap(ctx);
        const hasPin =
          pinned != undefined &&
          !narrow &&
          Object.hasOwn(known, pinned) &&
          (!selectHasLiveHistory(ctx) ||
            ctx.subscriptions.some((subscription) => subscription.topic === pinned));
        if (hasPin) {
          return pinned;
        }
        return candidate != undefined && Object.hasOwn(known, candidate) ? candidate : undefined;
      },
      [candidate, narrow, pinned],
    ),
  );

  // By time while a live server controls the playback, and for the output of user scripts and
  // converters in a recording: those have no messages to look up
  const playerId = useMessagePipeline(selectPlayerId);
  const hasLiveHistory = useMessagePipeline(selectHasLiveHistory);
  const getInspectionIterator = useMessagePipeline(selectInspectionIterator);
  const canStepIn = useCallback(
    (topics: string[]) =>
      playerId !== "" &&
      // Creating the iterator reads nothing
      (hasLiveHistory || getInspectionIterator?.(topics) != undefined),
    [getInspectionIterator, hasLiveHistory, playerId],
  );
  const hasMessagesToStep = useMemo(
    // Asked per topic, not once per player: a player still opening has no topics and no iterator
    () => topic != undefined && canStepIn([topic]),
    [canStepIn, topic],
  );

  // Only a mounted panel has moments: a pinned one waits while its tab is hidden
  const pinnedMoments = useTimelineInteractionState(selectMomentsOf(pinnedPanelId));
  const panelMoments = useTimelineInteractionState(
    selectMomentsOf(isVisible ? panelId : undefined),
  );
  const hasMoments = pinnedMoments != undefined || panelMoments != undefined;
  // A player still opening has no topics and no iterator
  const hasTopics = useMessagePipeline(selectHasTopics);
  const hasAllMoments = useMemo(
    () => hasMoments && hasTopics && canStepIn([]),
    [canStepIn, hasMoments, hasTopics],
  );

  if (hasAllMoments && !narrow && pinnedMoments) {
    return { moments: pinnedMoments, momentsPanelId: pinnedPanelId, isPinned: true };
  }
  const isTopicPinned = topic != undefined && topic === pinned;
  if (hasAllMoments && !isTopicPinned && panelMoments) {
    return { moments: panelMoments, momentsPanelId: panelId, isPinned: false };
  }
  return hasMessagesToStep ? { topic, isPinned: isTopicPinned } : BY_TIME;
}
