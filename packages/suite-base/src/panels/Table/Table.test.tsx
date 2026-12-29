/** @jest-environment jsdom */

// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { BasicBuilder } from "@lichtblick/test-builders";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";

import ThemeProvider from "@digitalis/suite-base/theme/ThemeProvider";

import Table from "./Table";

const iconButtonRenders = vi.hoisted(() => ({ count: 0 }));
vi.mock("@digitalis/suite-base/components/PanelButton", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@digitalis/suite-base/components/PanelButton")>();
  return {
    ...original,
    PanelIconButton: (props: Parameters<typeof original.PanelIconButton>[0]) => {
      iconButtonRenders.count++;
      return <original.PanelIconButton {...props} />;
    },
  };
});

const EMPTY_STATE_TEXT = /Cannot render primitive values in a table/;

function renderTable(value: unknown, accessorPath = "") {
  return render(
    <ThemeProvider isDark={false}>
      <Table value={value} accessorPath={accessorPath} />
    </ThemeProvider>,
  );
}

function getBodyRows(container: HTMLElement): HTMLTableRowElement[] {
  const table = container.querySelector("table")!;
  return Array.from(table.querySelectorAll(":scope > tbody > tr"));
}

function getColumnText(container: HTMLElement, columnIndex: number): (string | null)[] {
  return getBodyRows(container).map((row) => row.children[columnIndex]!.textContent);
}

/** A pagination button; the row expanders draw the same chevrons. */
function getButtonByIcon(iconTestId: string): HTMLButtonElement {
  return screen
    .getAllByTestId(iconTestId)
    .map((icon) => icon.closest("button")!)
    .find((button) => button.dataset.testid?.startsWith("expand-row") !== true)!;
}

