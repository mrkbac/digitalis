// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

import { USER_SCRIPTS_BUTTONS } from "./buttons";
import { buildSettingsTree, defaultConfig } from "./settings";

const docs: PanelDocs = {
  intro: "Write TypeScript scripts that transform input topics into new output topics.",
  buttons: Object.values(USER_SCRIPTS_BUTTONS),
  settings: (config) => buildSettingsTree({ ...defaultConfig, ...config }),
  tasks: [
    {
      title: "Compute a new topic",
      intro: "Derive a value once, then show it in any panel, e.g. a Plot.",
      steps: [
        "Click **New script** and select **Empty script**.",
        'Set `inputs` to the topics to read, e.g. `["/odom"]`.',
        "Set `output` to a new topic, e.g. `/studio_script/speed`.",
        'Change the `Input<"/input/topic">` type to your topic, e.g. `Input<"/odom">`.',
        "Change the `Output` type to what you return, e.g. `{ speed: number }`.",
        "Return the new message, e.g. `return { speed: event.message.twist.twist.linear.x };`.",
        "Click **Save** to run it.",
      ],
    },
    {
      title: "Start from an example",
      intro: "The examples show markers, multiple inputs and GPS output.",
      steps: ["Click **New script**.", "Select an example to create a script from it."],
    },
    {
      title: "Debug a script",
      intro: "See what your script receives and returns.",
      steps: [
        "Add `log(event.message)` to the script.",
        "Click **Save**.",
        "Open **Logs** below the editor.",
        "Check **Alerts** for compile errors.",
      ],
    },
  ],
  sections: [
    {
      title: "Scripts",
      items: [
        ["Helper files", "Import them by relative path, e.g. `./pointClouds.ts`."],
        ["One output", "A script can read many topics but publishes on one."],
      ],
    },
    {
      title: "Editor",
      items: [
        ["Saving", "Leaving the panel saves too."],
        ["Go to definition", "Opens library types read-only."],
      ],
    },
  ],
};

export default docs;
