// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2018-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { PropsWithChildren } from "react";

import { Dialog } from "@digitalis/suite-base/components/BackClosable";
import { Typography } from "@digitalis/suite-base/ui";

import classes from "./DropOverlay.module.css";

function DropOverlay(props: PropsWithChildren<{ open: boolean }>): React.JSX.Element {
  return (
    <Dialog
      fullScreen
      open={props.open}
      style={{ zIndex: 10000000 }}
      classes={{ paperFullScreen: classes.outer }}
    >
      <div className={classes.inner}>
        <Typography variant="h1" align="center">
          {props.children}
        </Typography>
      </div>
    </Dialog>
  );
}

export default DropOverlay;
