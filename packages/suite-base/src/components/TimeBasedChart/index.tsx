// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { Button, Fade, Tooltip, buttonClasses } from "@mui/material";
import { AnnotationOptions } from "chartjs-plugin-annotation";
import * as _ from "lodash-es";
import React, {
  MouseEvent,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { makeStyles } from "tss-react/mui";

import { debouncePromise } from "@digitalis/den/async";
import { useLatest, useMountedState } from "@digitalis/hooks";
import { usePublishPanelTimeRange } from "@digitalis/suite-base/PanelAPI";
import { useMessagePipeline } from "@digitalis/suite-base/components/MessagePipeline";
import Stack from "@digitalis/suite-base/components/Stack";
import {
  TimelineInteractionStateStore,
  useClearHoverValue,
  useSetHoverValue,
  useTimelineInteractionState,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import usePanning from "@digitalis/suite-base/panels/Plot/hooks/usePanning";
import useRenderer from "@digitalis/suite-base/panels/Plot/hooks/useRenderer";
import type { ChartScales } from "@digitalis/suite-base/panels/Plot/types";
import type { Bounds1D } from "@digitalis/suite-base/types/Bounds";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";
import { toError } from "@digitalis/suite-base/util/toError";

import { ChartUpdater } from "./ChartUpdater";
import HoverBar from "./HoverBar";
import TimeBasedChartTooltipContent, {
  TimeBasedChartTooltipData,
} from "./TimeBasedChartTooltipContent";
import { VerticalBarWrapper } from "./VerticalBarWrapper";
import type { ChartDatasets } from "./types";
import useDownsample from "./useDownsampler";

const useStyles = makeStyles()((theme) => ({
  root: {
    position: "relative",
  },
  resetZoomButton: {
    pointerEvents: "none",
    position: "sticky",
    display: "flex",
    justifyContent: "flex-end",
    paddingInline: theme.spacing(1),
    right: 0,
    left: 0,
    bottom: 0,
    width: "100%",

    [`.${buttonClasses.root}`]: {
      pointerEvents: "auto",
    },
  },
  tooltip: {
    maxWidth: "none",
  },
  bar: {
    position: "absolute",
    top: 0,
    bottom: 0,
    width: 1,
    marginLeft: -1,
    display: "block",
  },
  playbackBar: {
    backgroundColor: "#aaa",
  },
  chart: {
    position: "relative",
    cursor: "crosshair",
  },
}));

const selectGlobalBounds = (store: TimelineInteractionStateStore) => store.globalBounds;
const selectSetGlobalBounds = (store: TimelineInteractionStateStore) => store.setGlobalBounds;

export type Props = {
  width: number;
  height: number;
  datasets: ChartDatasets;
  /** Fits the data when unset */
  dataBounds?: Bounds1D;
  minY?: number;
  maxY?: number;
  xAxisLabel?: string;
  annotations?: AnnotationOptions[];
  resetButtonPaddingBottom?: number;
  isSynced?: boolean;
  /** `x` is the clicked time in seconds since the start */
  onClick?: (x: number) => void;
  currentTime?: number;
};

/** Playback time in seconds since the start, for the playback bar alone. */
const PlaybackTimeContext = createContext<number | undefined>(undefined);

function PlaybackBar(props: { scales: ChartScales | undefined; className: string }) {
  const currentTime = useContext(PlaybackTimeContext);
  return (
    <VerticalBarWrapper scales={props.scales} xValue={currentTime}>
      <div className={props.className} />
    </VerticalBarWrapper>
  );
}

// A chart of states over the playback time since the start of the bag, kept in sync with other
// instances of this component and plots (including the hover cursor). Drawn by the plots' renderer.
export default function TimeBasedChart(props: Props): React.JSX.Element {
  const {
    annotations,
    currentTime,
    dataBounds,
    datasets: sourceDatasets,
    height,
    isSynced = false,
    maxY,
    minY,
    onClick,
    resetButtonPaddingBottom = 4,
    width,
    xAxisLabel = "",
  } = props;

  const view = React.useMemo(() => ({ width, height }), [width, height]);

  const { provided: datasets, setScales: setDownsamplerScales } = useDownsample(
    React.useMemo(
      () => sourceDatasets.filter((dataset) => dataset.label != undefined),
      [sourceDatasets],
    ),
    view,
  );

  const { classes, cx, theme } = useStyles();
  const componentId = useMemo(() => randomUUID(), []);
  const isMounted = useMountedState();
  const [canvasContainer, setCanvasContainer] = useState<HTMLDivElement | null>(null);

  const [hasUserPannedOrZoomed, setHasUserPannedOrZoomed] = useState<boolean>(false);

  const pauseFrame = useMessagePipeline(
    useCallback((messagePipeline) => messagePipeline.pauseFrame, []),
  );

  const globalBounds = useTimelineInteractionState(selectGlobalBounds);
  const setGlobalBounds = useTimelineInteractionState(selectSetGlobalBounds);

  // Ignore global bounds if we're not synced.
  const syncedGlobalBounds = useMemo(
    () => (isSynced ? globalBounds : undefined),
    [globalBounds, isSynced],
  );

  const [scales, setScales] = useState<ChartScales>();
  // some callbacks don't need to re-create when the current scales change, so we keep a ref
  const currentScalesRef = useRef<ChartScales | undefined>(undefined);

  // We use a custom tooltip so we can style it more nicely, and so that it can break
  // out of the bounds of the canvas, in case the panel is small.
  const [activeTooltip, setActiveTooltip] = useState<TimeBasedChartTooltipData[]>();

  const setHoverValue = useSetHoverValue();
  const clearHoverValue = useClearHoverValue();
  const clearGlobalHoverTime = useCallback(() => {
    clearHoverValue(componentId);
  }, [clearHoverValue, componentId]);

  const renderer = useRenderer(canvasContainer, theme, "states");

  // Looking up the states is async: the mouse may have left meanwhile
  const isMousePresent = useRef(false);
  const updateTooltip = useMemo(
    () =>
      debouncePromise(async (pixel: { x: number; y: number }) => {
        const elements = (await renderer?.getElementsAtPixel(pixel)) ?? [];
        if (!isMounted() || !isMousePresent.current) {
          return;
        }
        const items = elements.flatMap(({ data: { value, constantName, states }, configIndex }) =>
          value == undefined && states == undefined
            ? []
            : [{ configIndex, value: (value ?? states?.join(", ")) as string, constantName }],
        );
        setActiveTooltip(items.length > 0 ? items : undefined);
      }),
    [isMounted, renderer],
  );

  const onMouseOut = useCallback(() => {
    isMousePresent.current = false;
    setActiveTooltip(undefined);
    clearGlobalHoverTime();
  }, [clearGlobalHoverTime]);

  // The time at a mouse position. Reads a ref, so it needn't change with the scales.
  const getTimeAt = useCallback((event: MouseEvent<HTMLElement>): number | undefined => {
    const xScale = currentScalesRef.current?.x;
    if (!xScale) {
      return undefined;
    }
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const time =
      xScale.min + ((x - xScale.left) / (xScale.right - xScale.left)) * (xScale.max - xScale.min);
    return Number.isFinite(time) ? time : undefined;
  }, []);

  const onMouseMove = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      const time = getTimeAt(event);
      const xScale = currentScalesRef.current?.x;
      if (time == undefined || !xScale || time < xScale.min || time > xScale.max) {
        onMouseOut();
        return;
      }
      isMousePresent.current = true;
      setHoverValue({ componentId, value: time, type: "PLAYBACK_SECONDS" });
      const rect = event.currentTarget.getBoundingClientRect();
      updateTooltip({ x: event.clientX - rect.left, y: event.clientY - rect.top });
    },
    [componentId, getTimeAt, onMouseOut, setHoverValue, updateTooltip],
  );

  const { min: minX, max: maxX } = dataBounds ?? {};
  // Unset keeps what the chart shows
  const xBounds = useMemo((): Partial<Bounds1D> | undefined => {
    // when unlocking sync keep the last manually panned/zoomed chart state
    if (!syncedGlobalBounds && hasUserPannedOrZoomed) {
      return undefined;
    }

    // If we're the source of global bounds then use our current values
    // to avoid scale feedback jitter.
    if (syncedGlobalBounds?.sourceId === componentId && syncedGlobalBounds.userInteraction) {
      return undefined;
    }

    // If the global bounds are from user interaction, we use that unconditionally.
    if (syncedGlobalBounds?.userInteraction === true) {
      return { min: syncedGlobalBounds.min, max: syncedGlobalBounds.max };
    }

    // An empty range has no axis: fit the data instead
    return minX === maxX ? { min: undefined, max: undefined } : { min: minX, max: maxX };
  }, [componentId, minX, maxX, syncedGlobalBounds, hasUserPannedOrZoomed]);

  const publishTimeRange = usePublishPanelTimeRange();
  useEffect(() => {
    publishTimeRange(currentScalesRef.current?.x);
  }, [publishTimeRange]);

  const onScalesUpdate = useCallback(
    (newScales: ChartScales, { userInteraction }: { userInteraction: boolean }) => {
      if (!isMounted()) {
        return;
      }

      // If this is an update from the chart adjusting its own bounds and not a
      // user interaction and the X scale is defined but hasn't changed we can
      // skip updating global bounds and downsampling. This avoids a feedback
      // loop on boundary conditions when the chart is adjusting its own Y axis
      // to fit the dataset.
      if (
        newScales.x != undefined &&
        _.isEqual(newScales.x, currentScalesRef.current?.x) &&
        !userInteraction
      ) {
        return;
      }

      if (userInteraction) {
        setHasUserPannedOrZoomed(true);
      }

      currentScalesRef.current = newScales;
      setScales(newScales);
      publishTimeRange(newScales.x);

      // Scales updated which indicates we might need to adjust the downsampling
      setDownsamplerScales(newScales);

      // chart indicated we got a scales update, we may need to update global bounds
      if (!isSynced || !newScales.x) {
        return;
      }

      // the change is a result of user interaction on our chart
      // we set the sync scale value so other synced charts follow our zoom/pan behavior
      if (userInteraction) {
        setGlobalBounds({
          min: newScales.x.min,
          max: newScales.x.max,
          sourceId: componentId,
          userInteraction: true,
        });
        return;
      }

      // the scales changed due to new data or another non-user initiated event
      // the sync value is conditionally set depending on the state of the existing sync value
      setGlobalBounds((old) => {
        // no scale from our plot, always use old value
        const scalesX = newScales.x;
        if (!scalesX) {
          return old;
        }

        // no old value for sync, initialize with our value
        if (!old) {
          return {
            min: scalesX.min,
            max: scalesX.max,
            sourceId: componentId,
            userInteraction: false,
          };
        }

        // give preference to an old value set via user interaction
        // note that updates due to _our_ user interaction are set earlier
        if (old.userInteraction) {
          return old;
        }

        // calculate min/max based on old value and our new scale
        const newMin = Math.min(scalesX.min, old.min);
        const newMax = Math.max(scalesX.max, old.max);

        // avoid making a new sync object if the existing one matches our range
        // avoids infinite set states
        if (old.max === newMax && old.min === newMin) {
          return old;
        }

        // existing value does not match our new range, update the global sync value
        return {
          min: newMin,
          max: newMax,
          sourceId: componentId,
          userInteraction: false,
        };
      });
    },
    [componentId, isMounted, isSynced, publishTimeRange, setDownsamplerScales, setGlobalBounds],
  );

  const datasetsLength = datasets?.length ?? 0;

  const [updateError, setUpdateError] = useState<unknown>();
  const callbacks = useLatest({ onScalesUpdate, pauseFrame });
  const [chart, setChart] = useState<ChartUpdater>();
  useLayoutEffect(() => {
    if (!renderer) {
      return;
    }
    const newChart = new ChartUpdater(renderer, {
      // While the chart draws, the message pipeline waits: panels stay in step, and data doesn't
      // come faster than it is drawn
      onStart: () => {
        const resume = callbacks.current.pauseFrame("TimeBasedChart");
        // Let the canvas reach the screen first
        return () => requestAnimationFrame(resume);
      },
      onScales: (newScales, opt) => {
        callbacks.current.onScalesUpdate(newScales, opt);
      },
      onError: setUpdateError,
    });
    // A new renderer (after a theme change) starts empty: keep the zoom of the one before
    newChart.update({ xBounds: currentScalesRef.current?.x });
    setChart(newChart);
    return () => {
      newChart.destroy();
      setChart(undefined);
    };
  }, [callbacks, renderer]);
  useLayoutEffect(() => {
    // A hidden panel has no size, and its renderer is gone
    if (width > 0 && height > 0) {
      chart?.update({ size: { width: Math.floor(width), height: Math.floor(height) } });
    }
  }, [chart, width, height]);
  useLayoutEffect(() => {
    if (xBounds) {
      chart?.update({ xBounds });
    }
  }, [chart, xBounds]);
  useLayoutEffect(() => {
    chart?.update({ yBounds: { min: minY, max: maxY } });
  }, [chart, minY, maxY]);
  useLayoutEffect(() => {
    chart?.update({ xAxisLabel, annotations });
  }, [chart, xAxisLabel, annotations]);
  useLayoutEffect(() => {
    if (datasets) {
      chart?.updateDatasets(datasets);
    }
  }, [chart, datasets]);

  const onResetZoom = useCallback(() => {
    chart?.dropGestures();
    setHasUserPannedOrZoomed(false);
    setGlobalBounds(undefined);
  }, [chart, setGlobalBounds]);

  const draggingRef = useRef(false);
  usePanning(canvasContainer, chart, draggingRef);

  const onWheel = useCallback(
    (event: React.WheelEvent<HTMLElement>) => {
      const { left, top } = event.currentTarget.getBoundingClientRect();
      const { deltaY, clientX, clientY } = event;
      const boundingClientRect = { left, top };
      chart?.addInteractionEvent({ type: "wheel", deltaY, clientX, clientY, boundingClientRect });
    },
    [chart],
  );

  const onChartClick = useCallback(
    (event: MouseEvent<HTMLElement>) => {
      const time = getTimeAt(event);
      // The click at the end of a drag is part of it
      if (time != undefined && !draggingRef.current) {
        onClick?.(time);
      }
    },
    [getTimeAt, onClick],
  );

  const colorsByDatasetIndex: Record<string, undefined | string> = useMemo(() => {
    if (datasets == undefined) {
      return {};
    }

    return Object.fromEntries(
      datasets.map((dataset, index) => [index, JSON.stringify(dataset.borderColor)]),
    );
  }, [datasets]);

  const labelsByDatasetIndex: Record<string, undefined | string> = useMemo(() => {
    if (datasets == undefined) {
      return {};
    }
    return Object.fromEntries(datasets.map((dataset, index) => [index, dataset.label]));
  }, [datasets]);

  const tooltipContent = useMemo(() => {
    return activeTooltip ? (
      <TimeBasedChartTooltipContent
        content={activeTooltip}
        multiDataset={datasetsLength > 1}
        colorsByConfigIndex={colorsByDatasetIndex}
        labelsByConfigIndex={labelsByDatasetIndex}
      />
    ) : undefined;
  }, [activeTooltip, colorsByDatasetIndex, datasetsLength, labelsByDatasetIndex]);

  // reset is shown if we have sync lock and there has been user interaction, or if we don't
  // have sync lock and the user has manually interacted with the plot
  //
  // The reason we check for pan lock is to remove reset display from all sync'd plots once
  // the range has been reset.
  const showReset = useMemo(() => {
    return isSynced ? syncedGlobalBounds?.userInteraction === true : hasUserPannedOrZoomed;
  }, [syncedGlobalBounds?.userInteraction, hasUserPannedOrZoomed, isSynced]);

  const isTooltipShown = activeTooltip != undefined;
  const playbackBarClass = cx(classes.bar, classes.playbackBar);
  // A playback tick moves only the playback bar, which reads the time from context. Everything
  // else is the same element between ticks, so the tooltip, the hover bar and the chart don't
  // render again.
  const content = useMemo(
    () => (
      <Stack direction="row" fullWidth fullHeight>
        <Tooltip
          arrow={false}
          classes={{ tooltip: classes.tooltip }}
          open={isTooltipShown}
          placement="right"
          title={tooltipContent ?? <></>}
          disableInteractive
          followCursor
          slots={{ transition: Fade }}
          slotProps={{ transition: { timeout: 0 } }}
        >
          <Stack direction="row" style={{ width }}>
            {/* minHeight: the playback and hover bars span the whole chart when it's taller than the
              panel and scrolls (State Transitions with many rows) */}
            <div className={classes.root} style={{ minHeight: height }} onDoubleClick={onResetZoom}>
              <HoverBar componentId={componentId} isPlaybackSeconds scales={scales}>
                <div
                  className={classes.bar}
                  style={{ backgroundColor: theme.palette.warning.main }}
                />
              </HoverBar>
              <PlaybackBar scales={scales} className={playbackBarClass} />

              <div
                ref={setCanvasContainer}
                className={classes.chart}
                style={{ width, height }}
                onClick={onChartClick}
                onMouseMove={onMouseMove}
                onMouseOut={onMouseOut}
                onWheel={onWheel}
              />

              {showReset && (
                <div
                  className={classes.resetZoomButton}
                  style={{ paddingBottom: theme.spacing(resetButtonPaddingBottom) }}
                >
                  <Button
                    variant="contained"
                    color="inherit"
                    title="(shortcut: double-click)"
                    onClick={onResetZoom}
                  >
                    Reset view
                  </Button>
                </div>
              )}
            </div>
          </Stack>
        </Tooltip>
      </Stack>
    ),
    [
      classes.bar,
      classes.chart,
      classes.resetZoomButton,
      classes.root,
      classes.tooltip,
      componentId,
      height,
      isTooltipShown,
      onChartClick,
      onMouseMove,
      onMouseOut,
      onResetZoom,
      onWheel,
      playbackBarClass,
      resetButtonPaddingBottom,
      scales,
      showReset,
      theme,
      tooltipContent,
      width,
    ],
  );

  if (updateError != undefined) {
    throw toError(updateError);
  }

  // avoid rendering if width/height are 0 - usually on initial mount
  // so we don't trigger onFinishRender if we know we will immediately resize
  if (width === 0 || height === 0) {
    return <></>;
  }

  return <PlaybackTimeContext.Provider value={currentTime}>{content}</PlaybackTimeContext.Provider>;
}
