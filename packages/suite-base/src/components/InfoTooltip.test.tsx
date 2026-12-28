/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import { InfoTooltip } from "./InfoTooltip";

describe("InfoTooltip", () => {
  it("shows on click or tap, where there is no hover, and hides on a click elsewhere", async () => {
    render(
      <div>
        <InfoTooltip title="How it is measured">About ⓘ</InfoTooltip>
        <button>Elsewhere</button>
      </div>,
    );
    const trigger = screen.getByRole("button", { name: "About ⓘ" });
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.click(trigger);
    expect(await screen.findByRole("tooltip")).toHaveProperty("textContent", "How it is measured");
    // A second click keeps it open: a hover already opened it on a desktop
    fireEvent.click(trigger);
    expect(screen.getByRole("tooltip")).toBeTruthy();

    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", { name: "Elsewhere" }));
      expect(trigger.getAttribute("aria-expanded")).toBe("false");
    });
  });

  it("toggles from the keyboard", () => {
    render(<InfoTooltip title="Details">ⓘ</InfoTooltip>);
    const trigger = screen.getByRole("button");
    fireEvent.keyDown(trigger, { key: "Enter" });
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("describes the trigger with the explanation and keeps the trigger's name", async () => {
    render(<InfoTooltip title="How it is measured">About ⓘ</InfoTooltip>);
    const trigger = screen.getByRole("button", { name: "About ⓘ" });
    fireEvent.click(trigger);
    const tooltip = await screen.findByRole("tooltip");
    expect(trigger.getAttribute("aria-describedby")).toBe(tooltip.id);
  });
});
