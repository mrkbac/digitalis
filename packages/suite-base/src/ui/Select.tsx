// SPDX-License-Identifier: MPL-2.0

import { Select as BaseSelect } from "@base-ui/react/select";
import cx from "clsx";
import {
  Children,
  type ComponentPropsWithRef,
  Fragment,
  type HTMLAttributes,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";

import type { InputVariant } from "./Inputs";
import type { MenuItemProps } from "./Menu";
import { Paper, type PaperProps } from "./Paper";
import { DenseContext, MenuKindContext } from "./menuKind";
import { type DataAttributes, usePopupPlace } from "./shared";
import "./Inputs.css";
import "./Popover.css";
import "./Menu.css";
import "./Select.css";

export type SelectChangeEvent<T = string> = { target: { value: T; name?: string } };

export type SelectProps<T> = Omit<
  ComponentPropsWithRef<"div">,
  "children" | "defaultValue" | "onChange"
> & {
  /** Attributes of the list that opens. */
  MenuProps?: {
    /** Off when something else in the list takes the focus, such as a search field. */
    autoFocus?: boolean;
    slotProps?: {
      list?: HTMLAttributes<HTMLElement> & { dense?: boolean };
      paper?: Partial<PaperProps> & DataAttributes;
    };
  };
  /** Attributes of what shows the value and opens the list. */
  SelectDisplayProps?: HTMLAttributes<HTMLElement> & DataAttributes;
  /** MenuItems, whose `value` each stands for a choice. */
  children?: ReactNode;
  color?: "primary" | "secondary";
  disableUnderline?: boolean;
  disabled?: boolean;
  /** Shows the choice whose value is "". */
  displayEmpty?: boolean;
  error?: boolean;
  fullWidth?: boolean;
  inputProps?: HTMLAttributes<HTMLElement> & DataAttributes;
  /** The element that names it. */
  labelId?: string;
  name?: string;
  onChange?: (event: SelectChangeEvent<T>) => void;
  onClose?: () => void;
  onOpen?: () => void;
  open?: boolean;
  readOnly?: boolean;
  /** What to show for the value, instead of the content of its MenuItem. */
  renderValue?: (value: T) => ReactNode;
  size?: "small" | "medium";
  value?: T;
  variant?: InputVariant;
};

export function Select<T = any>({
  MenuProps,
  SelectDisplayProps,
  children,
  className,
  color: _color,
  disableUnderline: _disableUnderline,
  disabled = false,
  displayEmpty: _displayEmpty,
  error = false,
  fullWidth = false,
  id,
  inputProps,
  labelId,
  name,
  onChange,
  onClose,
  onOpen,
  open,
  readOnly,
  renderValue,
  size = "medium",
  value,
  variant = "outlined",
  "aria-describedby": describedBy,
  "aria-label": label,
  ...rest
}: SelectProps<T>): React.JSX.Element {
  const { container, mode } = usePopupPlace();
  const { dense = false, className: listClassName, ...list } = MenuProps?.slotProps?.list ?? {};
  const { className: paperClassName, ...paper } = MenuProps?.slotProps?.paper ?? {};
  const shown = renderValue
    ? renderValue(value as T)
    : menuItems(children).find((item) => item.props.value === value)?.props.children;
  return (
    <BaseSelect.Root
      value={value ?? null}
      disabled={disabled}
      name={name}
      open={open}
      readOnly={readOnly}
      onOpenChange={(isOpen) => {
        if (isOpen) {
          onOpen?.();
        } else {
          onClose?.();
        }
      }}
      onValueChange={(picked) => {
        onChange?.({ target: { value: picked as T, name } });
      }}
    >
      <div
        {...rest}
        className={cx(
          "ui-InputBase",
          "ui-Select",
          variant === "standard" && "ui-Input",
          variant === "filled" && "ui-FilledInput",
          variant === "outlined" && "ui-OutlinedInput",
          size === "small" && "ui-InputBase-sizeSmall",
          fullWidth && "ui-fullWidth",
          error && "ui-error",
          disabled && "ui-disabled",
          className,
        )}
      >
        <BaseSelect.Trigger
          aria-describedby={describedBy}
          aria-label={label}
          aria-labelledby={labelId}
          {...inputProps}
          {...SelectDisplayProps}
          id={id}
          className={cx("ui-Select-select", "ui-InputBase-input", SelectDisplayProps?.className)}
        >
          {/* Something with a height, for a value without a text */}
          {shown == undefined || shown === "" ? "\u200b" : shown}
        </BaseSelect.Trigger>
        <svg className="ui-Select-icon" viewBox="0 0 24 24" aria-hidden>
          <path d="M7 10l5 5 5-5z" />
        </svg>
      </div>
      <BaseSelect.Portal container={container}>
        <BaseSelect.Positioner
          alignItemWithTrigger={false}
          align="center"
          collisionPadding={8}
          data-color-mode={mode}
          className="ui-Popup"
        >
          <BaseSelect.Popup
            {...list}
            render={<Paper elevation={8} {...paper} />}
            className={cx(
              "ui-Popover-paper",
              "ui-Menu",
              "ui-Select-menu",
              dense && "ui-Menu-dense",
              paperClassName,
              listClassName,
            )}
          >
            <MenuKindContext value="select">
              <DenseContext value={dense}>{children}</DenseContext>
            </MenuKindContext>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  );
}

/** The MenuItems in `children`, also those in fragments. */
function menuItems(children: ReactNode): ReactElement<MenuItemProps>[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<MenuItemProps>(child)) {
      return [];
    }
    return child.type === Fragment ? menuItems(child.props.children) : [child];
  });
}
