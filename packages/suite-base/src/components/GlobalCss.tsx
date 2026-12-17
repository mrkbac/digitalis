// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { GlobalStyles } from "@mui/material";

/**
 * The app shell: a full-window, non-scrolling page. How elements look (box model, fonts,
 * scrollbars) is CssBaseline's, which every page shares, so pages can't differ there.
 */
export default function GlobalCss(): React.JSX.Element {
  return (
    <GlobalStyles
      styles={{
        "html, body": {
          height: "100%",
          width: "100%",
        },
        body: {
          // Prevent scroll "bouncing" since the app workspace is not scrollable. Allows individual
          // scrollable elements to be scrolled without the whole page moving (even if they don't
          // preventDefault on scroll events).
          overscrollBehavior: "none",
          overflow: "hidden",
        },
        "#root": {
          height: "100%",
          width: "100%",
          display: "flex",
          flexDirection: "column",
          position: "relative",
          flex: "1 1 100%",
          outline: "none",
          overflow: "hidden",
          zIndex: 0,
          // Keep clear of the notch and home indicator (the page draws under them: viewport-fit=cover)
          padding:
            "env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)",
          boxSizing: "border-box",
        },
      }}
    />
  );
}
