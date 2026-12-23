// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import { makeStyles } from "tss-react/mui";

export const useStyles = makeStyles()((theme) => ({
  inputError: {
    input: {
      color: theme.palette.error.main,
      // Not only the color: topic names can be reddish too
      textDecoration: `underline ${theme.palette.error.main} 1px`,
      textUnderlineOffset: 3,
    },
  },
  inputWarning: {
    input: {
      textDecoration: `underline dotted ${theme.palette.warning.main}`,
      textUnderlineOffset: 3,
    },
  },
  root: {
    "& .MuiAutocomplete-endAdornment": {
      top: "50%",
    },
    "& .MuiAutocomplete-clearIndicator": {
      top: "50% !important",
    },
  },
}));
