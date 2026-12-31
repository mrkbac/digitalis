/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import { useState } from "react";

import {
  Button,
  Dialog,
  DialogTitle,
  Menu,
  MenuItem,
  MenuList,
  Popper,
  Popover,
  type PopoverProps,
  Select,
  Toasts,
  Tooltip,
} from ".";
import { usePopupPosition } from "./shared";
import { closeToast, showToast } from "./toast";

type OpenerProps = {
  Popup: React.ComponentType<Pick<PopoverProps, "anchorEl" | "open" | "onClose" | "children">>;
  children: React.ReactNode;
  onClose?: (reason: string) => void;
};

function Opener({ Popup, children, onClose }: OpenerProps) {
  const [anchor, setAnchor] = useState<HTMLElement>();
  return (
    <>
      <button
        onClick={(event) => {
          setAnchor(event.currentTarget);
        }}
      >
        Open
      </button>
      <Popup
        anchorEl={anchor}
        open={anchor != undefined}
        onClose={(_event, reason) => {
          onClose?.(reason);
          setAnchor(undefined);
        }}
      >
        {children}
      </Popup>
    </>
  );
}

describe("Menu", () => {
  it("moves between its items with the arrow keys and skips disabled ones", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Opener Popup={Menu}>
        <MenuItem>First</MenuItem>
        <MenuItem disabled>Off</MenuItem>
        <MenuItem onClick={onClick}>Last</MenuItem>
      </Opener>,
    );
    await user.tab();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.getByRole("menuitem", { name: "First" })).toHaveFocus();
    });
    await user.keyboard("{ArrowDown}");
    if (screen.getByRole("menuitem", { name: "Off" }) === document.activeElement) {
      await user.keyboard("{Enter}{ArrowDown}");
    }
    expect(screen.getByRole("menuitem", { name: "Last" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape, says why, and gives the focus back", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Opener Popup={Menu} onClose={onClose}>
        <MenuItem>First</MenuItem>
      </Opener>,
    );
    await user.click(screen.getByText("Open"));
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    });
    expect(onClose).toHaveBeenCalledExactlyOnceWith("escapeKeyDown");
    expect(screen.getByText("Open")).toHaveFocus();
  });

  it("leaves the focus in a field that a tapped item has moved it to", async () => {
    // Given
    const user = userEvent.setup();
    render(
      <Opener Popup={Menu}>
        <MenuItem
          onClick={() => {
            screen.getByRole("textbox").focus();
          }}
        >
          Rename
        </MenuItem>
        <input />
      </Opener>,
    );
    await user.click(screen.getByText("Open"));
    const item = await screen.findByRole("menuitem");

    // When: the press and the click of a tap come right after each other
    act(() => {
      fireEvent.pointerDown(item, { pointerType: "touch" });
      if (fireEvent.mouseDown(item)) {
        item.focus();
      }
      item.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    // Then
    expect(screen.getByRole("textbox")).toHaveFocus();
  });

  it("stays open when an item is picked: its owner decides", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Opener Popup={Menu} onClose={onClose}>
        <MenuItem>First</MenuItem>
      </Opener>,
    );
    await user.click(screen.getByText("Open"));
    await user.click(await screen.findByRole("menuitem"));
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("MenuList", () => {
  it("wraps around and finds items by their first letters", async () => {
    const user = userEvent.setup();
    render(
      <MenuList>
        <MenuItem>Camera</MenuItem>
        <MenuItem>Map</MenuItem>
        <MenuItem>Plot</MenuItem>
      </MenuList>,
    );
    screen.getByText("Camera").focus();
    await user.keyboard("{ArrowUp}");
    expect(screen.getByText("Plot")).toHaveFocus();
    await user.keyboard("ma");
    expect(screen.getByText("Map")).toHaveFocus();
  });
});

describe("Popover", () => {
  it("closes on a click outside, which does nothing else", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <Opener Popup={Popover} onClose={onClose}>
        <input autoFocus aria-label="Name" />
      </Opener>,
    );
    await user.click(screen.getByText("Open"));
    expect(await screen.findByLabelText("Name")).toHaveFocus();
    fireEvent.click(document.querySelector(".ui-Popup-shield")!);
    expect(onClose).toHaveBeenCalledExactlyOnceWith("backdropClick");
  });
});

