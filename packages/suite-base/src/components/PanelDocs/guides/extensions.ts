// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

const docs: PanelDocs = {
  intro: "Add panels and message converters from a file or your own code.",
  tasks: [
    {
      title: "Install an extension",
      intro: "Extensions come as a `.foxe` file.",
      steps: [
        "Find one under **Extensions…** in the app menu, or on the web.",
        "Download its `.foxe` file.",
        "Drop the file onto the window.",
      ],
    },
    {
      title: "Remove an extension",
      steps: ["Choose **Extensions…** in the app menu.", "Click **Uninstall**."],
    },
    {
      title: "Try your own extension",
      intro: "Loads your build folder, so you don't need to package it. Needs Chrome or Edge.",
      steps: [
        "Build the extension.",
        "Choose **Extensions…** in the app menu.",
        "Click **Load extension folder** and pick the folder with `package.json`.",
        "After each build, click **Reload disk extensions**.",
      ],
    },
  ],
  sections: [
    {
      title: "Good to know",
      items: [
        ["Compatible", "Extensions built for Foxglove work."],
        ["Folder contents", "Needs `package.json` and `dist/extension.js`."],
        [
          "Kept separate",
          "Extensions run apart from the app. If one doesn't work that way, turn off **Keep extensions separate from the app** in **Settings** > **Advanced**.",
        ],
        ["Trust", "Extensions run code in your browser. Install only those you trust."],
        ["Small transforms", "A script in the User Scripts panel may be enough."],
      ],
    },
  ],
};

export default docs;
