// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

const docs: PanelDocs = {
  intro: "Play a recording, jump to a moment, change the speed and keep tabs in sync.",
  tasks: [
    {
      title: "Jump to a time",
      steps: [
        "Click the time in the playback bar.",
        "Type or paste a time in the format shown, then click outside the field.",
        "Or click the timeline.",
      ],
    },
    {
      title: "Find a value",
      intro: "Go to where a condition becomes true, like finding text in an editor.",
      steps: [
        "Open the time menu in the playback bar and click **Go to time or value…**.",
        "Type a condition, e.g. `/battery.percentage < 20`.",
        "Click **Next match** or **Previous match**.",
        "Or type a time: `1:30` from the start, `+5s` from now, or a date.",
      ],
    },
    {
      title: "Step through a topic message by message",
      steps: [
        "Click an image, a camera in **Camera Grid** or a panel that shows one topic.",
        "Click the step buttons in the playback bar, or use their shortcuts.",
        "To keep that topic while you click other panels, click its name in the playback bar and pick the topic.",
      ],
    },
    {
      title: "See when a topic has messages",
      intro: "In MCAP and bag recordings, the timeline gets thin where the topic has none.",
      steps: [
        "Click an image or a panel that shows one topic.",
        "Point at a thin part of the timeline to see how long the gap is.",
      ],
    },
    {
      title: "Step from one state change to the next",
      steps: [
        "Click a **State Transitions** panel that shows the state.",
        "Click the step buttons in the playback bar, or use their shortcuts.",
        "For a series with a **Condition**, e.g. `> 50`, steps go to each time it became true.",
      ],
    },
    {
      title: "Step from event to event",
      steps: [
        "Click an event in the **Events** sidebar.",
        "Click the step buttons in the playback bar, or use their shortcuts.",
        "Click a panel to step by what it shows again.",
      ],
    },
    {
      title: "Preview the camera on the timeline",
      steps: [
        "Click **Timeline preview** in the playback bar.",
        "Pick an image topic.",
        "Point at the timeline to see the image at that time.",
      ],
    },
    {
      title: "Play two tabs together",
      intro: "Useful for two recordings from the same time.",
      steps: [
        "Open a recording in each tab.",
        "Click **Turn on tab sync** in the playback bar of each tab.",
        "Play, pause or seek in one tab.",
      ],
    },
  ],
  sections: [
    {
      title: "Playback bar",
      items: [
        ["Loop playback", "Starts again at the end."],
        ["Playback speed", "Slower or faster than real time."],
        ["Live", "On a live connection, returns to the newest data."],
        ["Time menu", "Copies the time in other formats, or a link to this moment."],
      ],
    },
    {
      title: "Events",
      items: [
        ["Source", "Messages with the `foxglove.Event` schema."],
        ["Where", "On the timeline and in the **Events** sidebar."],
      ],
    },
    {
      title: "Settings",
      items: [
        ["Step size", "How far one step by time moves."],
        ["Message rate", "The most often panels update per second."],
        ["Timestamp format", "Shows times as a date or as seconds."],
        ["Display timestamps in", "The time zone for times."],
      ],
    },
  ],
};

export default docs;
