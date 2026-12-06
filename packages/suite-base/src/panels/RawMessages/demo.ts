// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { RawMessagesVirtualPanelConfig } from "@digitalis/suite-base/panels/RawMessagesCommon/types";
import type { MessageEvent } from "@digitalis/suite-base/players/types";
import type { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

import { DEMO_DIAGNOSTICS, DEMO_ODOM } from "./docs";

const ODOM_SCHEMA = "nav_msgs/Odometry";
const DIAGNOSTICS_SCHEMA = "diagnostic_msgs/DiagnosticArray";

const field = (
  name: string,
  type: string,
  extra: { isArray?: boolean; isComplex?: boolean } = {},
) => ({ name, type, isArray: false, ...extra });

// Just the fields the demo shows.
const datatypes: RosDatatypes = new Map([
  [
    ODOM_SCHEMA,
    {
      definitions: [
        field("child_frame_id", "string"),
        field("pose", "PoseWithCovariance", { isComplex: true }),
        field("twist", "TwistWithCovariance", { isComplex: true }),
      ],
    },
  ],
  ["PoseWithCovariance", { definitions: [field("pose", "Pose", { isComplex: true })] }],
  ["Pose", { definitions: [field("position", "Vector3", { isComplex: true })] }],
  ["TwistWithCovariance", { definitions: [field("twist", "Twist", { isComplex: true })] }],
  [
    "Twist",
    {
      definitions: [
        field("linear", "Vector3", { isComplex: true }),
        field("angular", "Vector3", { isComplex: true }),
      ],
    },
  ],
  [
    "Vector3",
    { definitions: [field("x", "float64"), field("y", "float64"), field("z", "float64")] },
  ],
  [
    DIAGNOSTICS_SCHEMA,
    { definitions: [field("status", "DiagnosticStatus", { isArray: true, isComplex: true })] },
  ],
  [
    "DiagnosticStatus",
    { definitions: [field("name", "string"), field("level", "uint8"), field("message", "string")] },
  ],
]);

const odom = (t: number, x: number, speed: number): MessageEvent => ({
  topic: DEMO_ODOM,
  schemaName: ODOM_SCHEMA,
  receiveTime: fromSec(t),
  sizeInBytes: 0,
  message: {
    child_frame_id: "base_link",
    pose: { pose: { position: { x, y: 2.5, z: 0 } } },
    twist: { twist: { linear: { x: speed, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 0.1 } } },
  },
});

const config: Partial<RawMessagesVirtualPanelConfig> = { topicPath: DEMO_ODOM };

const demo: PanelDemo = {
  caption: "Sample data: a robot's last two odometry messages and its component diagnostics.",
  fixture: {
    datatypes,
    topics: [
      { name: DEMO_ODOM, schemaName: ODOM_SCHEMA },
      { name: DEMO_DIAGNOSTICS, schemaName: DIAGNOSTICS_SCHEMA },
    ],
    frame: {
      [DEMO_ODOM]: [odom(9.9, 4.85, 1.5), odom(10, 5, 1.6)],
      [DEMO_DIAGNOSTICS]: [
        {
          topic: DEMO_DIAGNOSTICS,
          schemaName: DIAGNOSTICS_SCHEMA,
          receiveTime: fromSec(10),
          sizeInBytes: 0,
          message: {
            status: [
              { name: "battery", level: 1, message: "Charge low" },
              { name: "left motor", level: 0, message: "OK" },
              { name: "right motor", level: 2, message: "Overcurrent" },
              { name: "lidar", level: 0, message: "OK" },
              { name: "rear camera", level: 2, message: "No frames" },
            ],
          },
        },
      ],
    },
    activeData: { startTime: fromSec(0), endTime: fromSec(10), isPlaying: false },
  },
  config,
};
export default demo;
