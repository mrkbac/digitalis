// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

import { PARAMETERS_BUTTONS } from "./buttons";

const docs: PanelDocs = {
  intro: "Lists the data source's parameters and lets you edit, snapshot and compare them.",
  buttons: Object.values(PARAMETERS_BUTTONS),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Change a parameter",
      intro: "Needs a live connection that can set parameters, e.g. Foxglove WebSocket.",
      steps: [
        "Type part of the name in **Filter parameters**, e.g. `max_speed`.",
        "Edit the value in its row.",
        "Click **Submit** to set it.",
      ],
    },
    {
      title: "Save the current parameters",
      intro: "Keep a known-good set before you tune.",
      steps: [
        "Click **Snapshots**.",
        "Click **Save snapshot**.",
        "Or click **Download current as YAML** to download them.",
      ],
    },
    {
      title: "See what changed since a snapshot",
      intro: "Changed, added and removed parameters are marked.",
      steps: [
        "Click **Snapshots**.",
        "Select a saved snapshot.",
        "Switch on **Only differences** to hide the rest.",
      ],
    },
    {
      title: "Roll back to a snapshot",
      intro: "Undo tuning that made things worse.",
      steps: [
        "Compare with the snapshot as above.",
        "Check the parameters to roll back, or click **Select all**.",
        "Click **Restore**; its label counts the checked parameters, e.g. `Restore 3`.",
      ],
    },
  ],
  sections: [
    {
      title: "Editing",
      items: [
        ["Switches", "Booleans are set as soon as you flip them."],
        ["Lists and dicts", "Edited as JSON."],
      ],
    },
  ],
};

export default docs;
