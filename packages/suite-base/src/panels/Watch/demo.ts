// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { MessageEvent } from "@digitalis/suite-base/players/types";
import type { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

import type { WatchConfig } from "./config";
import { DEMO_POSITION, DEMO_SPEED, DEMO_TOPIC as TOPIC } from "./docs";

const SCHEMA = "nav_msgs/Odometry";

const float = (name: string) => ({ name, type: "float64", isArray: false });
const complex = (name: string, type: string) => ({ name, type, isArray: false, isComplex: true });

// Just the fields the demo shows.
const datatypes: RosDatatypes = new Map([
  [
    SCHEMA,
    {
      definitions: [complex("pose", "PoseWithCovariance"), complex("twist", "TwistWithCovariance")],
    },
  ],
  ["PoseWithCovariance", { definitions: [complex("pose", "Pose")] }],
  ["Pose", { definitions: [complex("position", "Vector3")] }],
  ["TwistWithCovariance", { definitions: [complex("twist", "Twist")] }],
  ["Twist", { definitions: [complex("linear", "Vector3")] }],
  ["Vector3", { definitions: [float("x"), float("y"), float("z")] }],
]);

/** A robot driving a 5 m circle for 10 s at 10 Hz, its speed oscillating around 1.5 m/s. */
function messages(): MessageEvent[] {
  return Array.from({ length: 100 }, (_, i) => {
    const t = i / 10;
    const angle = t * 0.3;
    return {
      topic: TOPIC,
      schemaName: SCHEMA,
      receiveTime: fromSec(t),
      sizeInBytes: 0,
      message: {
        pose: { pose: { position: { x: 5 * Math.cos(angle), y: 5 * Math.sin(angle), z: 0 } } },
        twist: { twist: { linear: { x: 1.5 + 0.5 * Math.sin(t), y: 0, z: 0 } } },
      },
    };
  });
}

const config: Partial<WatchConfig> = {
  rows: [
    { id: "speed", path: DEMO_SPEED },
    { id: "x", path: `${DEMO_POSITION}.x` },
  ],
};

const demo: PanelDemo = {
  caption: "Sample data: a robot's speed and position while it drives a circle for 10 s.",
  fixture: {
    datatypes,
    topics: [{ name: TOPIC, schemaName: SCHEMA }],
    frame: { [TOPIC]: messages() },
    activeData: {
      startTime: fromSec(0),
      endTime: fromSec(9.9),
      currentTime: fromSec(9.9),
      isPlaying: false,
    },
  },
  config,
};
export default demo;
