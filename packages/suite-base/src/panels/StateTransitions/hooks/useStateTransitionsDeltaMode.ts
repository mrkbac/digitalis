// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { useCallback, useMemo } from "react";

import { ChartDatasets } from "@digitalis/suite-base/components/TimeBasedChart/types";
import { createLabel } from "@digitalis/suite-base/panels/StateTransitions/messagesToDataset";
import { getValueAtTime } from "@digitalis/suite-base/panels/shared/getValueAtTime";
import { DeltaMarkerSeriesValue } from "@digitalis/suite-base/panels/shared/types";
import useDeltaMarkerState, {
  UseDeltaMarkerStateResult,
} from "@digitalis/suite-base/panels/shared/useDeltaMarkerState";

export type UseStateTransitionsDeltaModeProps = {
  datasets: ChartDatasets;
  /** The path each dataset belongs to; live mode adds a second dataset per path. */
  datasetPathIndexes: readonly number[];
  /** Markers are cleared (but the mode stays active) whenever this value changes. */
  resetKey?: string;
};

function useStateTransitionsDeltaMode({
  datasets,
  datasetPathIndexes,
  resetKey,
}: UseStateTransitionsDeltaModeProps): UseDeltaMarkerStateResult & {
  handleChartClick: (xValue: number) => void;
} {
  const state = useDeltaMarkerState({ resetKey });
  const {
    active,
    toggleActive,
    markerA,
    markerB,
    removeMarkerA,
    removeMarkerB,
    nextMarkerSlot,
    setMarker,
  } = state;

  const handleChartClick = useCallback(
    (xValue: number) => {
      if (!active) {
        return;
      }

      const seriesValues: DeltaMarkerSeriesValue[] = [];
      datasets.forEach((dataset, datasetIndex) => {
        const configIndex = datasetPathIndexes[datasetIndex];
        if (configIndex == undefined || seriesValues.some((v) => v.configIndex === configIndex)) {
          return;
        }
        const valueAtTime = getValueAtTime(dataset.data, xValue);
        if (valueAtTime) {
          seriesValues.push({
            configIndex,
            value: createLabel(valueAtTime.constantName, valueAtTime.value),
          });
        }
      });

      if (seriesValues.length === 0) {
        return;
      }

      setMarker(nextMarkerSlot(), { xValue, seriesValues });
    },
    [active, datasets, datasetPathIndexes, nextMarkerSlot, setMarker],
  );

  // The same object until a member changes: the panel renders on every playback tick, and its
  // click and key handlers depend on this.
  return useMemo(
    () => ({
      active,
      toggleActive,
      markerA,
      markerB,
      removeMarkerA,
      removeMarkerB,
      nextMarkerSlot,
      setMarker,
      handleChartClick,
    }),
    [
      active,
      toggleActive,
      markerA,
      markerB,
      removeMarkerA,
      removeMarkerB,
      nextMarkerSlot,
      setMarker,
      handleChartClick,
    ],
  );
}

export default useStateTransitionsDeltaMode;
