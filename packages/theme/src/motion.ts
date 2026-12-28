// SPDX-License-Identifier: MPL-2.0

import type { TransitionsOptions } from "@mui/material/styles";
import { keyframes } from "@mui/material/styles";

import { duration } from "./tokens";

/** Leaves fast and settles softly: for anything that appears or follows a click. */
export const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
/** For things that move from one place on screen to another. */
export const EASE_IN_OUT = "cubic-bezier(0.77, 0, 0.175, 1)";

export const NO_MOTION = "@media (prefers-reduced-motion: reduce)";

/** One rhythm for the whole app: quick in, quicker out. */
export const transitions: TransitionsOptions = {
  easing: { easeInOut: EASE_IN_OUT, easeOut: EASE_OUT },
  duration: {
    shortest: duration.quick,
    shorter: duration.quick,
    short: duration.base,
    standard: duration.base,
    complex: duration.slow,
    enteringScreen: duration.base,
    leavingScreen: duration.quick,
  },
};

// `scale` and `translate` rather than `transform`, which MUI and Popper set themselves.
const popIn = keyframes({ from: { scale: 0.96 } });
const riseIn = keyframes({ from: { scale: 0.97, translate: "0 6px" } });

const swapIn = keyframes({ from: { opacity: 0, scale: 0.7 } });

/** Color changes on hover and press. */
export const hoverTransition = ["background-color", "border-color", "color", "opacity"]
  .map((property) => `${property} ${duration.quick}ms ease`)
  .join(", ");

/** Menus and popovers grow out of the control that opened them. */
export const popInStyle = {
  animation: `${popIn} ${duration.base}ms ${EASE_OUT}`,
  [NO_MOTION]: { animation: "none" },
};

/** Dialogs have no control to grow from: they rise into place. */
export const riseInStyle = {
  animation: `${riseIn} ${duration.slow}ms ${EASE_OUT}`,
  [NO_MOTION]: { animation: "none" },
};

/** An icon that takes the place of another, such as pause after play or the tick after a copy. */
export const swapInStyle = {
  animation: `${swapIn} ${duration.base}ms ${EASE_OUT}`,
  [NO_MOTION]: { animation: "none" },
};
