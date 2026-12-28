// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { createTheme, Shadows, Theme } from "@mui/material/styles";

import { components } from "./components";
import { transitions } from "./motion";
import * as palette from "./palette";
import { radius } from "./tokens";
import { typography } from "./typography";

export * as palette from "./palette";
export { overlay } from "./palette";
export * from "./motion";
export * from "./tokens";
export * from "./typography";

type ThemePreference = "dark" | "light";

declare module "@mui/material/styles" {
  interface Theme {
    name?: ThemePreference;
  }
  interface ThemeOptions {
    name?: ThemePreference;
  }
}

/** MUI's 25 steps of elevation, reduced to the two of the design language: flat or floating. */
const shadowsOf = (float: string): Shadows => ["none", ...new Array(24).fill(float)] as Shadows;

export const createMuiTheme = (themePreference: ThemePreference): Theme =>
  createTheme({
    name: themePreference,
    palette: palette[themePreference],
    shape: { borderRadius: radius.control },
    shadows: shadowsOf(palette[themePreference].elevation.float),
    transitions,
    typography,
    components,
  });
