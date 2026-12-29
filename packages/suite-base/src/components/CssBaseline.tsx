// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { PropsWithChildren } from "react";

import "@digitalis/suite-base/styles/assets/digitalis-sans.css";
import "@digitalis/suite-base/styles/assets/plex-mono.css";
import "@digitalis/suite-base/styles/page.css";

import classes from "./CssBaseline.module.css";

export default function CssBaseline(props: PropsWithChildren): React.JSX.Element {
  return <div className={classes.root}>{props.children}</div>;
}
