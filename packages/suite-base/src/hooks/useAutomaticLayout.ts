// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  MessagePipelineContext,
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectPlayerId,
  selectSortedTopics,
  selectTopicStatsOrEmpty,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import {
  selectIsLive,
  usePlayerStatus,
} from "@digitalis/suite-base/components/PlayerStatus/usePlayerStatus";
import {
  LayoutState,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { automaticLayout, topicsWithMessages } from "@digitalis/suite-base/util/layoutTemplates";

/** A live connection announces its topics one by one: those of the first moments still count. */
const LIVE_SETTLE_MS = 2000;

const selectIsAutomatic = (state: LayoutState) => state.selectedLayout?.isAutomatic === true;
const selectDatatypes = (ctx: MessagePipelineContext) => ctx.datatypes;

/**
 * Fits the automatic layout (see LayoutState) to the open data source: panels and topics for what
 * it holds. Once shown it stays as it is, so nothing moves under the user.
 *
 * Returns whether to hold the panels back, because which ones is not known yet.
 */
export function useAutomaticLayout(): boolean {
  const { showAutomaticLayout } = useCurrentLayoutActions();
  const getPipeline = useMessagePipelineGetter();
  const isAutomatic = useCurrentLayoutSelector(selectIsAutomatic);
  const playerId = useMessagePipeline(selectPlayerId);
  const topics = useMessagePipeline(selectSortedTopics);
  const datatypes = useMessagePipeline(selectDatatypes);
  const isLive = useMessagePipeline(selectIsLive);
  const { kind } = usePlayerStatus();
  const isOpen = kind === "ready" || kind === "live";

  const [fittedPlayerId, setFittedPlayerId] = useState<string | undefined>();
  const settledAt = useRef(0);
  const shown = useRef<LayoutData | undefined>(undefined);

  // Not automatic (any more): a later revert to the untouched layout starts over
  useEffect(() => {
    if (!isAutomatic) {
      setFittedPlayerId(undefined);
    }
  }, [isAutomatic]);

  // Before paint, so that the panels made for one recording never show with the next
  useLayoutEffect(() => {
    if (!isAutomatic || !isOpen || topics.length === 0) {
      return;
    }
    const isFitted = fittedPlayerId === playerId;
    if (isFitted && (!isLive || Date.now() > settledAt.current)) {
      return;
    }
    if (!isFitted) {
      settledAt.current = Date.now() + LIVE_SETTLE_MS;
      setFittedPlayerId(playerId);
    }
    // A live connection only counts what arrived so far
    const known = isLive
      ? topics
      : topicsWithMessages(topics, selectTopicStatsOrEmpty(getPipeline()));
    const next = automaticLayout(known, datatypes, { isLive });
    if (!isFitted || !_.isEqual(next, shown.current)) {
      shown.current = next;
      showAutomaticLayout(next);
    }
  }, [
    datatypes,
    fittedPlayerId,
    getPipeline,
    isAutomatic,
    isLive,
    isOpen,
    playerId,
    showAutomaticLayout,
    topics,
  ]);

  // A source without topics gets the default panels, which say so
  return (
    isAutomatic && kind !== "none" && fittedPlayerId !== playerId && (!isOpen || topics.length > 0)
  );
}
