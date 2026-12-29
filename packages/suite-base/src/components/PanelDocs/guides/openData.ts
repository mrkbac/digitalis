// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

const docs: PanelDocs = {
  intro: "Open recordings from your computer, a URL or a catalog. Files stay on your computer.",
  tasks: [
    {
      title: "Open a file from your computer",
      steps: [
        "Choose **Open local file(s)…** in the app menu.",
        "Pick a file. Several MCAP, ROS 2 bag or CSV files open as one recording.",
        "Or drop the files onto the window.",
      ],
    },
    {
      title: "Open a file from a URL",
      steps: [
        "Choose **Open…** in the app menu.",
        "Paste the URL, e.g. `https://example.com/drive.mcap`.",
        "For several files, separate the URLs with commas.",
      ],
    },
    {
      title: "Browse a folder of recordings",
      intro: "The catalog shows topics, previews and GPS tracks without opening each file.",
      steps: [
        "Choose **Open…** in the app menu.",
        "Select **Catalog** and click **Open folder…** there.",
        "Pick a folder with MCAP files.",
        "Type in the search box to filter, e.g. `topic:/camera duration>5m`.",
      ],
    },
    {
      title: "Try it without your own data",
      steps: [
        "For a recording, choose **Explore sample data** in the app menu.",
        "For live data, choose **Try a live robot** on the start page. It is simulated in your browser.",
        "Drive the robot with the Teleop panel, or publish a pose in the 3D panel to send it there.",
      ],
    },
  ],
  sections: [
    {
      title: "File types",
      items: [
        ["MCAP", "`.mcap`, from your computer or a URL. Files without an index open too."],
        ["ROS 1 bag", "`.bag`, from your computer or a URL."],
        ["ROS 2 bag", "`.db3`, from your computer or a URL. Not through the browser extension."],
        ["CSV", "`.csv` and `.tsv`, from your computer or a URL. Each file becomes a topic."],
        ["CSV time", "Read from a column named like `time`, `timestamp_ms` or `stamp`."],
        ["Layout", "A `.json` layout is added to your layouts."],
        ["Extension", "A `.foxe` file is installed."],
      ],
    },
    {
      title: "Files from a URL",
      items: [
        ["Loading", "Only the parts you look at are downloaded."],
        ["Range requests", "The server must support them, or the file doesn't open."],
        ["Access", "The server must allow requests from `https://digitalis.marko.im` (CORS)."],
        [
          "Headers",
          "Set `Access-Control-Expose-Headers` to `Accept-Ranges, Content-Range` on the server.",
        ],
      ],
    },
    {
      title: "Search filters",
      items: [
        ["Contents", "`topic:/camera`, `schema:Image` or `has:image`."],
        ["Other has: values", "`gps`, `movement`, `pointcloud`, `tf` and `video`."],
        ["Date", "`since:2026-10-01` and `until:2026-10-31`"],
        ["Length and size", "`duration>5m` and `size<2GB`"],
        ["Path", "`path:2026/`"],
        ["Problems", "`status:error` or `status:nosummary`"],
        ["Either", "`topic:/lidar|/radar`"],
      ],
    },
  ],
};

export default docs;
