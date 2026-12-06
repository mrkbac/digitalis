// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";

import { STACK_BUTTONS } from "./buttons";
import { buildSettingsTree, DEFAULT_STACK_CONFIG } from "./settings";

const docs: PanelDocs = {
  intro: "Stack any number of panels in a scrolling list, row or grid.",
  buttons: Object.values(STACK_BUTTONS),
  // Grid, so the docs list Columns too
  settings: (config) =>
    buildSettingsTree(
      {
        ...DEFAULT_STACK_CONFIG,
        arrangement: "grid",
        ...config,
      },
      sharedI18nObject.getFixedT(null, "stack"),
    ),
  tasks: [
    {
      title: "Stack panels in a scrolling list",
      intro: "Fit more panels than the screen holds, e.g. a dozen plots.",
      steps: [
        "Click **Add panel**.",
        "Pick a panel from the list.",
        "Repeat for each panel you want.",
      ],
    },
    {
      title: "Lay panels out in a grid",
      intro: "Compare many small panels side by side.",
      steps: [
        "Open **Settings › General**.",
        "Set **Arrangement** to **Grid**.",
        "Set **Columns** to e.g. `3`.",
      ],
    },
    {
      title: "Split an item",
      intro: "Put two panels in one stack item, like in a layout.",
      steps: [
        "Drag a panel from the layout onto an item's edge.",
        "Drop it on the side it should go.",
      ],
    },
  ],
  sections: [
    {
      title: "Items",
      items: [
        ["Scrolling", "The rail at the side has a bar per item. Pick a bar to jump to it."],
        ["Sizing", "Drag an item's edge to resize it; in a grid this sets the row height."],
        ["Pausing", "Items scrolled out of view pause where the panel supports it."],
      ],
    },
  ],
};

export default docs;
