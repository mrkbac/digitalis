// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { iconButtonClasses, svgIconClasses } from "@mui/material";
import { makeStyles } from "tss-react/mui";

import { PANEL_ROOT_CLASS_NAME } from "@digitalis/suite-base/components/PanelRoot";
import { COMPACT_PANELS_ATTRIBUTE } from "@digitalis/suite-base/components/PanelToolbar/constants";
import { duration } from "@digitalis/theme";

const PANEL = `.${PANEL_ROOT_CLASS_NAME}`;

export const useStyles = makeStyles()(() => ({
  // With compact panels the controls appear when the panel is pointed at, selected or reached by
  // keyboard; what tells a state (logs, a colored button) always shows.
  controls: {
    "@media (hover: hover)": {
      [`button.${iconButtonClasses.root}`]: { transition: `opacity ${duration.quick}ms ease` },
      [`[${COMPACT_PANELS_ATTRIBUTE}] ${PANEL}:not(:hover, :focus-within, [data-selected]) &:not(:has([aria-expanded="true"])) button.${iconButtonClasses.root}:not(:has(.${svgIconClasses.colorPrimary}, .${svgIconClasses.colorError}, .MuiSvgIcon-colorWarning), [data-has-state])`]:
        { opacity: 0 },
    },
  },
  logsBadge: {
    "& .MuiBadge-dot": {
      minWidth: 8,
      height: 8,
      borderRadius: "50%",
    },
  },
}));
