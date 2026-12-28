// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { simplify } from "intervals-fn";
import * as _ from "lodash-es";
import { useMemo } from "react";

import { filterMap } from "@digitalis/den/collection";
import { Immutable } from "@digitalis/suite";
import Stack from "@digitalis/suite-base/components/Stack";
import { Range } from "@digitalis/suite-base/util/ranges";

import classes from "./ProgressPlot.module.css";

type ProgressProps = Immutable<{
  loading: boolean;
  availableRanges?: Range[];
}>;

/** Steps too small to see are left out: the loaded part grows with every frame of playback. */
const roundFraction = (fraction: number) => Math.round(fraction * 4000) / 4000;

export function ProgressPlot(props: ProgressProps): React.JSX.Element {
  const { availableRanges, loading } = props;

  const clampedRanges = useMemo(() => {
    if (!availableRanges) {
      return undefined;
    }

    return availableRanges.map((range) => ({
      start: _.clamp(range.start, 0, 1),
      end: _.clamp(range.end, 0, 1),
    }));
  }, [availableRanges]);

  const ranges = useMemo(() => {
    if (!clampedRanges) {
      return <></>;
    }
    const mergedRanges = simplify(clampedRanges);

    return filterMap(mergedRanges, (range, idx) => {
      const start = roundFraction(range.start);
      const width = roundFraction(range.end) - start;
      if (width === 0) {
        return;
      }

      return (
        <div
          className={classes.range}
          key={idx}
          // Scales rather than resizes: a tick changes no layout
          style={{ transform: `translateX(${start * 100}%) scaleX(${width})` }}
        />
      );
    });
  }, [clampedRanges]);

  return (
    <Stack position="relative" fullHeight>
      {loading && <div data-testid="progress-plot" className={classes.loadingIndicator} />}
      {ranges}
    </Stack>
  );
}
