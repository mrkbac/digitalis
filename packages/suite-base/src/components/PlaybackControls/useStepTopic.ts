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
  TimelineInteractionStateStore,
  useTimelineInteractionState,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { getVisiblePanelIds } from "@digitalis/suite-base/util/tabLayout";

const selectFocusedPanelId = (store: TimelineInteractionStateStore) => store.focusedPanelId;
const selectPinned = (store: TimelineInteractionStateStore) => store.pinnedStepTopic;
const selectLayoutData = (state: LayoutState) => state.selectedLayout?.data;

/**
 * The topic whose messages the playback bar steps by: the pinned one, or else the one the focused
 * panel is about. Undefined: step by time.
 */
export function useStepTopic(): { topic: string | undefined; isPinned: boolean } {
  const lastTouched = useTimelineInteractionState(selectFocusedPanelId);
  // A phone shows one panel at a time: that is the focused one, touched or not
  const shownPanelId = useShownPanelStore((state) => state.shownPanelId);
  const panelId = shownPanelId ?? lastTouched;
  const pinned = useTimelineInteractionState(selectPinned);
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
      panelId != undefined &&
      (!layoutData?.layout || getVisiblePanelIds(layoutData).includes(panelId)),
    [layoutData, panelId],
  );

  const candidate = isVisible ? ofPanel : undefined;
  const narrow = useNarrowWindow();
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
  const hasMessagesToStep = useMemo(
    () =>
      // Asked per topic, not once per player: a player still opening has no topics and no iterator
      topic != undefined &&
      playerId !== "" &&
      // Creating the iterator reads nothing
      (hasLiveHistory || getInspectionIterator?.([topic]) != undefined),
    [getInspectionIterator, hasLiveHistory, playerId, topic],
  );

  return hasMessagesToStep
    ? { topic, isPinned: topic === pinned }
    : { topic: undefined, isPinned: false };
}
