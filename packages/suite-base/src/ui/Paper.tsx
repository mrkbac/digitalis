// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import type { ComponentPropsWithRef, ElementType, ReactNode } from "react";

import { ButtonBase, type ButtonBaseProps } from "./Buttons";
import { Typography } from "./Typography";
import "./Paper.css";

export type PaperProps = Omit<ComponentPropsWithRef<"div">, "ref"> & {
  // The element depends on `component`
  ref?: React.Ref<any>;
  component?: ElementType;
  /** 0 lies flat, everything above floats. */
  elevation?: number;
  square?: boolean;
  type?: "button";
  variant?: "elevation" | "outlined";
};

/** The surface of everything that lies above the page. */
export function Paper({
  className,
  component: Component = "div",
  elevation = 2,
  square = false,
  variant = "elevation",
  ...rest
}: PaperProps): React.JSX.Element {
  return (
    <Component
      {...rest}
      className={cx(
        "ui-Paper",
        !square && "ui-Paper-rounded",
        variant === "outlined" ? "ui-Paper-outlined" : elevation > 0 && "ui-Paper-elevated",
        className,
      )}
    />
  );
}

export function Card({ className, ...rest }: PaperProps): React.JSX.Element {
  return <Paper variant="outlined" {...rest} className={cx("ui-Card", className)} />;
}

export function CardContent({
  className,
  ...rest
}: ComponentPropsWithRef<"div">): React.JSX.Element {
  return <div {...rest} className={cx("ui-CardContent", className)} />;
}

export function CardActionArea({ className, ...rest }: ButtonBaseProps): React.JSX.Element {
  return <ButtonBase {...rest} className={cx("ui-CardActionArea", className)} />;
}

export function CardMedia({
  className,
  image,
  ...rest
}: {
  image: string;
  alt: string;
  className?: string;
}): React.JSX.Element {
  return <img {...rest} src={image} className={cx("ui-CardMedia", className)} />;
}

export function CardHeader({
  action,
  className,
  subheader,
  title,
  ...rest
}: Omit<ComponentPropsWithRef<"div">, "title"> & {
  action?: ReactNode;
  subheader?: ReactNode;
  title?: ReactNode;
}): React.JSX.Element {
  return (
    <div {...rest} className={cx("ui-CardHeader", className)}>
      <div className="ui-CardHeader-content">
        <Typography variant="h6">{title}</Typography>
        {subheader != undefined && (
          <Typography variant="body2" color="textSecondary">
            {subheader}
          </Typography>
        )}
      </div>
      {action != undefined && <div className="ui-CardHeader-action">{action}</div>}
    </div>
  );
}

/** A bar across the page. */
export function AppBar({ className, ...rest }: ComponentPropsWithRef<"header">): React.JSX.Element {
  return <header {...rest} className={cx("ui-AppBar", className)} />;
}
