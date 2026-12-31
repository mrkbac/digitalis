// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import React, { useCallback, useEffect, useState, PropsWithChildren } from "react";

import {
  Button,
  ButtonProps,
  IconButton,
  IconButtonProps,
  Tooltip,
} from "@digitalis/suite-base/ui";
import clipboard from "@digitalis/suite-base/util/clipboard";
import { iconSize, useTheme } from "@digitalis/theme";
import { CheckIcon, CopyIcon } from "@digitalis/theme/src/icons";

import classes from "./CopyButton.module.css";

function CopyButtonComponent(
  props: PropsWithChildren<{
    getText: () => string;
    size?: "small" | "medium" | "large";
    iconSize?: "small" | "medium";
    color?: ButtonProps["color"];
    className?: string;
    edge?: IconButtonProps["edge"];
    "aria-label"?: string;
    /** Tooltip (and default accessible name) of the icon button. Defaults to "Copy value". */
    title?: string;
  }>,
): React.JSX.Element {
  const {
    children,
    className,
    color,
    edge,
    size = "medium",
    iconSize: glyphSize = "medium",
    getText,
    "aria-label": ariaLabel,
    title = "Copy value",
  } = props;
  const theme = useTheme();
  const [copied, setCopied] = useState(false);

  const iconProps =
    glyphSize === "small" ? { style: { fontSize: iconSize.base } } : { fontSize: "small" as const };
  const icon = copied ? (
    <CheckIcon {...iconProps} htmlColor={theme.palette.success.main} className={classes.swapIn} />
  ) : (
    <CopyIcon {...iconProps} />
  );

  const handleCopy = useCallback(() => {
    clipboard
      .copy(getText())
      .then(() => {
        setCopied(true);
      })
      .catch((err: unknown) => {
        console.warn(err);
      });
  }, [getText]);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => {
      setCopied(false);
    }, 1500);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);

  if (children == undefined) {
    return (
      <Tooltip arrow title={copied ? "Copied" : title}>
        <IconButton
          edge={edge}
          className={className}
          size={size}
          onClick={handleCopy}
          color={copied ? "success" : (color ?? "default")}
          aria-label={ariaLabel ?? title}
        >
          {icon}
        </IconButton>
      </Tooltip>
    );
  }

  return (
    <Button
      size={size}
      className={className}
      onClick={handleCopy}
      color={copied ? "success" : color}
      startIcon={icon}
    >
      {children}
    </Button>
  );
}

export default React.memo(CopyButtonComponent);
