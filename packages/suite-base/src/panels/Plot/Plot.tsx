// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { MessagePath } from "@digitalis/message-path";
import { Immutable } from "@digitalis/suite";
import * as PanelAPI from "@digitalis/suite-base/PanelAPI";
import { CompareSideInfo } from "@digitalis/suite-base/components/Compare/CompareContext";
import {
  useConfiguredFocus,
  sidePath,
  useComparedPaths,
} from "@digitalis/suite-base/components/Compare/comparedPaths";
import KeyListener from "@digitalis/suite-base/components/KeyListener";
import { messagePathStructures } from "@digitalis/suite-base/components/MessagePathSyntax/messagePathsForDatatype";
import { resolveEnumNamesInPath } from "@digitalis/suite-base/components/MessagePathSyntax/resolveEnumNames";
import {
  useMessagePipelineGetter,
  useMessagePipelineSubscribe,
} from "@digitalis/suite-base/components/MessagePipeline";
import { PanelIconButton } from "@digitalis/suite-base/components/PanelButton";
import { usePanelContext } from "@digitalis/suite-base/components/PanelContext";
import { PanelContextMenu } from "@digitalis/suite-base/components/PanelContextMenu";
import { useSubscribeMessageRange } from "@digitalis/suite-base/components/PanelExtensionAdapter";
import PanelToolbar from "@digitalis/suite-base/components/PanelToolbar";
import { PANEL_TITLE_TOOLBAR_SPACE } from "@digitalis/suite-base/components/PanelToolbar/constants";
import Stack from "@digitalis/suite-base/components/Stack";
import TimeBasedChartTooltipContent from "@digitalis/suite-base/components/TimeBasedChart/TimeBasedChartTooltipContent";
import { usePathVariables } from "@digitalis/suite-base/hooks/usePathVariables";
import usePreventWheelDefault from "@digitalis/suite-base/hooks/usePreventWheelDefault";
import { DeltaMarkerBars } from "@digitalis/suite-base/panels/Plot/DeltaMarkerBars";
import { VerticalBars } from "@digitalis/suite-base/panels/Plot/VerticalBars";
import { PLOT_BUTTONS } from "@digitalis/suite-base/panels/Plot/buttons";
import useDeltaMeasureMode from "@digitalis/suite-base/panels/Plot/hooks/useDeltaMeasureMode";
import usePanning from "@digitalis/suite-base/panels/Plot/hooks/usePanning";
import usePlotInteractionHandlers from "@digitalis/suite-base/panels/Plot/hooks/usePlotInteractionHandlers";
import { PLOT_SHORTCUTS } from "@digitalis/suite-base/panels/Plot/shortcuts";
import {
  PixelRect,
  PlotProps,
  TooltipStateSetter,
  ZoomMode,
} from "@digitalis/suite-base/panels/Plot/types";
import {
  PlotPath,
  getPlotMode,
  isReferenceLinePlotPathType,
  plotPathDisplayName,
} from "@digitalis/suite-base/panels/Plot/utils/config";
import { createMeasureModeEscapeHandler } from "@digitalis/suite-base/panels/shared/measureModeEscapeHandler";
import { addPathsDrop } from "@digitalis/suite-base/panels/shared/pathDrop";
import useAppendOnlyKey from "@digitalis/suite-base/panels/shared/useAppendOnlyKey";
import { Tooltip } from "@digitalis/suite-base/ui";
import { enumValuesByDatatypeAndField } from "@digitalis/suite-base/util/enums";
import { shortcutKeyHandlers } from "@digitalis/suite-base/util/keyboardShortcuts";
import { getLineColor } from "@digitalis/suite-base/util/plotColors";
import { randomUUID } from "@digitalis/suite-base/util/randomUUID";
import { iconSize, useTheme } from "@digitalis/theme";
import { WarningIcon } from "@digitalis/theme/src/icons";

