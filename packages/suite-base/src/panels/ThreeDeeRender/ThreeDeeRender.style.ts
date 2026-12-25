// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { makeStyles } from "tss-react/mui";

import { fontMonospace, fontSize, overlay, radius } from "@digitalis/theme";

export const useStyles = makeStyles()((theme) => ({
  scene: {
    "&:focus-visible": {
      outline: `2px solid ${theme.palette.primary.main}`,
      outlineOffset: -2,
    },
  },
  sharedMap: {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    "& .maplibregl-canvas-container": { width: "100%", height: "100%" },
  },
  loadingTransforms: {
    position: "absolute",
    bottom: theme.spacing(1),
    left: theme.spacing(1),
    padding: theme.spacing(1, 1.5),
    backgroundColor: overlay.background,
    color: overlay.text,
    borderRadius: radius.item,
    fontSize: fontSize.base,
    fontFamily: fontMonospace,
    zIndex: 1000,
  },
  contextLost: {
    position: "absolute",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    gap: theme.spacing(1),
    // Long messages (a GPU error) wrap inside a narrow panel instead of running past its edges.
    width: "max-content",
    maxWidth: "min(480px, calc(100% - 32px))",
    boxSizing: "border-box",
    textAlign: "center",
    overflowWrap: "anywhere",
    padding: theme.spacing(1, 1.5),
    backgroundColor: overlay.background,
    color: overlay.text,
    borderRadius: radius.item,
    fontSize: fontSize.base,
    zIndex: 1000,
  },
}));
