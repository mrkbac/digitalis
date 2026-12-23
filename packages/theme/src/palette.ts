// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import type { PaletteOptions } from "@mui/material/styles";
import type { CSSProperties } from "react";

declare module "@mui/material/styles" {
  interface Palette {
    name: string;
    appBar: {
      main: CSSProperties["color"];
      primary: CSSProperties["color"];
      text: CSSProperties["color"];
    };
    /** The same two marks wherever time is drawn: the timeline, plots, states and logs. */
    time: { now: CSSProperties["color"]; hover: CSSProperties["color"] };
    /** The only two shadows. Everything else is separated by its background. */
    elevation: {
      /** The selected segment and other pieces that sit just above their track. */
      raised: string;
      /** Menus, popovers, dialogs: anything that covers other content. */
      float: string;
    };
  }
  interface PaletteOptions {
    name: string;
    appBar: {
      main: CSSProperties["color"];
      primary: CSSProperties["color"];
      text: CSSProperties["color"];
    };
    time: { now: CSSProperties["color"]; hover: CSSProperties["color"] };
    elevation: { raised: string; float: string };
  }
  interface TypeBackground {
    /** Behind the app bar, sidebars and panels, which sit on it as separate sheets. */
    canvas: CSSProperties["color"];
    menu: CSSProperties["color"];
  }
}

/** Brand accent (buttons, links, focus, logo). Change this to rebrand. */
export const ACCENT = "#EF833A";
/** The accent on light surfaces, dark enough for text (4.5:1 on the canvas). */
const ACCENT_ON_LIGHT = "#b24d09";

/** A label over a picture (camera image, map, 3D scene), the same in both themes. */
export const overlay = { background: "rgb(16 16 20 / 0.78)", text: "#ffffff" };

export const dark: PaletteOptions = {
  name: "dark",
  mode: "dark",
  tonalOffset: 0.15,
  appBar: {
    main: "#0a0a0c",
    primary: "#2b2b31",
    text: "#ededf0",
  },
  primary: { main: ACCENT },
  time: { now: ACCENT, hover: "#9b9ba6" },
  elevation: {
    raised: "0 1px 2px rgb(0 0 0 / 0.3)",
    float: "0 12px 32px -8px rgb(0 0 0 / 0.6), 0 2px 6px rgb(0 0 0 / 0.3)",
  },
  secondary: { main: "#b4b5bf" },
  error: { main: "#f2556f" },
  warning: { main: "#f0b429" },
  success: { main: "#4ade80" },
  info: { main: "#38bdf8" },
  text: {
    primary: "#ededf0",
    secondary: "#9b9ba6",
  },
  divider: "#26262b",
  background: {
    canvas: "#0a0a0c",
    default: "#151518",
    paper: "#19191c",
    menu: "#202024",
  },
  grey: {
    50: "#0f0f11",
    100: "#131315",
    200: "#171719",
    300: "#1d1d20",
    400: "#222225",
    500: "#27272b",
    600: "#2d2d32",
    700: "#35353b",
    800: "#3e3e45",
    900: "#494951",
    A100: "#2b2b30",
    A200: "#5e606b",
    A400: "#aeb0ba",
    A700: "#d6d8e0",
  },
};

export const light: PaletteOptions = {
  name: "light",
  mode: "light",
  tonalOffset: 0.22,
  appBar: {
    main: "#eceef1",
    primary: "#d5d8de",
    text: "#1f2027",
  },
  primary: { main: ACCENT_ON_LIGHT },
  time: { now: ACCENT_ON_LIGHT, hover: "#5f606a" },
  elevation: {
    raised: "0 1px 2px rgb(16 24 40 / 0.16)",
    float: "0 12px 32px -8px rgb(16 24 40 / 0.18), 0 2px 6px rgb(16 24 40 / 0.06)",
  },
  secondary: { main: "#404040" },
  error: { main: "#ce2543" },
  warning: { main: "#a25904" },
  success: { main: "#107c10" },
  info: { main: "#0271aa" },
  background: {
    canvas: "#eceef1",
    default: "#fbfbfc",
    paper: "#ffffff",
    menu: "#ffffff",
  },
  text: {
    primary: "#1f2027",
    secondary: "#5f606a",
  },
  divider: "#e2e4e9",
  grey: {
    50: "#fafafa",
    100: "#f5f5f5",
    200: "#eeeeee",
    300: "#e0e0e0",
    400: "#bdbdbd",
    500: "#9e9e9e",
    600: "#757575",
    700: "#616161",
    800: "#424242",
    900: "#212121",
    A100: "#d5d5d5",
    A200: "#aaaaaa",
    A400: "#616161",
    A700: "#303030",
  },
};
