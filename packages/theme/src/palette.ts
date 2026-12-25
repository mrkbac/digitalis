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
    /**
     * The accent as an area rather than as text: the main button, the played part, the edge of the
     * selected panel. `primary.main` is for text and icons, which need more contrast on white.
     */
    accent: { fill: string; onFill: string; edge: string };
    /** The only shadows. Everything else is separated by its background. */
    elevation: {
      /** The hairline around a sheet on the canvas. */
      sheet: string;
      /** The color of that hairline, for a border. */
      edge: string;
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
    accent: { fill: string; onFill: string; edge: string };
    elevation: { sheet: string; edge: string; raised: string; float: string };
  }
  interface TypeBackground {
    /** The frame: behind the app bar and the sheets that float on it. */
    canvas: CSSProperties["color"];
    /** The title bar along the top of a panel, a step above the frame. */
    strip: CSSProperties["color"];
    /** What tabs stand on, a step below the frame, so that the shown one comes forward. */
    well: CSSProperties["color"];
    /** What tabs stand on that have another row of tabs on a well right below them. */
    deepWell: CSSProperties["color"];
    /** The tool views beside the data: sidebars and the playback bar. */
    side: CSSProperties["color"];
    menu: CSSProperties["color"];
  }
}

/** Brand accent (buttons, links, focus, logo). Change this to rebrand. */
export const ACCENT = "#ff7a29";
/** The accent on light surfaces, dark enough for text (4.5:1 on the canvas). */
const ACCENT_ON_LIGHT = "#b34000";

/** A label over a picture (camera image, map, 3D scene), the same in both themes. */
export const overlay = { background: "rgb(16 16 20 / 0.82)", text: "#ffffff" };

export const dark: PaletteOptions = {
  name: "dark",
  mode: "dark",
  tonalOffset: 0.15,
  appBar: {
    main: "#1a1b1f",
    primary: "#34363d",
    text: "#ededf0",
  },
  primary: { main: ACCENT },
  accent: { fill: ACCENT, onFill: "#1d0e03", edge: ACCENT },
  time: { now: ACCENT, hover: "#9b9ba6" },
  elevation: {
    sheet: "0 0 0 1px rgb(255 255 255 / 0.09)",
    edge: "rgb(255 255 255 / 0.09)",
    raised: "0 1px 2px rgb(0 0 0 / 0.3)",
    float: "0 12px 32px -8px rgb(0 0 0 / 0.6), 0 2px 6px rgb(0 0 0 / 0.3)",
  },
  secondary: { main: "#b4b5bf" },
  error: { main: "#f5637c" },
  warning: { main: "#f0b429" },
  success: { main: "#4ade80" },
  info: { main: "#38bdf8" },
  text: {
    primary: "#ededf0",
    secondary: "#9b9ba6",
  },
  divider: "#2c2e34",
  background: {
    canvas: "#1a1b1f",
    strip: "#25272c",
    well: "#16171a",
    deepWell: "#0a0b0d",
    side: "#1e2024",
    default: "#0f1013",
    paper: "#1e2024",
    menu: "#26282e",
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
    main: "#e4e7ed",
    primary: "#c9ced7",
    text: "#1f2027",
  },
  primary: { main: ACCENT_ON_LIGHT },
  accent: { fill: ACCENT, onFill: "#1d0e03", edge: "#e65a0a" },
  time: { now: "#e65a0a", hover: "#5f606a" },
  elevation: {
    sheet: "0 0 0 1px rgb(16 24 40 / 0.1)",
    edge: "rgb(16 24 40 / 0.1)",
    raised: "0 1px 2px rgb(16 24 40 / 0.16)",
    float: "0 12px 32px -8px rgb(16 24 40 / 0.18), 0 2px 6px rgb(16 24 40 / 0.06)",
  },
  secondary: { main: "#404040" },
  error: { main: "#ce2543" },
  warning: { main: "#a25904" },
  success: { main: "#107c10" },
  info: { main: "#0271aa" },
  background: {
    canvas: "#e4e7ed",
    strip: "#edf0f4",
    well: "#dadee6",
    deepWell: "#cdd2db",
    side: "#f8f9fb",
    default: "#ffffff",
    paper: "#ffffff",
    menu: "#ffffff",
  },
  text: {
    primary: "#1f2027",
    secondary: "#575964",
  },
  divider: "#dde0e6",
  // As light as a selected row, so that colored topic names stay readable on a focused one
  action: { focus: "rgb(0 0 0 / 0.08)" },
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
