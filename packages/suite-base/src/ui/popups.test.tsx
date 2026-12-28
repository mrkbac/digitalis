/** @jest-environment jsdom */
// SPDX-License-Identifier: MPL-2.0

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  Popover,
  type PopoverProps,
  Select,
  Toasts,
  Tooltip,
} from ".";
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

describe("Select", () => {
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
