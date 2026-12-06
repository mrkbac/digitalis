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
        "Type `- [ ] Check battery` on a new line.",
        "Add one line per step.",
        "Click a checkbox to tick it off.",
      ],
    },
    {
      title: "Format a note",
      intro: "Markdown is highlighted as you type.",
      steps: [
        "Start a line with `# ` for a heading.",
        "Wrap words in `**` for bold.",
        "Write `[docs](https://example.com)` for a link.",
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
      items: [["Saving", "Notes are saved with the layout as you type."]],
    },
  ],
};

export default docs;