import { BoxZoomOverlay } from "./BoxZoomOverlay";
import { PlayheadDots } from "./PlayheadDots";
import classes from "./Plot.module.css";
import { PlotCoordinator } from "./PlotCoordinator";
import { PlotLegend, sameValues } from "./PlotLegend";
import { RangeStatsTable } from "./RangeStats";
import { SeriesAdjustOverlay } from "./SeriesAdjustOverlay";
import useGlobalSync from "./hooks/useGlobalSync";
import usePlotDataHandling from "./hooks/usePlotDataHandling";
import usePlotPanelSettings from "./hooks/usePlotPanelSettings";
import useRenderer from "./hooks/useRenderer";
import useSubscriptions from "./hooks/useSubscriptions";
import { plottableFields } from "./utils/plottableFields";
import { SeriesTransform, seriesTransform, transformToSettings } from "./utils/seriesTransform";

/** The user's axis label, or the fallback when there is none */
const labelOr = (label: string | undefined, fallback: string): string =>
  label != undefined && label !== "" ? label : fallback;

/** Dash pattern telling compared recordings apart, whatever the series' line style: A solid, B dashed, … */
const SIDE_DASHES: (readonly number[])[] = [[], [6, 4], [2, 3], [8, 3, 2, 3]];

const isTopicPlotPath = (path: PlotPath) => !isReferenceLinePlotPathType(path);
const noApproximateSeries: readonly number[] = [];

