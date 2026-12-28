// SPDX-License-Identifier: MPL-2.0

import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { useShowOverview } from "@digitalis/suite-base/components/LayoutTemplates";
import {
  MessagePipelineContext,
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import { selectPlayerId } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import {
  selectIsLive,
  usePlayerStatus,
} from "@digitalis/suite-base/components/PlayerStatus/usePlayerStatus";
import {
  LayoutState,
  useCurrentLayoutActions,
  useCurrentLayoutSelector,
} from "@digitalis/suite-base/context/CurrentLayoutContext";
import { closeToast } from "@digitalis/suite-base/ui/toast";
import {
  OVERVIEW_TEMPLATE,
  showsNothingFrom,
  templateTopics,
} from "@digitalis/suite-base/util/layoutTemplates";
import { offer } from "@digitalis/suite-base/util/reopenFiles";

/** Panels pick their first topic, and a live connection announces its topics, within this time. */
const SETTLE_MS = 3000;
const OFFER_KEY = "offer-overview";

const selectHasTopics = (ctx: MessagePipelineContext) => ctx.sortedTopics.length > 0;
/** A live connection may come back with another player id, but its address stays. */
const selectSource = (ctx: MessagePipelineContext) =>
  selectIsLive(ctx) && ctx.playerState.urlState != undefined
    ? JSON.stringify(ctx.playerState.urlState)
    : selectPlayerId(ctx);
const selectLoadedLayoutId = ({ selectedLayout }: LayoutState) =>
  selectedLayout?.loading === true ? undefined : selectedLayout?.id;

/** Offers an overview when a layout someone made shows nothing from the data source just opened. */
export function useOfferOverview(): void {
  const { t } = useTranslation("layoutTemplates");
  const getPipeline = useMessagePipelineGetter();
  const { getCurrentLayoutState } = useCurrentLayoutActions();
  const showOverview = useShowOverview();
  const layoutId = useCurrentLayoutSelector(selectLoadedLayoutId);
  const source = useMessagePipeline(selectSource);
  const isLive = useMessagePipeline(selectIsLive);
  const { kind } = usePlayerStatus();
  const hasTopics = useMessagePipeline(selectHasTopics);
  const isOpen = hasTopics && (kind === "ready" || kind === "live");

  // A connection that comes back is not a new source
  const offeredFor = useRef(new Set<string>());

  useEffect(() => {
    const key = `${source} ${layoutId}`;
    if (!isOpen || layoutId == undefined || offeredFor.current.has(key)) {
      return;
    }
    const timer = setTimeout(() => {
      const { selectedLayout } = getCurrentLayoutState();
      const pipeline = getPipeline();
      const topics = templateTopics(pipeline);
      // An empty layout is one to fill by hand
      if (
        selectedLayout?.data?.layout == undefined ||
        selectedLayout.isAutomatic === true ||
        topics.length === 0 ||
        !showsNothingFrom(
          selectedLayout.data,
          new Set(pipeline.subscriptions.map(({ topic }) => topic)),
          topics,
        )
      ) {
        return;
      }
      const overview = OVERVIEW_TEMPLATE.build(topics, pipeline.datatypes, { isLive });
      if (showsNothingFrom(overview.data, new Set(overview.topics), topics)) {
        // It would show no more than this layout does
        return;
      }
      offeredFor.current.add(key);
      offer(
        t("nothingShown"),
        t("showOverview"),
        () => {
          void showOverview(overview);
        },
        OFFER_KEY,
      );
    }, SETTLE_MS);
    return () => {
      clearTimeout(timer);
      closeToast(OFFER_KEY);
    };
  }, [getCurrentLayoutState, getPipeline, isLive, isOpen, layoutId, showOverview, source, t]);
}
