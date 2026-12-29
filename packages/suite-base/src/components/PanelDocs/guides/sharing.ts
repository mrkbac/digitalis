// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

const docs: PanelDocs = {
  intro: "Send a link that opens the same data and layout, or link to Digitalis yourself.",
  tasks: [
    {
      title: "Share what you see",
      intro:
        "For recordings from a URL and live connections. A live link opens the connection, not the moment.",
      steps: [
        "Open the menu next to the time in the playback bar.",
        "Choose **Copy link to this moment**.",
        "Send the link. The other person needs access to the same data.",
      ],
    },
    {
      title: "Link to a recording from another page",
      steps: [
        "Start with `https://digitalis.marko.im/?ds=remote-file`.",
        "Add the file: `&ds.url=https://example.com/drive.mcap`.",
        "Add a time if you like: `&time=2026-01-31T12:00:00Z`.",
      ],
    },
  ],
  sections: [
    {
      title: "Shared links",
      items: [
        ["Local files", "Can't be opened from a link. Put the file on a server first."],
        ["Large layouts", "Are left out of the link. Export the layout and send the file."],
      ],
    },
    {
      title: "Link parameters",
      items: [
        ["ds", "`remote-file`, `foxglove-websocket` or `rosbridge-websocket`."],
        ["ds.url", "The address. Encode special characters such as `&` and `#`."],
        ["time", "Where to start, e.g. `2026-01-31T12:00:00Z`."],
        ["layoutUrl", "The address of an exported layout."],
        ["catalog", "The address of a catalog to show."],
        ["ds.compare", "`true` compares the files when there are several `ds.url`."],
        ["ds.includeCredentials", "`true` sends cookies with file requests."],
      ],
    },
    {
      title: "Embedding",
      items: [
        ["In your own site", "Use the `@foxglove/embed` package."],
        ["Address", "Point it at `https://digitalis.marko.im/embed`."],
        ["Control", "Your page can set the data, layout and time, and play or pause."],
        ["Layout", "Without one, the panels fit the data that your page opens."],
        ["Keys", "Your page can move the viewer's keys and add its own with `keybindings`."],
        ["Several files", "Are merged. `compare: true` shows them side by side."],
        [
          "Your own connection",
          "Give a live source a `transport` function. Your page then sends the data, e.g. from a simulation.",
        ],
      ],
    },
  ],
};

export default docs;
