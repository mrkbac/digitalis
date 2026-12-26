// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { makeStyles } from "tss-react/mui";

import { fontMonospace } from "@digitalis/theme";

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
    bottom: "10px",
    left: "10px",
    padding: "8px 12px",
    backgroundColor: "rgba(0, 0, 0, 0.7)",
    color: "white",
    borderRadius: "4px",
    fontSize: "12px",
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
    gap: "8px",
    // Long messages (a GPU error) wrap inside a narrow panel instead of running past its edges.
    width: "max-content",
    maxWidth: "min(480px, calc(100% - 32px))",
    boxSizing: "border-box",
    textAlign: "center",
    overflowWrap: "anywhere",
    padding: "8px 12px",
    backgroundColor: "rgba(0, 0, 0, 0.7)",
    color: "white",
    borderRadius: "4px",
    fontSize: "12px",
    zIndex: 1000,
  },
}));
