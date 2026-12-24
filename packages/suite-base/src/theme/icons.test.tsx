/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { render, screen } from "@testing-library/react";

import { SwatchIcon } from "@digitalis/theme/src/icons";

describe("icons", () => {
  it("draws in the given color, which no color rule around it can override", () => {
    render(<SwatchIcon htmlColor="rgb(1, 2, 3)" />);

    expect(screen.getByTestId("SwatchIcon").style.color).toBe("rgb(1, 2, 3)");
  });
});
