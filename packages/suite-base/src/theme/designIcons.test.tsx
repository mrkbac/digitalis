/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { render } from "@testing-library/react";

import * as icons from "@digitalis/theme/src/icons";

describe("icons", () => {
  // Strokes are shaped again on every paint, which made playback several times slower
  it.each(Object.entries(icons))("%s is one filled path", (_name, Icon) => {
    const { container } = render(<Icon />);
    const svg = container.querySelector("svg")!;
    expect(svg.querySelectorAll("*")).toHaveLength(1);
    expect(svg.querySelector("path")?.getAttribute("d")).toMatch(/^m/);
    expect(svg.outerHTML).not.toContain("stroke");
  });
});
