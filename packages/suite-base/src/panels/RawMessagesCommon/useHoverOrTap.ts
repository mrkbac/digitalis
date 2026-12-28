// SPDX-License-Identifier: MPL-2.0

import { useCallback, useEffect, useState } from "react";

/**
 * Whether a mouse is over the element or a finger tapped it. A finger has nothing to hover with, so
 * after a tap the element counts until a tap elsewhere.
 */
export function useHoverOrTap(): {
  isActive: boolean;
  /** For the element to watch */
  props: Pick<React.ComponentProps<"div">, "onPointerEnter" | "onPointerLeave" | "onPointerUp">;
} {
  const [isHovering, setIsHovering] = useState(false);
  const [tapped, setTapped] = useState<HTMLElement>();

  useEffect(() => {
    if (!tapped) {
      return;
    }
    const { ownerDocument } = tapped;
    const onPointerDown = (event: PointerEvent) => {
      if (!tapped.contains(event.target as Node)) {
        setTapped(undefined);
      }
    };
    ownerDocument.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      ownerDocument.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [tapped]);

  return {
    isActive: isHovering || tapped != undefined,
    props: {
      onPointerEnter: useCallback((event: React.PointerEvent) => {
        setIsHovering(event.pointerType !== "touch");
      }, []),
      onPointerLeave: useCallback(() => {
        setIsHovering(false);
      }, []),
      // A finger that scrolls doesn't get here: that cancels the pointer
      onPointerUp: useCallback((event: React.PointerEvent<HTMLElement>) => {
        if (event.pointerType === "touch") {
          setTapped(event.currentTarget);
        }
      }, []),
    },
  };
}
