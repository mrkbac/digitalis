// SPDX-License-Identifier: MPL-2.0

/**
 * The design language in numbers. DESIGN.md at the repository root says when to use what; nothing
 * outside this package sets a color, font size, radius, shadow or duration of its own.
 */

/** Five sizes, in px at the default root size. Everything in a panel is `small` or `base`. */
export const fontSize = {
  /** 11: captions, units, table headers, axis labels. The smallest text in the app. */
  small: "0.6875rem",
  /** 12: controls, lists, trees, values. */
  base: "0.75rem",
  /** 13: text that is read rather than scanned, such as dialogs and docs. */
  reading: "0.8125rem",
  /** 16: the title of a dialog or page. */
  title: "1rem",
  /** 24: one number or headline that owns its panel. */
  display: "1.5rem",
} as const;

export const fontWeight = {
  regular: 400,
  /** Labels, buttons, selected items. */
  medium: 500,
  /** Titles. Nothing is heavier. */
  strong: 600,
} as const;

/** An element inside another uses the next step down, so that the corners stay concentric. */
export const radius = {
  /** Rows, chips, badges, and items inside a control or menu. */
  item: 4,
  /** Buttons, inputs, segmented controls. */
  control: 6,
  /** Panels, sidebars, menus, cards. */
  sheet: 10,
  /** Dialogs. */
  dialog: 14,
  /** Dots, switches, handles. */
  round: 999,
} as const;

export const iconSize = {
  /** In rows and next to `small` text. */
  small: 14,
  /** In buttons and toolbars. */
  base: 16,
  /** On phones, and in the app bar. */
  large: 20,
  /** In empty states. */
  hero: 32,
} as const;

/** Heights of anything that can be pressed. */
export const controlHeight = {
  /** Panel toolbars and tree rows. */
  dense: 24,
  /** Forms, sidebars, menus. */
  base: 28,
  /** Dialogs and the app bar. */
  large: 32,
  /** Every target on a touch screen. */
  touch: 44,
} as const;

/** Milliseconds. */
export const duration = {
  /** Hover, press, and anything that leaves. */
  quick: 100,
  /** Menus, switches, toggles. */
  base: 180,
  /** Dialogs and sidebars. */
  slow: 240,
} as const;
