// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// SPDX-FileCopyrightText: Copyright (C) 2025 Takayuki Honda <takayuki.honda@tier4.jp>
// SPDX-License-Identifier: MPL-2.0

import { makeStyles } from "tss-react/mui";

import { fontSize, fontWeight } from "@digitalis/theme";

export const useStyles = makeStyles()((theme) => ({
  root: {
    display: "flex",
    flexDirection: "column",
    height: "100%",
    width: "100%",
    overflow: "hidden",
    padding: theme.spacing(1),
  },
  title: {
    margin: theme.spacing(0, 0, 0.5),
    textAlign: "center",
    fontSize: fontSize.reading,
    fontWeight: fontWeight.strong,
  },
  chart: {
    position: "relative",
    flex: "1 1 0",
    minHeight: 0,
  },
  empty: {
    margin: "auto",
  },
}));
