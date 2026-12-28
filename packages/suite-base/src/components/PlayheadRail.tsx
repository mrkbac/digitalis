// SPDX-License-Identifier: MPL-2.0

import type { CSSProperties, ReactNode } from "react";

import classes from "./PlayheadRail.module.css";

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
