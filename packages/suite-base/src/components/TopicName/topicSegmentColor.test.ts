// SPDX-License-Identifier: MPL-2.0

import { createMuiTheme } from "@digitalis/theme";

import { TOPIC_SEGMENT_COLORS, topicSegmentColor } from "./topicSegmentColor";

/** WCAG 2 relative luminance of a "#rrggbb" color. */
function relativeLuminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrastRatio(a: string, b: string): number {
  const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (lighter! + 0.05) / (darker! + 0.05);
}

describe("TOPIC_SEGMENT_COLORS", () => {
  it.each(["dark", "light"] as const)(
    "keeps 4.5:1 contrast on every %s surface a topic name sits on",
    (mode) => {
      const { palette } = createMuiTheme(mode);
      // Pages, panels and menus, plus the greys of filled fields and hovered rows
      const surfaces = [
        palette.background.default,
        palette.background.paper,
        palette.background.side,
        palette.background.strip,
        ...(mode === "dark"
          ? [palette.background.canvas, palette.grey[700], palette.grey[800]]
          : [palette.grey[200]]),
      ].map(String);
      for (const color of TOPIC_SEGMENT_COLORS[mode]) {
        for (const surface of surfaces) {
          expect({ color, surface, ratio: contrastRatio(color, surface) >= 4.5 }).toEqual({
            color,
            surface,
            ratio: true,
          });
        }
      }
    },
  );

  it("keeps the light colors light enough to tell their hues apart", () => {
    const { palette } = createMuiTheme("light");
    for (const color of TOPIC_SEGMENT_COLORS.light) {
      expect(contrastRatio(color, palette.background.default)).toBeLessThan(6);
    }
  });

  it("has the same number of colors in both themes, so a segment keeps its hue slot", () => {
    expect(TOPIC_SEGMENT_COLORS.dark).toHaveLength(TOPIC_SEGMENT_COLORS.light.length);
  });
});

describe("topicSegmentColor", () => {
  it("gives a segment the same color every time", () => {
    expect(topicSegmentColor("front", "dark")).toBe(topicSegmentColor("front", "dark"));
  });

  it("spreads segments over the palette", () => {
    const segments = [
      "front",
      "left",
      "rear",
      "right",
      "image_raw",
      "compressed",
      "lidar",
      "points",
    ];
    const used = new Set(segments.map((segment) => topicSegmentColor(segment, "dark")));
    expect(used.size).toBeGreaterThan(3);
  });
});
