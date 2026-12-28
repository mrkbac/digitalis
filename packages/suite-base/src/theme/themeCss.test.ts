// SPDX-License-Identifier: MPL-2.0

import {
  alpha,
  duration,
  EASE_IN_OUT,
  EASE_OUT,
  fontMonospace,
  fontSansSerif,
  fontSize,
  fontWeight,
  iconSize,
  darken,
  lighten,
  overlay,
  type PaletteMode,
  radius,
  themes,
} from "@digitalis/theme";

const kebab = (name: string) =>
  name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`).replace(/^-/, "");

/** `{ text: { primary: "#fff" } }` as `--text-primary: #fff`; a color's `main` is just its name. */
function variables(values: object, prefix = ""): string[] {
  return Object.entries(values as Record<string, object | string>).flatMap(([key, value]) => {
    const name = [prefix, key === "main" ? "" : kebab(key)].filter(Boolean).join("-");
    return typeof value === "object" ? variables(value, name) : [`  --${name}: ${value};`];
  });
}

function colors(mode: PaletteMode): string {
  const {
    name: _name,
    mode: _mode,
    tonalOffset: _tonalOffset,
    getContrastText: _getContrastText,
    common: _common,
    ...palette
  } = themes[mode].palette;
  const { action, accent, error, grey, primary, text } = palette;
  const isDark = mode === "dark";
  const contrast = isDark ? "#fff" : "#000";
  // Mixtures that more than one component uses
  const mixed = {
    selected: alpha(primary.main, action.selectedOpacity),
    selectedHover: alpha(primary.main, action.selectedOpacity + action.hoverOpacity),
    selectedFocus: alpha(primary.main, action.selectedOpacity + action.focusOpacity),
    pressed: alpha(text.primary, action.activatedOpacity),
    focusHalo: alpha(primary.main, 0.22),
    accentHover: lighten(accent.fill, 0.15),
    errorHover: alpha(error.main, action.hoverOpacity),
    errorFocus: alpha(error.main, action.focusOpacity),
    inputBorder: alpha(contrast, 0.23),
    inputFill: alpha(contrast, isDark ? 0.09 : 0.06),
    inputFillHover: alpha(contrast, isDark ? 0.13 : 0.09),
    // The raised part of a segmented control
    pill: isDark ? grey[700] : palette.background.paper,
    tooltip: alpha(grey[700], 0.92),
    cellBorder: isDark
      ? darken(alpha(palette.divider, 1), 0.68)
      : lighten(alpha(palette.divider, 1), 0.88),
    switchThumb: isDark ? grey[300] : "#fff",
  };
  return [`  --mode: ${mode};`, ...variables(palette), ...variables(mixed)].join("\n");
}

const px = (values: Record<string, number>) =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, `${value}px`]));
const ms = (values: Record<string, number>) =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, `${value}ms`]));

const HOVER = ["background-color", "border-color", "color", "opacity"]
  .map((property) => `${property} var(--duration-quick) ease`)
  .join(", ");

const css = `/* SPDX-License-Identifier: MPL-2.0 */

/*
 * The design language as CSS variables. Generated from the TypeScript files in this folder by
 * themeCss.test.ts in suite-base: change those, then run the test with -u.
 */

/* Our components (packages/suite-base/src/ui). Styles outside of the layers always win over them. */
@layer ui, ui-colors;

:root {
${variables({ font: { ...fontSize, sans: fontSansSerif, mono: fontMonospace }, weight: fontWeight, radius: px(radius), icon: px(iconSize), duration: ms(duration), overlay }).join("\n")}
  --ease-out: ${EASE_OUT};
  --ease-in-out: ${EASE_IN_OUT};
  /* Color changes on hover and press */
  --transition-hover: ${HOVER};
  /* Menus and popovers grow out of the control that opened them */
  --animation-pop-in: ui-pop-in var(--duration-base) var(--ease-out);
  /* Dialogs have no control to grow from: they rise into place */
  --animation-rise-in: ui-rise-in var(--duration-slow) var(--ease-out);
  /* An icon that takes the place of another, such as pause after play or the tick after a copy */
  --animation-swap-in: ui-swap-in var(--duration-base) var(--ease-out);
}

@media (prefers-reduced-motion: reduce) {
  :root {
    --animation-pop-in: none;
    --animation-rise-in: none;
    --animation-swap-in: none;
  }
}

/* "scale" and "translate" rather than "transform", which positions popups */
@keyframes ui-pop-in {
  from {
    scale: 0.96;
  }
}

@keyframes ui-rise-in {
  from {
    scale: 0.97;
    translate: 0 6px;
  }
}

@keyframes ui-swap-in {
  from {
    opacity: 0;
    scale: 0.7;
  }
}

:root,
[data-color-mode="light"] {
${colors("light")}
}

[data-color-mode="dark"] {
${colors("dark")}
}
`;

it("matches theme.css", async () => {
  await expect(css).toMatchFileSnapshot("../../../theme/src/theme.css");
});
