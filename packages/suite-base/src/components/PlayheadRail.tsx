// SPDX-License-Identifier: MPL-2.0

import type { CSSProperties, ReactNode } from "react";
import { makeStyles } from "tss-react/mui";

const useStyles = makeStyles()({
  root: {
    position: "absolute",
    top: 0,
    bottom: 0,
    // Ends where the timeline starts, so it never gives a scrolling parent more to scroll
    right: "100%",
    width: "100%",
    // Above handles on the timeline
    zIndex: 2,
    pointerEvents: "none",
    // Whole pixels, so a thin line stays sharp
    translate: "round(var(--playhead) * 100%, 1px) 0",
    // Moves without a new layout, and without painting the timeline and what lies near it again.
    // Playback moves it with every frame.
    willChange: "translate",
  },
});

/**
 * As wide as the timeline it lies on and moved by `fraction` (0 to 1) of that width, so whatever
 * sits at its right edge (`left: "100%"`) marks that time.
 */
export function PlayheadRail({
  fraction,
  children,
}: {
  fraction: number;
  children: ReactNode;
}): React.JSX.Element {
  const { classes } = useStyles();
  return (
    <div
      className={classes.root}
      data-testid="playhead"
      style={{ "--playhead": fraction } as CSSProperties}
    >
      {children}
    </div>
  );
}
