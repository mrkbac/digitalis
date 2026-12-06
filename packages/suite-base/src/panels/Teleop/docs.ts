// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { DocumentedNodes } from "@digitalis/suite-base/panels/shared/documentedSettings";

import { buildSettingsTreeTeleop } from "./buildSettingsTree";
import { TELEOP_BUTTONS } from "./buttons";
import { DEFAULT_CONFIG } from "./constants";

/** Settings of the Twist default plus the ones shown only for Joy output (e.g. frame ID). */
function allSettings(config?: Readonly<Record<string, unknown>>): DocumentedNodes {
  const base = { ...DEFAULT_CONFIG, ...config };
  const twist = buildSettingsTreeTeleop({ ...base, messageType: "Twist" }, []);
  const joy = buildSettingsTreeTeleop({ ...base, messageType: "Joy" }, []);
  const merged: DocumentedNodes = {};
  for (const key of new Set([...Object.keys(twist), ...Object.keys(joy)])) {
    const node = twist[key] ?? joy[key];
    // Joy first so its extra fields keep their place in the order
    merged[key] = node && { ...node, fields: { ...joy[key]?.fields, ...twist[key]?.fields } };
  }
  return merged;
}

const docs: PanelDocs = {
  intro:
    "Drives a robot by publishing velocity or gamepad commands from on-screen sticks, keyboard, or a gamepad.",
  buttons: Object.values(TELEOP_BUTTONS),
  settings: allSettings,
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Drive the robot",
      intro: "Needs a live connection that can publish, e.g. Rosbridge or Foxglove WebSocket.",
      steps: [
        "Set **Topic** to your robot's command topic, e.g. `/cmd_vel`.",
        "Move the on-screen joystick, or use the keyboard or a gamepad.",
        "Click **Stop** to halt the robot at once.",
      ],
    },
    {
      title: "Limit the top speed",
      intro: "Start slow on a new robot or in tight spaces.",
      steps: [
        "Open **Settings › Velocity**.",
        "Set **linear.x max** to `0.5` (m/s).",
        "Lower the **Speed** slider above the controls for finer moves.",
      ],
    },
    {
      title: "Drive with a gamepad",
      intro: "Press any gamepad button once so the browser reports it.",
      steps: [
        "Open **Settings › Gamepad**.",
        "Set **Enable button** to **LB / L1** to drive only while it's held.",
        "Set **Turbo button** for bursts at full speed.",
      ],
    },
    {
      title: "Send raw gamepad input",
      intro: "For robots that map Joy messages to motion themselves, e.g. teleop_twist_joy.",
      steps: [
        "Set **Message type** to **Joy (raw gamepad)**.",
        "Set **Hold button** to the enable button your robot expects.",
      ],
    },
  ],
  sections: [
    {
      title: "Tips",
      items: [["Keyboard", "Drive keys work only while the panel itself is focused."]],
    },
  ],
};
export default docs;
