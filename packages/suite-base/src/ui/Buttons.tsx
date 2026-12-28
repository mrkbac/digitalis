// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import {
  type ComponentPropsWithRef,
  createContext,
  type ElementType,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  useContext,
  useMemo,
} from "react";

import type { Color } from "./shared";
import "./Buttons.css";

export type ButtonBaseProps = Omit<ComponentPropsWithRef<"button">, "color" | "ref" | "value"> & {
  // The element depends on `component`
  ref?: React.Ref<any>;
  /** Another element: links, or things that contain buttons and so can't be one. */
  component?: ElementType;
  href?: string;
  target?: string;
  rel?: string;
  download?: boolean | string;
};

/** Something to press, without a look of its own. */
export function ButtonBase({
  className,
  component,
  disabled = false,
  href,
  onKeyDown,
  tabIndex = 0,
  type = "button",
  ...rest
}: ButtonBaseProps): React.JSX.Element {
  const Component = component ?? (href != undefined ? "a" : "button");
  const isButton = Component === "button";
  const isLink = href != undefined;
  return (
    <Component
      role={isButton || isLink || Component === "label" ? undefined : "button"}
      {...rest}
      // eslint-disable-next-line @digitalis/link-target -- the caller's
      href={href}
      type={isButton ? type : undefined}
      disabled={isButton ? disabled : undefined}
      aria-disabled={rest["aria-disabled"] ?? (!isButton && disabled ? true : undefined)}
      tabIndex={disabled ? -1 : tabIndex}
      className={cx("ui-ButtonBase", disabled && "ui-disabled", className)}
      onKeyDown={
        isButton
          ? onKeyDown
          : (event: KeyboardEvent<HTMLButtonElement>) => {
              onKeyDown?.(event);
              if (
                event.target === event.currentTarget &&
                !event.defaultPrevented &&
                !disabled &&
                ((event.key === "Enter" && !isLink) || event.key === " ")
              ) {
                event.preventDefault();
                event.currentTarget.click();
              }
            }
      }
    />
  );
}

type Size = "small" | "medium" | "large";

export type ButtonProps = ButtonBaseProps & {
  color?: Color | "inherit";
  fullWidth?: boolean;
  size?: Size;
  startIcon?: ReactNode;
  /** The one main action of a view is "contained". */
  variant?: "text" | "outlined" | "contained";
};

export function Button(props: ButtonProps): React.JSX.Element {
  const group = useContext(ButtonGroupContext);
  const {
    children,
    className,
    color = "primary",
    fullWidth = false,
    size = "medium",
    startIcon,
    variant = "text",
    ...rest
  } = { ...group, ...props };
  return (
    <ButtonBase
      {...rest}
      className={cx(
        "ui-Button",
        `ui-Button-${variant}`,
        `ui-Button-${size}`,
        `ui-Button-${color}`,
        fullWidth && "ui-fullWidth",
        className,
      )}
    >
      {startIcon != undefined && startIcon !== false && (
        <span className="ui-Button-startIcon">{startIcon}</span>
      )}
      {children}
    </ButtonBase>
  );
}

type ButtonGroupLook = Pick<ButtonProps, "color" | "size" | "variant">;
const ButtonGroupContext = createContext<ButtonGroupLook>({});

export function ButtonGroup({
  className,
  color = "primary",
  size = "medium",
  variant = "outlined",
  ...rest
}: Omit<ComponentPropsWithRef<"div">, "color"> & ButtonGroupLook): React.JSX.Element {
  const look = useMemo(() => ({ color, size, variant }), [color, size, variant]);
  return (
    <ButtonGroupContext value={look}>
      <div
        role="group"
        {...rest}
        className={cx("ui-ButtonGroup", `ui-ButtonGroup-${variant}`, className)}
      />
    </ButtonGroupContext>
  );
}

export type IconButtonProps = ButtonBaseProps & {
  color?: Color | "inherit" | "default";
  /** Lines the icon, not the button, up with the edge of what is around. */
  edge?: "start" | "end" | false;
  size?: Size;
};

export function IconButton({
  className,
  color = "default",
  edge = false,
  size = "medium",
  ...rest
}: IconButtonProps): React.JSX.Element {
  return (
    <ButtonBase
      {...rest}
      className={cx(
        "ui-IconButton",
        `ui-IconButton-${size}`,
        color !== "default" && `ui-color-${color}`,
        edge === "start" && "ui-IconButton-edgeStart",
        edge === "end" && "ui-IconButton-edgeEnd",
        className,
      )}
    />
  );
}

