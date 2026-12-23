// SPDX-License-Identifier: MPL-2.0

import type { GuidePage } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

/** The guide's pages that aren't about one panel, in the order they are listed. */
export const GUIDE_PAGES: readonly GuidePage[] = [
  {
    type: "guide:message-paths",
    title: "Message paths",
    docs: async () => await import("./messagePaths"),
  },
];
