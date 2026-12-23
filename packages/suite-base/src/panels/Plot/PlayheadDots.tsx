// SPDX-License-Identifier: MPL-2.0

import React, { useEffect, useState } from "react";
import { makeStyles } from "tss-react/mui";

import type { PlotCoordinator } from "./PlotCoordinator";
import type { PlayheadPoint } from "./types";

const SIZE = 10;

const useStyles = makeStyles()((theme) => ({
  dot: {
    position: "absolute",
    top: -SIZE / 2,
    left: -SIZE / 2,
    width: SIZE,
    height: SIZE,
    borderRadius: "50%",
    boxSizing: "border-box",
    border: `2px solid ${theme.palette.background.paper}`,
    boxShadow: `0 0 0 1px ${theme.palette.text.primary}`,
    pointerEvents: "none",
  },
}));

const noPoints: readonly PlayheadPoint[] = [];

/**
 * A dot on each series of a plot over a path, where it is at the current time.
 *
 * Drawn over the chart, so moving it during playback does not draw the chart again.
 */
export const PlayheadDots = React.memo(function PlayheadDots({
  coordinator,
}: {
  coordinator?: Pick<PlotCoordinator, "on" | "off">;
}): React.JSX.Element {
  const { classes } = useStyles();
  const [points, setPoints] = useState(noPoints);

  useEffect(() => {
    if (!coordinator) {
      return;
    }
    coordinator.on("playheadPointsChanged", setPoints);
    return () => {
      coordinator.off("playheadPointsChanged", setPoints);
      setPoints(noPoints);
    };
  }, [coordinator]);

  return (
    <>
      {points.map(({ configIndex, color, left, top }) => (
        <div
          key={configIndex}
          data-testid="playhead-dot"
          className={classes.dot}
          style={{ backgroundColor: color, transform: `translate(${left}px, ${top}px)` }}
        />
      ))}
    </>
  );
});
