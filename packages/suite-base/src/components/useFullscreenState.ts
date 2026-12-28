// SPDX-License-Identifier: MPL-2.0

import { type RefObject, useEffect, useEffectEvent, useLayoutEffect, useState } from "react";

/** "entering" and "exiting" are where the animation starts and ends: the panel's own place. */
export type FullscreenState = "entering" | "entered" | "exiting" | "exited";

/** The steps of a panel that grows from its place in the layout and shrinks back into it. */
export function useFullscreenState({
  exitDuration,
  isFullscreen,
  onExited,
  root,
}: {
  exitDuration: number;
  isFullscreen: boolean;
  onExited: () => void;
  root: RefObject<HTMLElement | null>;
}): FullscreenState {
  const [state, setState] = useState<FullscreenState>("exited");
  const isShown = state === "entering" || state === "entered";
  if (isFullscreen !== isShown) {
    setState(isFullscreen ? "entering" : "exiting");
  }

  useLayoutEffect(() => {
    if (state === "entering") {
      // The browser has to see the place it starts from, or nothing moves
      root.current?.getBoundingClientRect();
      setState("entered");
    }
  }, [root, state]);

  const exited = useEffectEvent(() => {
    setState("exited");
    onExited();
  });
  useEffect(() => {
    if (state !== "exiting") {
      return;
    }
    const timer = setTimeout(exited, exitDuration);
    return () => {
      clearTimeout(timer);
    };
  }, [exitDuration, state]);

  return state;
}
