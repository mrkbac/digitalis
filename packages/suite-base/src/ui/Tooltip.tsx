// SPDX-License-Identifier: MPL-2.0

import { Tooltip as BaseTooltip } from "@base-ui/react/tooltip";
import cx from "clsx";
import {
  cloneElement,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
  type Ref,
  type TouchEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import { type Anchor, type Placement, sideAndAlign, usePopupPlace } from "./shared";
import "./Tooltip.css";

type TriggerProps = HTMLAttributes<HTMLElement> & { ref?: Ref<any>; title?: string };

export type TooltipProps = Omit<HTMLAttributes<HTMLElement>, "title" | "children"> & {
  /** Where to point, when that isn't the child: a new object moves the tooltip. */
  anchorEl?: Anchor;
  arrow?: boolean;
  /** What it explains. Gets the tooltip's text as its name, if it has none. */
  children: ReactElement<any>;
  classes?: { popper?: string; tooltip?: string };
  /** The text adds to the child's own name, rather than being it. */
  describeChild?: boolean;
  disableFocusListener?: boolean;
  disableHoverListener?: boolean;
  /** Closes when the pointer leaves the child, even onto the tooltip. */
  disableInteractive?: boolean;
  disableTouchListener?: boolean;
  enterDelay?: number;
  /** How long a finger rests on the child until the tooltip shows. */
  enterTouchDelay?: number;
  followCursor?: boolean;
  /** How long it stays after the finger is lifted. */
  leaveTouchDelay?: number;
  /** Space between the child and the tooltip, in pixels. */
  offset?: number;
  onClose?: () => void;
  onOpen?: () => void;
  open?: boolean;
  placement?: Placement;
  ref?: Ref<any>;
  /** Nothing shows without it. */
  title: ReactNode;
  /** Shows and hides at once. */
  instant?: boolean;
};

/**
 * Shows on hover and keyboard focus, and on a touch screen while a finger rests on the child.
 */
export function Tooltip({
  anchorEl,
  arrow = true,
  children,
  classes,
  className,
  describeChild = false,
  disableFocusListener = false,
  disableHoverListener = false,
  disableInteractive = false,
  disableTouchListener = false,
  enterDelay = 100,
  enterTouchDelay = 700,
  followCursor = false,
  instant = false,
  leaveTouchDelay = 1500,
  offset = arrow ? 10 : 8,
  onClose,
  onOpen,
  open: openProp,
  placement = "bottom",
  ref,
  title,
  ...rest
}: TooltipProps): React.JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  const isEmpty = title == undefined || title === "" || title === false;
  const open = !isEmpty && (openProp ?? isOpen);
  const { container, mode } = usePopupPlace();
  const id = useId();

  const setOpen = (value: boolean) => {
    setIsOpen(value);
    if (value) {
      onOpen?.();
    } else {
      onClose?.();
    }
  };
  const touch = useLongPress(setOpen, { enterTouchDelay, leaveTouchDelay });

  // Escape closes it, and also does what it does without a tooltip. An open tooltip would take the
  // key from the dialog around it, so it goes before Base UI sees the key.
  const latestSetOpen = useRef(setOpen);
  useEffect(() => {
    latestSetOpen.current = setOpen;
  });
  useEffect(() => {
    if (!open) {
      return;
    }
    const doc = container?.ownerDocument ?? document;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        flushSync(() => {
          latestSetOpen.current(false);
        });
      }
    };
    doc.addEventListener("keydown", onKeyDown, true);
    return () => {
      doc.removeEventListener("keydown", onKeyDown, true);
    };
  }, [container, open]);

  const child = children.props as TriggerProps;
  const text = typeof title === "string" && title !== "" ? title : undefined;
  const props: TriggerProps = { ...rest, className: cx(className, child.className) || undefined };
  if (describeChild) {
    // The browser's own tooltip would show on top of an open one
    props.title = child.title ?? (open || disableHoverListener ? undefined : text);
    props["aria-describedby"] = child["aria-describedby"] ?? (open ? id : undefined);
  } else {
    props["aria-label"] = child["aria-label"] ?? text;
    if (open && text == undefined) {
      props["aria-labelledby"] = child["aria-labelledby"] ?? id;
    }
  }
  if (!disableTouchListener) {
    props.onTouchStart = (event: TouchEvent<HTMLElement>) => {
      child.onTouchStart?.(event);
      if (!isEmpty) {
        touch.start();
      }
    };
    props.onTouchEnd = (event: TouchEvent<HTMLElement>) => {
      child.onTouchEnd?.(event);
      touch.end();
    };
    // The browser takes the finger over, to scroll
    props.onTouchCancel = (event: TouchEvent<HTMLElement>) => {
      child.onTouchCancel?.(event);
      touch.end();
    };
  }

  const { side, align } = sideAndAlign(placement);
  return (
    <BaseTooltip.Root
      open={open}
      disableHoverablePopup={disableInteractive}
      trackCursorAxis={followCursor ? "both" : "none"}
      onOpenChange={(value, details) => {
        if (
          (value && isEmpty) ||
          (disableHoverListener && details.reason === "trigger-hover") ||
          (disableFocusListener && details.reason === "trigger-focus")
        ) {
          details.cancel();
          return;
        }
        if (details.reason === "escape-key") {
          // Only one that its owner keeps open gets here
          details.cancel();
          details.allowPropagation();
          return;
        }
        setOpen(value);
      }}
    >
      <BaseTooltip.Trigger
        ref={ref}
        delay={enterDelay}
        // It may say what the next click does
        closeOnClick={false}
        render={cloneElement(children, props)}
      />
      {!isEmpty && (
        <BaseTooltip.Portal container={container}>
          <BaseTooltip.Positioner
            side={side}
            align={align}
            sideOffset={offset}
            collisionPadding={8}
            // A function would be asked only once
            anchor={typeof anchorEl === "function" ? undefined : anchorEl}
            data-color-mode={mode}
            className={cx("ui-Tooltip", classes?.popper)}
          >
            <BaseTooltip.Popup
              id={id}
              role="tooltip"
              className={cx(
                "ui-Tooltip-tooltip",
                instant && "ui-Tooltip-instant",
                classes?.tooltip,
              )}
            >
              {arrow && <BaseTooltip.Arrow className="ui-Tooltip-arrow" />}
              {title}
            </BaseTooltip.Popup>
          </BaseTooltip.Positioner>
        </BaseTooltip.Portal>
      )}
    </BaseTooltip.Root>
  );
}

/** Base UI leaves touch out; on a phone, a long press is the only way to a button's name. */
function useLongPress(
  setOpen: (open: boolean) => void,
  { enterTouchDelay, leaveTouchDelay }: { enterTouchDelay: number; leaveTouchDelay: number },
): { start: () => void; end: () => void } {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const isShown = useRef(false);
  const latestSetOpen = useRef(setOpen);
  useEffect(() => {
    latestSetOpen.current = setOpen;
  });
  useEffect(
    () => () => {
      clearTimeout(timer.current);
    },
    [],
  );
  return {
    start: () => {
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        isShown.current = true;
        latestSetOpen.current(true);
      }, enterTouchDelay);
    },
    end: () => {
      clearTimeout(timer.current);
      if (isShown.current) {
        timer.current = setTimeout(() => {
          isShown.current = false;
          latestSetOpen.current(false);
        }, leaveTouchDelay);
      }
    },
  };
}
