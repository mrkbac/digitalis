// SPDX-License-Identifier: MPL-2.0

/**
 * The Digitalis logo: a D, cut into sample columns by gaps and by a plotted signal. The only place
 * that holds its shape. ci/logo-images.ts draws the image files from it; no imports here, so that
 * Node can load this file as it is.
 */
export const LOGO_MARK = {
  color: "#F57E29",
  /** Side of the square that the shapes are drawn in */
  viewBox: 80,
  shape: "M9 7H42A33 33 0 0 1 42 73H9Z",
  signal: { d: "M3 52H18L29 38L39 44L54 21L64 30H80", strokeWidth: 5.5 },
  gaps: { d: "M23 4V77M39 4V77M55 4V77", strokeWidth: 3.2 },
} as const;
