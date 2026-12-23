// SPDX-License-Identifier: MPL-2.0

import type { TransitionsOptions } from "@mui/material/styles";
import { keyframes } from "@mui/material/styles";

/** Leaves fast and settles softly: for anything that appears or follows a click. */
export const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
/** For things that move from one place on screen to another. */
export const EASE_IN_OUT = "cubic-bezier(0.77, 0, 0.175, 1)";

export const NO_MOTION = "@media (prefers-reduced-motion: reduce)";

/** One rhythm for the whole app: quick in, quicker out. */
export const transitions: TransitionsOptions = {
  easing: { easeInOut: EASE_IN_OUT, easeOut: EASE_OUT },
  duration: {
    shortest: 100,
    shorter: 160,
    short: 180,
    standard: 200,
    complex: 260,
    enteringScreen: 160,
    leavingScreen: 100,
  },
};

// `scale` and `translate` rather than `transform`, which MUI and Popper set themselves.
const popIn = keyframes({ from: { scale: 0.96 } });
const riseIn = keyframes({ from: { scale: 0.97, translate: "0 6px" } });

/** Menus and popovers grow out of the control that opened them. */
export const popInStyle = {
  animation: `${popIn} 180ms ${EASE_OUT}`,
  [NO_MOTION]: { animation: "none" },
};

/** Dialogs have no control to grow from: they rise into place. */
export const riseInStyle = {
  animation: `${riseIn} 240ms ${EASE_OUT}`,
  [NO_MOTION]: { animation: "none" },
};
