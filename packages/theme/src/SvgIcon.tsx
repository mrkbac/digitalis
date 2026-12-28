// SPDX-License-Identifier: MPL-2.0

import type { Ref, SVGProps } from "react";

import "./SvgIcon.css";

export type SvgIconColor =
  | "inherit"
  | "action"
  | "disabled"
  | "primary"
  | "secondary"
  | "error"
  | "warning"
  | "info"
  | "success";

export type SvgIconProps = Omit<SVGProps<SVGSVGElement>, "color" | "fontSize" | "ref"> & {
  color?: SvgIconColor;
  /** 16, 20 or 32 px, or the size of the text around it. */
  fontSize?: "inherit" | "small" | "medium" | "large";
  /** Any CSS color, for icons that stand for a colored thing. */
  htmlColor?: string;
  /** Name for screen readers. Without it, the icon is decoration. */
  titleAccess?: string;
  ref?: Ref<SVGSVGElement>;
};

export function SvgIcon({
  children,
  className,
  color = "inherit",
  fontSize = "medium",
  htmlColor,
  style,
  titleAccess,
  viewBox = "0 0 24 24",
  ...rest
}: SvgIconProps): React.JSX.Element {
  let names = `ui-SvgIcon ui-SvgIcon-${fontSize}`;
  if (color !== "inherit") {
    names += ` ui-SvgIcon-${color}`;
  }
  if (className) {
    names += ` ${className}`;
  }
  return (
    <svg
      aria-hidden={titleAccess == undefined ? true : undefined}
      focusable="false"
      role={titleAccess == undefined ? undefined : "img"}
      viewBox={viewBox}
      {...rest}
      className={names}
      // `color` as a style, because any color rule would win over the attribute.
      style={htmlColor == undefined ? style : { color: htmlColor, ...style }}
    >
      {children}
      {titleAccess == undefined ? undefined : <title>{titleAccess}</title>}
    </svg>
  );
}
