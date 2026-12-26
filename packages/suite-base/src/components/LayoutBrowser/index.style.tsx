// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

/* eslint-disable tss-unused-classes/unused-classes */

import { makeStyles } from "tss-react/mui";

export const useStyles = makeStyles()((theme) => ({
  actions: {
    display: "flex",
    alignItems: "center",
    gap: theme.spacing(0.5),
    padding: theme.spacing(1, 1, 0, 1.5),
  },
  newLayout: { flex: "auto" },
}));
