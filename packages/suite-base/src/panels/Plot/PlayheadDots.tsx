// SPDX-License-Identifier: MPL-2.0

import React, { useEffect, useState } from "react";

import classes from "./PlayheadDots.module.css";
import type { PlotCoordinator } from "./PlotCoordinator";
import type { PlayheadPoint } from "./types";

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
