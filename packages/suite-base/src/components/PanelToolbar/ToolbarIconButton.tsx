// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import cx from "clsx";

import { IconButton, IconButtonProps } from "@digitalis/suite-base/ui";

import classes from "./ToolbarIconButton.module.css";

export default function ToolbarIconButton(props: IconButtonProps): React.ReactElement {
  const { className, ...rest } = props;

  return (
    <IconButton
      className={cx(classes.root, rest.color == undefined && classes.quiet, className)}
      {...rest}
    />
  );
}