/** A round button that floats over what it acts on. */
export function Fab({
  className,
  size = "large",
  ...rest
}: ButtonBaseProps & { size?: Size }): React.JSX.Element {
  return <ButtonBase {...rest} className={cx("ui-Fab", `ui-Fab-${size}`, className)} />;
}

type ToggleValue = string | number | boolean | undefined;
type ToggleGroup = {
  color: Color | "standard";
  disabled: boolean;
  fullWidth: boolean;
  size: Size;
  value: unknown;
  onPick: (event: MouseEvent<HTMLElement>, value: ToggleValue) => void;
};
const ToggleGroupContext = createContext<ToggleGroup | undefined>(undefined);

export type ToggleButtonProps = Omit<ButtonBaseProps, "onChange"> & {
  onChange?: (event: MouseEvent<HTMLElement>, value: any) => void;
  /** Without a ToggleButtonGroup, which knows it from its value. */
  selected?: boolean;
  size?: Size;
  value: ToggleValue;
};

export function ToggleButton({
  className,
  disabled = false,
  onChange,
  onClick,
  selected,
  size,
  value,
  ...rest
}: ToggleButtonProps): React.JSX.Element {
  const group = useContext(ToggleGroupContext);
  const isSelected = selected ?? (group != undefined && Object.is(group.value, value));
  const pressedColor = group?.color ?? "standard";
  return (
    <ButtonBase
      {...rest}
      aria-pressed={isSelected}
      disabled={disabled || group?.disabled === true}
      className={cx(
        "ui-ToggleButton",
        `ui-ToggleButton-${size ?? group?.size ?? "medium"}`,
        group && "ui-ToggleButtonGroup-grouped",
        group?.fullWidth === true && "ui-fullWidth",
        isSelected && "ui-selected",
        isSelected && pressedColor !== "standard" && `ui-ToggleButton-${pressedColor}`,
        className,
      )}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) {
          onChange?.(event, value);
          group?.onPick(event, value);
        }
      }}
    />
  );
}

export type ToggleButtonGroupProps = Omit<ComponentPropsWithRef<"div">, "color" | "onChange"> & {
  color?: Color | "standard";
  disabled?: boolean;
  fullWidth?: boolean;
  /** `null` when the selected button is pressed again. */
  onChange?: (event: MouseEvent<HTMLElement>, value: any) => void;
  orientation?: "horizontal" | "vertical";
  size?: Size;
  value: unknown;
};

const ARROW_STEPS: { [key: string]: number | undefined } = {
  ArrowLeft: -1,
  ArrowUp: -1,
  ArrowRight: 1,
  ArrowDown: 1,
};

/** A segmented control: one track, and a raised pill that slides to the selected button. */
export function ToggleButtonGroup({
  className,
  color = "standard",
  disabled = false,
  fullWidth = false,
  onChange,
  onKeyDown,
  orientation = "horizontal",
  size = "medium",
  value,
  ...rest
}: ToggleButtonGroupProps): React.JSX.Element {
  const group = useMemo<ToggleGroup>(
    () => ({
      color,
      disabled,
      fullWidth,
      size,
      value,
      onPick: (event, picked) => {
        onChange?.(event, Object.is(picked, value) ? null : picked);
      },
    }),
    [color, disabled, fullWidth, onChange, size, value],
  );
  return (
    <ToggleGroupContext value={group}>
      <div
        role="group"
        {...rest}
        onKeyDown={(event) => {
          onKeyDown?.(event);
          const step = ARROW_STEPS[event.key];
          if (step == undefined || event.defaultPrevented) {
            return;
          }
          const buttons = [
            ...event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled)"),
          ];
          const index = buttons.indexOf(event.target as HTMLElement);
          if (index >= 0) {
            event.preventDefault();
            buttons.at((index + step) % buttons.length)?.focus();
          }
        }}
        className={cx(
          "ui-ToggleButtonGroup",
          orientation === "vertical" && "ui-vertical",
          fullWidth && "ui-fullWidth",
          className,
        )}
      />
    </ToggleGroupContext>
  );
}
