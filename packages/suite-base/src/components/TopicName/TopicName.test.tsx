/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { alpha } from "@mui/material";
import { render } from "@testing-library/react";
import { colord, extend } from "colord";
import a11yPlugin from "colord/plugins/a11y";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";
import { createMuiTheme, overlay } from "@digitalis/theme";

import { TopicName } from "./TopicName";
import { TOPIC_SEGMENT_COLORS } from "./topicSegmentColor";

function renderTopicName(props: React.ComponentProps<typeof TopicName>) {
  return render(
    <ThemeProvider isDark>
      <TopicName {...props} />
    </ThemeProvider>,
  );
}

extend([a11yPlugin]);

const marked = (container: HTMLElement) =>
  [...container.querySelectorAll("mark")].map((el) => el.textContent);

/** `top` (which may be translucent) painted over the opaque `bottom`, as "#rrggbb". */
function over(top: string, bottom: string): string {
  const fg = colord(top).toRgb();
  const bg = colord(bottom).toRgb();
  const mix = (a: number, b: number) => Math.round(a * fg.a + b * (1 - fg.a));
  return colord({ r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b) }).toHex();
}

describe("TopicName", () => {
  it("renders the whole name with one colored span per segment", () => {
    // Given / When
    const { container } = renderTopicName({ name: "/camera/front/image_raw" });

    // Then
    expect(container.textContent).toBe("/camera/front/image_raw");
    const colored = [...container.querySelectorAll<HTMLElement>("span[style]")];
    expect(colored.map((el) => el.textContent)).toEqual(["camera", "front", "image_raw"]);
    expect(colored.every((el) => el.style.color !== "")).toBe(true);
  });

  it("gives a segment the same color in different topics", () => {
    // Given
    const colorOf = (name: string, segment: string) =>
      [...renderTopicName({ name }).container.querySelectorAll<HTMLElement>("span[style]")].find(
        (el) => el.textContent === segment,
      )?.style.color;

    // When / Then
    expect(colorOf("/camera/front/image_raw", "front")).toBe(colorOf("/lidar/front", "front"));
  });

  it("marks matched characters across segments and slashes", () => {
    // Given: "/a/bc" with matches on the first slash, "a" and "c"
    const indices = new Set([0, 1, 4]);

    // When
    const { container } = renderTopicName({ name: "/a/bc", indices });

    // Then
    expect(marked(container)).toEqual(["/", "a", "c"]);
  });

  it("applies the offset when the name is a suffix of the matched string", () => {
    // Given: "front/image_raw" shown for "/camera/front/image_raw"; index 8 is the "f"
    const indices = new Set([8, 14]);

    // When
    const { container } = renderTopicName({ name: "front/image_raw", indices, offset: 8 });

    // Then
    expect(marked(container)).toEqual(["f", "i"]);
  });

  it("counts code points, not UTF-16 units, like fzf positions", () => {
    // Given: the emoji is one code point but two UTF-16 units
    const indices = new Set([3]);

    // When
    const { container } = renderTopicName({ name: "/😀/x", indices });

    // Then
    expect(marked(container)).toEqual(["x"]);
  });

  it("draws every part in the surrounding color when not colored", () => {
    // Given / When
    const { container } = renderTopicName({ name: "/camera/front", colored: false });

    // Then
    expect(container.textContent).toBe("/camera/front");
    expect(container.querySelectorAll("[style], [class*=separator]")).toHaveLength(0);
  });

  it("uses the dark theme's colors on a dark label in the light theme", () => {
    // Given / When
    const { container } = render(
      <ThemeProvider isDark={false}>
        <TopicName name="/camera/front" onDark />
      </ThemeProvider>,
    );

    // Then
    const colors = [...container.querySelectorAll<HTMLElement>("span[style]")].map((el) =>
      colord(el.style.color).toHex(),
    );
    expect(colors).toHaveLength(2);
    expect(TOPIC_SEGMENT_COLORS.dark).toEqual(expect.arrayContaining(colors));
  });

  it("keeps 4.5:1 contrast on the Camera Grid label over a white image", () => {
    const label = over(overlay.background, "#ffffff");
    for (const color of TOPIC_SEGMENT_COLORS.dark) {
      expect(colord(color).contrast(label)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("takes colors from colorName and text from name", () => {
    // Given
    const colors = (props: React.ComponentProps<typeof TopicName>) =>
      [...renderTopicName(props).container.querySelectorAll<HTMLElement>("span[style]")].map(
        (el) => el.style.color,
      );

    // When
    const escaped = colors({ name: '/a\\"b/c', colorName: '/a"b/c' });
    const decoded = colors({ name: '/a"b/c' });

    // Then
    expect(escaped).toEqual(decoded);
  });

  it.each(["dark", "light"] as const)(
    "keeps 4.5:1 contrast on the hovered, focused and selected rows it is shown on (%s)",
    (mode) => {
      const { palette } = createMuiTheme(mode);
      const paper = palette.background.paper;
      const surfaces = {
        // Topics sidebar selected row
        selectedRow: over(alpha(palette.primary.main, palette.action.selectedOpacity), paper),
        // Row hover, autocomplete keyboard focus, selected menu items
        hover: over(palette.action.hover, paper),
        focus: over(palette.action.focus, paper),
        selectedMenuItem: over(palette.action.selected, paper),
        // Source info panel selected topic row
        selectedInfoRow: over(alpha(palette.info.main, 0.06), paper),
      };
      const failures = TOPIC_SEGMENT_COLORS[mode].flatMap((color) =>
        Object.entries(surfaces)
          .map(([surface, background]) => ({
            color,
            surface,
            ratio: colord(color).contrast(background),
          }))
          .filter(({ ratio }) => ratio < 4.5),
      );
      expect(failures).toEqual([]);
    },
  );
});
