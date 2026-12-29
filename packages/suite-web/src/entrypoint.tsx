// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { removeStartScreen } from "@digitalis/suite-base/util/startScreen";

import { main } from "./index";

// The panel guide's pre-rendered pages load this entry too, so the guide and the app share every
// chunk: a visit to one caches most of the other.
if (window.location.pathname.startsWith("/docs")) {
  void import("./docsEntrypoint");
} else if (window.location.pathname === "/embed") {
  void import("./embedEntrypoint");
} else {
  main().catch((error: unknown) => {
    // E.g. a chunk failed to download: the start screen must not wait forever
    console.error(error);
    removeStartScreen();
    document.getElementById("root")!.textContent = "The app failed to load. Reload to try again.";
  });
}
