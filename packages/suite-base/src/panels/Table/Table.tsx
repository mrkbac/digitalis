// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/
//
// This file incorporates work covered by the following copyright and
// permission notice:
//
//   Copyright 2020-2021 Cruise LLC
//
//   This source code is licensed under the Apache License, Version 2.0,
//   found at http://www.apache.org/licenses/LICENSE-2.0
//   You may not use this file except in compliance with the License.

import { Container, MenuItem, Select, Typography } from "@mui/material";
import {
  ExpandedState,
  PaginationState,
  createColumnHelper,
  flexRender,
  useTable,
  CellContext,
  Row,
} from "@tanstack/react-table";
import memoizeWeak from "memoize-weak";
import React from "react";
import { makeStyles } from "tss-react/mui";

import { useLatest } from "@digitalis/hooks";
import EmptyState from "@digitalis/suite-base/components/EmptyState";
import { PanelIconButton } from "@digitalis/suite-base/components/PanelButton";
import Stack from "@digitalis/suite-base/components/Stack";

import TableCell from "./TableCell";
import { TABLE_BUTTONS } from "./buttons";
import { setTableRows } from "./pressedCell";
import { CellValue, MergedColumnsType, TableFeatures, tableFeatureSet } from "./types";

type TypedArray =
  | Int8Array
  | Uint8Array
  | Uint8ClampedArray
  | Int16Array
  | Uint16Array
  | Int32Array
  | Uint32Array
  | Float32Array
  | Float64Array;

function isTypedArray(value: unknown): value is TypedArray {
  return (
    value instanceof Uint8Array ||
    value instanceof Uint8ClampedArray ||
    value instanceof Int8Array ||
    value instanceof Uint16Array ||
    value instanceof Int16Array ||
    value instanceof Uint32Array ||
    value instanceof Int32Array ||
    value instanceof Float32Array ||
    value instanceof Float64Array
  );
}

