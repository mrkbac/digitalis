// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import React, { useMemo, useCallback, useEffect } from "react";
import { useDebouncedCallback } from "use-debounce";

import type { ChartScales } from "@digitalis/suite-base/panels/Plot/types";

import { Downsampler } from "./Downsampler";
import { ChartDatasets, PlotViewport } from "./types";

/**
 * useDownsampler downsamples the given datasets for the current viewport and
 * returns the latest downsampled data for the TimeBasedChart.
 */
export default function useDownsampler(
  datasets: ChartDatasets,
  view: Pick<PlotViewport, "width" | "height">,
): {
  provided: ChartDatasets | undefined;
  setScales: (scales: ChartScales) => void;
} {
  const [provided, setProvided] = React.useState<ChartDatasets | undefined>();

  const downsampler = useMemo(() => new Downsampler(), []);

  // Stable callback to run the downsampler and update the latest copy of the downsampled datasets
  const applyDownsample = useCallback(() => {
    const downsampled = downsampler.downsample();
    if (downsampled == undefined) {
      return;
    }

    setProvided(downsampled);
  }, [downsampler]);

  // Debounce calls to invoke the downsampler
  const queueDownsample = useDebouncedCallback(
    applyDownsample,
    100,
    // maxWait equal to debounce timeout makes the debounce act like a throttle
    // Without a maxWait - invocations of the debounced invalidate reset the countdown
    // resulting in no invalidation when scales are constantly changing (playback)
    { leading: false, maxWait: 100 },
  );

  const setScales = useCallback(
    (scales: ChartScales) => {
      downsampler.update({ scales });
      queueDownsample();
    },
    [downsampler, queueDownsample],
  );

  // Updates to the dataset bounds do not need to queue a downsample
  useEffect(() => {
    downsampler.update({ datasetBounds: view });
  }, [view, downsampler]);

  // Updates to the viewport or the datasets queue a downsample
  useEffect(() => {
    downsampler.update({ datasets });
    queueDownsample();
  }, [downsampler, datasets, queueDownsample]);

  return { provided, setScales };
}
