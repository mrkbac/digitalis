// SPDX-License-Identifier: MPL-2.0

import { KeyboardShortcut } from "@digitalis/suite-base/util/keyboardShortcuts";

/** Display only: handled by the topic name button in each row and CopyNameMenu. */
export const TOPIC_HEALTH_SHORTCUTS = [
  {
    id: "topicHealth.openTopic",
    titleKey: "topicHealthOpenTopic",
    keys: [],
    mouse: [{ action: "click" }],
  },
  {
    id: "topicHealth.menu",
    titleKey: "topicHealthMenu",
    keys: [],
    mouse: [{ action: "click", button: "right" }, { action: "long-press" }],
  },
] as const satisfies readonly KeyboardShortcut[];
