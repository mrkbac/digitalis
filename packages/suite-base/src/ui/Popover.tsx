// SPDX-License-Identifier: MPL-2.0

import { Popover as BasePopover } from "@base-ui/react/popover";
import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import cx from "clsx";
import { type HTMLAttributes, type ReactNode, type Ref, useMemo, useRef } from "react";
import { createPortal } from "react-dom";

import { Paper, type PaperProps } from "./Paper";
import { useFocusReturn, useForkRef } from "./hooks";
import {
  type Anchor,
  type CloseReason,
  closeReason,
  type DataAttributes,
  type Placement,
  type PopupPositionProps,
  resolveAnchor,
  sideAndAlign,
  usePopupPlace,
  usePopupPosition,
} from "./shared";
import "./Popover.css";

export type PopoverProps = Omit<HTMLAttributes<HTMLDivElement>, "children"> &
  PopupPositionProps & {
    children?: ReactNode;
    onClose?: (event: object, reason: CloseReason) => void;
    open: boolean;
    slotProps?: { paper?: Partial<PaperProps> & DataAttributes };
  };

/** A sheet attached to a control. A click elsewhere only closes it. */
export function Popover({
  anchorEl,
  anchorOrigin,
  anchorPosition,
  anchorReference,
  children,
  className,
  onClose,
  open,
  slotProps,
  transformOrigin,
  ...rest
}: PopoverProps): React.JSX.Element {
  const { container, mode } = usePopupPlace(anchorEl);
  const position = usePopupPosition(
    { anchorEl, anchorOrigin, anchorPosition, anchorReference, transformOrigin },
    open,
  );
  const popupRef = useRef<HTMLDivElement>(null);
  const ref = useForkRef(popupRef, useFocusReturn(open, { doc: container?.ownerDocument }));
  const paper = slotProps?.paper;
  return (
    <BasePopover.Root
      open={open}
      modal
      onOpenChange={(value, details) => {
        if (!value) {
          onClose?.(details.event, closeReason(details.reason));
        }
      }}
    >
      <BasePopover.Portal container={container}>
        <BasePopover.Backdrop className="ui-Popup-shield" />
        <BasePopover.Positioner {...position} data-color-mode={mode} className="ui-Popup">
          <BasePopover.Popup
            {...rest}
            ref={ref}
            initialFocus={() => focusedWithin(popupRef.current)}
            finalFocus={false}
            render={<Paper elevation={8} {...paper} />}
            // Its content says what it is
            role="presentation"
            className={cx("ui-Popover-paper", className, paper?.className)}
          >
            {children}
            {/* Base UI keeps Tab inside only with a way out for screen readers */}
            <BasePopover.Close tabIndex={-1} className="ui-visuallyHidden">
              Close
            </BasePopover.Close>
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}

/** The field with `autoFocus`, or the popup itself: focusing its first button would open a tooltip. */
export function focusedWithin(popup: HTMLElement | null): HTMLElement | null {
  const focused = popup?.ownerDocument.activeElement;
  return popup != undefined && focused != undefined && popup.contains(focused)
    ? (focused as HTMLElement)
    : popup;
}

export type PopperProps = Omit<HTMLAttributes<HTMLDivElement>, "children"> & {
  /** A new object moves it. */
  anchorEl?: Anchor;
  children?: ReactNode;
  /** For Escape, which a menu around it leaves to it while it is open. */
  onClose?: () => void;
  open: boolean;
  /** Stays open and leaves Escape to whatever else listens. */
  ignoresEscape?: boolean;
  placement?: Placement;
  ref?: Ref<HTMLDivElement>;
};

/**
 * Places its children next to something, without taking the focus or closing by itself. On a Tooltip
 * because a Popover changes where Tab goes, also from the field it belongs to.
 */
export function Popper({
  anchorEl,
  children,
  className,
  ignoresEscape = false,
  onClose,
  open,
  placement = "bottom",
  ref,
  ...rest
}: PopperProps): React.JSX.Element {
  const { container, mode } = usePopupPlace(anchorEl);
  const popupRef = useFocusReturn<HTMLDivElement>(open, {
    doc: container?.ownerDocument,
    isModal: false,
  });
  const { side, align } = sideAndAlign(placement);
  const anchor = useMemo(
    () => (typeof anchorEl === "function" ? () => resolveAnchor(anchorEl) ?? null : anchorEl),
    [anchorEl],
  );
  return (
    <BaseTooltip.Root
      open={open}
      onOpenChange={(value, details) => {
        if (value || details.reason !== "escape-key") {
          return;
        }
        if (ignoresEscape) {
          details.cancel();
          details.allowPropagation();
        } else {
          onClose?.();
        }
      }}
    >
      <BaseTooltip.Portal container={container}>
        <BaseTooltip.Positioner
          {...rest}
          ref={ref}
          anchor={anchor}
          side={side}
          align={align}
          data-color-mode={mode}
          className={cx("ui-Popup", "ui-Popper", className)}
        >
          <BaseTooltip.Popup ref={popupRef} role="presentation" className="ui-Popper-popup">
            {children}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}

export function Portal({ children }: { children?: ReactNode }): React.ReactPortal {
  const { container } = usePopupPlace();
  return createPortal(children, container ?? document.body);
}
