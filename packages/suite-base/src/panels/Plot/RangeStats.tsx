// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { DeltaMarker } from "@digitalis/suite-base/panels/shared/types";

import type { PlotCoordinator } from "./PlotCoordinator";
import classes from "./RangeStats.module.css";
import { RangeStat } from "./utils/rangeStats";

/** Shortest time between updates: the view moves on every frame while playing */
const MIN_UPDATE_INTERVAL_MS = 250;

/**
 * Statistics of the samples between the two measure markers, or in the visible x range until both
 * are set. Updated as the view or its data changes.
 */
function useRangeStats(
  coordinator: PlotCoordinator,
  xA: number | undefined,
  xB: number | undefined,
): RangeStat[] {
  const [stats, setStats] = useState<RangeStat[]>([]);

  useEffect(() => {
    const range =
      xA != undefined && xB != undefined
        ? { min: Math.min(xA, xB), max: Math.max(xA, xB) }
        : undefined;
    let isCancelled = false;
    let isBusy = false;
    let isStale = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const update = () => {
      if (isBusy) {
        isStale = true;
        return;
      }
      isBusy = true;
      isStale = false;
      coordinator
        .getRangeStats(range)
        .then((newStats) => {
          if (!isCancelled) {
            setStats(newStats);
          }
        })
        .catch((err: unknown) => {
          console.error(err);
        })
        .finally(() => {
          if (isCancelled) {
            return;
          }
          timer = setTimeout(() => {
            isBusy = false;
            if (isStale) {
              update();
            }
          }, MIN_UPDATE_INTERVAL_MS);
        });
    };

    setStats([]);
    update();
    coordinator.on("xScaleChanged", update);
    return () => {
      isCancelled = true;
      clearTimeout(timer);
      coordinator.off("xScaleChanged", update);
    };
  }, [coordinator, xA, xB]);

  return stats;
}

export const formatStat = (value: number): string =>
  Math.abs(value) >= 1e5 || (value !== 0 && Math.abs(value) < 1e-3)
    ? value.toExponential(3)
    : value.toFixed(4);

export function RangeStatsTable({
  coordinator,
  markerA,
  markerB,
  labelsByConfigIndex,
  colorsByConfigIndex,
}: {
  coordinator: PlotCoordinator;
  markerA: DeltaMarker | undefined;
  markerB: DeltaMarker | undefined;
  labelsByConfigIndex: Record<string, string>;
  colorsByConfigIndex: Record<string, string>;
}): React.JSX.Element | undefined {
  const { t } = useTranslation("plot");
  const stats = useRangeStats(coordinator, markerA?.xValue, markerB?.xValue);
  const isBetweenMarkers = markerA != undefined && markerB != undefined;
  const columns = [
    t("count"),
    t("min"),
    t("max"),
    t("peakToPeak"),
    t("mean"),
    t("rms"),
    t("stdDev"),
  ];

  if (stats.length === 0) {
    return undefined;
  }
  return (
    <div
      className={cx(classes.root, isBetweenMarkers && classes.interactive)}
      data-testid="plot-range-stats"
    >
      <div className={classes.title}>
        {isBetweenMarkers ? t("betweenMarkers") : t("visibleRange")}
      </div>
      {columns.map((column) => (
        <div key={column} className={classes.header}>
          {column}
        </div>
      ))}
      {stats.map((stat) => (
        <Fragment key={stat.configIndex}>
          <div className={classes.label} title={labelsByConfigIndex[stat.configIndex]}>
            <span
              className={classes.dot}
              style={{ backgroundColor: colorsByConfigIndex[stat.configIndex] }}
            />
            {labelsByConfigIndex[stat.configIndex]}
          </div>
          <div className={classes.value}>{stat.count}</div>
          {[stat.min, stat.max, stat.max - stat.min, stat.mean, stat.rms, stat.std].map(
            (value, idx) => (
              <div key={idx} className={classes.value}>
                {formatStat(value)}
              </div>
            ),
          )}
        </Fragment>
      ))}
    </div>
  );
}
