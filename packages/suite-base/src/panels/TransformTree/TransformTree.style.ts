// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { makeStyles } from "tss-react/mui";

import { rowActionsOnHover } from "@digitalis/suite-base/components/rowActions";
import { fontMonospace, fontWeight } from "@digitalis/theme";

/**
 * A touch screen always shows the row buttons and has no hover for the full name. Unless the panel
 * is wide, its rows get two lines there: the whole frame name, then the buttons and the values.
 */
const TOUCH = "@media (hover: none)";
const NARROW_PANEL = "@container (max-width: 1100px)";
/** Room for the two row buttons (40px each on touch) with their gap and the cell padding */
const STACKED_BUTTONS_WIDTH = 98;

export const useStyles = makeStyles()((theme) => ({
  summary: {
    display: "flex",
    flexWrap: "wrap",
    gap: theme.spacing(1),
    alignItems: "center",
    padding: theme.spacing(0.5, 1),
    color: theme.palette.text.secondary,
    borderBottom: `1px solid ${theme.palette.divider}`,
  },
  warningText: {
    color: theme.palette.warning.main,
    display: "inline-flex",
    alignItems: "center",
    gap: theme.spacing(0.5),
  },
  scroll: {
    overflow: "auto",
    flex: "auto",
    containerType: "inline-size",
  },
  table: {
    // A long press opens the menu, which copies; iOS would select text as well
    "@media (pointer: coarse)": { WebkitTouchCallout: "none", userSelect: "none" },
    "--row-indent": "var(--indent)",
    borderCollapse: "collapse",
    tableLayout: "fixed",
    width: "100%",
    fontFamily: fontMonospace,
    fontSize: theme.typography.caption.fontSize,
    fontVariantNumeric: "tabular-nums",

    "th, td": {
      padding: theme.spacing(0.25, 1),
      whiteSpace: "nowrap",
      textAlign: "right",
      overflow: "hidden",
      textOverflow: "ellipsis",
    },
    "th:first-of-type, td:first-of-type": {
      textAlign: "left",
    },
    th: {
      fontFamily: theme.typography.fontFamily,
      position: "sticky",
      top: 0,
      zIndex: 1,
      fontWeight: fontWeight.medium,
      color: theme.palette.text.secondary,
      backgroundColor: theme.palette.background.paper,
      borderBottom: `1px solid ${theme.palette.divider}`,
    },
    "tbody tr:hover": {
      backgroundColor: theme.palette.action.hover,
    },
    "tbody tr": rowActionsOnHover("[data-measure-actions]"),
    [TOUCH]: {
      [NARROW_PANEL]: {
        // A deep tree indents less per level, so its deepest names keep most of the panel's width
        "--row-indent": "min(var(--indent), 40cqw / var(--max-depth))",
        display: "block",
        width: "max-content",
        minWidth: "100% !important",

        "thead, tbody": { display: "block" },
        // Sticks as a whole: a header cell can't leave its row, now that the row is a grid
        thead: {
          position: "sticky",
          top: 0,
          zIndex: 1,
          backgroundColor: theme.palette.background.paper,
          borderBottom: `1px solid ${theme.palette.divider}`,
        },
        th: { borderBottom: "none" },
        tr: {
          display: "grid",
          gridTemplateColumns: `${STACKED_BUTTONS_WIDTH}px var(--value-columns)`,
          alignItems: "center",
          rowGap: theme.spacing(0.25),
        },
        "tbody tr": {
          padding: theme.spacing(0.5, 0),
          borderBottom: `1px solid ${theme.palette.divider}`,
        },
        "tbody td:first-of-type": { display: "contents" },
      },
    },
  },
  groupStart: {
    paddingLeft: `${theme.spacing(2)} !important`,
  },
  frameCell: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.5),
    minWidth: 0,
    [TOUCH]: { [NARROW_PANEL]: { display: "contents" } },
  },
  /** Everything of the frame cell but the row buttons */
  frameLabel: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.5),
    minWidth: 0,
    [TOUCH]: {
      [NARROW_PANEL]: {
        gridColumn: "1 / -1",
        justifySelf: "start",
        // Stays in view while the values scroll sideways
        position: "sticky",
        left: 0,
        boxSizing: "border-box",
        maxWidth: "100cqw",
        borderInline: `${theme.spacing(1)} solid transparent`,
      },
    },
  },
  frameName: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    [TOUCH]: { [NARROW_PANEL]: { whiteSpace: "normal", overflowWrap: "anywhere" } },
  },
  toggle: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 16,
    height: 12,
    flex: "none",
    padding: 0,
    border: "none",
    background: "none",
    color: "inherit",
    cursor: "pointer",
  },
  togglePlaceholder: {
    width: 16,
    flex: "none",
  },
  root: {
    fontWeight: fontWeight.strong,
  },
  muted: {
    color: theme.palette.text.disabled,
  },
  warningRow: {
    backgroundColor: theme.palette.warning.main + "1a",
  },
  staticBadge: {
    color: theme.palette.text.secondary,
  },
  /** Tooltip text with one item per line */
  multiline: {
    whiteSpace: "pre-line",
    display: "block",
    // Long warning lists scroll inside the tooltip, which stays open while hovered
    maxHeight: "50vh",
    overflowY: "auto",
  },
  warningIcon: {
    color: theme.palette.warning.main,
    display: "inline-flex",
    flex: "none",
  },
  selectableRow: {
    cursor: "pointer",
    "&:focus-visible": {
      outline: `1px solid ${theme.palette.primary.main}`,
      outlineOffset: -1,
    },
  },
  selectedRow: {
    backgroundColor: `${theme.palette.action.selected} !important`,
  },
  adjusted: {
    color: theme.palette.info.main,
  },
  attachButton: {
    marginLeft: "auto",
    padding: theme.spacing(0, 1),
    textTransform: "none",
  },
  unattached: {
    flex: "none",
    display: "flex",
    flexDirection: "column",
    padding: theme.spacing(0.5, 1),
    borderBottom: `1px solid ${theme.palette.divider}`,
    maxHeight: "30%",
    overflowY: "auto",
  },
  unattachedRow: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(1),
    paddingLeft: theme.spacing(2),
  },
  unattachedFrame: {
    fontFamily: fontMonospace,
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    [TOUCH]: { whiteSpace: "normal", overflowWrap: "anywhere" },
  },
  attachForm: {
    display: "flex",
    flexDirection: "column",
    gap: theme.spacing(1),
    padding: theme.spacing(1.5),
    width: 320,
  },
  attachHelp: {
    color: theme.palette.text.secondary,
    fontSize: theme.typography.caption.fontSize,
  },
  adjustedBadge: {
    flex: "none",
    color: theme.palette.info.main,
    fontSize: theme.typography.caption.fontSize,
  },
  editor: {
    flex: "none",
    display: "flex",
    flexDirection: "column",
    gap: theme.spacing(0.5),
    padding: theme.spacing(0.5, 1),
    borderTop: `1px solid ${theme.palette.divider}`,
  },
  editorHeader: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(1),
  },
  editorTitle: {
    flex: "auto",
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontWeight: fontWeight.strong,
    [TOUCH]: { whiteSpace: "normal", overflowWrap: "anywhere" },
  },
  stepButton: {
    padding: theme.spacing(0, 1),
    textTransform: "none",
    whiteSpace: "nowrap",
  },
  editorGrid: {
    display: "grid",
    gridTemplateColumns: "max-content repeat(3, minmax(0, 1fr))",
    gap: theme.spacing(0.25),
    alignItems: "center",
    "& > *": { minWidth: 0 },
  },
  editorColumn: {
    textAlign: "center",
    color: theme.palette.text.secondary,
    fontSize: theme.typography.caption.fontSize,
  },
  editorLabel: {
    paddingRight: theme.spacing(1),
    color: theme.palette.text.secondary,
  },
  editorActions: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.5),
  },
  spacer: {
    flex: "auto",
  },
  measureRow: {
    fontWeight: fontWeight.strong,
  },
  measureBadge: {
    flex: "none",
    fontSize: theme.typography.caption.fontSize,
  },
  measureActions: {
    display: "inline-flex",
    gap: theme.spacing(0.25),
    marginLeft: "auto",
    flex: "none",
    [TOUCH]: { [NARROW_PANEL]: { marginLeft: theme.spacing(1) } },
  },
  measureButton: {
    padding: theme.spacing(0, 0.5),
    border: `1px solid ${theme.palette.divider}`,
    borderRadius: theme.shape.borderRadius,
    background: theme.palette.background.paper,
    color: theme.palette.text.secondary,
    font: "inherit",
    lineHeight: 1.4,
    cursor: "pointer",
    "&:hover": { color: theme.palette.text.primary, borderColor: theme.palette.text.secondary },
    "@media (pointer: coarse)": {
      minWidth: 40,
      minHeight: 32,
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
    },
  },
  measureCard: {
    width: "auto",
    flex: "none",
    boxShadow: "none",
    borderRadius: 0,
    borderTop: `1px solid ${theme.palette.divider}`,
  },
  infoIcon: {
    display: "inline-flex",
    verticalAlign: "middle",
    marginRight: theme.spacing(0.25),
    color: theme.palette.text.secondary,
    cursor: "help",
    "& svg": { width: 12, height: 12 },
  },
}));
