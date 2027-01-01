// SPDX-License-Identifier: MPL-2.0

import { fromSec, toSec } from "@foxglove/rostime";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import Logger from "@digitalis/log";
import {
  MessagePipelineContext,
  useMessagePipeline,
} from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectEndTime,
  selectPlayerId,
  selectStartTime,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import type { FindState } from "@digitalis/suite-base/components/PlaybackControls/PinnedState/types";
import { useElementSize } from "@digitalis/suite-base/hooks/useElementSize";
import { findGaps } from "@digitalis/suite-base/players/IterablePlayer/shared/topicCoverage";
import { formatDurationCompact } from "@digitalis/suite-base/util/formatTime";

import classes from "./TopicGaps.module.css";
import { type Gap, layoutGaps, layoutMarks } from "./layoutGaps";

const log = Logger.getLogger(__filename);

/** About a pixel of a wide bar */
const RESOLUTION = 1 / 2000;

const TRACK_PX = 6;
const LINE_PX = 2;
const EDGE_PX = (TRACK_PX - LINE_PX) / 2;

const selectStartSec = (ctx: MessagePipelineContext) => {
  const start = selectStartTime(ctx);
  return start && toSec(start);
};
const selectEndSec = (ctx: MessagePipelineContext) => {
  const end = selectEndTime(ctx);
  return end && toSec(end);
};
const selectTopicCoverage = (ctx: MessagePipelineContext) => ctx.getTopicCoverage;

type Props = {
  topic: string;
  /** Set to what finds the gap under the pointer, for the scrubber's tooltip */
  findStateRef: React.RefObject<FindState | undefined>;
};

/** Thins the scrubber's track where a recorded topic has no messages. */
export function TopicGaps({ topic, findStateRef }: Props): React.JSX.Element {
  const { t } = useTranslation("playbackStep");
  const { width = 0, ref: sizeRef } = useElementSize<HTMLDivElement>();
  const playerId = useMessagePipeline(selectPlayerId);
  const start = useMessagePipeline(selectStartSec);
  // Also changes when a recording grows
  const end = useMessagePipeline(selectEndSec);
  const getTopicCoverage = useMessagePipeline(selectTopicCoverage);

  const key = `${playerId} ${topic}`;
  const [found, setFound] = useState<{ key: string; gaps: Gap[]; range: Gap }>();
  useEffect(() => {
    if (start == undefined || end == undefined || end <= start) {
      return;
    }
    const abort = new AbortController();
    const resolution = (end - start) * RESOLUTION;
    void (async () => {
      const spans = await getTopicCoverage?.({ topic, resolution, abort: abort.signal });
      if (!abort.signal.aborted) {
        setFound(
          spans && {
            key,
            gaps: findGaps(spans, { start, end, resolution }),
            range: { start, end },
          },
        );
      }
    })().catch((error: unknown) => {
      if (abort.signal.aborted) {
        return;
      }
      log.warn(`Could not find when ${topic} has messages`, error);
    });
    return () => {
      abort.abort();
    };
  }, [end, getTopicCoverage, key, start, topic]);

  const drawn = useMemo(
    () => (found?.key === key ? layoutGaps(found.gaps, found.range, width) : []),
    [found, key, width],
  );

  useEffect(() => {
    findStateRef.current = (fraction) => {
      const x = fraction * width;
      const gap = drawn.find(({ left, right }) => left <= x && x <= right)?.gap;
      return (
        gap && {
          name: topic,
          label: t("noMessages", { duration: formatDurationCompact(fromSec(gap.end - gap.start)) }),
        }
      );
    };
    return () => {
      findStateRef.current = undefined;
    };
  }, [drawn, findStateRef, t, topic, width]);

  const path = drawn
    .flatMap(({ left, right }) =>
      [0, TRACK_PX - EDGE_PX].map((top) => `M${left} ${top}H${right}v${EDGE_PX}H${left}z`),
    )
    .join("");

  const marks = layoutMarks(drawn, width)
    .map(({ left, right }) => `M${left} 0H${right}v${TRACK_PX}H${left}z`)
    .join("");

  return (
    <div ref={sizeRef} className={classes.root} data-testid="topic-gaps">
      <svg className={classes.gaps}>
        <path d={path} />
        <path className={classes.marks} d={marks} />
      </svg>
    </div>
  );
}
