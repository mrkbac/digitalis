// SPDX-License-Identifier: MPL-2.0

import { Menu as BaseMenu } from "@base-ui/react/menu";
import cx from "clsx";
import {
  type ComponentPropsWithRef,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
} from "react";

import { ButtonBase, type ButtonBaseProps } from "./Buttons";
import { Paper, type PaperProps } from "./Paper";
import { SelectOption } from "./SelectOption";
import { useFocusReturn } from "./hooks";
import { DenseContext, MenuKindContext } from "./menuKind";
import {
  type CloseReason,
  closeReason,
  type DataAttributes,
  type PopupPositionProps,
  usePopupPlace,
  usePopupPosition,
} from "./shared";
import "./Popover.css";
import "./Menu.css";

export type MenuProps = Omit<HTMLAttributes<HTMLDivElement>, "children"> &
  PopupPositionProps & {
    children?: ReactNode;
    disableRestoreFocus?: boolean;
    /** Open, but neither seen nor in the way of the pointer. */
    isInvisible?: boolean;
    onClose?: (event: object, reason: CloseReason) => void;
    open: boolean;
    slotProps?: {
      list?: Omit<HTMLAttributes<HTMLElement>, "children"> & { dense?: boolean };
      paper?: Partial<PaperProps> & DataAttributes;
      /** After it has faded out. */
      transition?: { onExited?: () => void };
    };
  };

const BOTTOM_LEFT = { vertical: "bottom", horizontal: "left" } as const;

/** The actions of a control. Items don't close it: `onClose` and their own `onClick` decide. */
export function Menu({
  anchorEl,
  anchorOrigin = BOTTOM_LEFT,
  anchorPosition,
  anchorReference,
  children,
  className,
  disableRestoreFocus = false,
  isInvisible = false,
  onClose,
  open,
  slotProps,
  transformOrigin,
  ...rest
}: MenuProps): React.JSX.Element {
  const { container, mode } = usePopupPlace(anchorEl);
  const position = usePopupPosition(
    { anchorEl, anchorOrigin, anchorPosition, anchorReference, transformOrigin },
    open,
  );
  const popupRef = useFocusReturn<HTMLDivElement>(open, {
    doc: container?.ownerDocument,
    isDisabled: disableRestoreFocus,
  });
  const { dense = false, className: listClassName, ...list } = slotProps?.list ?? {};
  const { className: paperClassName, ...paper } = slotProps?.paper ?? {};
  return (
    <BaseMenu.Root
      open={open}
      // As a modal it has another layer that takes the pointer, besides the shield
      modal={!isInvisible}
      // It would move the focus, e.g. out of a search field in the menu
      highlightItemOnHover={false}
      onOpenChange={(value, details) => {
        if (!value) {
          onClose?.(details.event, closeReason(details.reason));
        }
      }}
      onOpenChangeComplete={(value) => {
        if (!value) {
          slotProps?.transition?.onExited?.();
        }
      }}
    >
      <BaseMenu.Portal container={container}>
        <BaseMenu.Backdrop
          className={cx("ui-Popup-shield", isInvisible && "ui-invisible")}
          onContextMenu={rest.onContextMenu}
          // It would take the focus from where the closing menu has just returned it to
          onMouseDown={(event) => {
            event.preventDefault();
          }}
        />
        <BaseMenu.Positioner
          {...position}
          data-color-mode={mode}
          className={cx("ui-Popup", isInvisible && "ui-invisible")}
        >
          <BaseMenu.Popup
            {...rest}
            {...list}
            ref={popupRef}
            finalFocus={false}
            render={<Paper elevation={8} {...paper} />}
            className={cx(
              "ui-Popover-paper",
              "ui-Menu",
              dense && "ui-Menu-dense",
              className,
              paperClassName,
              listClassName,
            )}
          >
            <MenuKindContext value="menu">
              <DenseContext value={dense}>{children}</DenseContext>
            </MenuKindContext>
            <FocusFirstItem />
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

/** Opened from the keyboard, a menu starts at its first item. */
function FocusFirstItem(): React.JSX.Element {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const popup = ref.current?.parentElement;
    if (popup?.ownerDocument.querySelector(":focus-visible") == undefined) {
      return;
    }
    // Once the popup itself has got the focus
    const onFocus = (event: FocusEvent) => {
      if (event.target === popup) {
        popup.querySelector<HTMLElement>('[role^="menuitem"]:not([data-disabled])')?.focus();
      }
    };
    popup.addEventListener("focus", onFocus, { once: true });
    return () => {
      popup.removeEventListener("focus", onFocus);
    };
  }, []);
  return <span ref={ref} hidden />;
}

