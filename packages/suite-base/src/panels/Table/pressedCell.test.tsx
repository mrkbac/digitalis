/** @vitest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen } from "@testing-library/react";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import Table from "./Table";
import { pressedCell } from "./pressedCell";

const ui = (value: unknown) => (
  <ThemeProvider isDark={false}>
    <Table value={value} accessorPath="" />
  </ThemeProvider>
);

describe("pressedCell", () => {
  it("finds the value and row of a cell in the sorted table, also after a new message", () => {
    const { rerender } = render(
      ui([
        { name: "a", speed: 1 },
        { name: "b", speed: 2 },
      ]),
    );
    fireEvent.click(screen.getByTestId("column-header-speed")); // numbers sort descending first
    expect(pressedCell(screen.getAllByRole("cell")[2])).toEqual({
      value: 2,
      row: { name: "b", speed: 2 },
      isExpander: false,
    });

    rerender(
      ui([
        { name: "a", speed: 9 },
        { name: "b", speed: 2 },
      ]),
    );
    expect(pressedCell(screen.getByText("9"))).toMatchObject({ row: { name: "a", speed: 9 } });
  });

  it("finds the cell of the nested table a press is in", () => {
    render(ui({ pose: { x: 1.5, y: 2 } }));
    fireEvent.click(screen.getByText("Object"));
    expect(pressedCell(screen.getByText("1.5"))).toEqual({
      value: 1.5,
      row: { x: 1.5, y: 2 },
      isExpander: false,
    });
  });

  it("tells the expander apart and ignores headers", () => {
    render(ui({ name: "a" }));
    expect(pressedCell(screen.getByTestId("expand-row-0"))).toMatchObject({ isExpander: true });
    expect(pressedCell(screen.getByText("name"))).toBeUndefined();
    expect(pressedCell(undefined)).toBeUndefined();
  });
});
