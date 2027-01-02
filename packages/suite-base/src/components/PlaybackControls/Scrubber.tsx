// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import {
  subtract as subtractTimes,
  add as addTimes,
  toSec,
  fromSec,
  Time,
} from "@foxglove/rostime";
import cx from "clsx";
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useCompare } from "@digitalis/suite-base/components/Compare/CompareContext";
import { CompareTimelineOverlay } from "@digitalis/suite-base/components/Compare/CompareTimelineOverlay";
import {
  clampTimeToCut,
  useTrimStoreApi,
} from "@digitalis/suite-base/components/ExportRecordingDialog/trimStore";
import {
  MessagePipelineContext,
  useMessagePipeline,
  useMessagePipelineGetter,
} from "@digitalis/suite-base/components/MessagePipeline";
import {
  selectCurrentTime,
  selectEndTime,
  selectPlayerPresence,
  selectStartTime,
} from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { PlayheadRail } from "@digitalis/suite-base/components/PlayheadRail";
import Stack from "@digitalis/suite-base/components/Stack";
import {
  useClearHoverValue,
  useSetHoverValue,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import { useNarrowWindow } from "@digitalis/suite-base/hooks/useNarrowWindow";
import { PlayerPresence } from "@digitalis/suite-base/players/types";
import { Tooltip } from "@digitalis/suite-base/ui";
import { usePostBroadcast } from "@digitalis/suite-base/util/broadcast/useBroadcast";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";

import { EventsOverlay } from "./EventsOverlay";
import { PanelTimeRangeOverlay } from "./PanelTimeRangeOverlay";
import type { FindState, PinnedStateInfo } from "./PinnedState/types";
import { usePinnedState } from "./PinnedState/usePinnedState";
import PlaybackBarHoverTicks from "./PlaybackBarHoverTicks";
import { PlaybackControlsTooltipContent } from "./PlaybackControlsTooltipContent";
import { ProgressPlot } from "./ProgressPlot";
import classes from "./Scrubber.module.css";
import Slider, { HoverOverEvent } from "./Slider";
import { TrimRangeOverlay } from "./TrimRange";
import { useScrubPreview } from "./useScrubPreview";

// Only loads with a pinned state
const StateTrack = lazy(async () => ({
  default: (await import("./PinnedState/StateTrack")).StateTrack,
}));

const selectHasStartTime = (ctx: MessagePipelineContext) => selectStartTime(ctx) != undefined;

const selectRanges = (ctx: MessagePipelineContext) =>
  ctx.playerState.progress.fullyLoadedFractionRanges;

// Only loads with a topic to step by
const TopicGaps = lazy(async () => ({
  default: (await import("./TopicGaps/TopicGaps")).TopicGaps,
}));

type Props = {
  onSeek: (seekTo: Time) => void;
  /** The topic whose gaps show, unless there is a pinned state */
  topic?: string;
};

type PlayheadSliderProps = {
  onHoverOver: (event: HoverOverEvent) => void;
  onHoverOut: () => void;
  onChange: (fraction: number) => void;
  /** Fills the track up to the playhead; it would cover the colors of a pinned state */
  hasPlayedFill: boolean;
  /** Over the track, under the playhead */
  children?: React.ReactNode;
};

/**
 * The slider with the playhead. Only this reads the current time, so a playback tick re-renders
 * the playhead and not the whole scrubber with its tooltip and overlays.
 */
function PlayheadSlider(props: PlayheadSliderProps): React.JSX.Element {
  const { children, hasPlayedFill } = props;

  const startTime = useMessagePipeline(selectStartTime);
  const currentTime = useMessagePipeline(selectCurrentTime);
  const endTime = useMessagePipeline(selectEndTime);

  const renderSlider = useCallback(
    (val?: number) => {
      if (val == undefined) {
        return undefined;
      }
      return (
        <>
          {hasPlayedFill && (
            <div className={classes.playedClip} data-testid="played">
              <div className={classes.played} style={{ transform: `scaleX(${val})` }} />
            </div>
          )}
          {children}
          <PlayheadRail fraction={val}>
            <div className={classes.marker} />
          </PlayheadRail>
        </>
      );
    },
    [children, hasPlayedFill],
  );

  const durationSec = startTime && endTime ? toSec(subtractTimes(endTime, startTime)) : 0;
  const fraction =
    currentTime && startTime && durationSec > 0
      ? toSec(subtractTimes(currentTime, startTime)) / durationSec
      : undefined;

  return (
    <Slider
      disabled={startTime == undefined || endTime == undefined}
      fraction={fraction}
      onHoverOver={props.onHoverOver}
      onHoverOut={props.onHoverOut}
      onChange={props.onChange}
      renderSlider={renderSlider}
    />
  );
}

/**
 * The loaded ranges under the track. They follow the read-ahead during playback, so this reads
 * them itself and the scrubber doesn't render again with each change.
 */
function LoadedRanges(): React.JSX.Element {
  const presence = useMessagePipeline(selectPlayerPresence);
  const ranges = useMessagePipeline(selectRanges);
  const loading = presence === PlayerPresence.INITIALIZING || presence === PlayerPresence.BUFFERING;
  return <ProgressPlot loading={loading} availableRanges={ranges} />;
}

export default function Scrubber(props: Props): React.JSX.Element {
  const { onSeek, topic } = props;

  const [hoverComponentId] = useState<string>(() => randomUUID());
  const postBroadcast = usePostBroadcast();

  // On live data the time range changes with every update: read it only when needed, so that the
  // scrubber and its tooltip don't render again each time.
  const hasStartTime = useMessagePipeline(selectHasStartTime);
  const getMessagePipeline = useMessagePipelineGetter();

  const setHoverValue = useSetHoverValue();
  const sliderRef = useRef<HTMLDivElement>(null);

  type HoverInfo = {
    stamp: Time;
    clientX: number;
    clientY: number;
    state: PinnedStateInfo | undefined;
  };
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | undefined>();
  const thumbnail = useScrubPreview(hoverInfo?.stamp);

  const pinnedState = usePinnedState();
  const isComparing = useCompare() != undefined;
  const narrow = useNarrowWindow();
  const shownState = isComparing || narrow ? undefined : pinnedState;
  const findStateRef = useRef<FindState>(undefined);

  const gaps = useMemo(
    () =>
      topic != undefined && !shownState && !isComparing ? (
        <Suspense>
          <TopicGaps topic={topic} findStateRef={findStateRef} />
        </Suspense>
      ) : undefined,
    [isComparing, shownState, topic],
  );

  const trim = useTrimStoreApi();

  const onChange = useCallback(
    (fraction: number) => {
      const { startTime, endTime } = getMessagePipeline().playerState.activeData ?? {};
      if (!startTime || !endTime) {
        return;
      }
      const timeToSeek = clampTimeToCut(
        addTimes(startTime, fromSec(fraction * toSec(subtractTimes(endTime, startTime)))),
        trim.getState(),
      );
      onSeek(timeToSeek);
      postBroadcast({
        type: "seek",
        time: timeToSeek,
      });
    },
    [getMessagePipeline, onSeek, postBroadcast, trim],
  );

  const onHoverOver = useCallback(
    ({ fraction, clientX, clientY }: HoverOverEvent) => {
      const { startTime, endTime } = getMessagePipeline().playerState.activeData ?? {};
      if (!startTime || !endTime) {
        return;
      }
      const durationSec = toSec(subtractTimes(endTime, startTime));
      const timeFromStart = fromSec(fraction * durationSec);
      const stamp = addTimes(startTime, timeFromStart);
      setHoverInfo({ stamp, clientX, clientY, state: findStateRef.current?.(fraction) });
      setHoverValue({
        componentId: hoverComponentId,
        type: "PLAYBACK_SECONDS",
        value: toSec(timeFromStart),
      });
    },
    [getMessagePipeline, hoverComponentId, setHoverValue],
  );

  const clearHoverValue = useClearHoverValue();

  const onHoverOut = useCallback(() => {
    clearHoverValue(hoverComponentId);
    setHoverInfo(undefined);
  }, [clearHoverValue, hoverComponentId]);

  // Clean up the hover value when we are unmounted.
  useEffect(() => onHoverOut, [onHoverOut]);

  // At the pointer. A new object for each move and preview, so that the tooltip follows.
  const anchorEl = useMemo(
    () => ({
      getBoundingClientRect: () =>
        new DOMRect(hoverInfo?.clientX ?? 0, hoverInfo?.clientY ?? 0, 0, 0),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hoverInfo, thumbnail],
  );

  return (
    <Tooltip
      title={
        hoverInfo != undefined ? (
          <PlaybackControlsTooltipContent
            stamp={hoverInfo.stamp}
            state={hoverInfo.state}
            thumbnail={thumbnail}
          />
        ) : (
          ""
        )
      }
      placement="top"
      disableInteractive
      instant
      anchorEl={anchorEl}
      // Hugs the track
      offset={4}
      // Also while dragging outside of the playback bar
      open={hoverInfo != undefined}
    >
      <Stack
        direction="row"
        flexGrow={1}
        alignItems="center"
        position="relative"
        style={{ height: 32 }}
      >
        <div className={cx(classes.track, !hasStartTime && classes.trackDisabled)} />
        <Stack position="absolute" flex="auto" fullWidth className={classes.loaded}>
          <LoadedRanges />
          {shownState && (
            <Suspense>
              <StateTrack path={shownState} findStateRef={findStateRef} />
            </Suspense>
          )}
        </Stack>
        <Stack
          ref={sliderRef}
          fullHeight
          fullWidth
          position="absolute"
          flex={1}
          data-testid="playback-slider"
        >
          <PlayheadSlider
            onHoverOver={onHoverOver}
            onHoverOut={onHoverOut}
            onChange={onChange}
            hasPlayedFill={!shownState}
          >
            {gaps}
          </PlayheadSlider>
        </Stack>
        <PanelTimeRangeOverlay />
        <CompareTimelineOverlay />
        <TrimRangeOverlay sliderRef={sliderRef} onSeek={onChange} />
        <EventsOverlay />
        <PlaybackBarHoverTicks componentId={hoverComponentId} />
      </Stack>
    </Tooltip>
  );
}
