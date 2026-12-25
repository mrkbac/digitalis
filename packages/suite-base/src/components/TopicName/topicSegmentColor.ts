// SPDX-License-Identifier: MPL-2.0

import type { PaletteMode } from "@mui/material";

/**
 * Text colors for topic name segments, one set per theme. Each keeps at least 4.5:1 contrast
 * (WCAG AA) on every surface a topic name is shown on; `topicSegmentColor.test.ts` checks it. The
 * light ones are no darker than that takes: darker text loses its hue and looks black.
 */
export const TOPIC_SEGMENT_COLORS: Record<PaletteMode, readonly string[]> = {
  dark: ["#6cb6ff", "#7ee787", "#ffa657", "#d2a8ff", "#ff958e", "#56d4dd", "#f2cc60", "#ff9bce"],
  light: ["#0067c9", "#017a1e", "#b14801", "#8545d5", "#cf1928", "#037482", "#856403", "#be248c"],
};

/** 32-bit FNV-1a: a stable hash, so a segment keeps its color across sessions. */
function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** The color of a topic name segment: the same segment always gets the same color. */
export function topicSegmentColor(segment: string, mode: PaletteMode): string {
  const colors = TOPIC_SEGMENT_COLORS[mode];
  return colors[hashString(segment) % colors.length]!;
}
