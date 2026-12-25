// SPDX-License-Identifier: MPL-2.0

// @vitest-environment jsdom

import { render } from "@testing-library/react";

import AutoSizingCanvas from ".";

vi.mock("@digitalis/suite-base/hooks/useElementSize", async () => {
  const { useState } = await import("react");
  return {
    useElementSize: () => {
      const [element, ref] = useState<HTMLElement | null>(null);
      return { element, ref, width: 100, height: 20 };
    },
  };
});

it("draws on the CPU, which is cheaper than the GPU for charts this small", () => {
  // jsdom has no canvas
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  render(<AutoSizingCanvas draw={vi.fn()} />);
  expect(getContext).toHaveBeenCalledWith("2d", { willReadFrequently: true });
});
