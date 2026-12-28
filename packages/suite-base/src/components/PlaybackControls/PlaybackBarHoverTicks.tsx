// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { add, fromSec, toSec } from "@foxglove/rostime";
import { useMemo } from "react";

import {
  MessagePipelineContext,
  useMessagePipeline,
} from "@digitalis/suite-base/components/MessagePipeline";
import Stack from "@digitalis/suite-base/components/Stack";
import HoverBar from "@digitalis/suite-base/components/TimeBasedChart/HoverBar";
import { useHoverValue } from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks";
import { useElementSize } from "@digitalis/suite-base/hooks/useElementSize";
import type { ChartScales } from "@digitalis/suite-base/panels/Plot/types";
import { Tooltip } from "@digitalis/suite-base/ui";

import classes from "./PlaybackBarHoverTicks.module.css";

function getStartTime(ctx: MessagePipelineContext) {
  return ctx.playerState.activeData?.startTime;
}

function getEndTime(ctx: MessagePipelineContext) {
  return ctx.playerState.activeData?.endTime;
}

type Props = {
  componentId: string;
};

export default function PlaybackBarHoverTicks(props: Props): React.JSX.Element {
  const { componentId } = props;

  const startTime = useMessagePipeline(getStartTime);
  const endTime = useMessagePipeline(getEndTime);
  const hoverValue = useHoverValue({ componentId, isPlaybackSeconds: true });
  const { formatTime } = useAppTimeFormat();

  const { width, ref } = useElementSize<HTMLDivElement>();

  const hoverTimeDisplay = useMemo(() => {
    if (hoverValue?.type !== "PLAYBACK_SECONDS" || !startTime || hoverValue.value < 0) {
      return undefined;
    }
    const stamp = add(startTime, fromSec(hoverValue.value));
    return formatTime(stamp);
  }, [formatTime, hoverValue, startTime]);

  const scaleBounds = useMemo<ChartScales | undefined>(() => {
    if (startTime == undefined || endTime == undefined) {
      return;
    }

    return {
      x: {
        min: 0,
        max: toSec(endTime) - toSec(startTime),
        left: 0,
        right: width ?? 0,
      },
    };
  }, [width, startTime, endTime]);

  // Hover time is only displayed when the hover value originates from other components
  const displayHoverTime = hoverValue != undefined && hoverValue.componentId !== componentId;

  const tick = <div className={classes.tick} />;

  return (
    <Stack ref={ref} flex="auto">
      {scaleBounds && (
        <HoverBar componentId={componentId} scales={scaleBounds} isPlaybackSeconds>
          {/* Only while shown, as it renders with every live update: that keeps it above the moving tick */}
          {displayHoverTime ? (
            <Tooltip
              open
              arrow
              classes={{ popper: classes.tooltip }}
              placement="top"
              disableFocusListener
              disableHoverListener
              disableTouchListener
              disableInteractive
              instant
              title={<div className={classes.time}>{hoverTimeDisplay}</div>}
            >
              {tick}
            </Tooltip>
          ) : (
            tick
          )}
        </HoverBar>
      )}
    </Stack>
  );
}
