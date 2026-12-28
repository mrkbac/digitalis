// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { iconButtonClasses } from "@mui/material";
import { keyframes } from "tss-react";
import { makeStyles } from "tss-react/mui";

import { NODE_HEADER_MIN_HEIGHT } from "@digitalis/suite-base/components/SettingsTreeEditor/constants";
import { rowHighlight } from "@digitalis/suite-base/components/rowActions";
import { parseColor } from "@digitalis/suite-base/util/parseColor";
import { EASE_OUT, NO_MOTION, duration, fontSize, iconSize } from "@digitalis/theme";

export const useStyles = makeStyles()((theme) => ({
  actionButton: {
    padding: theme.spacing(0.5),
  },
  editNameField: {
    font: "inherit",
    gridColumn: "span 2",
    width: "100%",

    ".MuiInputBase-input": {
      fontSize: fontSize.base,
      padding: theme.spacing(0.75, 1),
    },
  },
  focusedNode: {
    animation: `
      ${keyframes`
      from {
        background-color: ${parseColor(theme.palette.primary.main).alpha(0.3).toRgbString()};
      }
      to {
        background-color: transparent;
      }`}
      ${duration.slow * 2}ms ease-in-out
    `,
  },
  fieldPadding: {
    gridColumn: "span 2",
    height: theme.spacing(0.5),
  },
  iconWrapper: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  chevron: {
    marginInline: theme.spacing(0.25),
    color: theme.palette.text.secondary,
    transition: `rotate ${duration.base}ms ${EASE_OUT}`,
    [NO_MOTION]: { transition: "none" },
  },
  chevronOpen: { rotate: "90deg" },
  topicFilterRow: {
    gridColumn: "span 2",
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: theme.spacing(0.5),
    padding: theme.spacing(0.5, 1, 0.5, 2),
  },
  topicFilterInput: {
    flex: "1 1 116px",
    minWidth: 0,
    "& .MuiInputBase-input": {
      padding: theme.spacing(0.5, 1),
    },
  },
  topicFilterControls: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.5),
  },
  topicVisibilityFilter: {
    "& .MuiToggleButton-root": {
      padding: theme.spacing(0.25),
      minWidth: 24,
    },
  },
  topicFilterIcon: {
    fontSize: iconSize.base,
  },
  topicTreeToggle: {
    padding: theme.spacing(0.25),
  },
  topicTypeFilters: {
    gridColumn: "span 2",
    display: "flex",
    flexWrap: "wrap",
    gap: theme.spacing(0.5),
    padding: theme.spacing(0, 1, 0.5, 2),
  },

  nodeHeader: {
    display: "flex",
    gridColumn: "span 2",
    paddingRight: theme.spacing(0.5),
    minHeight: NODE_HEADER_MIN_HEIGHT,
    [`.${iconButtonClasses.root}:not(:hover)`]: { color: theme.palette.text.secondary },

    "@media (pointer: fine)": {
      ".MuiCheckbox-root": {
        visibility: "visible",
      },

      "[data-node-function=edit-label]": {
        visibility: "hidden",
      },

      "&:hover": {
        ...rowHighlight(theme, theme.palette.action.hover),

        ".MuiCheckbox-root": {
          visibility: "visible",
        },

        "[data-node-function=edit-label]": {
          visibility: "visible",
        },
      },
    },
  },
  nodeHeaderVisible: {
    "@media (pointer: fine)": {
      ".MuiCheckbox-root": {
        visibility: "hidden",
      },
      "&:hover": {
        ".MuiCheckbox-root": {
          visibility: "visible",
        },
      },
    },
  },

  nodeHeaderToggle: {
    display: "grid",
    alignItems: "center",
    gridTemplateColumns: "auto auto auto 1fr",
    userSelect: "none",
    width: "100%",
    minWidth: 0,
  },
  nodeHeaderToggleHasProperties: {
    cursor: "pointer",
  },
  // An error or warning icon: hover, focus or a tap shows its message
  statusIcon: {
    display: "inline-flex",
    cursor: "help",
  },
  errorTooltip: {
    whiteSpace: "pre-line",
    maxHeight: "15vh",
    overflowY: "auto",
  },
  nodeHeaderDragging: {
    opacity: 0.5,
  },
  nodeHeaderDropBefore: {
    backgroundColor: parseColor(theme.palette.primary.main).alpha(0.2).toRgbString(),
    boxShadow: `inset 0 2px 0 ${theme.palette.primary.main}`,
  },
  nodeHeaderDropAfter: {
    backgroundColor: parseColor(theme.palette.primary.main).alpha(0.2).toRgbString(),
    boxShadow: `inset 0 -2px 0 ${theme.palette.primary.main}`,
  },
}));
