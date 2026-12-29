// SPDX-License-Identifier: MPL-2.0

import { type RefObject, useEffect, useState } from "react";

/**
 * How many pixels of the element an on-screen keyboard covers at its bottom. Browsers shrink only
 * the visible part of the page for a keyboard, not the page itself.
 */
export function useKeyboardInset(ref: RefObject<HTMLElement | null>): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const viewport = ref.current?.ownerDocument.defaultView?.visualViewport;
    if (!viewport) {
      return;
    }
    const measure = () => {
      const bottom = ref.current?.getBoundingClientRect().bottom ?? 0;
      // Pinching zooms into the page and also leaves less of it visible
      const isZoomed = viewport.scale > 1.01;
      const covered = bottom - (viewport.offsetTop + viewport.height);
      setInset(isZoomed ? 0 : Math.max(0, Math.round(covered)));
    };
    measure();
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);
    return () => {
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
    };
  }, [ref]);
  return inset;
}
