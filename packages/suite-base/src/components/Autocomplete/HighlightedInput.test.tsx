/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";

import { HighlightedInput } from "./HighlightedInput";

const renderBold = (value: string) => <b>{value}</b>;
const noop = () => {};

function overlay(): Element | null {
  return screen.getByRole("textbox").nextElementSibling;
}

describe("HighlightedInput", () => {
  it("draws the value over the input, hidden from screen readers", () => {
    render(<HighlightedInput value="/a.x" onChange={noop} renderValue={renderBold} />);

    expect(overlay()?.innerHTML).toBe("<b>/a.x</b>");
    expect(overlay()?.getAttribute("aria-hidden")).toBe("true");
  });

  it.each([
    { value: "", renderValue: renderBold },
    { value: "/a.x", renderValue: renderBold, disabled: true },
    { value: "/a.x", renderValue: () => undefined },
    { value: "/a.x" },
  ])("shows the plain input for %o", (props) => {
    render(<HighlightedInput onChange={noop} {...props} />);

    expect(overlay()).toBeNull();
  });

  it("keeps the focused input when the highlight comes and goes", () => {
    const ref = createRef<HTMLInputElement>();
    const { rerender } = render(
      <HighlightedInput ref={ref} value="/a.x" onChange={noop} renderValue={renderBold} />,
    );
    const input = screen.getByRole("textbox");
    input.focus();

    rerender(
      <HighlightedInput ref={ref} value="/a." onChange={noop} renderValue={() => undefined} />,
    );

    expect(ref.current).toBe(input);
    expect(document.activeElement).toBe(input);
  });

  it("scrolls the highlight with the input", () => {
    render(<HighlightedInput value="/a.x" onChange={noop} renderValue={renderBold} />);
    const input = screen.getByRole("textbox");

    input.scrollLeft = 40;
    fireEvent.scroll(input);

    expect(overlay()?.scrollLeft).toBe(40);
  });
});
