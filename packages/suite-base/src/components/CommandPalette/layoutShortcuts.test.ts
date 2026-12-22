/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { LAYOUT_SHORTCUTS } from "./layoutShortcuts";

const match = (init: KeyboardEventInit) =>
  LAYOUT_SHORTCUTS.find((s) => s.matches(new KeyboardEvent("keydown", init)))?.id;

describe("LAYOUT_SHORTCUTS", () => {
  it("maps keys to undo and redo", () => {
    expect(match({ key: "z", metaKey: true })).toBe("layout.undo");
    expect(match({ key: "z", ctrlKey: true })).toBe("layout.undo");
    expect(match({ key: "Z", metaKey: true, shiftKey: true })).toBe("layout.redo");
    expect(match({ key: "y", ctrlKey: true })).toBe("layout.redo");
    expect(match({ key: "z" })).toBeUndefined();
  });

  it("leaves the browser's reopen tab shortcut alone", () => {
    expect(match({ key: "t", metaKey: true, shiftKey: true })).toBeUndefined();
  });
});
