// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

const docs: PanelDocs = {
  intro: "Show live data from a robot over a Foxglove bridge or Rosbridge.",
  tasks: [
    {
      title: "Connect to a robot",
      intro: "The robot needs to run a Foxglove bridge.",
      steps: [
        "Choose **Open…** in the app menu.",
        "Type the address, e.g. `ws://localhost:8765`.",
        "A host name alone, e.g. `robot.local`, uses port 8765.",
      ],
    },
    {
      title: "Connect over Rosbridge",
      steps: [
        "Choose **Open…** in the app menu.",
        "Type the address, e.g. `ws://localhost:9090`.",
        "On another port, choose **Rosbridge** under **Connection type…** in the **⋯** menu.",
      ],
    },
    {
      title: "Install the proxy extension",
      intro:
        "Browsers block `ws://` to other machines from an https page. The extension relays it.",
      steps: [
        "Choose **Extensions…** in the app menu.",
        "Under **Browser extension**, click **Open in Chrome Web Store**.",
        "Add the extension to your browser.",
        "Click **Reload page**. It now says **Installed and working**.",
      ],
    },
    {
      title: "Connect through Tailscale",
      intro: "Reach a robot in your tailnet without Tailscale on this computer.",
      steps: [
        "Open the profile menu and choose **Sign in to Tailscale**.",
        "Approve this device if your tailnet asks for it.",
        "Choose **Open…** in the app menu, then **Live**.",
        "Pick a device.",
      ],
    },
    {
      title: "Use your own Headscale server",
      intro: "Join your Headscale network instead of one run by Tailscale.",
      steps: [
        "Open **Settings** and choose **Advanced**.",
        "Type the address in **Headscale server**, e.g. `https://headscale.example.com`.",
        "Open the profile menu and choose **Sign in to the Headscale server**.",
        "Choose **Open…** in the app menu, then **Live**, and pick a device.",
      ],
    },
    {
      title: "Connect over a weak link",
      intro: "With WebTransport, large topics don't hold up small ones.",
      steps: [
        "Click the link the bridge prints, or paste it in **Open…**.",
        "Allow access to the local network if the browser asks.",
        "For an address without `#sha256=`, first choose **Foxglove WebSocket** in the **⋯** menu.",
      ],
    },
  ],
  sections: [
    {
      title: "If the browser blocks ws://",
      items: [
        ["No setup needed", "`ws://localhost` and `wss://` addresses."],
        ["Proxy extension", "For Chrome, Edge and other Chromium browsers, version 140 or newer."],
        [
          "Installed from a zip file before",
          "Remove that copy. With two copies, every message arrives twice, and **Browser extension** says **Installed twice**.",
        ],
        ["What it can do", "It runs only on Digitalis and asks for no permissions."],
        [
          "Chrome or Edge without it",
          "Set **Insecure content** to **Allow** in the site settings.",
        ],
        ["Firefox", "Set `network.websocket.allowInsecureFromHTTPS` to `true` in `about:config`."],
      ],
    },
    {
      title: "WebTransport",
      items: [
        ["Bridge", "Needs one that supports WebTransport."],
        [
          "ws:// addresses",
          "They switch to WebTransport by themselves if the bridge offers it. Nothing is lost.",
        ],
        [
          "Links with #sha256=",
          "They try WebSocket on the same port if WebTransport can't connect.",
        ],
        ["When it stays on WebSocket", "UDP is blocked, or the browser has no WebTransport."],
        [
          "#sha256=",
          "The certificate's SHA-256 hash, as 64 hex digits. Needed for self-signed certificates.",
        ],
        [
          "Old links",
          "They stop working when the bridge renews its certificate. Use its new link.",
        ],
      ],
    },
    {
      title: "Tailscale",
      items: [
        ["Address", "**Custom bridge address…** takes one that isn't in the list."],
        ["Sign out", "**Sign out of Tailscale** in the profile menu makes this device leave."],
      ],
    },
    {
      title: "Headscale",
      items: [
        ["Address", "HTTPS on port 443, without a path."],
        ["Version", "0.30 or newer works without extra setup."],
        [
          "Version 0.29.2 or newer",
          "The reverse proxy must add the header `Access-Control-Allow-Origin: *` to `/key`.",
        ],
        ["Sign-ins", "Each server keeps its own. Empty the field to go back to Tailscale."],
      ],
    },
    {
      title: "Live data",
      items: [
        ["Pause and seek", "Works on live data too. **Live** goes back to the newest."],
        ["Recording", "Live sessions are saved. See the **Export and record** page."],
      ],
    },
  ],
};

export default docs;