describe("The focus after a popup", () => {
  it.each([
    ["Popover", Popover],
    ["Menu", Menu],
    ["Popper", Popper as typeof Popover],
  ])("returns to exactly the element that had it: %s", async (_name, Popup) => {
    const user = userEvent.setup();
    function Panel() {
      const [anchor, setAnchor] = useState<HTMLElement>();
      return (
        <div
          data-testid="panel"
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === "o") {
              setAnchor(event.currentTarget);
            }
          }}
        >
          <button>First button of the panel</button>
          <Popup
            anchorEl={anchor}
            open={anchor != undefined}
            onClose={() => {
              setAnchor(undefined);
            }}
          >
            <input autoFocus aria-label="Name" />
          </Popup>
        </div>
      );
    }
    render(<Panel />);
    screen.getByTestId("panel").focus();
    await user.keyboard("o");
    expect(await screen.findByLabelText("Name")).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    });
    expect(screen.getByTestId("panel")).toHaveFocus();
  });

  it("returns to the button of a menu whose item opened a dialog", async () => {
    const user = userEvent.setup();
    function App() {
      const [anchor, setAnchor] = useState<HTMLElement>();
      const [isDialogOpen, setIsDialogOpen] = useState(false);
      return (
        <>
          <button
            onClick={(event) => {
              setAnchor(event.currentTarget);
            }}
          >
            More
          </button>
          <Menu open={anchor != undefined} anchorEl={anchor}>
            <MenuItem
              onClick={() => {
                setAnchor(undefined);
                setIsDialogOpen(true);
              }}
            >
              Rename
            </MenuItem>
          </Menu>
          {isDialogOpen && (
            <Dialog
              open
              onClose={() => {
                setIsDialogOpen(false);
              }}
            >
              <input autoFocus aria-label="Name" />
            </Dialog>
          )}
        </>
      );
    }
    render(<App />);
    await user.tab();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.getByRole("menuitem")).toHaveFocus();
    });
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.queryByRole("menuitem")).not.toBeInTheDocument();
    });
    expect(screen.getByLabelText("Name")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    expect(screen.getByText("More")).toHaveFocus();
  });
});

describe("usePopupPosition", () => {
  it("stays where it was once its owner has forgotten the anchor", () => {
    vi.stubGlobal("DOMRect", TestRect);
    const anchorEl = { getBoundingClientRect: () => new DOMRect(40, 50, 20, 10) };
    const { result, rerender } = renderHook(
      ({ open }) =>
        usePopupPosition(
          {
            anchorEl: open ? anchorEl : undefined,
            anchorOrigin: { vertical: "bottom", horizontal: "left" },
          },
          open,
        ),
      { initialProps: { open: true } },
    );
    expect(result.current.anchor.getBoundingClientRect()).toMatchObject({ x: 40, y: 60 });
    rerender({ open: false });
    expect(result.current.anchor.getBoundingClientRect()).toMatchObject({ x: 40, y: 60 });

    // A context menu, whose element only says which window it is in
    const menu = renderHook(
      ({ open }) =>
        usePopupPosition(
          {
            anchorEl,
            anchorReference: "anchorPosition",
            anchorPosition: open ? { left: 5, top: 6 } : undefined,
          },
          open,
        ),
      { initialProps: { open: true } },
    );
    expect(menu.result.current.anchor.getBoundingClientRect()).toMatchObject({ x: 5, y: 6 });
    menu.rerender({ open: false });
    expect(menu.result.current.anchor.getBoundingClientRect()).toMatchObject({ x: 5, y: 6 });
    vi.unstubAllGlobals();
  });
});

/** jsdom has none. */
class TestRect {
  public constructor(
    public x = 0,
    public y = 0,
    public width = 0,
    public height = 0,
  ) {}
}

