// SPDX-License-Identifier: MPL-2.0

import cx from "clsx";
import { type ComponentPropsWithRef, createContext, useContext } from "react";

import { ButtonBase, type ButtonBaseProps, IconButton } from "./Buttons";
import { MenuItem } from "./Menu";
import { Select, type SelectChangeEvent } from "./Select";
import { Typography } from "./Typography";
import "./Table.css";

const HeadContext = createContext(false);

export function TableContainer({
  className,
  ...rest
}: ComponentPropsWithRef<"div">): React.JSX.Element {
  return <div {...rest} className={cx("ui-TableContainer", className)} />;
}

export function Table({
  className,
  size = "medium",
  stickyHeader = false,
  ...rest
}: ComponentPropsWithRef<"table"> & {
  size?: "small" | "medium";
  /** The head stays while the rows scroll. */
  stickyHeader?: boolean;
}): React.JSX.Element {
  return (
    <table
      {...rest}
      className={cx(
        "ui-Table",
        size === "small" && "ui-Table-small",
        stickyHeader && "ui-Table-stickyHeader",
        className,
      )}
    />
  );
}

export function TableHead(props: ComponentPropsWithRef<"thead">): React.JSX.Element {
  return (
    <HeadContext value={true}>
      <thead {...props} />
    </HeadContext>
  );
}

export function TableBody(props: ComponentPropsWithRef<"tbody">): React.JSX.Element {
  return <tbody {...props} />;
}

export function TableRow({
  className,
  hover = false,
  selected = false,
  ...rest
}: ComponentPropsWithRef<"tr"> & {
  /** Lights up under the pointer. */
  hover?: boolean;
  selected?: boolean;
}): React.JSX.Element {
  return (
    <tr
      {...rest}
      className={cx(
        "ui-TableRow",
        hover && "ui-TableRow-hover",
        selected && "ui-selected",
        className,
      )}
    />
  );
}

export function TableCell({
  align,
  className,
  padding = "normal",
  sortDirection,
  ...rest
}: Omit<ComponentPropsWithRef<"td">, "align"> & {
  align?: "center" | "right";
  padding?: "normal" | "checkbox";
  sortDirection?: "asc" | "desc" | false;
}): React.JSX.Element {
  const isHead = useContext(HeadContext);
  const Cell = isHead ? "th" : "td";
  return (
    <Cell
      scope={isHead ? "col" : undefined}
      aria-sort={
        sortDirection == undefined || sortDirection === false
          ? undefined
          : sortDirection === "asc"
            ? "ascending"
            : "descending"
      }
      {...rest}
      className={cx(
        "ui-TableCell",
        isHead && "ui-TableCell-head",
        padding === "checkbox" && "ui-TableCell-checkbox",
        align && `ui-TableCell-${align}`,
        className,
      )}
    />
  );
}

const ARROW = "M20 12l-1.41-1.41L13 16.17V4h-2v12.17l-5.58-5.59L4 12l8 8 8-8z";

/** The title of a column to sort by. */
export function TableSortLabel({
  active = false,
  children,
  className,
  direction = "asc",
  ...rest
}: Omit<ButtonBaseProps, "type"> & {
  active?: boolean;
  direction?: "asc" | "desc";
}): React.JSX.Element {
  return (
    <ButtonBase
      component="span"
      {...rest}
      className={cx("ui-TableSortLabel", active && "ui-active", className)}
    >
      {children}
      <svg
        className={cx("ui-TableSortLabel-icon", `ui-TableSortLabel-${direction}`)}
        viewBox="0 0 24 24"
        aria-hidden
      >
        <path d={ARROW} />
      </svg>
    </ButtonBase>
  );
}

export function TablePagination({
  count,
  onPageChange,
  onRowsPerPageChange,
  page,
  rowsPerPage,
  rowsPerPageOptions,
}: {
  count: number;
  onPageChange: (page: number) => void;
  onRowsPerPageChange: (rowsPerPage: number) => void;
  /** Counted from 0. */
  page: number;
  rowsPerPage: number;
  /** Empty to leave out the choice. */
  rowsPerPageOptions: readonly number[];
}): React.JSX.Element {
  return (
    <div className="ui-TablePagination">
      {rowsPerPageOptions.length > 1 && (
        <>
          <Typography variant="body2">Rows per page:</Typography>
          <Select
            variant="standard"
            size="small"
            className="ui-TablePagination-select"
            SelectDisplayProps={{ "aria-label": "Rows per page" }}
            value={rowsPerPage}
            onChange={(event: SelectChangeEvent<number>) => {
              onRowsPerPageChange(event.target.value);
            }}
          >
            {rowsPerPageOptions.map((option) => (
              <MenuItem key={option} value={option}>
                {option}
              </MenuItem>
            ))}
          </Select>
        </>
      )}
      <Typography variant="body2">
        {count === 0 ? 0 : page * rowsPerPage + 1}–{Math.min(count, (page + 1) * rowsPerPage)} of{" "}
        {count}
      </Typography>
      <div className="ui-TablePagination-actions">
        <IconButton
          aria-label="Go to previous page"
          title="Go to previous page"
          disabled={page === 0}
          onClick={() => {
            onPageChange(page - 1);
          }}
        >
          <Arrow path="M15.41 16.09l-4.58-4.59 4.58-4.59L14 5.5l-6 6 6 6z" />
        </IconButton>
        <IconButton
          aria-label="Go to next page"
          title="Go to next page"
          disabled={(page + 1) * rowsPerPage >= count}
          onClick={() => {
            onPageChange(page + 1);
          }}
        >
          <Arrow path="M8.59 16.34l4.58-4.59-4.58-4.59L10 5.75l6 6-6 6z" />
        </IconButton>
      </div>
    </div>
  );
}

function Arrow({ path }: { path: string }) {
  return (
    <svg className="ui-SvgIcon" viewBox="0 0 24 24" aria-hidden>
      <path d={path} />
    </svg>
  );
}