const Plot = (props: PlotProps): React.JSX.Element => {
  // While every compared recording is shown, each series is drawn once per recording
  const comparedStyle = useMemo(() => {
    const single = props.config.paths.filter(isTopicPlotPath).length === 1;
    return (path: PlotPath, side: CompareSideInfo, index: number): Partial<PlotPath> => ({
      color: single ? side.color : getLineColor(path.color, index),
      lineDash: SIDE_DASHES[side.index % SIDE_DASHES.length],
      // The custom time field and own x value are read from the same side's messages
      ...(path.timestampPath != undefined && {
        timestampPath: sidePath(path.timestampPath, side.prefix),
      }),
      ...(path.xValuePath != undefined && {
        xValuePath: sidePath(path.xValuePath, side.prefix),
      }),
    });
  }, [props.config.paths]);
  const { saveConfig, config } = useComparedPaths(
    "Plot",
    props.config,
    props.saveConfig,
    comparedStyle,
    isTopicPlotPath,
  );
  const {
    paths: series,
    showLegend,
    xAxisVal: xAxisMode,
    legendDisplay,
    sidebarDimension,
  } = config;

  const theme = useTheme();
  const { t } = useTranslation("plot");

  const { setMessagePathDropConfig } = usePanelContext();
  const draggingRef = useRef(false);

  // When true the user can reset the plot back to the original view
  const [canReset, setCanReset] = useState(false);

  const [activeTooltip, setActiveTooltip] = useState<TooltipStateSetter>();
  const [boxZoomActive, setBoxZoomActive] = useState(false);

  const [subscriberId] = useState(() => randomUUID());
  const [canvasDiv, setCanvasDiv] = useState<HTMLDivElement | null>(null);
  usePreventWheelDefault(canvasDiv);
  const [coordinator, setCoordinator] = useState<PlotCoordinator | undefined>(undefined);
  const [approximateSeries, setApproximateSeries] = useState(noApproximateSeries);
  const shouldSync = config.isSynced;
  const plotMode = getPlotMode(config);
  const publishTimeRange = PanelAPI.usePublishPanelTimeRange();
  const xAxisIsPlaybackTime = xAxisMode === "timestamp" && plotMode === "time";
  useEffect(() => {
    if (!coordinator || !xAxisIsPlaybackTime) {
      return;
    }

    coordinator.on("xScaleChanged", publishTimeRange);
    publishTimeRange(coordinator.getXScale());
    return () => {
      coordinator.off("xScaleChanged", publishTimeRange);
      publishTimeRange(undefined);
    };
  }, [coordinator, publishTimeRange, xAxisIsPlaybackTime]);
  // A spectrum or histogram names its axes unless the user did
  const coordinatorConfig = useMemo(
    () =>
      plotMode === "time"
        ? config
        : {
            ...config,
            xAxisLabel: labelOr(config.xAxisLabel, t(plotMode === "fft" ? "frequencyHz" : "value")),
            yAxisLabel: labelOr(config.yAxisLabel, t(plotMode === "fft" ? "amplitude" : "count")),
          },
    [config, plotMode, t],
  );
  const renderer = useRenderer(canvasDiv, theme);
  const globalVariables = usePathVariables([
    ...config.paths.flatMap(({ value, xValuePath = "", timestampPath = "" }) => [
      value,
      xValuePath,
      timestampPath,
    ]),
    config.xAxisPath?.value ?? "",
  ]);
  const { topics, datatypes } = PanelAPI.useDataSourceInfo();
  const resolveEnumNames = useMemo(() => {
    const structures = messagePathStructures(datatypes);
    const enumValues = enumValuesByDatatypeAndField(datatypes);
    const schemaNames = new Map(topics.map((topic) => [topic.name, topic.schemaName]));
    return (path: MessagePath) =>
      resolveEnumNamesInPath(path, structures, enumValues, schemaNames.get(path.topicName));
  }, [datatypes, topics]);
  const getMessagePipelineState = useMessagePipelineGetter();
  const subscribeMessagePipeline = useMessagePipelineSubscribe();
  const subscribeMessageRange = useSubscribeMessageRange();

  const {
    onMouseMove,
    onMouseOut,
    onResetView,
    onFitToData,
    onWheel,
    onClick,
    onClickPath,
    focusedPath,
    keyDownHandlers,
    keyUpHandlers,
    getPanelContextMenuItems,
    isHovered,
  } = usePlotInteractionHandlers({
    canvasDiv,
    config,
    coordinator,
    draggingRef,
    setActiveTooltip,
    renderer,
    shouldSync,
    subscriberId,
  });

  // Settings edit the configured series, not one per compared recording
  usePlotPanelSettings(
    props.config,
    props.saveConfig,
    useConfiguredFocus(focusedPath, config.paths),
  );
  useSubscriptions(config, subscriberId);
  useGlobalSync(coordinator, setCanReset, { shouldSync }, subscriberId);
  usePanning(canvasDiv, coordinator, draggingRef);
  const { colorsByDatasetIndex, labelsByDatasetIndex, datasetsBuilder } = usePlotDataHandling(
    config,
    globalVariables,
  );

  const seriesValues = useMemo(
    () =>
      config.paths.map(
        ({ value, enabled, timestampMethod, timestampPath }) =>
          `${value}|${enabled}|${timestampMethod}|${timestampPath ?? ""}`,
      ),
    [config.paths],
  );
  const stableSeriesKey = useAppendOnlyKey(seriesValues);
  const deltaMeasureModeResetKey = `${xAxisMode}|${plotMode}|${config.xAxisPath?.value ?? ""}|${stableSeriesKey}`;
  const deltaMeasureMode = useDeltaMeasureMode({
    coordinator,
    renderer,
    draggingRef,
    resetKey: deltaMeasureModeResetKey,
  });
  const handleCanvasClick = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      if (deltaMeasureMode.active) {
        deltaMeasureMode.handleCanvasClick(event);
        return;
      }
      onClick(event);
    },
    [deltaMeasureMode, onClick],
  );
  const isHoveringSelectablePoint = deltaMeasureMode.active && activeTooltip != undefined;

  const toggleLegend = useCallback(() => {
    saveConfig({ showLegend: !showLegend });
  }, [saveConfig, showLegend]);

  const toggleBoxZoom = useCallback(() => {
    setBoxZoomActive((active) => !active);
  }, []);
  const handleBoxZoom = useCallback(
    (rect: PixelRect, mode: ZoomMode) => {
      void coordinator?.zoomToPixelRect(rect, mode);
    },
    [coordinator],
  );

  // The series scaled by hand. It ends when another series takes its place.
  const [adjusting, setAdjusting] = useState<{ index: number; value: string } | undefined>();
  const canAdjust = plotMode === "time";
  const adjustedPath = adjusting && canAdjust ? config.paths[adjusting.index] : undefined;
  const isAdjusting = adjustedPath?.enabled === true && adjustedPath.value === adjusting?.value;
  const toggleAdjusting = useCallback(
    (index: number) => {
      setBoxZoomActive(false);
      setAdjusting((previous) => {
        const value = series[index]?.value;
        return value == undefined || (previous?.index === index && previous.value === value)
          ? undefined
          : { index, value };
      });
    },
    [series],
  );
  const stopAdjusting = useCallback(() => {
    setAdjusting(undefined);
  }, []);
  const saveTransform = (transform: SeriesTransform) => {
    saveConfig((previous) => ({
      ...previous,
      paths: previous.paths.map((path, index) =>
        index === adjusting?.index ? { ...path, ...transformToSettings(transform) } : path,
      ),
    }));
  };
  const transforms = useMemo(
    () => (canAdjust ? config.paths.map(seriesTransform) : undefined),
    [canAdjust, config.paths],
  );

  const mergedKeyDownHandlers = useMemo(() => {
    const measureEscape = createMeasureModeEscapeHandler(deltaMeasureMode);
    return shortcutKeyHandlers(PLOT_SHORTCUTS, {
      ...keyDownHandlers,
      // Toggle the zoom tool of the hovered plot
      "plot.boxZoom": () => {
        if (!isHovered()) {
          return false;
        }
        toggleBoxZoom();
        return true;
      },
      "plot.cancel": () => {
        if (isAdjusting) {
          stopAdjusting();
          return true;
        }
        if (boxZoomActive) {
          setBoxZoomActive(false);
          return true;
        }
        return measureEscape();
      },
    });
  }, [
    boxZoomActive,
    deltaMeasureMode,
    isAdjusting,
    isHovered,
    keyDownHandlers,
    stopAdjusting,
    toggleBoxZoom,
  ]);

  useEffect(() => {
    const structures = messagePathStructures(datatypes);
    setMessagePathDropConfig(
      addPathsDrop(
        (added) => {
          saveConfig((prevConfig) => ({ ...prevConfig, paths: [...prevConfig.paths, ...added] }));
        },
        // A dropped topic or message adds its numeric fields, e.g. x, y and z
        (item) => plottableFields(item.path, structures, topics),
      ),
    );
  }, [datatypes, saveConfig, setMessagePathDropConfig, topics]);

  useEffect(() => {
    coordinator?.handleConfig(
      coordinatorConfig,
      theme.palette.mode,
      globalVariables,
      resolveEnumNames,
    );

    // When config changes (e.g., series reordering) and the player is paused,
    // we need to re-process the current player state to update the rendered data
    if (coordinator) {
      const { playerState, getLastMessages } = getMessagePipelineState();
      coordinator.handlePlayerState(playerState, getLastMessages(subscriberId));
    }
  }, [
    coordinator,
    coordinatorConfig,
    globalVariables,
    resolveEnumNames,
    theme.palette.mode,
    getMessagePipelineState,
    subscriberId,
  ]);

  // This effect must come after the one above it so the coordinator gets the latest config before
  // the latest player state and can properly initialize if the player state already contains the
  // data for display.
  useEffect(() => {
    if (!coordinator) {
      return;
    }

    const unsub = subscribeMessagePipeline((state) => {
      coordinator.handlePlayerState(state.playerState);
    });

    // Subscribing only gets us _new_ updates, so we feed the latest state into the chart
    coordinator.handlePlayerState(getMessagePipelineState().playerState);
    return unsub;
  }, [coordinator, getMessagePipelineState, subscribeMessagePipeline]);

  useEffect(() => {
    if (coordinator) {
      coordinator.setShouldSync({ shouldSync });
    }
  }, [coordinator, shouldSync]);

  useEffect(() => {
    if (!renderer || !canvasDiv) {
      return;
    }

    const contentRect = canvasDiv.getBoundingClientRect();

    const plotCoordinator = new PlotCoordinator(renderer, datasetsBuilder, subscribeMessageRange);
    setCoordinator(plotCoordinator);
    setApproximateSeries(noApproximateSeries);
    plotCoordinator.on("approximateSeriesChanged", (indices) => {
      setApproximateSeries((previous) => (sameValues(previous, indices) ? previous : indices));
    });

    plotCoordinator.setSize({
      width: contentRect.width,
      height: contentRect.height,
    });

    const isCanvasTarget = (entry: Immutable<ResizeObserverEntry>) => entry.target === canvasDiv;
    const Observer = canvasDiv.ownerDocument.defaultView?.ResizeObserver ?? ResizeObserver;
    const resizeObserver = new Observer((entries) => {
      const entry = entries.findLast(isCanvasTarget);
      if (entry != undefined) {
        plotCoordinator.setSize({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        });
      }
    });
    resizeObserver.observe(canvasDiv);

    return () => {
      resizeObserver.disconnect();
      plotCoordinator.destroy();
    };
  }, [canvasDiv, datasetsBuilder, renderer, subscribeMessageRange]);

  const numSeries = config.paths.length;
  const tooltipContent = useMemo(() => {
    return activeTooltip ? (
      <TimeBasedChartTooltipContent
        content={activeTooltip.data}
        header={activeTooltip.header}
        multiDataset={numSeries > 1}
        colorsByConfigIndex={colorsByDatasetIndex}
        labelsByConfigIndex={labelsByDatasetIndex}
      />
    ) : undefined;
  }, [activeTooltip, colorsByDatasetIndex, labelsByDatasetIndex, numSeries]);

  const hoveredValuesBySeriesIndex = useMemo(() => {
    if (!config.showPlotValuesInLegend || !activeTooltip?.data) {
      return;
    }

    const values = new Array(config.paths.length).fill(undefined);
    for (const item of activeTooltip.data) {
      values[item.configIndex] ??= item.value;
    }

    return values;
  }, [activeTooltip, config.paths.length, config.showPlotValuesInLegend]);

  const approximateWarning =
    approximateSeries.length > 0
      ? t("approximateLiveSeries", {
          series: approximateSeries.map((index) => labelsByDatasetIndex[index]).join(", "),
        })
      : undefined;

  return (
    <Stack
      flex="auto"
      alignItems="center"
      justifyContent="center"
      overflow="hidden"
      position="relative"
    >
      <PanelToolbar
        additionalIcons={
          <>
            {approximateWarning && (
              <Tooltip title={approximateWarning}>
                <Stack alignItems="center" justifyContent="center" padding={0.5}>
                  <WarningIcon
                    style={{ fontSize: iconSize.base }}
                    aria-hidden={false}
                    aria-label={approximateWarning}
                    role="img"
                    htmlColor={theme.palette.warning.main}
                  />
                </Stack>
              </Tooltip>
            )}
            <PanelIconButton
              button={PLOT_BUTTONS.resetView}
              disabled={!canReset}
              onClick={onResetView}
              data-testid="plot-reset-view-button"
            />
            {xAxisIsPlaybackTime && (
              <PanelIconButton
                button={PLOT_BUTTONS.zoomToData}
                onClick={onFitToData}
                data-testid="plot-fit-to-data-button"
              />
            )}
            <PanelIconButton
              button={PLOT_BUTTONS.boxZoom}
              aria-pressed={boxZoomActive}
              color={boxZoomActive ? "primary" : "default"}
              onClick={toggleBoxZoom}
              data-testid="plot-box-zoom-toggle"
            />
            <PanelIconButton
              button={PLOT_BUTTONS.measure}
              aria-pressed={deltaMeasureMode.active}
              color={deltaMeasureMode.active ? "primary" : "default"}
              onClick={deltaMeasureMode.toggleActive}
              data-testid="plot-measure-mode-toggle"
            />
            {legendDisplay !== "none" && (
              <PanelIconButton
                button={PLOT_BUTTONS.legend}
                aria-pressed={showLegend}
                onClick={toggleLegend}
                data-testid="plot-legend-toggle"
              />
            )}
          </>
        }
      />
      <Stack
        direction={legendDisplay === "top" ? "column" : "row"}
        flex="auto"
        fullWidth
        style={{ height: `calc(100% - ${PANEL_TITLE_TOOLBAR_SPACE})` }}
        position="relative"
      >
        {/* Pass stable values here for properties when not showing values so that the legend memoization remains stable. */}
        {legendDisplay !== "none" && showLegend && (
          <PlotLegend
            coordinator={coordinator}
            legendDisplay={legendDisplay}
            onClickPath={onClickPath}
            paths={series}
            saveConfig={saveConfig}
            sidebarDimension={sidebarDimension}
            showValues={config.showPlotValuesInLegend}
            hoveredValuesBySeriesIndex={hoveredValuesBySeriesIndex}
            supportsStreamModifiers={xAxisMode === "timestamp"}
            adjustingIndex={isAdjusting ? adjusting.index : undefined}
            onAdjustSeries={canAdjust ? toggleAdjusting : undefined}
          />
        )}
        <Tooltip
          arrow={false}
          classes={{ tooltip: classes.tooltip }}
          open={tooltipContent != undefined}
          placement="right"
          title={tooltipContent ?? <></>}
          disableInteractive
          followCursor
          instant
        >
          <div className={classes.verticalBarWrapper} data-testid="vertical-bar-wrapper">
            <div
              className={cx(
                classes.canvasDiv,
                isHoveringSelectablePoint && classes.canvasDivPointer,
              )}
              ref={setCanvasDiv}
              onWheel={onWheel}
              onMouseMove={onMouseMove}
              onMouseOut={onMouseOut}
              onClick={handleCanvasClick}
              onDoubleClick={onResetView}
            />
            <VerticalBars
              coordinator={coordinator}
              hoverComponentId={subscriberId}
              xAxisIsPlaybackTime={xAxisIsPlaybackTime}
            />
            <PlayheadDots coordinator={coordinator} />
            <DeltaMarkerBars
              coordinator={coordinator}
              active={deltaMeasureMode.active}
              markerA={deltaMeasureMode.markerA}
              markerB={deltaMeasureMode.markerB}
              colorsByDatasetIndex={colorsByDatasetIndex}
              transformsByConfigIndex={transforms}
              deltaRowLabel={t("delta")}
              xColumnLabel={
                plotMode === "fft"
                  ? t("frequencyHz")
                  : plotMode === "histogram"
                    ? t("value")
                    : xAxisMode === "timestamp"
                      ? t("timestamp")
                      : t("xAxis")
              }
              yColumnLabel={t("yAxis")}
              markerALabel={t("markerA")}
              markerBLabel={t("markerB")}
              onRemoveMarkerA={deltaMeasureMode.removeMarkerA}
              onRemoveMarkerB={deltaMeasureMode.removeMarkerB}
            >
              {/* A spectrum's or histogram's x is not time */}
              {coordinator && plotMode === "time" && (
                <RangeStatsTable
                  coordinator={coordinator}
                  markerA={deltaMeasureMode.markerA}
                  markerB={deltaMeasureMode.markerB}
                  labelsByConfigIndex={labelsByDatasetIndex}
                  colorsByConfigIndex={colorsByDatasetIndex}
                />
              )}
            </DeltaMarkerBars>
            {coordinator && adjusting && isAdjusting && (
              <SeriesAdjustOverlay
                key={adjusting.index}
                coordinator={coordinator}
                configIndex={adjusting.index}
                name={plotPathDisplayName(adjustedPath, adjusting.index)}
                color={getLineColor(adjustedPath.color, adjusting.index)}
                transform={transforms?.[adjusting.index]}
                onChange={saveTransform}
                onDone={stopAdjusting}
              />
            )}
            {boxZoomActive && (
              <BoxZoomOverlay
                onZoom={handleBoxZoom}
                onWheel={onWheel}
                onDoubleClick={onResetView}
              />
            )}
          </div>
        </Tooltip>
        <PanelContextMenu getItems={getPanelContextMenuItems} />
      </Stack>
      <KeyListener global keyDownHandlers={mergedKeyDownHandlers} keyUpHandlers={keyUpHandlers} />
    </Stack>
  );
};

export default Plot;
