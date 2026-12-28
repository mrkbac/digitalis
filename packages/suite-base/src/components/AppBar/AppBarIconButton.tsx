// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";

import { IconButton, IconButtonProps, Tooltip } from "@digitalis/suite-base/ui";

import classes from "./AppBarIconButton.module.css";

type AppBarIconButtonProps = Omit<IconButtonProps, "title"> & { title?: React.ReactNode };

export function AppBarIconButton(props: AppBarIconButtonProps): React.JSX.Element {
  const { title, className, children, color = "inherit", ...rest } = props;

  return (
    <Tooltip
      disableInteractive
      classes={{ tooltip: classes.tooltip }}
      title={title}
      arrow={false}
      enterDelay={200}
    >
      {/* Extra div to avoid issues with wrapping Tooltip around disabled buttons */}
      <div>
        <IconButton color={color} className={cx(classes.iconButton, className)} {...rest}>
          {children}
        </IconButton>
      </div>
    </Tooltip>
  );
}
