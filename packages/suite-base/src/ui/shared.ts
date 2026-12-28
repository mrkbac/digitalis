// SPDX-License-Identifier: MPL-2.0

import { createContext, type CSSProperties, useContext, useMemo, useRef } from "react";

import type { PaletteMode } from "@digitalis/theme";

export type StatusColor = "error" | "warning" | "info" | "success";
export type Color = "primary" | "secondary" | StatusColor;

/** `data-*` attributes in props that are passed as an object. */
export type DataAttributes = { [name: `data-${string}`]: string | number | boolean | undefined };

export type TextColor =
  | Color
  | "inherit"
  | "textPrimary"
  | "textSecondary"
  | "textDisabled"
  | `text.${"primary" | "secondary" | "disabled"}`
  | `${Color}.main`;

/** The class that gives an element one of the theme's text colors. */
export function textColorClass(color: TextColor | undefined): string | undefined {
  if (color == undefined) {
    return undefined;
  }
  const name = color
    .replace(".main", "")
    .replace(/^text\.?(\w)/, (_, first: string) => "text-" + first.toLowerCase());
  return `ui-color-${name}`;
}

type PopupPlace = {
  /** Where popups render. Undefined for the page itself. */
  container?: HTMLElement;
  /** Set where the theme differs from the page's, which popups render outside of. */
  mode?: PaletteMode;
};

const PopupPlaceContext = createContext<PopupPlace>({});

/** Tells popups which document and theme they belong to. Set by ThemeProvider. */
export const PopupPlaceProvider = PopupPlaceContext.Provider;

/** An anchor in another window takes the popup there. */
export function usePopupPlace(anchor?: Anchor): PopupPlace {
  const place = useContext(PopupPlaceContext);
  const anchorBody =
    typeof anchor === "object" && anchor != undefined && "ownerDocument" in anchor
      ? anchor.ownerDocument.body
      : undefined;
  const ownBody = place.container ?? (typeof document === "undefined" ? undefined : document.body);
  return anchorBody != undefined && anchorBody !== ownBody
    ? { ...place, container: anchorBody }
    : place;
}

export type AnchorRect = { getBoundingClientRect: () => DOMRect };
export type Anchor =
  | Element
  | AnchorRect
  | (() => Element | AnchorRect | null | undefined)
  | null
  | undefined;

export function resolveAnchor(anchor: Anchor): Element | AnchorRect | undefined {
  return (typeof anchor === "function" ? anchor() : anchor) ?? undefined;
}

export type Placement = `${Side}${"" | "-start" | "-end"}`;
type Side = "top" | "right" | "bottom" | "left";

export function sideAndAlign(placement: Placement): {
  side: Side;
  align: "start" | "center" | "end";
} {
  const [side, align = "center"] = placement.split("-") as [Side, ("start" | "end")?];
  return { side, align };
}

export type Origin = {
  vertical: "top" | "center" | "bottom";
  horizontal: "left" | "center" | "right";
};
export type PopoverPosition = { top: number; left: number };
export type PopoverReference = "anchorEl" | "anchorPosition";

export type PopupPositionProps = {
  anchorEl?: Anchor;
  /** Pixels from the window's top left corner, with `anchorReference="anchorPosition"`. */
  anchorPosition?: PopoverPosition;
  anchorReference?: PopoverReference;
  /** The point of the anchor that the popup is attached to. */
  anchorOrigin?: Origin;
  /** The point of the popup that is attached there. */
  transformOrigin?: Origin;
};

const FRACTION = { top: 0, left: 0, center: 0.5, bottom: 1, right: 1 };
const TOP_LEFT: Origin = { vertical: "top", horizontal: "left" };

/** Attaches a point of the popup to a point of the anchor; kept inside the window by moving it. */
export function usePopupPosition(
  {
    anchorEl,
    anchorPosition,
    anchorReference = "anchorEl",
    anchorOrigin = TOP_LEFT,
    transformOrigin = TOP_LEFT,
  }: PopupPositionProps,
  open: boolean,
) {
  const isPoint = anchorReference === "anchorPosition";
  const point = isPoint ? anchorPosition : undefined;
  // With a point, the element only says which window it is in
  const target = isPoint ? undefined : anchorEl;
  const { top, left } = point ?? {};
  const x = FRACTION[anchorOrigin.horizontal];
  const y = FRACTION[anchorOrigin.vertical];
  // Owners forget the anchor when they close the popup, which then fades out where it was
  const last = useRef<DOMRect>(undefined);
  const anchor = useMemo(() => {
    if (top != undefined && left != undefined) {
      const rect = new DOMRect(left, top, 0, 0);
      return {
        getBoundingClientRect: () => {
          last.current = rect;
          return rect;
        },
      };
    }
    const element = resolveAnchor(target);
    return {
      contextElement: element != undefined && "nodeType" in element ? element : undefined,
      getBoundingClientRect: () => {
        const rect = resolveAnchor(target)?.getBoundingClientRect();
        if (rect) {
          last.current = new DOMRect(rect.x + rect.width * x, rect.y + rect.height * y, 0, 0);
        }
        return last.current ?? new DOMRect();
      },
    };
    // Measured again each time it opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [left, open, target, top, x, y]);
  const { vertical, horizontal } = transformOrigin;
  return {
    anchor,
    side: vertical === "bottom" ? ("top" as const) : ("bottom" as const),
    sideOffset:
      vertical === "center"
        ? ({ positioner }: { positioner: { height: number } }) => -positioner.height / 2
        : 0,
    align: ({ left: "start", center: "center", right: "end" } as const)[horizontal],
    collisionPadding: 8,
    // Clear of the window's edge also where its anchor is not
    sticky: true,
    collisionAvoidance: { side: "shift", align: "shift", fallbackAxisSide: "none" } as const,
  };
}

export type CloseReason = "backdropClick" | "escapeKeyDown";

export function closeReason(reason: string): CloseReason {
  return reason === "escape-key" ? "escapeKeyDown" : "backdropClick";
}

/** What a component lets its parts be given. */
export type Style = CSSProperties & { [name: `--${string}`]: string | number | undefined };
