// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

const docs: PanelDocs = {
  intro: "See every topic with its schema and rate, and open topics and fields in panels.",
  tasks: [
    {
      title: "Show a topic in a panel",
      steps: [
        "Open **Topics** in the left sidebar.",
        "Drag a topic onto a panel.",
        "Or open the topic's menu and choose a panel under **Open in**.",
      ],
    },
    {
      title: "Plot a field",
      steps: [
        "Open **Topics** in the left sidebar.",
        "Type part of the field name in the filter.",
        "Drag the field onto a Plot panel.",
      ],
    },
    {
      title: "Copy a topic or path",
      steps: [
        "Open the topic's menu.",
        "Choose **Copy topic name**, **Copy schema name** or **Copy message path**.",
      ],
    },
  ],
  sections: [
    {
      title: "Topic list",
      items: [
        ["Group topics by name", "Shows topics as a tree, split at each `/`."],
        ["Several at once", "Select more topics, then drag or open them together."],
      ],
    },
    {
      title: "Transforms",
      items: [
        ["Frames", "The Transform Tree panel lists them, with broken and stale ones marked."],
        ["Offsets", "An offset set in Transform Tree moves the frame in every panel."],
      ],
    },
    {
      title: "Robot models",
      items: [
        ["Files on your computer", "In **Settings…**, click **Select resource folder**."],
        ["ROS packages", "Found by `package.xml`, then used for `package://` URLs."],
      ],
    },
    {
      title: "Problems",
      items: [["Alerts", "The **Alerts** sidebar lists problems with the data or connection."]],
    },
  ],
};

export default docs;
