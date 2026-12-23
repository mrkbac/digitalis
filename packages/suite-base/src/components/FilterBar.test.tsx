/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";

import { FilterBar, FilterCount, FilterField } from "@digitalis/suite-base/components/FilterBar";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

function TestBar(props: { onClose?: () => void; shown?: number }) {
  const [text, setText] = useState("");
  return (
    <ThemeProvider isDark>
      <FilterBar>
        <FilterField label="Filter topics" value={text} onChange={setText} {...props} />
        <FilterCount shown={props.shown ?? 1340} total={1340} />
      </FilterBar>
    </ThemeProvider>
  );
}

describe("FilterBar", () => {
  it("empties the text with its cross, which shows only while there is text", async () => {
    render(<TestBar />);
    const input = screen.getByRole("textbox", { name: "Filter topics" });
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();

    await userEvent.type(input, "odom");
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));

    expect(input).toHaveValue("");
  });

  it("empties the text and closes with Escape", async () => {
    const onClose = vi.fn();
    render(<TestBar onClose={onClose} />);
    const input = screen.getByRole("textbox", { name: "Filter topics" });

    await userEvent.type(input, "odom{Escape}");

    expect(input).toHaveValue("");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("counts what is left only while something is filtered out", () => {
    const { rerender } = render(<TestBar />);
    expect(screen.getByTestId("filter-count")).toHaveTextContent(/^1,340$/);

    rerender(<TestBar shown={12} />);
    expect(screen.getByTestId("filter-count")).toHaveTextContent("12 / 1,340");
  });
});
