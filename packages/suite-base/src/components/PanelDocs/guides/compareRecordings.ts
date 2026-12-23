// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

const docs: PanelDocs = {
  intro: "Play two or more recordings together and see where they differ.",
  tasks: [
    {
      title: "Compare two recordings",
      steps: [
        "Choose **Compare recordings…** in the app menu.",
        "Add one recording to each row.",
        "Click **Compare**.",
      ],
    },
    {
      title: "Line up the same moment",
      intro: "All recordings start together. Shift one if its event happens later.",
      steps: [
        "Click the data source in the top bar to see the compared recordings.",
        "Change the **Offset** of a recording.",
      ],
    },
    {
      title: "Overlay two camera images",
      steps: [
        "Open the recordings picker in the panel's toolbar.",
        "Choose **All recordings**.",
        "Pick a layout, e.g. **Swipe**.",
      ],
    },
  ],
  sections: [
    {
      title: "Views",
      items: [
        ["Side by side", "One copy of the panel for each recording."],
        ["Swipe", "Drag the divider to reveal the second recording."],
        ["Blend", "Fades between two recordings."],
        ["Difference", "Bright where two recordings differ."],
      ],
    },
    {
      title: "Topics",
      items: [
        ["Names", "Each recording has its own prefix, e.g. `/a/odom` and `/b/odom`."],
        [
          "In one plot",
          "Subtract them: `/a/odom.twist.twist.linear.x - /b/odom.twist.twist.linear.x`.",
        ],
        ["Shared data", "**Added to every recording** takes files that all need, e.g. a map."],
        ["Several files in one row", "Are merged into one recording."],
      ],
    },
  ],
};

export default docs;
