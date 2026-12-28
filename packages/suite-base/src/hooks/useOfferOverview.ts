// SPDX-License-Identifier: MPL-2.0

import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import { useCreateFromTemplate } from "@digitalis/suite-base/components/LayoutTemplates";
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
const selectLoadedLayoutId = ({ selectedLayout }: LayoutState) =>
  selectedLayout?.loading === true ? undefined : selectedLayout?.id;

/** Offers an overview when a layout someone made shows nothing from the data source just opened. */
export function useOfferOverview(): void {
  const { t } = useTranslation("layoutTemplates");
  const getPipeline = useMessagePipelineGetter();
  const { getCurrentLayoutState } = useCurrentLayoutActions();
  const createFromTemplate = useCreateFromTemplate();
  const layoutId = useCurrentLayoutSelector(selectLoadedLayoutId);
  const playerId = useMessagePipeline(selectPlayerId);
  const isLive = useMessagePipeline(selectIsLive);
  const { kind } = usePlayerStatus();
  const hasTopics = useMessagePipeline(selectHasTopics);
  const isOpen = hasTopics && (kind === "ready" || kind === "live");

  // A connection that comes back is not a new source
  const offeredFor = useRef<string | undefined>(undefined);

  useEffect(() => {
    const key = JSON.stringify([playerId, layoutId]);
    if (!isOpen || layoutId == undefined || offeredFor.current === key) {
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
      offeredFor.current = key;
      offer(
        t("nothingShown"),
        t("showOverview"),
        () => {
          void createFromTemplate({
            template: OVERVIEW_TEMPLATE,
            result: OVERVIEW_TEMPLATE.build(topics, pipeline.datatypes, {
              isLive,
            }),
          });
        },
        OFFER_KEY,
      );
    }, SETTLE_MS);
    return () => {
      clearTimeout(timer);
      closeToast(OFFER_KEY);
    };
  }, [
    createFromTemplate,
    getCurrentLayoutState,
    getPipeline,
    isLive,
    isOpen,
    layoutId,
    playerId,
    t,
  ]);
}
