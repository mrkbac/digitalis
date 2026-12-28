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
import { Fade, PopperProps, Tooltip } from "@mui/material";
import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { makeStyles } from "tss-react/mui";

import { useLatest } from "@digitalis/hooks";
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
import { usePostBroadcast } from "@digitalis/suite-base/util/broadcast/useBroadcast";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";
import { EASE_OUT, NO_MOTION, duration } from "@digitalis/theme";

import { EventsOverlay } from "./EventsOverlay";
import { PanelTimeRangeOverlay } from "./PanelTimeRangeOverlay";
import type { FindState, PinnedStateInfo } from "./PinnedState/types";
import { usePinnedState } from "./PinnedState/usePinnedState";
import PlaybackBarHoverTicks from "./PlaybackBarHoverTicks";
import { PlaybackControlsTooltipContent } from "./PlaybackControlsTooltipContent";
import { ProgressPlot } from "./ProgressPlot";
import Slider, { HoverOverEvent } from "./Slider";
import { TrimRangeOverlay } from "./TrimRange";
import { useScrubPreview } from "./useScrubPreview";

// Only loads with a pinned state
const StateTrack = lazy(async () => ({
  default: (await import("./PinnedState/StateTrack")).StateTrack,
}));

type PopperInstance = PopperProps["popperRef"] extends React.Ref<infer T> | undefined ? T : never;

const TRACK_HEIGHT = 6;

const useStyles = makeStyles()((theme) => ({
  marker: {
    backgroundColor: theme.palette.text.primary,
    position: "absolute",
    top: "calc(50% - 9px)",
    left: "100%",
    height: 18,
    borderRadius: 2,
    width: 4,
    transform: "translate(-50%, 0)",
    // Keeps the playhead apart from the played part beside it
    boxShadow: `0 0 0 2px ${theme.palette.background.side}`,
    transition: `scale ${duration.base}ms ${EASE_OUT}`,
    "*:hover > * > &": { scale: "1.25" },
    [NO_MOTION]: { transition: "none" },
  },
  // Rounds the start of the played part, which a scaled box can't do itself
  playedClip: {
    position: "absolute",
    width: "100%",
    height: TRACK_HEIGHT,
    borderRadius: TRACK_HEIGHT / 2,
    overflow: "hidden",
    pointerEvents: "none",
  },
  // Scales rather than resizes: a tick changes no layout.
  played: {
    height: "100%",
    transformOrigin: "left",
    willChange: "transform",
    backgroundColor: theme.palette.time.now,
  },
  loaded: {
    height: TRACK_HEIGHT,
    borderRadius: TRACK_HEIGHT / 2,
    overflow: "hidden",
  },
  track: {
    position: "absolute",
    left: 0,
    right: 0,
    height: TRACK_HEIGHT,
    borderRadius: TRACK_HEIGHT / 2,
    backgroundColor: theme.palette.action.focus,
  },
  trackDisabled: {
    opacity: theme.palette.action.disabledOpacity,
  },
}));

const selectHasStartTime = (ctx: MessagePipelineContext) => selectStartTime(ctx) != undefined;

const selectRanges = (ctx: MessagePipelineContext) =>
  ctx.playerState.progress.fullyLoadedFractionRanges;

type Props = {
  onSeek: (seekTo: Time) => void;
};

type PlayheadSliderProps = {
  onHoverOver: (event: HoverOverEvent) => void;
  onHoverOut: () => void;
  onChange: (fraction: number) => void;
  /** Fills the track up to the playhead; it would cover the colors of a pinned state */
  hasPlayedFill: boolean;
};

/**
 * The slider with the playhead. Only this reads the current time, so a playback tick re-renders
 * the playhead and not the whole scrubber with its tooltip and overlays.
 */
function PlayheadSlider(props: PlayheadSliderProps): React.JSX.Element {
  const { classes } = useStyles();
  const { hasPlayedFill } = props;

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
          <PlayheadRail fraction={val}>
            <div className={classes.marker} />
          </PlayheadRail>
        </>
      );
    },
    [classes.marker, classes.played, classes.playedClip, hasPlayedFill],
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
  const { onSeek } = props;
  const { classes, cx } = useStyles();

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
  const latestHoverInfo = useLatest(hoverInfo);
  const thumbnail = useScrubPreview(hoverInfo?.stamp);

  const pinnedState = usePinnedState();
  const isComparing = useCompare() != undefined;
  const narrow = useNarrowWindow();
  const shownState = isComparing || narrow ? undefined : pinnedState;
  const findStateRef = useRef<FindState>(undefined);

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

  // Clean up the hover value when we are unmounted -- important for storybook.
  useEffect(() => onHoverOut, [onHoverOut]);

  const popperRef = React.useRef<PopperInstance>(null);

  const isHovered = hoverInfo != undefined;
  const popperProps: Partial<PopperProps> = useMemo(
    () => ({
      open: isHovered, // Keep the tooltip visible while dragging even when the mouse is outside the playback bar
      popperRef,
      modifiers: [
        {
          name: "computeStyles",
          options: {
            gpuAcceleration: false, // Fixes hairline seam on arrow in chrome.
          },
        },
        {
          name: "offset",
          options: {
            // Offset popper to hug the track better.
            offset: [0, 4],
          },
        },
      ],
      anchorEl: {
        getBoundingClientRect: () => {
          return new DOMRect(
            latestHoverInfo.current?.clientX ?? 0,
            latestHoverInfo.current?.clientY ?? 0,
            0,
            0,
          );
        },
      },
    }),
    [isHovered, latestHoverInfo],
  );

  useEffect(() => {
    if (popperRef.current != undefined) {
      void popperRef.current.update();
    }
  }, [hoverInfo, thumbnail]);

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
      slots={{ transition: Fade }}
      slotProps={{ transition: { timeout: 0 }, popper: popperProps }}
    >
      <Stack
        direction="row"
        flexGrow={1}
        alignItems="center"
        position="relative"
        style={{ height: 32 }}
      >
        <div className={cx(classes.track, { [classes.trackDisabled]: !hasStartTime })} />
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
          />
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
