// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { useLayoutEffect } from "react";

import "@digitalis/suite-base/styles/appShell.css";

/**
 * The app shell: a full-window, non-scrolling page. How elements look (box model, fonts,
 * scrollbars) is CssBaseline's, which every page shares, so pages can't differ there.
 */
export default function GlobalCss(): null {
  useLayoutEffect(() => {
    document.documentElement.classList.add("app-shell");
    return () => {
      document.documentElement.classList.remove("app-shell");
    };
  }, []);
  return null;
}
