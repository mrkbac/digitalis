// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import type { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { defaultPlaybackConfig } from "@digitalis/suite-base/providers/CurrentLayoutProvider/reducers";

/** What "New layout" saves: a personal layout without panels, named after the time. */
export function createEmptyLayout(now: Date): {
  name: string;
  data: LayoutData;
  permission: "CREATOR_WRITE";
} {
  return {
    name: `Unnamed layout ${now.toLocaleDateString("en-US")} at ${now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`,
    data: {
      configById: {},
      globalVariables: {},
      userNodes: {},
      playbackConfig: defaultPlaybackConfig,
    },
    permission: "CREATOR_WRITE",
  };
}
