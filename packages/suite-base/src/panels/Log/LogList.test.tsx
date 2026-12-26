/** @jest-environment jsdom */
// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { act, render, screen, cleanup, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import type { Mock } from "vitest";
import "@testing-library/jest-dom/vitest";

import MockMessagePipelineProvider from "@digitalis/suite-base/components/MessagePipeline/MockMessagePipelineProvider";
import MockPanelContextProvider from "@digitalis/suite-base/components/MockPanelContextProvider";
import {
  TimelineInteractionStateStore,
  useTimelineInteractionState,
} from "@digitalis/suite-base/context/TimelineInteractionStateContext";
import { useAppTimeFormat } from "@digitalis/suite-base/hooks";
import { NormalizedLogMessage } from "@digitalis/suite-base/panels/Log/types";
import TimelineInteractionStateProvider from "@digitalis/suite-base/providers/TimelineInteractionStateProvider";
import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import LogList, { LogListApi, LogListProps, rowsToRender } from "./LogList";
import { PlayheadLogList } from "./index";

function createMockLogMessage(
  index: number,
  level: number,
  message?: string,
): NormalizedLogMessage {
  return {
    topic: "/log",
    receiveTime: { sec: 2000 + index, nsec: 0 },
    stamp: { sec: 1000 + index, nsec: 0 },
    level,
    message: message ?? `Test log message ${index}`,
  };
}

// Mock the hooks
vi.mock("@digitalis/suite-base/hooks", () => ({
  useAppTimeFormat: vi.fn(),
}));

describe("rowsToRender", () => {
  const range = (startIndex: number, endIndex: number, count = 100) => ({
    startIndex,
    endIndex,
    overscan: 3,
    count,
  });

  it("widens the visible rows and the overscan to whole blocks of eight", () => {
    // Visible 10..20, overscan 3: rows 7..23 are needed, blocks 0..7, 8..15 and 16..23 hold them
    expect(rowsToRender(range(10, 20))).toEqual(Array.from({ length: 24 }, (_, i) => i));
  });

  it("stops at the first and the last row", () => {
    expect(rowsToRender(range(0, 2, 5))).toEqual([0, 1, 2, 3, 4]);
    expect(rowsToRender(range(0, 0, 0))).toEqual([]);
  });

  it("changes the rows when a block boundary is crossed, not on every row scrolled", () => {
    let changes = 0;
    let previous = rowsToRender(range(16, 26)).join();
    for (let scrolled = 1; scrolled <= 16; scrolled++) {
      const rows = rowsToRender(range(16 + scrolled, 26 + scrolled));
      // Always holds the visible rows and the overscan
      expect(rows[0]).toBeLessThanOrEqual(16 + scrolled - 3);
      expect(rows.at(-1)).toBeGreaterThanOrEqual(26 + scrolled + 3);
      if (rows.join() !== previous) {
        changes++;
        previous = rows.join();
      }
    }
    // Needed rows start at 13 + scrolled and end at 29 + scrolled: the first passes a multiple of
    // eight at 3 and 11 rows scrolled, and the end passes one (32, 40) at the same two steps.
    expect(changes).toBe(2);
  });
});

