// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";

import { buildSettingsTree, defaultConfig } from "./settings";
import type { NotesConfig } from "./types";

const docs: PanelDocs = {
  intro: "Keep Markdown notes and checklists in the layout.",
  settings: (config) =>
    buildSettingsTree({ ...defaultConfig, ...config }, sharedI18nObject.getFixedT(null, "notes")),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Keep a checklist",
      intro: "Track steps of a test run next to the data.",
      steps: [
        "Type `/task` and press **Enter**, then `Check battery`.",
        "Add one line per step.",
        "Click a checkbox to tick it off.",
      ],
    },
    {
      title: "Format a note",
      intro: "Markdown shortcuts turn into formatting as you type.",
      steps: [
        "Start a line with `# ` for a heading.",
        "Select words and pick **Bold** in the toolbar above them, or wrap them in `**`.",
        "Type `/` for more blocks: lists, quotes, code, tables and dividers.",
        "Paste a URL to add a link; **Cmd/Ctrl+click** opens it.",
      ],
    },
    {
      title: "Make the text larger",
      intro: "Read notes from across the room.",
      steps: ["Set **Font size** to e.g. `20`."],
      demo: { fontSize: 20 } satisfies Partial<NotesConfig>,
    },
  ],
  sections: [
    {
      title: "Editing",
      items: [
        ["Saving", "Notes are saved with the layout as Markdown as you type."],
        [
          "Existing notes",
          "Opening a note never changes it; it is only rewritten once you edit it.",
        ],
      ],
    },
  ],
};

export default docs;