export type MenuItemProps = Omit<ButtonBaseProps, "onClick" | "type"> & {
  dense?: boolean;
  onClick?: (event: React.MouseEvent<HTMLLIElement>) => void;
  selected?: boolean;
  /** In a Select, what picking the item means. */
  value?: unknown;
};

/** A row of a Menu, a MenuList or a Select. */
export function MenuItem({
  className,
  dense = false,
  selected = false,
  value,
  ...rest
}: MenuItemProps): React.JSX.Element {
  const kind = useContext(MenuKindContext);
  const isTouch = useRef(false);
  const names = cx(
    "ui-MenuItem",
    dense && "ui-MenuItem-dense",
    selected && "ui-selected",
    className,
  );
  if (kind === "select") {
    return (
      <SelectOption {...(rest as HTMLAttributes<HTMLElement>)} value={value} className={names} />
    );
  }
  if (kind === "menu") {
    const {
      component: Component,
      href,
      target,
      rel,
      download,
      disabled,
      type: _type,
      ...props
    } = rest as ButtonBaseProps;
    const Element = Component ?? (href != undefined ? "a" : undefined);
    return (
      <BaseMenu.Item
        disabled={disabled}
        closeOnClick={false}
        onPointerDown={(event) => {
          isTouch.current = event.pointerType === "touch";
        }}
        // Focused by a tap, the item may take the focus back from a field that the tap has opened.
        // A mouse press does focus it: the keyboard goes on from there.
        onMouseDown={(event) => {
          if (isTouch.current) {
            event.preventDefault();
          }
        }}
        {...(props as HTMLAttributes<HTMLElement>)}
        render={
          Element != undefined ? (
            <Element href={href} target={target} rel={rel} download={download} />
          ) : undefined
        }
        className={names}
      />
    );
  }
  return (
    <ButtonBase
      component="li"
      role="menuitem"
      tabIndex={-1}
      {...(rest as ButtonBaseProps)}
      className={names}
    />
  );
}

/** A menu that is always there: arrow keys move between its items. */
export function MenuList({
  className,
  dense = false,
  onKeyDown,
  ref,
  ...rest
}: ComponentPropsWithRef<"ul"> & { dense?: boolean }): React.JSX.Element {
  const typed = useRef({ text: "", time: 0 });
  return (
    <ul
      role="menu"
      tabIndex={-1}
      {...rest}
      ref={ref}
      className={cx("ui-Menu", "ui-MenuList", dense && "ui-Menu-dense", className)}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (!event.defaultPrevented) {
          moveFocus(event, typed.current);
        }
      }}
    />
  );
}

const ITEMS = ':is([role^="menuitem"], [role="option"]):not([aria-disabled="true"], :disabled)';

/** Moves to another item for arrow keys, Home, End and typed text; disabled items are skipped. */
export function moveFocus(
  event: KeyboardEvent<HTMLElement>,
  typed: { text: string; time: number },
): void {
  const { key, currentTarget, target } = event;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    return;
  }
  const items = [...currentTarget.querySelectorAll<HTMLElement>(ITEMS)];
  const index = items.indexOf(currentTarget.ownerDocument.activeElement as HTMLElement);
  let next: HTMLElement | undefined;
  if (key === "ArrowDown") {
    next = items[(index + 1) % items.length];
  } else if (key === "ArrowUp") {
    next = items.at(index <= 0 ? -1 : index - 1);
  } else if (key === "Home") {
    next = items[0];
  } else if (key === "End") {
    next = items.at(-1);
  } else if (key.length === 1 && key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey) {
    typed.text = event.timeStamp - typed.time > 500 ? key : typed.text + key;
    typed.time = event.timeStamp;
    const text = typed.text.toLowerCase();
    next = items.find((item) => item.textContent.trim().toLowerCase().startsWith(text));
  } else {
    return;
  }
  if (next) {
    event.preventDefault();
    next.focus();
  }
}