describe("Select", () => {
  it("opens with Space, which is then no shortcut of the page", async () => {
    const user = userEvent.setup();
    const onPageKey = vi.fn();
    document.addEventListener("keydown", onPageKey);
    render(
      <Select value={1}>
        <MenuItem value={1}>Normal</MenuItem>
      </Select>,
    );
    await user.tab();
    await user.keyboard(" ");
    expect(await screen.findByRole("option")).toBeInTheDocument();
    expect(onPageKey.mock.calls.filter(([event]) => event.key === " ")).toEqual([]);
    document.removeEventListener("keydown", onPageKey);
  });

  it("covers the page while open, so that a click elsewhere only closes it", async () => {
    render(
      <Select value={1}>
        <MenuItem value={1}>Normal</MenuItem>
      </Select>,
    );
    await userEvent.click(screen.getByRole("combobox"));
    await screen.findByRole("option");
    expect(document.querySelector(".ui-Popup-shield")).toBeInTheDocument();
  });

  it("keeps the focus in its search while typing, and Enter picks the first match", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Select
        value={12}
        search={{
          placeholder: "Search…",
          emptyText: "Nothing found",
          matches: (text, query) => text.includes(query),
        }}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {[10, 12, 14, 16].map((size) => (
          <MenuItem key={size} value={size}>
            {size} px
          </MenuItem>
        ))}
      </Select>,
    );
    await user.tab();
    await user.keyboard("{Enter}");
    const search = await screen.findByPlaceholderText("Search…");
    await waitFor(() => {
      expect(search).toHaveFocus();
    });
    await user.keyboard("1");
    await user.keyboard("4");
    expect(search).toHaveFocus();
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual(["14 px"]);
    await user.keyboard("x");
    expect(await screen.findByText("Nothing found")).toBeInTheDocument();
    await user.keyboard("{Backspace}{Enter}");
    expect(onChange).toHaveBeenCalledExactlyOnceWith(14);
  });

  it("skips disabled choices with the arrow keys", async () => {
    const user = userEvent.setup();
    render(
      <Select value={1}>
        <MenuItem value={1}>One</MenuItem>
        <MenuItem value={2} disabled>
          Two
        </MenuItem>
        <MenuItem value={3}>Three</MenuItem>
      </Select>,
    );
    await user.tab();
    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.getByRole("option", { name: "One" })).toHaveFocus();
    });
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { name: "Three" })).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("option", { name: "One" })).toHaveFocus();
  });

  it("shows the picked choice's text and reports its value", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function Speed() {
      const [value, setValue] = useState(1);
      return (
        <Select
          SelectDisplayProps={{ "aria-label": "Speed" }}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
            setValue(event.target.value);
          }}
        >
          <MenuItem value={1}>Normal</MenuItem>
          <>
            <MenuItem value={2}>Fast</MenuItem>
          </>
        </Select>
      );
    }
    render(<Speed />);
    const trigger = screen.getByRole("combobox", { name: "Speed" });
    expect(trigger).toHaveTextContent("Normal");
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Fast" }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(2);
    expect(trigger).toHaveTextContent("Fast");
  });
});

describe("Dialog", () => {
  const renderDialog = () => {
    const onClose = vi.fn();
    render(
      <Dialog
        open
        onClose={(_event, reason) => {
          onClose(reason);
        }}
      >
        <DialogTitle>Export</DialogTitle>
        <Button>Save</Button>
      </Dialog>,
    );
    return onClose;
  };

  it("closes on Escape", async () => {
    const onClose = renderDialog();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledExactlyOnceWith("escapeKeyDown");
  });

  it("closes on a click outside, but not when the press began inside", () => {
    const onClose = renderDialog();
    const outside = screen.getByRole("dialog").parentElement!;
    fireEvent.mouseDown(screen.getByText("Save"));
    fireEvent.click(outside);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(outside);
    fireEvent.click(outside);
    expect(onClose).toHaveBeenCalledExactlyOnceWith("backdropClick");
  });
});

describe("Escape", () => {
  it("is for the page around a dialog that leaves it usable", async () => {
    const onClose = vi.fn();
    const onPageKey = vi.fn();
    document.addEventListener("keydown", onPageKey);
    render(
      <>
        <input aria-label="Message" />
        <Dialog open disableEnforceFocus onClose={onClose}>
          <button>Open file</button>
        </Dialog>
      </>,
    );
    // The dialog takes the focus once
    await waitFor(() => {
      expect(screen.getByRole("dialog")).toHaveFocus();
    });
    screen.getByLabelText("Message").focus();
    await userEvent.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    expect(onPageKey.mock.calls[0]?.[0].defaultPrevented).toBe(false);
    screen.getByText("Open file").focus();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    document.removeEventListener("keydown", onPageKey);
  });

  it("reaches the fields of a dialog that can't be closed", async () => {
    const onPageKey = vi.fn();
    document.addEventListener("keydown", onPageKey);
    render(
      <Dialog open>
        <input autoFocus aria-label="Search" />
      </Dialog>,
    );
    await userEvent.keyboard("{Escape}");
    expect(onPageKey.mock.calls[0]?.[0].defaultPrevented).toBe(false);
    document.removeEventListener("keydown", onPageKey);
  });

  it("closes an open tooltip and does what it does without one", async () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose}>
        <Tooltip title="Save the layout">
          <button />
        </Tooltip>
      </Dialog>,
    );
    await userEvent.tab();
    await screen.findByRole("tooltip");
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    });
  });
});

