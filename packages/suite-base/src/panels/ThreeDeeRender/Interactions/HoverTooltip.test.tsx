/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import { HoverTooltip } from "./HoverTooltip";
import type { HoverEntityInfo } from "./types";

const ENTITY: HoverEntityInfo = {
  topic: "/LIDAR_TOP",
  entityId: "/LIDAR_TOP",
  caption: "10:00:00, 0.50 s old",
  rows: [
    { key: "x", value: -12.3456 },
    { key: "ring", value: 7 },
    { key: "time", value: undefined },
  ],
};

describe("<HoverTooltip />", () => {
  let width = 200;
  // jsdom has no popovers, but hides them
  const showPopover = vi.fn(function (this: HTMLElement) {
    if (!this.isConnected) {
      throw new DOMException("", "InvalidStateError");
    }
    this.removeAttribute("popover");
  });

  beforeEach(() => {
    HTMLElement.prototype.showPopover = showPopover;
    showPopover.mockClear();
    width = 200;
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => width);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(100);
    vi.stubGlobal("innerWidth", 1000);
    vi.stubGlobal("innerHeight", 600);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const element = (clientX: number, clientY: number, entities = [ENTITY]) => (
    <ThemeProvider isDark={false}>
      <HoverTooltip entities={entities} position={{ clientX, clientY }} canvas={null} />
    </ThemeProvider>
  );
  const place = () => {
    const { left, top, minWidth } = screen.getByTestId("hover-tooltip").style;
    return { left, top, minWidth };
  };

  it("shows nothing without entities", () => {
    render(element(10, 20, []));
    expect(screen.queryByTestId("hover-tooltip")).toBeNull();
  });

  it("is drawn over the panels next to its own", () => {
    render(element(10, 20));
    expect(showPopover.mock.contexts).toEqual([screen.getByTestId("hover-tooltip")]);
  });

  it("shows again once its panel is back on the page", () => {
    // Given an object found while the panel's tab isn't shown
    const container = document.createElement("div");
    const { rerender } = render(element(10, 20), { container });
    expect(showPopover).not.toHaveBeenCalled();

    // When the panel is shown and another object found
    document.body.append(container);
    rerender(element(10, 20, [{ ...ENTITY }]));

    // Then
    expect(showPopover).toHaveBeenCalledOnce();
    container.remove();
  });

  it("names the topic once, with the scan's time and its values", () => {
    render(element(10, 20));
    expect(screen.getByTestId("hover-tooltip").textContent.match(/LIDAR_TOP/g)).toHaveLength(1);
    expect(screen.getByText("10:00:00, 0.50 s old")).toBeInTheDocument();
    const values = screen.getAllByRole("cell").map((cell) => cell.textContent);
    expect(values).toEqual(["-12.346", "7", "…"]);
  });

  it("keeps the decimal point of every number at the same place", () => {
    render(element(10, 20));
    const [x, ring] = screen.getAllByRole("cell");
    const fraction = (cell: HTMLElement | undefined) => cell!.querySelector("span")!;
    expect(fraction(x).textContent).toBe(".346");
    expect(fraction(ring).textContent).toBe("");
    expect(fraction(ring).style.width).toBe(fraction(x).style.width);
  });

  it("follows the cursor and changes sides only when it no longer fits", () => {
    const { rerender } = render(element(100, 100));
    expect(place()).toMatchObject({ left: "114px", top: "114px" });

    rerender(element(790, 490));
    expect(place()).toMatchObject({ left: "576px", top: "376px" });

    // Would fit on the right again, but stays where it is
    rerender(element(700, 400));
    expect(place()).toMatchObject({ left: "486px", top: "286px" });

    rerender(element(150, 90));
    expect(place()).toMatchObject({ left: "164px", top: "104px" });
  });

  it("does not get narrower while it is shown", () => {
    const { rerender } = render(element(100, 100));
    width = 150;
    rerender(element(100, 100, [{ ...ENTITY, rows: [] }]));
    expect(place().minWidth).toBe("200px");

    rerender(element(100, 100, []));
    rerender(element(100, 100));
    expect(place().minWidth).toBe("150px");
  });

  it("shows a limited number of objects and values", () => {
    const rows = Array.from({ length: 15 }, (_, index) => ({ key: `f${index}`, value: index }));
    render(element(10, 20, Array(5).fill({ ...ENTITY, rows }) as HoverEntityInfo[]));
    expect(screen.getAllByRole("row")).toHaveLength(3 * 12);
    expect(screen.getAllByText(/3 more values/)).toHaveLength(3);
  });
});
