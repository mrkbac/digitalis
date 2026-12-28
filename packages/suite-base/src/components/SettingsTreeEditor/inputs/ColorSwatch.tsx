// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";

import { parseColor, toHex6 } from "@digitalis/suite-base/util/parseColor";
import { Theme, useTheme } from "@digitalis/theme";

import classes from "./ColorSwatch.module.css";

function calculateBorderColor(theme: Theme, color: string): string {
  const parsedColor = parseColor(color);
  return parsedColor.isValid()
    ? theme.palette.getContrastText(toHex6(parsedColor))
    : theme.palette.text.primary;
}

type ColorSwatchProps = {
  color: string;
  size?: "small" | "medium" | "large";
} & React.HTMLAttributes<HTMLDivElement>;

export function ColorSwatch(props: ColorSwatchProps): React.JSX.Element {
  const { color, size = "medium", className, ...rest } = props;
  const theme = useTheme();

  return (
    <div
      className={cx(
        classes.root,
        size === "small" && classes.sizeSmall,
        size === "medium" && classes.sizeMedium,
        size === "large" && classes.sizeLarge,
        className,
      )}
      {...rest}
    >
      <div
        title={color}
        className={classes.swatch}
        style={{
          backgroundColor: color,
          border: `1px solid ${calculateBorderColor(theme, color)}`,
        }}
      />
    </div>
  );
}
