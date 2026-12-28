// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { PropsWithChildren } from "react";

import { AppBar } from "@digitalis/suite-base/ui";

import classes from "./AppBarContainer.module.css";

export function AppBarContainer(props: PropsWithChildren): React.JSX.Element {
  const { children } = props;

  return (
    <AppBar className={classes.root} data-tourid="app-bar">
      {children}
    </AppBar>
  );
}
