// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { IconButton, IconButtonProps } from "@mui/material";
import { makeStyles } from "tss-react/mui";

import { iconSize } from "@digitalis/theme";

const useStyles = makeStyles()((theme) => ({
  root: {
    // 24px to press, but the toolbar stays as high as with 20px
    padding: theme.spacing(0.5),
    margin: theme.spacing(-0.25, 0),
    fontSize: iconSize.base,

    ".MuiSvgIcon-root, svg:not(.MuiSvgIcon-root)": {
      height: "1em",
      width: "1em",
      fontSize: "inherit",
    },
    // A finger needs more than the ~18px drawn here: extend what a tap hits, not the layout. A
    // neighbor's extra 6px ends before the middle of a button; the toolbar clips the overflow.
    "@media (pointer: coarse)": {
      "&::after": { content: '""', position: "absolute", inset: -6 },
    },
  },
  // Every panel repeats these: they step back until pointed at, so the data stands out.
  quiet: {
    "&:not(.Mui-disabled)": {
      color: theme.palette.text.secondary,
      "&:hover": { color: theme.palette.text.primary },
    },
  },
}));

export default function ToolbarIconButton(props: IconButtonProps): React.ReactElement {
  const { className, ...rest } = props;
  const { classes, cx } = useStyles();

  return (
    <IconButton
      className={cx(classes.root, { [classes.quiet]: rest.color == undefined }, className)}
      {...rest}
    />
  );
}