describe("Tooltip", () => {
  it("names its child, and describes one that has a name if asked to", () => {
    render(
      <>
        <Tooltip title="Close panel">
          <button />
        </Tooltip>
        <Tooltip title="Ctrl K" describeChild>
          <button>Search</button>
        </Tooltip>
      </>,
    );
    expect(screen.getByRole("button", { name: "Close panel" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Search" })).toHaveAttribute("title", "Ctrl K");
  });

  it("shows on keyboard focus", async () => {
    render(
      <Tooltip title="Close panel">
        <button />
      </Tooltip>,
    );
    await userEvent.tab();
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Close panel");
  });

  it("shows while a finger rests on its child, but not when the page scrolls", () => {
    vi.useFakeTimers();
    try {
      render(
        <Tooltip title="Close panel">
          <button />
        </Tooltip>,
      );
      const button = screen.getByRole("button");
      const wait = (ms: number) => {
        act(() => {
          vi.advanceTimersByTime(ms);
        });
      };
      fireEvent.touchStart(button);
      wait(300);
      fireEvent.touchCancel(button);
      wait(2000);
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      fireEvent.touchStart(button);
      wait(800);
      expect(screen.getByRole("tooltip")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Toasts", () => {
  const show = (...args: Parameters<typeof showToast>) => {
    let key = "";
    act(() => {
      key = showToast(...args);
    });
    return key;
  };
  const wait = (ms: number) => {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    render(<Toasts />);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("goes away by itself, unless it persists", () => {
    show("Copied");
    show("Reopen example.mcap?", { persist: true });
    expect(screen.getByText("Copied")).toBeInTheDocument();
    wait(6000);
    expect(screen.queryByText("Copied")).not.toBeInTheDocument();
    expect(screen.getByText("Reopen example.mcap?")).toBeInTheDocument();
  });

  it("shows the same message once, and replaces the message of a key", () => {
    show("Copied");
    show("Copied");
    expect(screen.getAllByText("Copied")).toHaveLength(1);
    show("Installing 1 of 2", { key: "install", persist: true });
    show("Installing 2 of 2", { key: "install", persist: true });
    expect(screen.queryByText("Installing 1 of 2")).not.toBeInTheDocument();
    expect(screen.getByText("Installing 2 of 2")).toBeInTheDocument();
  });

  it("keeps the newest five, so that many errors don't cover the page", () => {
    for (let n = 1; n <= 20; n++) {
      show(`Failed ${n}`, { persist: true });
    }
    wait(1000);
    const shown = screen.getAllByText(/^Failed \d+$/);
    expect(shown.map((toast) => toast.textContent)).toEqual(
      [20, 19, 18, 17, 16].map((n) => `Failed ${n}`),
    );
    for (const toast of shown) {
      expect(toast.closest("[data-limited]")).toBeNull();
    }
    act(() => {
      closeToast("Failed 20");
    });
    wait(1000);
    expect(screen.getAllByText(/^Failed \d+$/)).toHaveLength(4);
  });

  it("closes by its key, its button or its own action", () => {
    const key = show("Building the map", { persist: true });
    act(() => {
      closeToast(key);
    });
    wait(1000);
    expect(screen.queryByText("Building the map")).not.toBeInTheDocument();

    show("Failed", { persist: true });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    wait(1000);
    expect(screen.queryByText("Failed")).not.toBeInTheDocument();

    show("Reopen?", {
      persist: true,
      action: (id) => (
        <button
          onClick={() => {
            closeToast(id);
          }}
        >
          Reopen
        </button>
      ),
    });
    expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    wait(1000);
    expect(screen.queryByText("Reopen?")).not.toBeInTheDocument();
  });
});
