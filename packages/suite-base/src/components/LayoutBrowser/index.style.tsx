// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

/* eslint-disable tss-unused-classes/unused-classes */

import { makeStyles } from "tss-react/mui";

export const useStyles = makeStyles()((theme) => ({
  // As far from the edge as the buttons below, so its round corners show
  alert: { flex: "none", margin: theme.spacing(1, 1, 0) },
  actions: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.5),
    padding: theme.spacing(1, 1, 0, 1.5),
  },
  newLayout: { flex: "auto", borderColor: theme.palette.divider },
}));
