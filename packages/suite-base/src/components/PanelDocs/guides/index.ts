// SPDX-License-Identifier: MPL-2.0

import {
  APP_SHORTCUTS,
  PLAYBACK_SHORTCUTS,
} from "@digitalis/suite-base/components/KeyboardShortcuts/appShortcuts";
import type { GuidePage } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { TOPIC_LIST_SHORTCUTS } from "@digitalis/suite-base/components/TopicList/shortcuts";

/** The guide's pages that aren't about one panel, in the order they are listed. */
export const GUIDE_PAGES: readonly GuidePage[] = [
  {
    type: "guide:open-data",
    title: "Open recordings",
    docs: async () => await import("./openData"),
  },
  {
    type: "guide:connect",
    title: "Connect to a robot",
    docs: async () => await import("./connect"),
  },
  {
    type: "guide:playback",
    title: "Playback",
    docs: async () => await import("./playback"),
    shortcuts: PLAYBACK_SHORTCUTS,
  },
  {
    type: "guide:topics",
    title: "Topics and transforms",
    docs: async () => await import("./topics"),
    shortcuts: TOPIC_LIST_SHORTCUTS,
  },
  {
    type: "guide:message-paths",
    title: "Message paths",
    docs: async () => await import("./messagePaths"),
  },
  {
    type: "guide:variables",
    title: "Variables",
    docs: async () => await import("./variables"),
  },
  {
    type: "guide:layouts",
    title: "Layouts",
    docs: async () => await import("./layouts"),
  },
  {
    type: "guide:sharing",
    title: "Links and sharing",
    docs: async () => await import("./sharing"),
  },
  {
    type: "guide:compare",
    title: "Compare recordings",
    docs: async () => await import("./compareRecordings"),
  },
  {
    type: "guide:export-record",
    title: "Export and record",
    docs: async () => await import("./exportRecord"),
  },
  {
    type: "guide:agent",
    title: "Agent",
    docs: async () => await import("./agent"),
  },
  {
    type: "guide:extensions",
    title: "Extensions",
    docs: async () => await import("./extensions"),
  },
  {
    type: "guide:shortcuts",
    title: "Keyboard shortcuts",
    docs: async () => await import("./shortcuts"),
    shortcuts: [...APP_SHORTCUTS, ...PLAYBACK_SHORTCUTS, ...TOPIC_LIST_SHORTCUTS],
  },
];
