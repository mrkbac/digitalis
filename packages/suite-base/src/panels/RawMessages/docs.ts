// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";
import { RAW_MESSAGES_BUTTONS } from "@digitalis/suite-base/panels/RawMessages/buttons";
import { RAW_MESSAGES_DEFAULT_CONFIG } from "@digitalis/suite-base/panels/RawMessages/constants";
import { buildSettingsTree } from "@digitalis/suite-base/panels/RawMessages/settings";
import type { RawMessagesPanelConfig } from "@digitalis/suite-base/panels/RawMessages/types";

// Topics of the demo data (demo.ts), kept here so the docs chunk doesn't pull in the demo.
export const DEMO_ODOM = WORLD.odom;
export const DEMO_DIAGNOSTICS = WORLD.diagnostics;

const docs: PanelDocs = {
  intro: "Inspects the latest message on a topic or message path as an expandable tree.",
  buttons: Object.values(RAW_MESSAGES_BUTTONS),
  settings: (config) => buildSettingsTree({ ...RAW_MESSAGES_DEFAULT_CONFIG, ...config }.fontSize),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Inspect a message",
      intro: "See every field of the latest message.",
      steps: [
        "Type a topic or path in the panel toolbar, e.g. `/odom.pose.pose`.",
        "Click **Expand all** to open every field.",
        "Click **Search fields and values** to find a field by name or value.",
      ],
      demo: { expansion: "all" } satisfies Partial<RawMessagesPanelConfig>,
    },
    {
      title: "Show only matching array items",
      intro: "Narrow a long array to the items you care about.",
      steps: [
        "Add a filter to the path, e.g. `/diagnostics.status[:]{level==2}`.",
        "Combine conditions with `and`, `or`, `not`, e.g. `{level==1 or level==2}`.",
        "Match a missing field with `{name==null}`.",
        "Or click **Filter on this value** next to a value.",
      ],
      demo: {
        topicPath: `${DEMO_DIAGNOSTICS}.status[:]{level==2}`,
        expansion: "all",
      } satisfies Partial<RawMessagesPanelConfig>,
    },
    {
      title: "See what changed",
      intro: "Compare with the previous message, or with another path.",
      steps: [
        "Click **Compare**.",
        "Pick `previous message`, or `custom` and a second path.",
        "Turn on `Show full message` to see unchanged fields too.",
      ],
      demo: {
        diffEnabled: true,
        diffMethod: "previous message",
        expansion: "all",
      } satisfies Partial<RawMessagesPanelConfig>,
    },
    {
      title: "Find when a value was reached",
      intro: "Jump to the next message where a field matches a condition.",
      steps: [
        "Click **Go to where this has a value…** next to a value.",
        "Type a condition after the path, e.g. `> 80`.",
        "Click **Next match** or **Previous match**.",
      ],
    },
    {
      title: "Chart a value",
      intro: "Open a field in a chart next to this panel.",
      steps: [
        "Click **Plot this value on a line chart** next to a number.",
        "Or click **View state transitions for this value** for a state field.",
      ],
    },
  ],
};

export default docs;
