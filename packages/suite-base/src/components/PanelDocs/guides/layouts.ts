// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

const docs: PanelDocs = {
  intro: "A layout is the arrangement of your panels, with their settings, variables and scripts.",
  tasks: [
    {
      title: "Build a layout",
      steps: [
        "Open **Layouts** in the left sidebar.",
        "Click **New layout**.",
        "Click **Add panel** in the top bar and pick a panel.",
        "Drag a panel by its toolbar to move it.",
      ],
    },
    {
      title: "Start from a template",
      intro: "Templates pick the topics that match from your data.",
      steps: [
        "Open **Layouts** in the left sidebar.",
        "Open the menu beside **New layout** and choose **New layout from template…**.",
        "Pick one, e.g. **Camera debugging**.",
      ],
    },
    {
      title: "Move a layout to another computer",
      steps: [
        "Choose **Export layout to file…** in the app menu.",
        "On the other computer, choose **Import layout from file…** in the app menu.",
      ],
    },
    {
      title: "Go back to an earlier state",
      steps: ["Open **History** in the right sidebar.", "Click the step to return to."],
    },
    {
      title: "Restore a deleted layout or an older version",
      intro:
        "For synced layouts, while you're signed in. The server decides for how long, and may not offer it.",
      steps: [
        "Open **Layouts** in the left sidebar.",
        "Open the menu beside **New layout**, choose **Recently deleted…** and restore the layout.",
        "For an older version, open the layout's menu and choose **Older versions…**.",
        "To remove one from the server for good, click its trash icon.",
      ],
    },
    {
      title: "Compare a moment with the current one",
      steps: [
        "Open the panel twice: choose **Split right** in its menu.",
        "Choose **Pause this panel** in the menu of one. The other panels go on.",
        "Click **Paused at** on the panel to let it go on.",
      ],
    },
    {
      title: "Use several monitors",
      steps: [
        "Open a panel's menu and choose **Open in new window**.",
        "Move the window to the other monitor.",
        "Click **Save monitor setup on this computer** in the top bar.",
        "Next time, click **Restore monitor setup**.",
      ],
    },
  ],
  sections: [
    {
      title: "Changes",
      items: [
        ["Undo", "Run **Undo layout change** from the command palette."],
        ["Closed a panel", "Run **Reopen closed panel** from the command palette."],
        ["Quick panels", "Open a panel without changing the layout. **Pin to layout** keeps it."],
        ["Fullscreen", "A panel's menu can show it on the whole window."],
      ],
    },
    {
      title: "Layouts from others",
      items: [
        ["Scripts", "You're asked before the scripts in someone else's layout run."],
        ["Trust", "Choose **Run scripts** only if you trust where the layout comes from."],
      ],
    },
  ],
};

export default docs;
