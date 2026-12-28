/** @vitest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import { act, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";

import {
  Dialog,
  Drawer,
  Menu,
  Popover,
  useBackClosesSelect,
} from "@digitalis/suite-base/components/BackClosable";
import { MenuItem, Select } from "@digitalis/suite-base/ui";

/** Every media query matches (a phone) or none does (a desktop window). */
function stubWindow(size: "narrow" | "wide"): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: size === "narrow",
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

/** One of the wrappers, open until it closes itself. */
function Closable({
  kind,
  onClose,
}: {
  kind: "dialog" | "menu" | "popover" | "drawer";
  onClose: (event: object, reason: string) => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(true);
  const close = (event: object, reason: string) => {
    onClose(event, reason);
    setOpen(false);
  };
  const content = <div>{`${kind} content`}</div>;
  switch (kind) {
    case "dialog":
      return (
        <Dialog open={open} onClose={close}>
          {content}
        </Dialog>
      );
    case "menu":
      return (
        <Menu open={open} onClose={close} anchorEl={document.body}>
          <MenuItem>{content}</MenuItem>
        </Menu>
      );
    case "popover":
      return (
        <Popover open={open} onClose={close} anchorEl={document.body}>
          {content}
        </Popover>
      );
    case "drawer":
      return (
        <Drawer open={open} onClose={close}>
          {content}
        </Drawer>
      );
  }
}

function back(): void {
  act(() => {
    window.history.back();
  });
}

describe("BackClosable", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(["dialog", "menu", "popover", "drawer"] as const)(
    "Back closes a %s in a narrow window, as Escape does",
    async (kind) => {
      stubWindow("narrow");
      const onClose = vi.fn();
      render(<Closable kind={kind} onClose={onClose} />);
      screen.getByText(`${kind} content`);
      back();
      await waitFor(() => {
        expect(onClose).toHaveBeenCalledWith({}, "escapeKeyDown");
      });
    },
  );

  it("adds no history entry in a wide window", () => {
    stubWindow("wide");
    const entries = window.history.length;
    render(<Closable kind="menu" onClose={vi.fn()} />);
    expect(window.history.length).toBe(entries);
  });

  it("adds no history entry for a dialog that can't close", () => {
    stubWindow("narrow");
    const entries = window.history.length;
    render(<Dialog open>no onClose</Dialog>);
    expect(window.history.length).toBe(entries);
  });

  it("closes a menu opened in a dialog first, then the dialog", async () => {
    stubWindow("narrow");
    const closeDialog = vi.fn();
    const closeMenu = vi.fn();
    function Nested(): React.JSX.Element {
      const [menuOpen, setMenuOpen] = useState(false);
      return (
        <Dialog open onClose={closeDialog}>
          <button
            onClick={() => {
              setMenuOpen(true);
            }}
          >
            open menu
          </button>
          <Menu
            open={menuOpen}
            anchorEl={document.body}
            onClose={() => {
              closeMenu();
              setMenuOpen(false);
            }}
          >
            <MenuItem>item</MenuItem>
          </Menu>
        </Dialog>
      );
    }
    render(<Nested />);
    act(() => {
      screen.getByText("open menu").click();
    });
    back();
    await waitFor(() => {
      expect(closeMenu).toHaveBeenCalledOnce();
    });
    expect(closeDialog).not.toHaveBeenCalled();
    back();
    await waitFor(() => {
      expect(closeDialog).toHaveBeenCalledOnce();
    });
  });

  it("closes a select's menu in a dialog first, then the dialog", async () => {
    stubWindow("narrow");
    const closeDialog = vi.fn();
    function WithSelect(): React.JSX.Element {
      const select = useBackClosesSelect();
      return (
        <Dialog open onClose={closeDialog}>
          <Select {...select} value="a" inputProps={{ "aria-label": "choice" }}>
            <MenuItem value="a">option a</MenuItem>
            <MenuItem value="b">option b</MenuItem>
          </Select>
        </Dialog>
      );
    }
    render(<WithSelect />);
    act(() => {
      screen.getByRole("combobox").dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    await screen.findByRole("listbox");
    back();
    await waitFor(() => {
      expect(screen.queryByRole("listbox")).toBeNull();
    });
    expect(closeDialog).not.toHaveBeenCalled();
    back();
    await waitFor(() => {
      expect(closeDialog).toHaveBeenCalledOnce();
    });
  });
});
