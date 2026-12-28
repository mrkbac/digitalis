/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { render, screen } from "@testing-library/react";

import "@testing-library/jest-dom/vitest";

import EmptyState from "@digitalis/suite-base/components/EmptyState";

describe("EmptyState", () => {
  it("shows only the sentence outside a panel", () => {
    const { container } = render(<EmptyState>No alerts found</EmptyState>);
    expect(container).toHaveTextContent(/^No alerts found$/);
    expect(container.querySelector("svg")).toBeNull();
  });

  it("shows a given icon and action", () => {
    render(
      <EmptyState icon={<svg data-testid="icon" />} action={<button>Add all</button>}>
        No cameras yet
      </EmptyState>,
    );
    expect(screen.getByTestId("icon")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add all" })).toBeInTheDocument();
  });
});
