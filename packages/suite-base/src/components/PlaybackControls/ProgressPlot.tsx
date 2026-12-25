// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { keyframes } from "@emotion/react";
import { simplify } from "intervals-fn";
import * as _ from "lodash-es";
import { useMemo } from "react";
import { makeStyles } from "tss-react/mui";

import { filterMap } from "@digitalis/den/collection";
import { Immutable } from "@digitalis/suite";
import Stack from "@digitalis/suite-base/components/Stack";
import { parseColor, toHex6 } from "@digitalis/suite-base/util/parseColor";
import { Range } from "@digitalis/suite-base/util/ranges";
import { NO_MOTION } from "@digitalis/theme";

type ProgressProps = Immutable<{
  loading: boolean;
  availableRanges?: Range[];
}>;

const STRIPE_WIDTH = 8;

const animatedBackground = keyframes`
  to { translate: ${STRIPE_WIDTH * 2}px 0; }
`;

const useStyles = makeStyles()((theme) => ({
  loadingIndicator: {
    label: "ProgressPlot-loadingIndicator",
    position: "absolute",
    // One stripe wider than the track, which clips it: moving it takes no repainting
    left: -STRIPE_WIDTH * 2,
    right: 0,
    height: "100%",
    animation: `${animatedBackground} 300ms linear infinite`,
    [NO_MOTION]: { animation: "none" },
    backgroundRepeat: "repeat-x",
    backgroundSize: `${STRIPE_WIDTH * 2}px 100%`,
    backgroundImage: `repeating-linear-gradient(${[
      "90deg",
      theme.palette.background.paper,
      `${theme.palette.background.paper} ${STRIPE_WIDTH / 2}px`,
      `transparent ${STRIPE_WIDTH / 2}px`,
      `transparent ${STRIPE_WIDTH}px`,
    ].join(",")})`,
  },
  range: {
    label: "ProgressPlot-range",
    position: "absolute",
    backgroundColor:
      theme.palette.mode === "dark"
        ? toHex6(parseColor(theme.palette.text.secondary).darken(0.25))
        : toHex6(parseColor(theme.palette.text.secondary).lighten(0.25)),
    width: "100%",
    height: "100%",
    transformOrigin: "left",
  },
}));

/** Steps too small to see are left out: the loaded part grows with every frame of playback. */
const roundFraction = (fraction: number) => Math.round(fraction * 4000) / 4000;

export function ProgressPlot(props: ProgressProps): React.JSX.Element {
  const { availableRanges, loading } = props;
  const { classes } = useStyles();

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
  }, [clampedRanges, classes.range]);

  return (
    <Stack position="relative" fullHeight>
      {loading && <div data-testid="progress-plot" className={classes.loadingIndicator} />}
      {ranges}
    </Stack>
  );
}