describe("LogList Component", () => {
  let originalClientHeight: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    (useAppTimeFormat as Mock).mockReturnValue({
      timeFormat: "SEC",
      timeZone: "UTC",
    });
    // jsdom has no layout and the virtualizer renders no rows for a 0px tall scroll container
    originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get() {
        return 12;
      },
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
    cleanup();
    if (originalClientHeight) {
      Object.defineProperty(HTMLElement.prototype, "clientHeight", originalClientHeight);
    }
  });

  function setup(items: NormalizedLogMessage[] = [], extraProps: Partial<LogListProps> = {}) {
    const props: LogListProps = {
      items,
      ...extraProps,
    };

    const ui: React.ReactElement = (
      <ThemeProvider isDark>
        <MockPanelContextProvider>
          <LogList {...props} />
        </MockPanelContextProvider>
      </ThemeProvider>
    );

    return {
      ...render(ui),
      props,
      user: userEvent.setup(),
    };
  }

  it("should render the component correctly", () => {
    // Given / When
    setup();
    const virtualizedList = screen.getByTestId("virtualized-list");
    // Then
    expect(virtualizedList).toBeInTheDocument();
  });

  it("should handle empty items array", () => {
    // Given / When
    setup([]);
    const virtualizedList = screen.getByTestId("virtualized-list");
    // Then
    expect(virtualizedList).toBeInTheDocument();
  });

  it("should not display scroll-to-bottom button initially", () => {
    // Given / When
    setup();
    const scrollButton = screen.queryByTestId("scroll-to-bottom-button");
    // Then
    expect(scrollButton).not.toBeInTheDocument();
  });

  it("should display different log levels", () => {
    // Given / When
    // Create mock data with different log levels
    const mockItems: NormalizedLogMessage[] = [
      createMockLogMessage(0, 1, "Debug message"), // Debug level
      createMockLogMessage(1, 2, "Info message"), // Info level
      createMockLogMessage(2, 3, "Warning message"), // Warn level
      createMockLogMessage(3, 4, "Error message"), // Error level
      createMockLogMessage(4, 1, "Another debug"), // Another debug
    ];

    setup(mockItems);

    // Check that the virtualized list is rendered
    const virtualizedList = screen.getByTestId("virtualized-list");
    expect(virtualizedList).toBeInTheDocument();

    // Then
    // Verify log messages are displayed
    expect(virtualizedList.textContent).toContain("Debug message");
    expect(virtualizedList.textContent).toContain("Info message");
    expect(virtualizedList.textContent).toContain("Warning message");
    expect(virtualizedList.textContent).toContain("Error message");
    expect(virtualizedList.textContent).toContain("Another debug");

    // Verify log levels are displayed
    expect(virtualizedList.textContent).toContain("DEBUG");
    expect(virtualizedList.textContent).toContain("INFO");
    expect(virtualizedList.textContent).toContain("WARN");
    expect(virtualizedList.textContent).toContain("ERROR");
  });

  describe("scroll behavior", () => {
    function scrollTo(
      element: HTMLElement,
      {
        scrollTop,
        offsetHeight,
        scrollHeight,
      }: { scrollTop: number; offsetHeight: number; scrollHeight: number },
    ) {
      Object.defineProperty(element, "scrollTop", {
        configurable: true,
        value: scrollTop,
      });
      Object.defineProperty(element, "offsetHeight", {
        configurable: true,
        value: offsetHeight,
      });
      Object.defineProperty(element, "scrollHeight", {
        configurable: true,
        value: scrollHeight,
      });
      fireEvent.scroll(element);
    }

    it("shows scroll-to-bottom button when scrolled away from end", () => {
      const items = Array.from({ length: 5 }, (_, i) => createMockLogMessage(i, 2));
      setup(items);

      expect(screen.queryByTestId("scroll-to-bottom-button")).not.toBeInTheDocument();

      scrollTo(screen.getByTestId("scrollable-list"), {
        scrollTop: 10,
        offsetHeight: 100,
        scrollHeight: 1000,
      });

      expect(screen.getByTestId("scroll-to-bottom-button")).toBeInTheDocument();
    });

    it("hides scroll-to-bottom button when scrolled back to end", () => {
      const items = Array.from({ length: 5 }, (_, i) => createMockLogMessage(i, 2));
      setup(items);

      const list = screen.getByTestId("scrollable-list");

      scrollTo(list, { scrollTop: 10, offsetHeight: 100, scrollHeight: 1000 });
      expect(screen.getByTestId("scroll-to-bottom-button")).toBeInTheDocument();

      scrollTo(list, { scrollTop: 900, offsetHeight: 100, scrollHeight: 1000 });
      expect(screen.queryByTestId("scroll-to-bottom-button")).not.toBeInTheDocument();
    });

    it("clicking scroll-to-bottom button restores autoscroll and hides button", async () => {
      const items = Array.from({ length: 5 }, (_, i) => createMockLogMessage(i, 2));
      const { user } = setup(items);

      scrollTo(screen.getByTestId("scrollable-list"), {
        scrollTop: 10,
        offsetHeight: 100,
        scrollHeight: 1000,
      });

      const button = screen.getByTestId("scroll-to-bottom-button");
      expect(button).toBeInTheDocument();

      await user.click(button);

      expect(screen.queryByTestId("scroll-to-bottom-button")).not.toBeInTheDocument();
    });
  });

  describe("scroll api", () => {
    const items = Array.from({ length: 5 }, (_, i) => createMockLogMessage(i, 2));

    it("stops following on scrollToIndex and resumes on follow", () => {
      const apiRef = createRef<LogListApi>();
      setup(items, { apiRef });

      act(() => {
        apiRef.current!.scrollToIndex(0);
      });
      expect(screen.getByTestId("scroll-to-bottom-button")).toBeInTheDocument();

      act(() => {
        apiRef.current!.follow();
      });
      expect(screen.queryByTestId("scroll-to-bottom-button")).not.toBeInTheDocument();
    });

    it("reports only a user's resume of following", async () => {
      const apiRef = createRef<LogListApi>();
      const onDeselect = vi.fn();
      const { user } = setup(items, { apiRef, onDeselect });

      act(() => {
        apiRef.current!.scrollToIndex(0);
      });
      act(() => {
        apiRef.current!.follow();
      });
      expect(onDeselect).not.toHaveBeenCalled();

      act(() => {
        apiRef.current!.scrollToIndex(0);
      });
      await user.click(screen.getByTestId("scroll-to-bottom-button"));
      expect(onDeselect).toHaveBeenCalledTimes(1);
    });

    it("does not take its own scrolling to the playhead as user input", () => {
      // 14px rows in a 12px viewport, and scrollTo moves scrollTop like a browser would
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
        height: 14,
      } as DOMRect);
      vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(70);
      const scrollTo = vi.fn(function (this: Element, options: ScrollToOptions) {
        Object.defineProperty(this, "scrollTop", { configurable: true, value: options.top });
      });
      Object.defineProperty(Element.prototype, "scrollTo", { configurable: true, value: scrollTo });

      try {
        // The playhead is on row 1, so following scrolls away from the end
        setup(items, { currentTime: { sec: 2001, nsec: 0 } });
        expect(scrollTo).toHaveBeenCalled();

        fireEvent.scroll(screen.getByTestId("scrollable-list"));

        expect(screen.queryByTestId("scroll-to-bottom-button")).not.toBeInTheDocument();
      } finally {
        delete (Element.prototype as Partial<Element>).scrollTo;
        vi.restoreAllMocks();
      }
    });
  });

  describe("playhead and row actions", () => {
    const items = Array.from({ length: 5 }, (_, i) => createMockLogMessage(i, 2));

    it("seeks to the receive time of a clicked row", async () => {
      const onSeek = vi.fn();
      const { user } = setup(items, {
        onSeek,
        currentTime: { sec: 2000, nsec: 0 },
      });

      await user.click(screen.getByText("Test log message 3"));

      expect(onSeek).toHaveBeenCalledWith({ sec: 2003, nsec: 0 });
    });

    it("copies a row without seeking", async () => {
      const onSeek = vi.fn();
      const onCopy = vi.fn();
      const { user } = setup(items, { onSeek, onCopy });

      await user.click(screen.getAllByLabelText("Copy log message")[1]!);

      expect(onCopy).toHaveBeenCalledWith(items[1]);
      expect(onSeek).not.toHaveBeenCalled();
    });

    it("marks the row at the playhead and dims later rows", () => {
      setup(items, {
        onSeek: vi.fn(),
        currentTime: { sec: 2002, nsec: 500 },
      });

      const row = (text: string) => screen.getByText(text).closest("[aria-posinset]")!.firstChild!;
      const style = (text: string) => getComputedStyle(row(text) as Element);

      expect(style("Test log message 2").opacity).not.toBe("0.5");
      expect(style("Test log message 3").opacity).toBe("0.5");
      expect(style("Test log message 1").opacity).not.toBe("0.5");
    });

    it("marks the jumped-to row among rows sharing the playhead's time", () => {
      // Three rows at one time; the jump landed on the middle one
      const group = [0, 1, 2].map((i) => createMockLogMessage(0, 4, `Same stamp ${i}`));
      const row = (text: string) => screen.getByText(text).closest("[aria-posinset]")!.firstChild!;
      const style = (text: string) => getComputedStyle(row(text) as Element);

      const { rerender } = setup(group, { currentTime: { sec: 2000, nsec: 0 } });
      expect(style("Same stamp 2").opacity).not.toBe("0.5");

      const list = (props: Partial<LogListProps>) => (
        <ThemeProvider isDark>
          <MockPanelContextProvider>
            <LogList items={group} currentTime={{ sec: 2000, nsec: 0 }} {...props} />
          </MockPanelContextProvider>
        </ThemeProvider>
      );
      rerender(list({ selected: group[1] }));
      expect(style("Same stamp 1").opacity).not.toBe("0.5");
      expect(style("Same stamp 2").opacity).toBe("0.5");

      // Once the playhead moves on, the playhead row is marked again
      rerender(list({ selected: group[1], currentTime: { sec: 2001, nsec: 0 } }));
      expect(style("Same stamp 2").opacity).not.toBe("0.5");
    });

    it("ends the selection once the playhead leaves its time, not while its seek is pending", () => {
      const onDeselect = vi.fn();
      const list = (sec: number, { cleared = false } = {}) => (
        <ThemeProvider isDark>
          <MockPanelContextProvider>
            <LogList
              items={items}
              selected={cleared ? undefined : items[3]}
              onDeselect={onDeselect}
              currentTime={{ sec, nsec: 0 }}
            />
          </MockPanelContextProvider>
        </ThemeProvider>
      );

      // The jump's seek to 2003 hasn't landed yet
      const { rerender } = render(list(2000));
      expect(onDeselect).not.toHaveBeenCalled();

      rerender(list(2003));
      expect(onDeselect).not.toHaveBeenCalled();

      // Leaving the selected row's time ends the selection
      rerender(list(2001));
      expect(onDeselect).toHaveBeenCalledTimes(1);

      // A later jump to the same row starts over: its seek is pending again
      rerender(list(2001, { cleared: true }));
      rerender(list(2001));
      expect(onDeselect).toHaveBeenCalledTimes(1);
      rerender(list(2003));
      rerender(list(2002));
      expect(onDeselect).toHaveBeenCalledTimes(2);
    });
  });

  describe("repeated messages", () => {
    // Rows: "same" x3, "other"
    const items = ["same", "same", "same", "other"].map((message, i) =>
      createMockLogMessage(i, 2, message),
    );
    const groupStarts = [0, 3];
    const rowTexts = () => screen.getAllByRole("listitem").map((row) => row.textContent);

    it("shows a group as one row with its count and expands into the single messages", async () => {
      const onSeek = vi.fn();
      const { user } = setup(items, { groupStarts, onSeek });
      expect(rowTexts()).toEqual([
        expect.stringMatching(/1000\..*same3$/),
        expect.stringMatching(/1003\..*other$/),
      ]);

      await user.click(screen.getByRole("button", { name: "Show each repeat (3)" }));

      expect(rowTexts()).toEqual([
        expect.stringMatching(/1000\..*same3$/),
        expect.stringMatching(/1001\..*same$/),
        expect.stringMatching(/1002\..*same$/),
        expect.stringMatching(/1003\..*other$/),
      ]);
      expect(onSeek).not.toHaveBeenCalled();
      // Following would scroll the expanded group away
      expect(screen.getByTestId("scroll-to-bottom-button")).toBeInTheDocument();

      // Each of its rows folds the group back
      await user.click(screen.getAllByRole("button", { name: "Group repeats again (3)" })[2]!);
      expect(rowTexts()).toHaveLength(2);
    });

    it("keeps a group expanded while messages arrive before, in and after it", async () => {
      const list = (all: NormalizedLogMessage[], starts: number[]) => (
        <ThemeProvider isDark>
          <MockPanelContextProvider>
            <LogList items={all} groupStarts={starts} />
          </MockPanelContextProvider>
        </ThemeProvider>
      );
      const { rerender } = render(list(items.slice(1, 3), [0]));
      await userEvent.click(screen.getByRole("button", { name: "Show each repeat (2)" }));
      expect(rowTexts()).toHaveLength(2);

      rerender(list(items, groupStarts));
      expect(rowTexts()).toHaveLength(4);
    });

    it("marks the group at the playhead and dims only later rows", () => {
      setup(items, { groupStarts, currentTime: { sec: 2001, nsec: 0 } });
      const [group, other] = screen
        .getAllByRole("listitem")
        .map((row) => row.firstChild as HTMLElement);
      expect(group!.className).toContain("current");
      expect(getComputedStyle(other!).opacity).toBe("0.5");
    });
  });

  it("reads only a few rows when just the playhead moves", () => {
    // Given a long list, with reads of its rows counted (jsdom rows have no height otherwise)
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 100, 20),
    );
    const rows = Array.from({ length: 1_000 }, (_, i) => createMockLogMessage(i, 2));
    let reads = 0;
    const items = new Proxy(rows, {
      get(target, key, receiver) {
        if (typeof key === "string" && /^\d+$/.test(key)) {
          reads++;
        }
        return Reflect.get(target, key, receiver) as unknown;
      },
    });
    const listFor = (sec: number) => (
      <ThemeProvider isDark>
        <MockPanelContextProvider>
          <LogList items={items} onSeek={vi.fn()} currentTime={{ sec, nsec: 0 }} />
        </MockPanelContextProvider>
      </ThemeProvider>
    );
    const { rerender } = render(listFor(2_500));

    // When only the playhead moves
    reads = 0;
    rerender(listFor(2_501));

    // Then the rows are not all walked again
    expect(reads).toBeLessThan(200);
  });

  describe("shared hover time", () => {
    let store: TimelineInteractionStateStore | undefined;
    function StoreSpy() {
      store = useTimelineInteractionState((state) => state);
      return <></>;
    }

    function setupHover() {
      // Rows at 2000..2004 s, data source starts at 2000 s
      const items = [0, 1, 2, 3, 4].map((i) => createMockLogMessage(i, 2));
      render(
        <ThemeProvider isDark>
          <MockMessagePipelineProvider startTime={{ sec: 2000, nsec: 0 }}>
            <TimelineInteractionStateProvider>
              <MockPanelContextProvider>
                <StoreSpy />
                <PlayheadLogList items={items} />
              </MockPanelContextProvider>
            </TimelineInteractionStateProvider>
          </MockMessagePipelineProvider>
        </ThemeProvider>,
      );
      return screen.getAllByRole("listitem");
    }

    const hoveredRows = () =>
      screen
        .getAllByRole("listitem")
        .filter((row) => (row.firstChild as HTMLElement).className.includes("hovered"))
        .map((row) => row.getAttribute("aria-posinset"));

    it("publishes the hovered row's time and clears it on leave", () => {
      const rows = setupHover();
      fireEvent.mouseEnter(rows[3]!.firstChild as HTMLElement);
      expect(store?.hoverValue).toMatchObject({ type: "PLAYBACK_SECONDS", value: 3 });
      // Its own hover doesn't mark rows, the pointer already shows which one
      expect(hoveredRows()).toEqual([]);

      fireEvent.mouseLeave(screen.getByTestId("virtualized-list"));
      expect(store?.hoverValue).toBeUndefined();
    });

    it("marks the row nearest a time hovered elsewhere, without scrolling", () => {
      setupHover();
      const scrollable = screen.getByTestId("scrollable-list");
      const scrollTop = scrollable.scrollTop;

      act(() => {
        store!.setHoverValue({ componentId: "plot", type: "PLAYBACK_SECONDS", value: 1.6 });
      });
      expect(hoveredRows()).toEqual(["3"]);
      expect(scrollable.scrollTop).toBe(scrollTop);
      expect(screen.queryByTestId("scroll-to-bottom-button")).not.toBeInTheDocument();

      // Non-time axes (e.g. a Plot over a message index) don't map to rows
      act(() => {
        store!.setHoverValue({ componentId: "plot", type: "OTHER", value: 1 });
      });
      expect(hoveredRows()).toEqual([]);
    });
  });
});
