// SPDX-License-Identifier: MPL-2.0

import type { Row } from "@tanstack/react-table";

import type { CellValue, TableFeatures } from "./types";

type GetRows = () => readonly Row<TableFeatures, CellValue>[];

/** The rows each table element shows. Cells are looked up on a press, not registered per message. */
const rowsByTable = new WeakMap<Element, GetRows>();

export function setTableRows(table: Element, getRows: GetRows): void {
  rowsByTable.set(table, getRows);
}

/** The innermost table's cell an element is in, with its row; undefined outside of cells. */
export function pressedCell(
  target: Element | undefined,
): { value: unknown; row: CellValue; isExpander: boolean } | undefined {
  const cellElement = target?.closest<HTMLTableCellElement>("td");
  const rowElement = cellElement?.closest("tr");
  const table = rowElement?.closest("table");
  const row = table && rowsByTable.get(table)?.()[rowElement!.sectionRowIndex];
  const cell = cellElement && row?.getAllCells()[cellElement.cellIndex];
  if (!cell) {
    return undefined;
  }
  return { value: cell.getValue(), row: row.original, isExpander: cell.column.id === "expander" };
}
