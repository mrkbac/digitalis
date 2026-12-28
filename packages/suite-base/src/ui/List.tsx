// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { type ComponentPropsWithRef, type ElementType, type ReactNode, useContext } from "react";

import { ButtonBase, type ButtonBaseProps } from "./Buttons";
import { Typography, type TypographyProps } from "./Typography";
import { DenseContext } from "./menuKind";
import "./List.css";

export function List({
  className,
  dense = false,
  disablePadding = false,
  ...rest
}: ComponentPropsWithRef<"ul"> & {
  dense?: boolean;
  disablePadding?: boolean;
}): React.JSX.Element {
  return (
    <DenseContext value={dense}>
      <ul {...rest} className={cx("ui-List", !disablePadding && "ui-List-padding", className)} />
    </DenseContext>
  );
}

export function ListItem({
  children,
  className,
  dense: denseProp,
  disableGutters = false,
  disablePadding = false,
  divider = false,
  secondaryAction,
  ...rest
}: ComponentPropsWithRef<"li"> & {
  dense?: boolean;
  disableGutters?: boolean;
  /** For an item that holds a ListItemButton. */
  disablePadding?: boolean;
  /** A line below. */
  divider?: boolean;
  /** At the end of the row, apart from what a click on the row does. */
  secondaryAction?: ReactNode;
}): React.JSX.Element {
  const inherited = useContext(DenseContext);
  const dense = denseProp ?? inherited;
  const hasAction = secondaryAction != undefined && secondaryAction !== false;
  return (
    <DenseContext value={dense}>
      <li
        {...rest}
        className={cx(
          "ui-ListItem",
          dense && "ui-ListItem-dense",
          !disablePadding && "ui-ListItem-padding",
          !disablePadding && !disableGutters && "ui-ListItem-gutters",
          divider && "ui-ListItem-divider",
          hasAction && "ui-ListItem-secondaryAction",
          className,
        )}
      >
        {children}
        {hasAction && <div className="ui-ListItemSecondaryAction">{secondaryAction}</div>}
      </li>
    </DenseContext>
  );
}

export type ListItemButtonProps = ButtonBaseProps & {
  disableGutters?: boolean;
  divider?: boolean;
  selected?: boolean;
};

/** A row to press: rounded, and clear of the list's edges, as in menus. */
export function ListItemButton({
  className,
  component = "div",
  disableGutters = false,
  divider = false,
  selected = false,
  ...rest
}: ListItemButtonProps): React.JSX.Element {
  const dense = useContext(DenseContext);
  return (
    <ButtonBase
      {...rest}
      component={rest.href != undefined ? "a" : component}
      className={cx(
        "ui-ListItemButton",
        dense && "ui-ListItemButton-dense",
        !disableGutters && "ui-ListItemButton-gutters",
        divider && "ui-ListItem-divider",
        selected && "ui-selected",
        className,
      )}
    />
  );
}

export function ListItemIcon({
  className,
  ...rest
}: ComponentPropsWithRef<"div">): React.JSX.Element {
  return <div {...rest} className={cx("ui-ListItemIcon", className)} />;
}

export function ListItemText({
  children,
  className,
  disableTypography = false,
  inset = false,
  primary = children,
  secondary,
  slotProps,
  ...rest
}: ComponentPropsWithRef<"div"> & {
  /** Uses `primary` and `secondary` as they are. */
  disableTypography?: boolean;
  /** Lines up with items that have an icon. */
  inset?: boolean;
  primary?: ReactNode;
  secondary?: ReactNode;
  slotProps?: { primary?: TypographyProps; secondary?: TypographyProps };
}): React.JSX.Element {
  const dense = useContext(DenseContext);
  const hasPrimary = primary != undefined && primary !== false;
  const hasSecondary = secondary != undefined && secondary !== false && secondary !== "";
  return (
    <div
      {...rest}
      className={cx(
        "ui-ListItemText",
        inset && "ui-ListItemText-inset",
        dense && "ui-ListItemText-dense",
        hasPrimary && hasSecondary && "ui-ListItemText-multiline",
        className,
      )}
    >
      {disableTypography
        ? primary
        : hasPrimary && (
            <Typography
              component="span"
              variant={dense ? "body2" : "body1"}
              {...slotProps?.primary}
              className={cx("ui-ListItemText-primary", slotProps?.primary?.className)}
            >
              {primary}
            </Typography>
          )}
      {disableTypography
        ? secondary
        : hasSecondary && (
            <Typography
              variant="body2"
              color="textSecondary"
              {...slotProps?.secondary}
              className={cx("ui-ListItemText-secondary", slotProps?.secondary?.className)}
            >
              {secondary}
            </Typography>
          )}
    </div>
  );
}

export function ListSubheader({
  className,
  component: Component = "li",
  disableGutters = false,
  disableSticky = true,
  ...rest
}: Omit<ComponentPropsWithRef<"li">, "ref"> & {
  component?: ElementType;
  disableGutters?: boolean;
  disableSticky?: boolean;
}): React.JSX.Element {
  return (
    <Component
      {...rest}
      className={cx(
        "ui-ListSubheader",
        !disableGutters && "ui-ListSubheader-gutters",
        !disableSticky && "ui-ListSubheader-sticky",
        className,
      )}
    />
  );
}

export function Divider({
  className,
  flexItem = false,
  orientation = "horizontal",
  variant = "fullWidth",
  ...rest
}: ComponentPropsWithRef<"hr"> & {
  /** As high as the row it is in. */
  flexItem?: boolean;
  orientation?: "horizontal" | "vertical";
  variant?: "fullWidth" | "middle" | "inset";
}): React.JSX.Element {
  return (
    <hr
      aria-orientation={orientation === "vertical" ? "vertical" : undefined}
      {...rest}
      className={cx(
        "ui-Divider",
        orientation === "vertical" && "ui-Divider-vertical",
        variant !== "fullWidth" && `ui-Divider-${variant}`,
        flexItem && "ui-Divider-flexItem",
        className,
      )}
    />
  );
}
