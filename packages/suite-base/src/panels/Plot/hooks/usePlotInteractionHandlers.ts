// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { add as addTimes, fromSec, isTime, subtract, toSec } from "@foxglove/rostime";
import { useCallback, useRef, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { debouncePromise } from "@digitalis/den/async";
import { useMountedState } from "@digitalis/hooks";
import { Immutable } from "@digitalis/suite";
import { useMessagePipelineGetter } from "@digitalis/suite-base/components/MessagePipeline";
import { PanelContextMenuItem } from "@digitalis/suite-base/components/PanelContextMenu";
import {
  PanelMenuItem,
  toContextMenuItems,
  usePanelMenuItems,
} from "@digitalis/suite-base/components/PanelToolbar/panelMenuItems";
import { TimeBasedChartTooltipData } from "@digitalis/suite-base/components/TimeBasedChart/TimeBasedChartTooltipContent";
import {
  TimelineInteractionStateStore,
  useClearHoverValue,
  useSetHoverValue,
  useTimelineInteractionState,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import { PLOT_BUTTONS } from "@digitalis/suite-base/panels/Plot/buttons";
import { PLOT_SHORTCUTS } from "@digitalis/suite-base/panels/Plot/shortcuts";
import {
  ElementAtPixelArgs,
  UseHoverHandlersHook as UsePlotInteractionHandlers,
  UsePlotInteractionHandlersProps,
  ZoomMode,
} from "@digitalis/suite-base/panels/Plot/types";
import {
  getPlotMode,
  PlotPath,
  PlotXAxisVal,
  plotPathDisplayName,
} from "@digitalis/suite-base/panels/Plot/utils/config";
import { downloadCSV, getCSVColName } from "@digitalis/suite-base/panels/Plot/utils/csv";
import {
  formatTransform,
  seriesTransform,
} from "@digitalis/suite-base/panels/Plot/utils/seriesTransform";
import { copyPng } from "@digitalis/suite-base/panels/shared/imageExport";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import { PlayerState } from "@digitalis/suite-base/players/types";
import clipboard from "@digitalis/suite-base/util/clipboard";
import { downloadFiles } from "@digitalis/suite-base/util/download";
import { PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";
import type { ContextPress } from "@digitalis/suite-base/util/listenForContextPress";
import { getLineColor } from "@digitalis/suite-base/util/plotColors";

const selectSetGlobalBounds = (store: TimelineInteractionStateStore) => store.setGlobalBounds;

const DEFAULT_FILE_TITLE = "plot_data";

/** How long before the newest data a hovered time is: "2.31 s ago", "3 min 12 s ago". */
export function formatTimeAgo(seconds: number): string {
  if (seconds < 60) {
    return `${seconds.toFixed(2)} s ago`;
  }
  if (seconds < 3600) {
    return `${Math.floor(seconds / 60)} min ${Math.floor(seconds % 60)} s ago`;
  }
  return `${Math.floor(seconds / 3600)} h ${Math.floor((seconds % 3600) / 60)} min ago`;
}

/**
 * Age of plot time `x` (seconds since start) on a live source; undefined for recordings. With
 * `relativeToNow` (the "Relative to now" x labels) it is the age before the current time, on any
 * source, so it matches the axis.
 */
export function liveTimeAgo(
  playerState: Immutable<PlayerState>,
  x: number,
  { relativeToNow = false }: { relativeToNow?: boolean } = {},
): string | undefined {
  const { startTime, endTime, currentTime } = playerState.activeData ?? {};
  if (!relativeToNow && playerState.capabilities.includes(PLAYER_CAPABILITIES.playbackControl)) {
    return undefined;
  }
  const now = relativeToNow ? currentTime : endTime;
  // x < 0 is before the data, or the coordinator's "no scale yet" -1
  if (!startTime || !now || x < 0) {
    return undefined;
  }
  const ago = toSec(subtract(now, startTime)) - x;
  // Past the newest data there is nothing to age
  return ago >= 0 ? formatTimeAgo(ago) : undefined;
}

/** x value and tooltip rows at one spot, for "Copy values at cursor" */
type CursorValues = { x?: number; items: TimeBasedChartTooltipData[] };

const usePlotInteractionHandlers = ({
  canvasDiv,
  config,
  coordinator,
  draggingRef,
  renderer,
  setActiveTooltip,
  shouldSync,
  subscriberId,
}: UsePlotInteractionHandlersProps): UsePlotInteractionHandlers => {
  const setHoverValue = useSetHoverValue();
  const clearHoverValue = useClearHoverValue();
  const isMounted = useMountedState();
  const mousePresentRef = useRef(false);
  const { xAxisVal: xAxisMode, [PANEL_TITLE_CONFIG_KEY]: customTitle } = config;
  /** x is playback time: not on a spectrum or histogram of a time plot */
  const isTimeAxis = xAxisMode === "timestamp" && getPlotMode(config) === "time";
  const isAnalysis = getPlotMode(config) !== "time";
  const setGlobalBounds = useTimelineInteractionState(selectSetGlobalBounds);
  const getMessagePipelineState = useMessagePipelineGetter();
  const [focusedPath, setFocusedPath] = useState<undefined | string[]>(undefined);
  const { t } = useTranslation("plot");
  const { t: tButtons } = useTranslation("panelButtons");
  const cursorValuesRef = useRef<CursorValues>({ items: [] });
  /** Where the mouse was last seen, in client coordinates */
  const cursorPositionRef = useRef<{ x: number; y: number } | undefined>(undefined);

  const getValuesAtPixel = useCallback(
    async (pixel: { x: number; y: number }): Promise<TimeBasedChartTooltipData[]> => {
      // Time plots show every series' value at the hovered time, including sparse series whose last
      // sample is earlier. Other plots show the points under the cursor.
      const elements = isTimeAxis
        ? await renderer?.getLatestElementsAtPixel(pixel)
        : await renderer?.getElementsAtPixel(pixel);
      return (elements ?? []).map((element) => {
        const value = element.data.value ?? element.data.y;
        return {
          configIndex: element.configIndex,
          value: typeof value === "object" && isTime(value) ? toSec(value) : value,
          ageSec: element.ageSec,
        };
      });
    },
    [isTimeAxis, renderer],
  );

  const buildTooltip = useMemo(() => {
    return debouncePromise(async (args: ElementAtPixelArgs) => {
      const pixel = { x: args.canvasX, y: args.canvasY };
      const tooltipItems = await getValuesAtPixel(pixel);

      if (!isMounted()) {
        return;
      }

      // Looking up a tooltip is an async operation so the mouse might leave the component while
      // that is happening and we need to avoid showing a tooltip.
      if (tooltipItems.length === 0 || !mousePresentRef.current) {
        cursorValuesRef.current.items = [];
        setActiveTooltip(undefined);
        return;
      }

      cursorValuesRef.current.items = tooltipItems;
      const header =
        isTimeAxis && coordinator
          ? liveTimeAgo(
              getMessagePipelineState().playerState,
              coordinator.getXValueAtPixel(pixel.x),
              { relativeToNow: config.xAxisDisplayMethod === "relativeToNow" },
            )
          : undefined;
      setActiveTooltip({
        x: args.clientX,
        y: args.clientY,
        data: tooltipItems,
        ...(header != undefined && { header }),
      });
    });
  }, [
    getValuesAtPixel,
    isMounted,
    setActiveTooltip,
    isTimeAxis,
    coordinator,
    getMessagePipelineState,
    config.xAxisDisplayMethod,
  ]);

  // Extract the bounding client rect from currentTarget before calling the debounced function
  // because react re-uses the SyntheticEvent objects.
  const onMouseMove = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      mousePresentRef.current = true;
      cursorPositionRef.current = { x: event.clientX, y: event.clientY };
      const boundingRect = event.currentTarget.getBoundingClientRect();
      buildTooltip({
        clientX: event.clientX,
        clientY: event.clientY,
        canvasX: event.clientX - boundingRect.left,
        canvasY: event.clientY - boundingRect.top,
      });

      if (!coordinator) {
        return;
      }

      const rect = event.currentTarget.getBoundingClientRect();
      const mouseX = event.clientX - rect.left;
      const seconds = coordinator.getXValueAtPixel(mouseX);
      // A spectrum's or histogram's x is not what the copied x column names
      cursorValuesRef.current.x = isAnalysis ? undefined : seconds;

      setHoverValue({
        componentId: subscriberId,
        value: seconds,
        type: isTimeAxis ? "PLAYBACK_SECONDS" : "OTHER",
      });
    },
    [buildTooltip, coordinator, setHoverValue, subscriberId, isAnalysis, isTimeAxis],
  );

  const onMouseOut = useCallback(() => {
    mousePresentRef.current = false;
    cursorPositionRef.current = undefined;
    cursorValuesRef.current = { items: [] };
    setActiveTooltip(undefined);
    clearHoverValue(subscriberId);
  }, [clearHoverValue, subscriberId, setActiveTooltip]);

  const onWheel = useCallback(
    (event: React.WheelEvent<HTMLElement>) => {
      if (!coordinator) {
        return;
      }

      const zoomMode = zoomModeForModifiers(event);
      // Pinch (reported as ctrl+wheel), ctrl/cmd+wheel and the axis-zoom modifiers zoom; a plain
      // scroll or swipe pans both axes.
      if (zoomMode == undefined && !event.ctrlKey && !event.metaKey) {
        // Line-mode deltas (a notched mouse wheel in Firefox) count lines, not pixels
        const scale = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
        coordinator.addInteractionEvent({
          type: "scroll",
          deltaX: event.deltaX * scale,
          deltaY: event.deltaY * scale,
        });
        return;
      }

      const boundingRect = event.currentTarget.getBoundingClientRect();
      coordinator.addInteractionEvent({
        type: "wheel",
        zoomMode,
        // Shift+wheel scrolls horizontally on some platforms, so the delta can arrive as deltaX.
        deltaY: event.deltaY !== 0 ? event.deltaY : event.deltaX,
        clientX: event.clientX,
        clientY: event.clientY,
        boundingClientRect: { left: boundingRect.left, top: boundingRect.top },
      });
    },
    [coordinator],
  );

  const onResetView = useCallback(() => {
    if (!coordinator) {
      return;
    }

    coordinator.resetBounds();

    // A spectrum or histogram has no time zoom to reset in the synced plots
    if (shouldSync && !isAnalysis) {
      setGlobalBounds(undefined);
    }
  }, [coordinator, isAnalysis, setGlobalBounds, shouldSync]);

  const onFitToData = useCallback(() => {
    void coordinator?.fitToData();
  }, [coordinator]);

  const onClick = useCallback(
    (event: React.MouseEvent<HTMLElement>): void => {
      // If we started a drag we should not register a seek
      if (draggingRef.current) {
        return;
      }

      // Only timestamp plots support click-to-seek
      if (!isTimeAxis || !coordinator) {
        return;
      }

      const {
        seekPlayback,
        playerState: { activeData: { startTime: start } = {} },
      } = getMessagePipelineState();

      if (!seekPlayback || !start) {
        return;
      }

      const rect = event.currentTarget.getBoundingClientRect();
      const mouseX = event.clientX - rect.left;

      const seekSeconds = coordinator.getXValueAtPixel(mouseX);
      // Avoid normalizing a negative time if the clicked point had x < 0.
      if (seekSeconds >= 0) {
        seekPlayback(addTimes(start, fromSec(seekSeconds)));
      }
    },
    [coordinator, draggingRef, getMessagePipelineState, isTimeAxis],
  );

  const onClickPath = useCallback((index: number) => {
    setFocusedPath(["paths", String(index)]);
  }, []);

  const isHovered = useCallback(() => mousePresentRef.current, []);

  const { keyDownHandlers, keyUpHandlers } = useMemo(() => {
    return {
      keyDownHandlers: {
        "plot.zoomY": () => {
          coordinator?.setZoomMode("y");
        },
        "plot.zoomXY": () => {
          coordinator?.setZoomMode("xy");
        },
        // Reset the hovered plot. Other keys and plots keep the event.
        "plot.resetView": () => {
          if (!mousePresentRef.current) {
            return false;
          }
          onResetView();
          return true;
        },
        "plot.fitToData": () => {
          if (!mousePresentRef.current) {
            return false;
          }
          onFitToData();
          return true;
        },
      },
      // Releasing a held zoom-mode key restores the default mode
      keyUpHandlers: Object.fromEntries(
        PLOT_SHORTCUTS.filter(({ id }) => id === "plot.zoomY" || id === "plot.zoomXY").flatMap(
          ({ keys }) =>
            keys.map(({ key }) => [
              key.toLowerCase(),
              () => {
                coordinator?.resetZoomMode();
              },
            ]),
        ),
      ),
    };
  }, [coordinator, onFitToData, onResetView]);

  const fileTitle = customTitle ?? DEFAULT_FILE_TITLE;

  const onDownloadCsvClick = useCallback(
    (range: "all" | "visible") => {
      void (async () => {
        try {
          const data = await (range === "visible"
            ? coordinator?.getVisibleCsvData()
            : coordinator?.getCsvData());
          if (!data || !isMounted()) {
            return;
          }

          downloadCSV(range === "visible" ? `${fileTitle}_visible` : fileTitle, data, xAxisMode);
        } catch (err: unknown) {
          console.error(err);
        }
      })();
    },
    [coordinator, fileTitle, isMounted, xAxisMode],
  );

  const renderPng = useCallback(async (): Promise<Blob> => {
    if (!renderer) {
      throw new Error("Plot is not ready to export an image");
    }
    const legend = config.paths.flatMap((path, index) =>
      path.enabled
        ? [
            {
              label: [
                plotPathDisplayName(path, index),
                isAnalysis ? "" : formatTransform(seriesTransform(path)),
              ]
                .filter((text) => text !== "")
                .join(" "),
              color: getLineColor(path.color, index),
            },
          ]
        : [],
    );
    return await renderer.getImageBlob(legend);
  }, [config.paths, isAnalysis, renderer]);

  const onSavePngClick = useCallback(() => {
    void (async () => {
      try {
        const blob = await renderPng();
        if (!isMounted()) {
          return;
        }
        downloadFiles([{ blob, fileName: `${fileTitle}.png` }]);
      } catch (err: unknown) {
        console.error(err);
      }
    })();
  }, [fileTitle, isMounted, renderPng]);

  const onCopyPngClick = useCallback(() => {
    copyPng(renderPng()).catch((err: unknown) => {
      console.error(err);
    });
  }, [renderPng]);

  // Also in the panel's More menu, which touch reaches without a right click
  const getPanelMenuItems = useCallback(
    (): PanelMenuItem[] => [
      { button: PLOT_BUTTONS.copyImage, onClick: onCopyPngClick },
      { button: PLOT_BUTTONS.downloadImage, onClick: onSavePngClick },
      {
        button: PLOT_BUTTONS.downloadCsv,
        onClick: () => {
          onDownloadCsvClick("all");
        },
      },
      {
        button: PLOT_BUTTONS.downloadVisibleCsv,
        onClick: () => {
          onDownloadCsvClick("visible");
        },
      },
    ],
    [onCopyPngClick, onDownloadCsvClick, onSavePngClick],
  );
  usePanelMenuItems(getPanelMenuItems);

  const getPanelContextMenuItems = useCallback(
    (press?: ContextPress) => {
      const copyValues = (values: CursorValues) => {
        const text = formatCursorValues(values, config.paths, xAxisMode);
        if (text != undefined) {
          clipboard.copy(text).catch((err: unknown) => {
            console.error(err);
          });
        }
      };
      // Read when the menu opens, while the cursor is still over the plot
      let values = { ...cursorValuesRef.current };
      // A finger has no hover before its long press, so the values at that spot are looked up now
      const cursor = cursorPositionRef.current;
      const isTouchPress =
        canvasDiv != undefined &&
        press?.target != undefined &&
        canvasDiv.contains(press.target) &&
        (cursor?.x !== press.clientX || cursor.y !== press.clientY);
      if (isTouchPress) {
        const rect = canvasDiv.getBoundingClientRect();
        const pixel = { x: press.clientX - rect.left, y: press.clientY - rect.top };
        const x = isAnalysis ? undefined : coordinator?.getXValueAtPixel(pixel.x);
        getValuesAtPixel(pixel)
          .then((pressItems) => {
            values = { x, items: pressItems };
          })
          .catch((err: unknown) => {
            console.error(err);
          });
      }
      const items: PanelContextMenuItem[] = [
        {
          type: "item",
          label: t("copyValuesAtCursor"),
          disabled: values.items.length === 0 && !isTouchPress,
          onclick: () => {
            copyValues(values);
          },
        },
        { type: "divider" },
        ...toContextMenuItems(getPanelMenuItems(), (button) => tButtons(`${button.id}.title`)),
      ];
      return items;
    },
    [
      canvasDiv,
      config.paths,
      coordinator,
      getPanelMenuItems,
      getValuesAtPixel,
      isAnalysis,
      t,
      tButtons,
      xAxisMode,
    ],
  );

  return {
    onMouseMove,
    onMouseOut,
    onWheel,
    onResetView,
    onFitToData,
    onClick,
    onClickPath,
    focusedPath,
    keyDownHandlers,
    keyUpHandlers,
    getPanelContextMenuItems,
    isHovered,
  };
};

/**
 * Tab-separated "name, value" rows for the x value and each series under the cursor, ready to
 * paste into a spreadsheet. Undefined when the cursor is not over a value.
 */
export function formatCursorValues(
  cursor: { x?: number; items: readonly TimeBasedChartTooltipData[] },
  paths: readonly PlotPath[],
  xAxisVal: PlotXAxisVal,
): string | undefined {
  if (cursor.items.length === 0) {
    return undefined;
  }
  const rows = cursor.items.map((item) => {
    const path = paths[item.configIndex];
    const name = path
      ? plotPathDisplayName(path, item.configIndex)
      : `Series ${item.configIndex + 1}`;
    return `${name}\t${String(item.value)}`;
  });
  if (cursor.x != undefined) {
    rows.unshift(`${getCSVColName(xAxisVal)}\t${cursor.x}`);
  }
  return rows.join("\n");
}

/** Shift zooms y, Alt/Option zooms x, both zoom both; no modifier keeps the plot's mode. */
export function zoomModeForModifiers(event: {
  shiftKey: boolean;
  altKey: boolean;
}): ZoomMode | undefined {
  if (event.shiftKey && event.altKey) {
    return "xy";
  }
  if (event.shiftKey) {
    return "y";
  }
  if (event.altKey) {
    return "x";
  }
  return undefined;
}

export default usePlotInteractionHandlers;
