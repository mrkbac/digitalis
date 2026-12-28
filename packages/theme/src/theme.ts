// SPDX-License-Identifier: MPL-2.0

import type { CSSProperties } from "react";

import { darken, getContrastText, lighten } from "./colorMath";
import { EASE_IN_OUT } from "./motion";
import * as palettes from "./palette";
import type { PaletteMode, PaletteOptions } from "./palette";
import { duration, fontWeight, radius } from "./tokens";
import { fontSansSerif, textStyles, type TextVariant } from "./typography";

export type PaletteColor = { main: string; light: string; dark: string; contrastText: string };

export type Palette = Omit<
  PaletteOptions,
  "primary" | "secondary" | "error" | "warning" | "info" | "success" | "text" | "action"
> & {
  primary: PaletteColor;
  secondary: PaletteColor;
  error: PaletteColor;
  warning: PaletteColor;
  info: PaletteColor;
  success: PaletteColor;
  text: { primary: string; secondary: string; disabled: string };
  common: { black: string; white: string };
  action: {
    active: string;
    hover: string;
    hoverOpacity: number;
    selected: string;
    selectedOpacity: number;
    disabled: string;
    disabledBackground: string;
    disabledOpacity: number;
    focus: string;
    focusOpacity: number;
    activatedOpacity: number;
  };
  /** Black or white, whichever is readable on the given color. */
  getContrastText: (background: string) => string;
};

const WIDTHS = { xs: 0, sm: 600, md: 900, lg: 1200, xl: 1536 };
type Breakpoint = keyof typeof WIDTHS;

export type TextStyle = CSSProperties & { fontSize: string; lineHeight: string };

/**
 * What code that draws or measures needs to know about the look. Styles use the CSS variables of
 * theme.css instead, which hold the same values.
 */
export type Theme = {
  name: PaletteMode;
  palette: Palette;
  typography: Record<TextVariant, TextStyle> & {
    fontFamily: string;
    fontWeightRegular: number;
    fontWeightMedium: number;
    fontWeightBold: number;
  };
  shape: { borderRadius: number };
  /** Steps of 8 px, as a CSS length. */
  spacing: (...steps: number[]) => string;
  /** Media queries. */
  breakpoints: { up: (width: Breakpoint) => string; down: (width: Breakpoint) => string };
  zIndex: typeof zIndex;
  transitions: {
    duration: typeof transitionDuration;
    create: (
      properties: string | string[],
      options?: { duration?: number; easing?: string },
    ) => string;
  };
};

/** What lies above what. */
export const zIndex = {
  mobileStepper: 1000,
  appBar: 1100,
  drawer: 1200,
  modal: 1300,
  snackbar: 1400,
  tooltip: 1500,
} as const;

const transitionDuration = {
  shortest: duration.quick,
  shorter: duration.quick,
  short: duration.base,
  standard: duration.base,
  complex: duration.slow,
};

const ACTION = {
  dark: {
    active: "#fff",
    hover: "rgba(255, 255, 255, 0.08)",
    hoverOpacity: 0.08,
    selected: "rgba(255, 255, 255, 0.16)",
    selectedOpacity: 0.16,
    disabled: "rgba(255, 255, 255, 0.3)",
    disabledBackground: "rgba(255, 255, 255, 0.12)",
    disabledOpacity: 0.38,
    focus: "rgba(255, 255, 255, 0.12)",
    focusOpacity: 0.12,
    activatedOpacity: 0.24,
  },
  light: {
    active: "rgba(0, 0, 0, 0.54)",
    hover: "rgba(0, 0, 0, 0.04)",
    hoverOpacity: 0.04,
    selected: "rgba(0, 0, 0, 0.08)",
    selectedOpacity: 0.08,
    disabled: "rgba(0, 0, 0, 0.26)",
    disabledBackground: "rgba(0, 0, 0, 0.12)",
    disabledOpacity: 0.38,
    // As light as a selected row, so that colored topic names stay readable on a focused one
    focus: "rgb(0 0 0 / 0.08)",
    focusOpacity: 0.12,
    activatedOpacity: 0.12,
  },
} as const;

const DISABLED_TEXT = { dark: "rgba(255, 255, 255, 0.5)", light: "rgba(0, 0, 0, 0.38)" };

function createPalette(options: PaletteOptions): Palette {
  const { mode, tonalOffset } = options;
  const shades = ({ main }: { main: string }): PaletteColor => ({
    main,
    light: lighten(main, tonalOffset),
    dark: darken(main, tonalOffset * 1.5),
    contrastText: getContrastText(main),
  });
  return {
    ...options,
    primary: shades(options.primary),
    secondary: shades(options.secondary),
    error: shades(options.error),
    warning: shades(options.warning),
    info: shades(options.info),
    success: shades(options.success),
    text: { ...options.text, disabled: DISABLED_TEXT[mode] },
    common: { black: "#000", white: "#fff" },
    action: ACTION[mode],
    getContrastText,
  };
}

function createTheme(mode: PaletteMode): Theme {
  return {
    name: mode,
    palette: createPalette(palettes[mode]),
    typography: {
      ...textStyles,
      fontFamily: fontSansSerif,
      fontWeightRegular: fontWeight.regular,
      fontWeightMedium: fontWeight.medium,
      fontWeightBold: fontWeight.strong,
    },
    shape: { borderRadius: radius.control },
    spacing: (...steps) => steps.map((step) => `${step * 8}px`).join(" "),
    breakpoints: {
      up: (width) => `@media (min-width:${WIDTHS[width]}px)`,
      down: (width) => `@media (max-width:${WIDTHS[width] - 0.05}px)`,
    },
    zIndex,
    transitions: {
      duration: transitionDuration,
      create: (properties, { duration: ms = duration.base, easing = EASE_IN_OUT } = {}) =>
        [properties]
          .flat()
          .map((property) => `${property} ${ms}ms ${easing} 0ms`)
          .join(","),
    },
  };
}

/** The two themes of the app. Always the same objects, so they are safe to depend on in hooks. */
export const themes: Record<PaletteMode, Theme> = {
  dark: createTheme("dark"),
  light: createTheme("light"),
};
