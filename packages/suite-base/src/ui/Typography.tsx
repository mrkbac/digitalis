// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import type { ComponentPropsWithRef, ElementType } from "react";

import type { TextVariant } from "@digitalis/theme";

import { type TextColor, textColorClass } from "./shared";
import "./Typography.css";

export type TypographyProps = Omit<ComponentPropsWithRef<"div">, "color" | "ref"> & {
  // The element depends on `component`
  ref?: React.Ref<any>;
  align?: "left" | "center" | "right";
  color?: TextColor;
  component?: ElementType;
  /** Some space below. */
  gutterBottom?: boolean;
  /** One line, cut off with "…". */
  noWrap?: boolean;
  variant?: TextVariant | "inherit";
};

/** Not `<p>` or `<h1>`, which may not hold the blocks that are put in here. */
const ELEMENTS: Record<TextVariant | "inherit", ElementType> = {
  h1: "div",
  h2: "div",
  h3: "div",
  h4: "div",
  h5: "div",
  h6: "div",
  subtitle1: "div",
  subtitle2: "div",
  body1: "div",
  body2: "div",
  inherit: "div",
  button: "span",
  caption: "span",
  overline: "span",
};

export function Typography({
  align,
  className,
  color,
  component,
  gutterBottom = false,
  noWrap = false,
  variant = "body1",
  ...rest
}: TypographyProps): React.JSX.Element {
  const Component = component ?? ELEMENTS[variant];
  return (
    <Component
      {...rest}
      className={cx(
        "ui-Typography",
        `ui-Typography-${variant}`,
        textColorClass(color),
        align && `ui-Typography-${align}`,
        noWrap && "ui-Typography-noWrap",
        gutterBottom && "ui-Typography-gutterBottom",
        className,
      )}
    />
  );
}

export type LinkProps = Omit<ComponentPropsWithRef<"a">, "color"> & {
  color?: TextColor;
  component?: ElementType;
  underline?: "none" | "hover" | "always";
  variant?: TextVariant | "inherit";
};

/** Underlined instead of orange, which marks the time, the main action and the selection. */
export function Link({
  className,
  color = "inherit",
  component = "a",
  underline = "always",
  variant = "inherit",
  ...rest
}: LinkProps): React.JSX.Element {
  return (
    <Typography
      {...(rest as TypographyProps)}
      component={component}
      variant={variant}
      color={color}
      className={cx("ui-Link", `ui-Link-${underline}`, className)}
    />
  );
}
