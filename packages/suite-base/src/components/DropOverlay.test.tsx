/** @vitest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { render, screen } from "@testing-library/react";

import DropOverlay from "./DropOverlay";

// As a modal it covers the page, so the browser tells the page that the dragged file has left
it("DropOverlay covers the page without being a dialog", () => {
  const { rerender } = render(<DropOverlay open>Drop a file here</DropOverlay>);
  expect(screen.getByText("Drop a file here")).toBeDefined();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.querySelector("[data-base-ui-portal], [aria-hidden=true], [inert]")).toBeNull();
  rerender(<DropOverlay open={false}>Drop a file here</DropOverlay>);
  expect(screen.queryByText("Drop a file here")).toBeNull();
});
