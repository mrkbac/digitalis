// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

const docs: PanelDocs = {
  intro: "A variable is one value that many panels use. Change it once and all of them follow.",
  tasks: [
    {
      title: "Use a variable in several panels",
      steps: [
        "Open **Variables** in the right sidebar.",
        "Click **Add variable**.",
        "Name it, e.g. `selected`, and set its value.",
        "Use it in message paths: `/detections.objects[:]{id==$selected}.score`.",
      ],
    },
    {
      title: "Change a number with a slider",
      steps: [
        "Add a Variable Slider panel.",
        "Set **Variable name** in its settings.",
        "Set **Min** and **Max**.",
        "Move the slider.",
      ],
    },
  ],
  sections: [
    {
      title: "Values",
      items: [
        ["Types", 'Any JSON value: `5`, `true`, `"front"` or `[1, 2]`.'],
        ["In paths", "Write `$` before the name, as in `/a.x * $scale`."],
        ["Saved", "With the layout, so an exported layout includes them."],
        ["Delete", "Choose **Delete variable** in the variable's menu."],
      ],
    },
  ],
};

export default docs;