describe("Table", () => {
  it("keeps room for the longest number a column has shown", () => {
    const table = (speed: number) => (
      <ThemeProvider isDark={false}>
        <Table value={{ name: "lidar", speed }} accessorPath="" />
      </ThemeProvider>
    );
    const minWidth = () => screen.getByTestId("column-header-speed").style.minWidth;

    const { rerender } = render(table(-0.125));
    const widest = minWidth();
    expect(widest).toContain("6ch");
    expect(screen.getByTestId("column-header-name").style.minWidth).toBe("");

    rerender(table(2));
    expect(minWidth()).toBe(widest);
  });

  it("keeps room for the longest double as soon as a column shows a measured value", () => {
    render(
      <ThemeProvider isDark={false}>
        <Table value={{ speed: 7.742311011408951, stamp: 1532402905114000000n }} accessorPath="" />
      </ThemeProvider>,
    );
    expect(screen.getByTestId("column-header-speed").style.minWidth).toContain("22ch");
    expect(screen.getByTestId("column-header-stamp").style.minWidth).toContain("19ch");
  });

  describe("empty state", () => {
    it.each([
      ["a number", BasicBuilder.number()],
      ["a string", BasicBuilder.string()],
      ["null", null],
      ["undefined", undefined],
      ["an array of primitives", BasicBuilder.numbers()],
      ["an empty array", []],
    ])("should render the empty state when the value is %s", (_, value) => {
      // Given / When
      renderTable(value);

      // Then
      expect(screen.getByText(EMPTY_STATE_TEXT)).toBeInTheDocument();
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });
  });

  describe("rendering", () => {
    it("should render one header per key plus the expander column", () => {
      // Given
      const value = [{ first: BasicBuilder.string(), second: BasicBuilder.number() }];

      // When
      renderTable(value);

      // Then
      expect(screen.getByTestId("column-header-expander")).toBeInTheDocument();
      expect(screen.getByTestId("column-header-first")).toHaveTextContent("first");
      expect(screen.getByTestId("column-header-second")).toHaveTextContent("second");
    });

    it("should render one row per array item with its values", () => {
      // Given
      const items = [
        { name: BasicBuilder.string(), count: BasicBuilder.number() },
        { name: BasicBuilder.string(), count: BasicBuilder.number() },
      ];

      // When
      const { container } = renderTable(items);

      // Then
      expect(getColumnText(container, 1)).toEqual(items.map((item) => item.name));
      expect(getColumnText(container, 2)).toEqual(items.map((item) => `${item.count}`));
    });

    it("should render a single object as one row", () => {
      // Given
      const value = { name: BasicBuilder.string() };

      // When
      const { container } = renderTable(value);

      // Then
      expect(getColumnText(container, 1)).toEqual([value.name]);
    });

    it("should render null and undefined cell values as text", () => {
      // Given
      const value = [{ nullable: null, missing: undefined }];

      // When
      const { container } = renderTable(value);

      // Then
      expect(getColumnText(container, 1)).toEqual(["null"]);
      expect(getColumnText(container, 2)).toEqual(["undefined"]);
    });

    it("should render arrays of primitives inside a cell as JSON", () => {
      // Given
      const list = BasicBuilder.numbers(3);

      // When
      const { container } = renderTable([{ list }]);

      // Then
      expect(getColumnText(container, 1)).toEqual([JSON.stringify(list)]);
    });

    it("should render typed arrays as a single column without expander", () => {
      // Given
      const value = new Float32Array([1.5, 2.5, 3.5]);

      // When
      const { container } = renderTable(value);

      // Then
      expect(screen.getByTestId("column-header-typedArray")).toBeInTheDocument();
      expect(screen.queryByTestId("column-header-expander")).not.toBeInTheDocument();
      expect(getColumnText(container, 0)).toEqual(["1.5", "2.5", "3.5"]);
    });

    it("renders int64 arrays as a single column", () => {
      const { container } = renderTable(new BigInt64Array([1n, -9007199254740993n]));

      expect(screen.getByTestId("column-header-typedArray")).toBeInTheDocument();
      expect(getColumnText(container, 0)).toEqual(["1", "-9007199254740993"]);
    });

    it("converts only the shown page of a long typed array", () => {
      // Given
      const value = new Uint8Array(100_000).map((_, i) => i % 256);
      const from = vi.spyOn(Array, "from");

      // When
      const { container } = renderTable(value);

      // Then
      expect(getColumnText(container, 0)).toHaveLength(10);
      expect(getColumnText(container, 0)[3]).toBe("3");
      expect(screen.getByText("1 of 10000")).toBeInTheDocument();
      expect(from).not.toHaveBeenCalledWith(value);
      from.mockRestore();
    });

    it("should prefix column ids and hide expander and pagination when nested", () => {
      // Given
      const accessorPath = "parent.child";

      // When
      renderTable([{ leaf: BasicBuilder.string() }], accessorPath);

      // Then
      expect(screen.getByTestId("column-header-parent-child-leaf")).toBeInTheDocument();
      expect(screen.queryByTestId("column-header-expander")).not.toBeInTheDocument();
      expect(screen.queryByText(/Page/)).not.toBeInTheDocument();
    });

    it("should render a table for nested arrays of primitives", () => {
      // Given / When
      renderTable(BasicBuilder.numbers(), "nested");

      // Then
      expect(screen.queryByText(EMPTY_STATE_TEXT)).not.toBeInTheDocument();
      expect(screen.getByRole("table")).toBeInTheDocument();
    });
  });

  describe("expanding", () => {
    it("should expand and collapse all object cells of a row with the expander", () => {
      // Given
      const nestedValue = BasicBuilder.number();
      renderTable([{ nested: { inner: nestedValue } }]);
      expect(screen.getByTestId("expand-cell-nested-0")).toHaveTextContent("Object");
      expect(screen.getByTestId("expand-row-0")).toContainElement(
        screen.getAllByTestId("ChevronRightIcon")[0]!,
      );

      // When
      fireEvent.click(screen.getByTestId("expand-row-0"));

      // Then
      expect(screen.queryByTestId("expand-cell-nested-0")).not.toBeInTheDocument();
      expect(screen.getByTestId("column-header-inner")).toBeInTheDocument();
      expect(screen.getByText(`${nestedValue}`)).toBeInTheDocument();

      // When
      fireEvent.click(screen.getAllByTestId("expand-row-0")[0]!);

      // Then
      expect(screen.getByTestId("expand-cell-nested-0")).toHaveTextContent("Object");
    });

    it("should expand a single object cell when clicked", () => {
      // Given
      const nestedValue = BasicBuilder.number();
      renderTable([{ nested: { inner: nestedValue } }]);

      // When
      fireEvent.click(screen.getByTestId("expand-cell-nested-0"));

      // Then
      expect(screen.getByText(`${nestedValue}`)).toBeInTheDocument();
      expect(screen.queryByTestId("expand-cell-nested-0")).not.toBeInTheDocument();
    });
  });

  describe("new messages", () => {
    const message = (seq: number) =>
      Array.from({ length: 25 }, (_, index) => ({ index, value: seq * 100 + index }));
    const table = (seq: number) => (
      <ThemeProvider isDark={false}>
        <Table value={message(seq)} accessorPath="" />
      </ThemeProvider>
    );

    it("shows the new values without rendering the row and page buttons again", () => {
      // Given
      const { container, rerender } = render(table(1));
      const rendersBefore = iconButtonRenders.count;

      // When
      rerender(table(2));

      // Then
      expect(getColumnText(container, 2).slice(0, 2)).toEqual(["200", "201"]);
      expect(iconButtonRenders.count).toBe(rendersBefore);
    });

    it("keeps the buttons working on the newest message", () => {
      // Given
      const { container, rerender } = render(table(1));
      rerender(table(2));

      // When
      fireEvent.click(getButtonByIcon("ChevronRightIcon"));
      rerender(table(3));

      // Then
      expect(screen.getByText("2 of 3")).toBeInTheDocument();
      expect(getColumnText(container, 2)[0]).toBe("310");
      expect(getButtonByIcon("ChevronLeftIcon")).toBeEnabled();

      // When
      fireEvent.click(screen.getByTestId("expand-row-0"));
      rerender(table(4));

      // Then
      expect(screen.getByTestId("expand-row-0")).toHaveAttribute(
        "title",
        expect.stringContaining("Collapse"),
      );
      expect(screen.getByTestId("expand-row-1")).toHaveAttribute(
        "title",
        expect.stringContaining("Expand"),
      );
    });
  });

  describe("sorting", () => {
    it("should sort string columns ascending first, then descending, then unsorted", () => {
      // Given
      const { container } = renderTable([{ name: "b" }, { name: "a10" }, { name: "a2" }]);
      const header = screen.getByTestId("column-header-name");

      // When
      fireEvent.click(header);

      // Then
      expect(getColumnText(container, 1)).toEqual(["a2", "a10", "b"]);
      expect(header.className).toContain("sortAsc");

      // When
      fireEvent.click(header);

      // Then
      expect(getColumnText(container, 1)).toEqual(["b", "a10", "a2"]);
      expect(header.className).toContain("sortDesc");

      // When
      fireEvent.click(header);

      // Then
      expect(getColumnText(container, 1)).toEqual(["b", "a10", "a2"]);
      expect(header.className).not.toMatch(/sortAsc|sortDesc/);
    });

    it("should sort number columns descending first", () => {
      // Given
      const { container } = renderTable([{ n: 2 }, { n: 3 }, { n: 1 }]);

      // When
      fireEvent.click(screen.getByTestId("column-header-n"));

      // Then
      expect(getColumnText(container, 1)).toEqual(["3", "2", "1"]);
    });
  });

  describe("pagination", () => {
    const items = Array.from({ length: 25 }, (_, index) => ({ index }));

    it("should show the first page and disable backward navigation", () => {
      // Given / When
      const { container } = renderTable(items);

      // Then
      expect(screen.getByText("1 of 3")).toBeInTheDocument();
      expect(getBodyRows(container)).toHaveLength(10);
      expect(getButtonByIcon("JumpToFirstIcon")).toBeDisabled();
      expect(getButtonByIcon("ChevronLeftIcon")).toBeDisabled();
      expect(getButtonByIcon("ChevronRightIcon")).toBeEnabled();
      expect(getButtonByIcon("JumpToLastIcon")).toBeEnabled();
    });

    it("should navigate between pages", () => {
      // Given
      const { container } = renderTable(items);

      // When
      fireEvent.click(getButtonByIcon("ChevronRightIcon"));

      // Then
      expect(screen.getByText("2 of 3")).toBeInTheDocument();
      expect(getColumnText(container, 1)[0]).toBe("10");

      // When
      fireEvent.click(getButtonByIcon("JumpToLastIcon"));

      // Then
      expect(screen.getByText("3 of 3")).toBeInTheDocument();
      expect(getBodyRows(container)).toHaveLength(5);
      expect(getButtonByIcon("ChevronRightIcon")).toBeDisabled();

      // When
      fireEvent.click(getButtonByIcon("ChevronLeftIcon"));

      // Then
      expect(screen.getByText("2 of 3")).toBeInTheDocument();

      // When
      fireEvent.click(getButtonByIcon("JumpToFirstIcon"));

      // Then
      expect(screen.getByText("1 of 3")).toBeInTheDocument();
      expect(getColumnText(container, 1)[0]).toBe("0");
    });

    it("should change the page size", async () => {
      // Given
      const { container } = renderTable(items);

      // When
      fireEvent.mouseDown(screen.getByRole("combobox"));
      await userEvent.click(await screen.findByRole("option", { name: "Show 20" }));

      // Then
      expect(screen.getByText("1 of 2")).toBeInTheDocument();
      expect(getBodyRows(container)).toHaveLength(20);
    });
  });
});
