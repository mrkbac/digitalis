// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";
import { useLayoutEffect, useRef, useState } from "react";

import {
  MessagePipelineContext,
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectPlayerId,
  selectSortedTopics,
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
import { defaultLayout } from "@digitalis/suite-base/providers/CurrentLayoutProvider/defaultLayout";
import {
  automaticLayout,
  isBareOverview,
  templateTopics,
} from "@digitalis/suite-base/util/layoutTemplates";

/** A live connection announces its topics one by one: those of the first moments still count. */
const LIVE_SETTLE_MS = 2000;

const selectIsAutomatic = (state: LayoutState) => state.selectedLayout?.isAutomatic === true;
/** Nothing is fitted yet, or a revert brought the built-in panels back. */
const selectShowsDefault = ({ selectedLayout }: LayoutState) =>
  selectedLayout?.data != undefined && _.isEqual(selectedLayout.data.layout, defaultLayout.layout);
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
  const showsDefault = useCurrentLayoutSelector(selectShowsDefault);
  const playerId = useMessagePipeline(selectPlayerId);
  const topics = useMessagePipeline(selectSortedTopics);
  const datatypes = useMessagePipeline(selectDatatypes);
  const isLive = useMessagePipeline(selectIsLive);
  const { kind } = usePlayerStatus();
  const isOpen = kind === "ready" || kind === "live";

  const [fittedPlayerId, setFittedPlayerId] = useState<string | undefined>();
  const isFitted = fittedPlayerId === playerId && !showsDefault;
  const settledAt = useRef(0);
  const shown = useRef<LayoutData | undefined>(undefined);

  // Before paint, so that the panels made for one recording never show with the next
  useLayoutEffect(() => {
    if (!isOpen || topics.length === 0) {
      return;
    }
    if (!isAutomatic) {
      // Edits stay over the next source, and so do the panels they were made to when undone
      setFittedPlayerId(playerId);
      return;
    }
    if (
      isFitted &&
      (!isLive ||
        (Date.now() > settledAt.current && !(shown.current && isBareOverview(shown.current))))
    ) {
      return;
    }
    if (!isFitted) {
      settledAt.current = Date.now() + LIVE_SETTLE_MS;
      setFittedPlayerId(playerId);
    }
    const next = automaticLayout(templateTopics(getPipeline()), datatypes, { isLive });
    if (!isFitted || !_.isEqual(next, shown.current)) {
      shown.current = next;
      showAutomaticLayout(next);
    }
  }, [
    datatypes,
    getPipeline,
    isFitted,
    isAutomatic,
    isLive,
    isOpen,
    playerId,
    showAutomaticLayout,
    topics,
  ]);

  // A source without topics leaves the panels as they are, and they say so
  return (
    isAutomatic && kind !== "none" && fittedPlayerId !== playerId && (!isOpen || topics.length > 0)
  );
}
