/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { render, screen } from "@testing-library/react";

import { CloseIcon, SwatchIcon } from "@digitalis/theme/src/icons";

describe("icons", () => {
  it("draws outlines, and solid swatches in the given color", () => {
    render(
      <>
        <CloseIcon />
        <SwatchIcon htmlColor="rgb(1, 2, 3)" />
      </>,
    );

    expect(screen.getByTestId("CloseIcon").style.fill).toBe("none");
    const swatch = screen.getByTestId("SwatchIcon");
    expect(swatch.style.fill.toLowerCase()).toBe("currentcolor");
    expect(swatch.style.color).toBe("rgb(1, 2, 3)");
  });
});
