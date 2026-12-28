// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { makeStyles } from "tss-react/mui";

import { rowHighlight } from "@digitalis/suite-base/components/rowActions";
import { fontSize } from "@digitalis/theme";

export const useLayoutSectionStyles = makeStyles()((theme) => ({
  sectionHeader: {
    display: "flex",
    alignItems: "center",
    width: "100%",
    paddingLeft: theme.spacing(1),
    paddingRight: theme.spacing(2),
    paddingTop: theme.spacing(0.5),
    paddingBottom: theme.spacing(0.5),
    justifyContent: "flex-start",
    gap: theme.spacing(0.5),
    "&:hover, &.Mui-focusVisible": rowHighlight(theme, theme.palette.action.hover),
  },
  arrow: {
    fontSize: fontSize.title,
    color: theme.palette.text.secondary,
    transition: theme.transitions.create("transform", {
      duration: theme.transitions.duration.shortest,
    }),
  },
  arrowCollapsed: {
    transform: "rotate(-90deg)",
  },
}));
