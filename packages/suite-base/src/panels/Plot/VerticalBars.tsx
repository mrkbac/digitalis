// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { subtract, toSec } from "@foxglove/rostime";
import cx from "clsx";
import React, { useCallback, useEffect, useLayoutEffect, useRef } from "react";

import { useLatest } from "@digitalis/hooks";
import { useMessagePipelineSubscribe } from "@digitalis/suite-base/components/MessagePipeline";
import { useHoverValue } from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import { getPixelForXValue } from "@digitalis/suite-base/panels/Plot/utils/getPixelForXValue";
import classes from "@digitalis/suite-base/panels/Plot/verticalbars.module.css";
import { useTheme } from "@digitalis/theme";

import type { VerticalBarsProps, Scale } from "./types";

/**
 * Display vertical bars at the currentTime & the hovered time.
 *
 * This is a separate component in order to limit the scope of what needs to re-render when time and scale change.
 */
export const VerticalBars = React.memo(function VerticalBars({
  coordinator,
  hoverComponentId,
  xAxisIsPlaybackTime,
}: VerticalBarsProps): React.JSX.Element {
  const theme = useTheme();

  const messagePipelineSubscribe = useMessagePipelineSubscribe();

  const hoverValue = useHoverValue({
    componentId: hoverComponentId,
    isPlaybackSeconds: xAxisIsPlaybackTime,
  });
  const latestHoverValue = useLatest(hoverValue);
  // A ref, so a new coordinator (e.g. after a theme change) does not resubscribe and lose the time
  const latestCoordinator = useLatest(coordinator);
  const latestCurrentTimeSinceStart = useRef<number | undefined>(undefined);
  const latestXScale = useRef<Scale | undefined>(undefined);

  const currentTimeBarRef = useRef<HTMLDivElement>(null);
  const hoverBarRef = useRef<HTMLDivElement>(null);

  const updateBars = useCallback(() => {
    if (!currentTimeBarRef.current || !hoverBarRef.current) {
      return;
    }
    const scale = latestXScale.current;
    const currentTime = latestCurrentTimeSinceStart.current;
    // A following x-axis arrives only after an async render, so the new time is briefly past the
    // rendered window. Pin the bar where the window puts the current time instead.
    const followFraction =
      currentTime != undefined ? latestCoordinator.current?.followingPlayheadFraction() : undefined;
    const currentTimePixel =
      followFraction != undefined && scale && scale.right > scale.left
        ? scale.left + followFraction * (scale.right - scale.left)
        : getPixelForXValue(scale, currentTime);
    const hoverValuePixel = getPixelForXValue(
      latestXScale.current,
      latestHoverValue.current?.value,
    );

    if (currentTimePixel != undefined) {
      currentTimeBarRef.current.style.display = "block";
      // Whole pixels: a layer drawn between two would blur the line
      currentTimeBarRef.current.style.transform = `translateX(${Math.round(currentTimePixel)}px)`;
    } else {
      currentTimeBarRef.current.style.display = "none";
    }

    if (hoverValuePixel != undefined) {
      hoverBarRef.current.style.display = "block";
      hoverBarRef.current.style.transform = `translateX(${hoverValuePixel}px)`;
    } else {
      hoverBarRef.current.style.display = "none";
    }
  }, [latestCoordinator, latestHoverValue]);

  // The bars mount with the coordinator, and stay hidden until there is an x axis
  useLayoutEffect(() => {
    updateBars();
  }, [coordinator, hoverValue, updateBars]);

  useEffect(() => {
    latestXScale.current = undefined;
    if (!coordinator) {
      return;
    }
    const handler = (scale: Scale | undefined) => {
      latestXScale.current = scale;
      updateBars();
    };
    coordinator.on("xScaleChanged", handler);
    return () => {
      coordinator.off("xScaleChanged", handler);
    };
  }, [coordinator, updateBars]);

  useEffect(() => {
    latestCurrentTimeSinceStart.current = undefined;

    // Only subscribe to currentTime for timeseries plots
    if (!xAxisIsPlaybackTime) {
      return;
    }
    const unsubscribe = messagePipelineSubscribe(({ playerState: { activeData } }) => {
      if (!activeData) {
        latestCurrentTimeSinceStart.current = undefined;
        return;
      }
      // Same arithmetic as PlotCoordinator, so the bar is not past an x-axis ending at this time
      latestCurrentTimeSinceStart.current = toSec(
        subtract(activeData.currentTime, activeData.startTime),
      );
      updateBars();
    });
    return unsubscribe;
  }, [xAxisIsPlaybackTime, messagePipelineSubscribe, updateBars]);

  if (!coordinator) {
    return <></>;
  }

  return (
    <>
      <div
        data-testid="vertical-bar"
        ref={currentTimeBarRef}
        className={cx(classes.verticalBar, classes.playbackBar)}
      />
      <div
        data-testid="hover-bar"
        ref={hoverBarRef}
        className={cx(classes.verticalBar)}
        style={{
          backgroundColor: xAxisIsPlaybackTime ? theme.palette.time.hover : theme.palette.info.main,
        }}
      />
    </>
  );
});
