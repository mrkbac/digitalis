// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";
import * as _ from "lodash-es";
import React, { useCallback, useContext, useEffect, useRef, useState } from "react";

import { Immutable } from "@digitalis/suite";
import { PanelVisibleContext } from "@digitalis/suite-base/components/DockPanelContext";
import { HIDDEN_RENDER_INTERVAL_MS } from "@digitalis/suite-base/components/PanelExtensionAdapter/hiddenFrames";
import { SaveConfig } from "@digitalis/suite-base/types/panels";

import type { PlotCoordinator } from "./PlotCoordinator";
import classes from "./PlotLegend.module.css";
import { PlotLegendAddRow, PlotLegendRow } from "./PlotLegendRow";
import { PlotPath, PlotConfig } from "./utils/config";

const minLegendWidth = 25;
const maxLegendWidth = 800;

type Props = Immutable<{
  coordinator: PlotCoordinator | undefined;
  legendDisplay: "floating" | "top" | "left";
  onClickPath: (index: number) => void;
  paths: PlotPath[];
  saveConfig: SaveConfig<PlotConfig>;
  sidebarDimension: number;
  showValues: boolean;
  hoveredValuesBySeriesIndex?: string[];
  /** Whether series paths may end in a time-series modifier like `.@derivative` */
  supportsStreamModifiers: boolean;
  /** The series scaled by hand right now */
  adjustingIndex?: number;
  /** Start or stop scaling a series by hand; unset where the plot can't */
  onAdjustSeries?: (index: number) => void;
}>;

const emptyPaths: string[] = [];

