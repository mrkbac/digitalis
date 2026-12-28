// SPDX-License-Identifier: MPL-2.0

import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import cx from "clsx";
import {
  type ComponentPropsWithRef,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
  useRef,
} from "react";

import { Paper, type PaperProps } from "./Paper";
import { focusedWithin } from "./Popover";
import { Typography, type TypographyProps } from "./Typography";
import { useFocusReturn, useForkRef } from "./hooks";
import { type CloseReason, type DataAttributes, type TextColor, usePopupPlace } from "./shared";
import "./Dialog.css";

type ModalProps = Omit<HTMLAttributes<HTMLDivElement>, "children"> & {
  children?: ReactNode;
  /** Covers this element instead of the page. */
  container?: HTMLElement | null;
  /** Leaves the rest of the page usable. */
  disableEnforceFocus?: boolean;
  /** Stays in the page while closed. */
  keepMounted?: boolean;
  onClose?: (event: object, reason: CloseReason) => void;
  open?: boolean;
  ref?: React.Ref<HTMLDivElement>;
  slotProps?: {
    backdrop?: { className?: string };
    paper?: Partial<PaperProps> & DataAttributes;
  };
  /** 0 shows and hides it at once. */
  transitionDuration?: 0;
};

/** What a dialog and a drawer have in common: a sheet over a dimmed page. */
function Modal({
  children,
  className,
  container,
  disableEnforceFocus = false,
  keepMounted = false,
  onClose,
  open = false,
  paperClassName,
  ref,
  slotProps,
  style,
  transitionDuration,
  ...rest
}: ModalProps & { paperClassName?: string }): React.JSX.Element {
  const place = usePopupPlace();
  const popupRef = useRef<HTMLDivElement>(null);
  const setPopup = useForkRef(
    popupRef,
    useFocusReturn(open, { doc: (container ?? place.container)?.ownerDocument }),
  );
  // A press that starts in the dialog, to select text, and ends outside doesn't close it
  const pressedOutside = useRef(false);
  const { className: paperOwnClassName, ...paper } = slotProps?.paper ?? {};
  const isInstant = transitionDuration === 0;
  return (
    <BaseDialog.Root
      open={open}
      modal={!disableEnforceFocus}
      // Toasts and the page around a dialog in a container don't close it
      disablePointerDismissal
      onOpenChange={(value, details) => {
        if (value || details.reason !== "escape-key") {
          return;
        }
        const isElsewhere =
          disableEnforceFocus && popupRef.current?.contains(details.event.target as Node) !== true;
        if (onClose == undefined || isElsewhere) {
          // The key belongs to what has the focus, e.g. to clear a field
          details.cancel();
          details.allowPropagation();
          return;
        }
        onClose(details.event, "escapeKeyDown");
      }}
    >
      <BaseDialog.Portal container={container ?? place.container} keepMounted={keepMounted}>
        <BaseDialog.Viewport
          ref={ref}
          style={style}
          data-color-mode={place.mode}
          className={cx("ui-Modal", isInstant && "ui-Modal-instant", className)}
          onMouseDown={(event: MouseEvent<HTMLElement>) => {
            pressedOutside.current = event.target === event.currentTarget;
          }}
          onClick={(event: MouseEvent<HTMLElement>) => {
            if (event.target === event.currentTarget && pressedOutside.current) {
              onClose?.(event, "backdropClick");
            }
          }}
        >
          <BaseDialog.Backdrop
            forceRender
            className={cx("ui-Backdrop", slotProps?.backdrop?.className)}
          />
          <BaseDialog.Popup
            {...rest}
            ref={setPopup}
            initialFocus={() => focusedWithin(popupRef.current)}
            finalFocus={false}
            render={<Paper {...paper} />}
            className={cx(paperClassName, paperOwnClassName)}
          >
            {children}
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

export type DialogProps = ModalProps & {
  classes?: { paper?: string; paperFullScreen?: string };
  fullScreen?: boolean;
  /** As wide as `maxWidth` allows, whatever is in it. */
  fullWidth?: boolean;
  maxWidth?: "xs" | "sm" | "md" | "lg" | "xl" | false;
};

export function Dialog({
  classes,
  className,
  fullScreen = false,
  fullWidth = false,
  maxWidth = "sm",
  ...rest
}: DialogProps): React.JSX.Element {
  return (
    <Modal
      {...rest}
      className={cx("ui-Dialog", className)}
      paperClassName={cx(
        "ui-Dialog-paper",
        maxWidth !== false && `ui-Dialog-${maxWidth}`,
        fullWidth && "ui-Dialog-fullWidth",
        fullScreen && "ui-Dialog-fullScreen",
        classes?.paper,
        fullScreen && classes?.paperFullScreen,
      )}
    />
  );
}

export function DialogTitle({
  className,
  color,
  ...rest
}: Omit<HTMLAttributes<HTMLHeadingElement>, "color"> & {
  color?: TextColor;
}): React.JSX.Element {
  return (
    <BaseDialog.Title
      {...rest}
      render={<Typography component="h2" variant="h4" color={color} />}
      className={cx("ui-DialogTitle", className)}
    />
  );
}

export function DialogContent({
  className,
  ...rest
}: ComponentPropsWithRef<"div">): React.JSX.Element {
  return <div {...rest} className={cx("ui-DialogContent", className)} />;
}

export function DialogContentText({ className, ...rest }: TypographyProps): React.JSX.Element {
  return <Typography color="textSecondary" {...rest} className={className} />;
}

/** Cancel first, the main action last. */
export function DialogActions({
  className,
  ...rest
}: ComponentPropsWithRef<"div">): React.JSX.Element {
  return <div {...rest} className={cx("ui-DialogActions", className)} />;
}

export type DrawerProps = ModalProps & {
  anchor?: "left" | "right" | "bottom";
};

/** A sheet from an edge of the window. */
export function Drawer({
  anchor = "left",
  className,
  slotProps,
  ...rest
}: DrawerProps): React.JSX.Element {
  return (
    <Modal
      {...rest}
      slotProps={{ ...slotProps, paper: { square: true, ...slotProps?.paper } }}
      className={cx("ui-Drawer", className)}
      paperClassName={cx("ui-Drawer-paper", `ui-Drawer-${anchor}`)}
    />
  );
}
