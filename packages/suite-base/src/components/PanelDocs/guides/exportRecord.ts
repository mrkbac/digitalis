// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

const docs: PanelDocs = {
  intro: "Save part of a recording as MCAP, and find the recordings of your live sessions.",
  tasks: [
    {
      title: "Export part of a recording",
      steps: [
        "Click **Cut recording** in the playback bar.",
        "Drag the handles on the timeline to the part you want.",
        "Click **Export…** on the timeline.",
        "Select the topics to keep.",
        "Click **Export**.",
      ],
    },
    {
      title: "Make a file smaller",
      steps: [
        "Choose **Export recording…** in the app menu.",
        "Clear the topics you don't need.",
        "Set **Keep every Nth** for fast topics, e.g. 10.",
        "Set **Compression** to **zstd compression**.",
        "Click **Export**.",
      ],
    },
    {
      title: "Get a past live session",
      steps: [
        "Choose **Live recordings…** in the app menu.",
        "Find the session by date or machine.",
        "Open it, or download it as MCAP.",
      ],
    },
    {
      title: "Keep live recordings in a folder",
      intro:
        "Clearing site data doesn't delete these. Needs Chrome or Edge. In other browsers, download them as MCAP.",
      steps: [
        "Choose **Live recordings…** in the app menu.",
        "Click **Save to folder…** and pick a folder.",
      ],
    },
  ],
  sections: [
    {
      title: "Export",
      items: [
        ["Rename topics", "Type a new name in **Rename to**."],
        ["Times", "Seconds from the start (`12.5`), `1:23.5`, `-30s` from the end, or a date."],
        ["Also kept", "Turn on **Include attachments** and **Include metadata**."],
      ],
    },
    {
      title: "Live history",
      items: [
        ["In memory", "How far back you can seek at once. 30 seconds unless you change it."],
        [
          "Record live sessions to disk",
          "Space for recordings. The oldest go first when it's full.",
        ],
        ["Where", "In **Settings…**, under **Live history**."],
      ],
    },
  ],
};

export default docs;