function PlotLegendComponent(props: Props): React.JSX.Element {
  const {
    coordinator,
    legendDisplay,
    onClickPath,
    paths,
    saveConfig,
    sidebarDimension,
    showValues,
    hoveredValuesBySeriesIndex,
    supportsStreamModifiers,
    adjustingIndex,
    onAdjustSeries,
  } = props;
  // The row whose path is edited inline, or "new" for the add row
  const [editing, setEditing] = useState<number | "new">();
  const gridRef = useRef<HTMLDivElement>(null);
  const endEdit = useCallback(() => {
    setEditing(undefined);
    // The wide input may have scrolled a narrow legend sideways
    if (gridRef.current) {
      gridRef.current.scrollLeft = 0;
    }
  }, []);

  // The pointer that drags the handle, while it does
  const dragStart = useRef<{ pointerId: number; x: number; y: number; sidebarDimension: number }>(
    undefined,
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent) => {
      if (legendDisplay === "floating" || dragStart.current?.pointerId !== event.pointerId) {
        return;
      }
      const delta =
        legendDisplay === "left"
          ? event.clientX - dragStart.current.x
          : event.clientY - dragStart.current.y;
      const newDimension = _.clamp(
        dragStart.current.sidebarDimension + delta,
        minLegendWidth,
        maxLegendWidth,
      );
      saveConfig({ sidebarDimension: newDimension });
    },
    [legendDisplay, saveConfig],
  );

  const handlePointerDown = useCallback(
    (event: React.PointerEvent) => {
      // A second finger during a drag must not take it over
      if (event.button !== 0 || dragStart.current != undefined) {
        return;
      }
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      dragStart.current = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        sidebarDimension,
      };
    },
    [sidebarDimension],
  );

  // Up, cancel (the browser took the touch) or lost capture all end the drag.
  const handlePointerEnd = useCallback((event: React.PointerEvent) => {
    if (dragStart.current?.pointerId !== event.pointerId) {
      return;
    }
    dragStart.current = undefined;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  const savePaths = useCallback(
    (newPaths: PlotPath[]) => {
      saveConfig({ paths: newPaths });
    },
    [saveConfig],
  );

  const [pathsWithMismatchedDataLengths, setPathsWithMismatchedDataLengths] =
    useState<string[]>(emptyPaths);
  useEffect(() => {
    if (!coordinator) {
      return;
    }
    const handler = (newPaths: readonly string[]) => {
      // Emitted on every downsample, usually with the same (empty) list; keep the old array so
      // the legend and all its rows don't re-render.
      setPathsWithMismatchedDataLengths((prev) =>
        sameValues(prev, newPaths) ? prev : newPaths.slice(),
      );
    };
    coordinator.on("pathsWithMismatchedDataLengthsChanged", handler);
    return () => {
      coordinator.off("pathsWithMismatchedDataLengthsChanged", handler);
      setPathsWithMismatchedDataLengths(emptyPaths);
    };
  }, [coordinator]);

  const [currentValuesBySeriesIndex, setCurrentValuesBySeriesIndex] = useState<
    unknown[] | undefined
  >();
  // A hidden panel (inactive tab, behind a maximized panel) catches up once per interval; showing
  // it shows the latest values right away
  const visible = useContext(PanelVisibleContext);
  useEffect(() => {
    if (!coordinator || !showValues) {
      return;
    }
    let shownAt = -Infinity;
    const handler = (values: readonly unknown[]) => {
      const now = performance.now();
      if (!visible && now - shownAt < HIDDEN_RENDER_INTERVAL_MS) {
        return;
      }
      shownAt = now;
      // Emitted every frame; keep the old array when no value changed, so the legend doesn't re-render.
      setCurrentValuesBySeriesIndex((prev) =>
        // An index loop, not every(): every() skips holes, which mark series without a value.
        prev && sameValues(prev, values) ? prev : values.slice(),
      );
    };
    handler(coordinator.getCurrentValues());
    coordinator.on("currentValuesChanged", handler);
    return () => {
      coordinator.off("currentValuesChanged", handler);
    };
  }, [coordinator, showValues, visible]);
  useEffect(() => {
    if (!coordinator || !showValues) {
      setCurrentValuesBySeriesIndex(undefined);
    }
  }, [coordinator, showValues]);

  const valuesBySeriesIndex = hoveredValuesBySeriesIndex ?? currentValuesBySeriesIndex;
  const valueSource = hoveredValuesBySeriesIndex ? "hover" : "current";

  // An empty legend consists of it, so there it always shows
  const isAddFloating = legendDisplay === "floating" && paths.length > 0;
  const addRow = (
    <PlotLegendAddRow
      editing={editing === "new"}
      onStartEdit={() => {
        setEditing("new");
      }}
      onEndEdit={endEdit}
      onAdd={(values) => {
        savePaths([
          ...paths,
          ...values.map((value) => ({
            value,
            enabled: true,
            timestampMethod: "receiveTime" as const,
          })),
        ]);
      }}
      supportsStreamModifiers={supportsStreamModifiers}
    />
  );

  return (
    <div
      className={cx(
        classes.root,
        legendDisplay === "floating" && classes.rootFloating,
        legendDisplay === "left" && classes.rootLeft,
        legendDisplay === "top" && classes.rootTop,
      )}
    >
      <div
        ref={gridRef}
        className={classes.grid}
        data-testid="plot-legend"
        style={{
          height: legendDisplay === "top" ? Math.round(sidebarDimension) : undefined,
          width: legendDisplay === "left" ? Math.round(sidebarDimension) : undefined,
        }}
      >
        {paths.map((path, index) => (
          <PlotLegendRow
            editing={editing === index}
            onStartEdit={() => {
              setEditing(index);
            }}
            onEndEdit={endEdit}
            supportsStreamModifiers={supportsStreamModifiers}
            isAdjusting={adjustingIndex === index}
            onAdjust={
              onAdjustSeries &&
              (() => {
                onAdjustSeries(index);
              })
            }
            hasMismatchedDataLength={pathsWithMismatchedDataLengths.includes(path.value)}
            index={index}
            key={index}
            onClickPath={() => {
              onClickPath(index);
            }}
            path={path}
            paths={paths}
            savePaths={savePaths}
            value={valuesBySeriesIndex?.[index]}
            valueSource={valueSource}
          />
        ))}
        {!isAddFloating && addRow}
      </div>
      {isAddFloating && <div className={classes.floatingAdd}>{addRow}</div>}
      {legendDisplay !== "floating" && (
        <div
          className={cx(
            classes.dragHandle,
            legendDisplay === "left" ? classes.dragHandleLeft : classes.dragHandleTop,
          )}
          data-testid="plot-legend-resize"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onLostPointerCapture={handlePointerEnd}
        />
      )}
    </div>
  );
}

export const PlotLegend = React.memo(PlotLegendComponent);

/** Same length and the same values (`Object.is`), holes included. */
export function sameValues(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < b.length; i++) {
    if (!Object.is(a[i], b[i])) {
      return false;
    }
  }
  return true;
}
