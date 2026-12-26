/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import { CopyNameMenu } from "@digitalis/suite-base/components/CopyNameMenu";
import { PANEL_ROOT_CLASS_NAME } from "@digitalis/suite-base/components/PanelRoot";

const copy = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("@digitalis/suite-base/util/clipboard", () => ({ default: { copy } }));

const rightClick = (target: HTMLElement) => {
  fireEvent.mouseDown(target, { button: 2 });
  fireEvent.mouseUp(target, { button: 2 });
};

describe("CopyNameMenu", () => {
  it("copies the name of the pressed row, and opens nowhere else", () => {
    render(
      <div className={PANEL_ROOT_CLASS_NAME}>
        <CopyNameMenu label="Copy topic name" />
        <div data-copy-name="/gps">
          <span>1 Hz</span>
        </div>
        <p>Summary</p>
      </div>,
    );

    rightClick(screen.getByText("Summary"));
    expect(screen.queryByRole("menuitem")).not.toBeInTheDocument();

    rightClick(screen.getByText("1 Hz"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy topic name" }));
    expect(copy).toHaveBeenCalledExactlyOnceWith("/gps");
  });
});