const useStyles = makeStyles<void, "tableData" | "tableHeader">()((theme, _params, classes) => ({
  table: {
    border: "none",
    width: "100%",
    borderCollapse: "collapse",
    borderSpacing: 0,
    fontVariantNumeric: "tabular-nums",
  },
  tableRow: {
    svg: { opacity: 0.6 },

    "&:nth-of-type(even)": {
      backgroundColor: theme.palette.action.hover,
    },
    "&:hover": {
      backgroundColor: theme.palette.action.focus,

      [`.${classes.tableData}`]: {
        backgroundColor: theme.palette.action.hover,
        cursor: "pointer",
      },
      svg: { opacity: 0.8 },
    },

    [`.${classes.tableHeader}:first-of-type`]: {
      paddingTop: theme.spacing(0.5),
      paddingBottom: theme.spacing(0.5),
    },
  },
  tableData: {
    border: `1px solid ${theme.palette.divider}`,
    lineHeight: "1.3em",
    padding: `${theme.spacing(0.5)} !important`,
    verticalAlign: "top",
  },
  tableHeader: {
    color: theme.palette.text.primary,
    verticalAlign: "top",
    border: `1px solid ${theme.palette.divider}`,
    lineHeight: "1.3em",
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    padding: theme.spacing(0.5),
    fontWeight: "bold !important",
    cursor: "pointer",
    width: "auto",
    textAlign: "left",

    "&#expander": { width: 28 },
  },
  sortAsc: {
    borderBottomColor: theme.palette.primary.main,
  },
  sortDesc: {
    borderTopColor: theme.palette.primary.main,
  },
  iconButton: {
    margin: theme.spacing(-0.5),

    "&:hover": {
      backgroundColor: "transparent",
    },
  },
  textContent: {
    maxWidth: "75vw",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
}));

const columnHelper = createColumnHelper<TableFeatures, CellValue>();

const memoizedCellRenderer = memoizeWeak((accessorPath: string, id: string) => {
  return function ValueCell(info: CellContext<TableFeatures, CellValue>) {
    const value = info.getValue();
    const row = info.row;
    if (Array.isArray(value) && typeof value[0] !== "object") {
      return JSON.stringify(value);
    }

    if (typeof value === "object" && value != undefined) {
      return (
        <TableCell row={row} accessorPath={id}>
          <Table value={value} accessorPath={accessorPath} />
        </TableCell>
      );
    }

    // Interpolate in case the value is null.
    return <TextCellContent value={`${value}`} />;
  };
});

// The table renders on every message. The buttons are their own components that only render again
// when what they show changes.
const ExpandButton = React.memo(function ExpandButton(props: {
  isExpanded: boolean;
  rowIndex: number;
  onClick: () => void;
}) {
  const { classes } = useStyles();
  const button = props.isExpanded ? TABLE_BUTTONS.collapseCell : TABLE_BUTTONS.expandRow;
  const Icon = button.icon;
  return (
    <PanelIconButton
      button={button}
      className={classes.iconButton}
      data-testid={`expand-row-${props.rowIndex}`}
      onClick={props.onClick}
    >
      <Icon fontSize="small" />
    </PanelIconButton>
  );
});

function Expander(info: Readonly<CellContext<TableFeatures, CellValue>>) {
  const { row } = info;
  const latestRow = useLatest(row);
  const toggleExpanded = React.useCallback(() => {
    latestRow.current.toggleExpanded();
  }, [latestRow]);
  return (
    <ExpandButton isExpanded={row.getIsExpanded()} rowIndex={row.index} onClick={toggleExpanded} />
  );
}

/** The most characters a double takes, such as -0.17388064033303088 */
const MAX_NUMBER_LENGTH = 22;

/**
 * The length of the longest number each column has shown. A column keeps room for it: digits come
 * and go with every message, and would otherwise resize all columns each time.
 */
function growNumberLengths(
  lengths: Map<string, number>,
  rows: readonly Row<TableFeatures, CellValue>[],
): void {
  for (const row of rows) {
    for (const cell of row.getAllCells()) {
      const value: unknown = cell.getValue();
      if (typeof value === "number" || typeof value === "bigint") {
        const length = Math.min(String(value).length, MAX_NUMBER_LENGTH);
        if (length > (lengths.get(cell.column.id) ?? 0)) {
          lengths.set(cell.column.id, length);
        }
      }
    }
  }
}

const PAGE_SIZES = [10, 20, 30, 40, 50];

const Pagination = React.memo(function Pagination(props: {
  pageIndex: number;
  pageCount: number;
  pageSize: number;
  canPreviousPage: boolean;
  canNextPage: boolean;
  onFirstPage: () => void;
  onPreviousPage: () => void;
  onNextPage: () => void;
  onLastPage: () => void;
  onPageSizeChange: (pageSize: number) => void;
}) {
  const { onPageSizeChange } = props;
  return (
    <Container maxWidth="xs" disableGutters>
      <Stack
        direction="row"
        flexWrap="wrap"
        gap={1}
        paddingX={0.5}
        paddingTop={0.5}
        alignItems="center"
      >
        <PanelIconButton
          button={TABLE_BUTTONS.firstPage}
          size="medium"
          onClick={props.onFirstPage}
          disabled={!props.canPreviousPage}
        >
          <TABLE_BUTTONS.firstPage.icon fontSize="small" />
        </PanelIconButton>
        <PanelIconButton
          button={TABLE_BUTTONS.previousPage}
          size="medium"
          onClick={props.onPreviousPage}
          disabled={!props.canPreviousPage}
        >
          <TABLE_BUTTONS.previousPage.icon fontSize="small" />
        </PanelIconButton>
        <Typography variant="inherit" align="center" noWrap style={{ flex: "auto" }}>
          Page{" "}
          <strong>
            {props.pageIndex + 1} of {props.pageCount}
          </strong>
        </Typography>
        <PanelIconButton
          button={TABLE_BUTTONS.nextPage}
          size="medium"
          onClick={props.onNextPage}
          disabled={!props.canNextPage}
        >
          <TABLE_BUTTONS.nextPage.icon fontSize="small" />
        </PanelIconButton>
        <PanelIconButton
          button={TABLE_BUTTONS.lastPage}
          size="medium"
          onClick={props.onLastPage}
          disabled={!props.canNextPage}
        >
          <TABLE_BUTTONS.lastPage.icon fontSize="small" />
        </PanelIconButton>
        <Select
          value={props.pageSize}
          size="small"
          onChange={(e) => {
            onPageSizeChange(Number(e.target.value));
          }}
          MenuProps={PAGE_SIZE_MENU_PROPS}
        >
          {PAGE_SIZES.map((size) => (
            <MenuItem key={size} value={size}>{`Show ${size}`}</MenuItem>
          ))}
        </Select>
      </Stack>
    </Container>
  );
});

const PAGE_SIZE_MENU_PROPS = { slotProps: { list: { dense: true } } };

function getColumnsFromObject(val: CellValue, accessorPath: string) {
  if (isTypedArray(val)) {
    return [
      columnHelper.accessor((row): unknown => row, {
        id: "typedArray",
        header: "",
        cell: (info) => info.getValue(),
      }),
    ];
  }
  const columns: MergedColumnsType = Object.keys(val).map((accessor) => {
    const id = accessorPath.length !== 0 ? `${accessorPath}.${accessor}` : accessor;
    return columnHelper.accessor(accessor, {
      header: accessor,
      id,
      cell: memoizedCellRenderer(accessorPath, id),
    });
  });

  if (accessorPath.length === 0) {
    const expandColumn = columnHelper.display({
      id: "expander",
      header: "",
      cell: Expander,
    });
    columns.unshift(expandColumn);
  }

  return columns;
}

function TextCellContent(props: { value: string }): React.JSX.Element {
  const { classes } = useStyles();

  return <div className={classes.textContent}>{props.value}</div>;
}

export default function Table({
  value,
  accessorPath,
}: {
  value: unknown;
  accessorPath: string;
}): React.JSX.Element {
  const isNested = accessorPath.length > 0;
  const { classes, cx } = useStyles();

  const columns = React.useMemo(() => {
    if (
      value == null ||
      typeof value !== "object" ||
      (Array.isArray(value) && typeof value[0] !== "object" && value[0] != null)
    ) {
      return [];
    }

    const maybeMessage = Array.isArray(value) ? (value[0] ?? {}) : value;

    // Strong assumption about structure of data.
    return getColumnsFromObject(maybeMessage as CellValue, accessorPath);
  }, [accessorPath, value]);

  const [{ pageIndex: requestedPageIndex, pageSize }, setPagination] =
    React.useState<PaginationState>({
      pageIndex: 0,
      pageSize: 10,
    });

  const rowCount = Array.isArray(value) || isTypedArray(value) ? value.length : 1;
  // Stay on the last page when the rows shrink below the current one
  const pageIndex = Math.min(requestedPageIndex, Math.max(0, Math.ceil(rowCount / pageSize) - 1));
  if (pageIndex !== requestedPageIndex) {
    setPagination((previous) => ({ ...previous, pageIndex }));
  }

  const pagination = React.useMemo(
    () => ({
      pageIndex,
      pageSize,
    }),
    [pageIndex, pageSize],
  );

  // Only the shown page of a typed array becomes regular numbers, not all of a point cloud's bytes
  const pageRows = React.useMemo(() => {
    const start = pageIndex * pageSize;
    const end = start + pageSize;
    if (Array.isArray(value)) {
      return value.slice(start, end);
    }
    return isTypedArray(value) ? Array.from(value.subarray(start, end)) : [value].slice(start, end);
  }, [value, pageIndex, pageSize]);

  const [expanded, setExpanded] = React.useState<ExpandedState>({});

  const table = useTable({
    features: tableFeatureSet,
    autoResetExpanded: false,
    getRowCanExpand: () => true,
    columns,
    data: pageRows,
    initialState: { pagination },
    onExpandedChange: setExpanded,
    manualPagination: true,
    pageCount: Math.ceil(rowCount / pagination.pageSize),
    onPaginationChange: setPagination,
    state: {
      expanded,
      pagination,
    },
  });

  const [numberLengths] = React.useState(() => new Map<string, number>());
  const rows = table.getRowModel().rows;
  growNumberLengths(numberLengths, rows);

  const latestTable = useLatest(table);
  const tableRef = React.useCallback(
    (element: HTMLTableElement | null) => {
      if (element) {
        setTableRows(element, () => latestTable.current.getRowModel().rows);
      }
    },
    [latestTable],
  );
  const onFirstPage = React.useCallback(() => {
    latestTable.current.setPageIndex(0);
  }, [latestTable]);
  const onPreviousPage = React.useCallback(() => {
    latestTable.current.previousPage();
  }, [latestTable]);
  const onNextPage = React.useCallback(() => {
    latestTable.current.nextPage();
  }, [latestTable]);
  const onLastPage = React.useCallback(() => {
    latestTable.current.setPageIndex(latestTable.current.getPageCount() - 1);
  }, [latestTable]);
  const onPageSizeChange = React.useCallback(
    (newPageSize: number) => {
      latestTable.current.setPageSize(newPageSize);
    },
    [latestTable],
  );

  if (
    typeof value !== "object" ||
    value == null ||
    (!isNested && Array.isArray(value) && typeof value[0] !== "object")
  ) {
    return (
      <EmptyState>
        Cannot render primitive values in a table. Try using the Raw Messages panel instead.
      </EmptyState>
    );
  }

  return (
    <>
      <table ref={tableRef} className={classes.table}>
        <thead>
          {table.getHeaderGroups().map((headerGroup, i) => {
            return (
              <tr className={classes.tableRow} key={i}>
                {headerGroup.headers.map((header) => {
                  const column = header.column;
                  const numberLength = numberLengths.get(column.id);
                  return (
                    <th
                      className={cx(classes.tableHeader, {
                        [classes.sortAsc]: column.getIsSorted() === "asc",
                        [classes.sortDesc]: column.getIsSorted() === "desc",
                      })}
                      id={column.id}
                      style={
                        numberLength != undefined
                          ? { minWidth: `calc(${numberLength}ch + 10px)` }
                          : undefined
                      }
                      onClick={header.column.getToggleSortingHandler()}
                      key={column.id}
                      data-testid={`column-header-${column.id.replaceAll(".", "-")}`}
                    >
                      {flexRender(header.column.columnDef.header, header.getContext())}
                    </th>
                  );
                })}
              </tr>
            );
          })}
        </thead>
        <tbody>
          {rows.map((row) => {
            return (
              <tr className={classes.tableRow} key={row.id}>
                {row.getAllCells().map((cell) => {
                  return (
                    <td className={classes.tableData} key={cell.id}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {!isNested && rowCount > PAGE_SIZES[0]! && (
        <Pagination
          pageIndex={table.state.pagination.pageIndex}
          pageCount={table.getPageOptions().length}
          pageSize={pageSize}
          canPreviousPage={table.getCanPreviousPage()}
          canNextPage={table.getCanNextPage()}
          onFirstPage={onFirstPage}
          onPreviousPage={onPreviousPage}
          onNextPage={onNextPage}
          onLastPage={onLastPage}
          onPageSizeChange={onPageSizeChange}
        />
      )}
    </>
  );
}
