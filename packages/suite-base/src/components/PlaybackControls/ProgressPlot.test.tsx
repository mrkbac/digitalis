/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { render } from "@testing-library/react";

import { ProgressPlot } from "./ProgressPlot";

describe("ProgressPlot", () => {
  const transforms = (availableRanges: { start: number; end: number }[]) => {
    const { container } = render(
      <ProgressPlot loading={false} availableRanges={availableRanges} />,
    );
    return [...container.querySelectorAll<HTMLElement>("[style*=transform]")].map(
      (element) => element.style.transform,
    );
  };

  it("places the loaded ranges by scaling, so a growing range changes no layout", () => {
    expect(
      transforms([
        { start: 0, end: 0.25 },
        { start: 0.5, end: 1 },
      ]),
    ).toEqual(["translateX(0%) scaleX(0.25)", "translateX(50%) scaleX(0.5)"]);
  });

  it("does not move for growth too small to see", () => {
    expect(transforms([{ start: 0, end: 0.30001 }])).toEqual(transforms([{ start: 0, end: 0.3 }]));
  });
});
