// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { MessageEvent } from "@digitalis/suite-base/players/types";
import type { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

import type { PlotConfig } from "./utils/config";

const TOPIC = "/odom";
const SCHEMA = "nav_msgs/Odometry";

/** Paths into the demo data, for the tasks' configs. */
export const DEMO_SPEED = `${TOPIC}.twist.twist.linear.x`;
export const DEMO_X = `${TOPIC}.pose.pose.position.x`;
export const DEMO_Y = `${TOPIC}.pose.pose.position.y`;

const float = (name: string) => ({ name, type: "float64", isArray: false });
const complex = (name: string, type: string) => ({ name, type, isArray: false, isComplex: true });

// Just the fields the demo plots.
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

/**
 * A robot driving a 5 m circle for 20 s at 10 Hz. Its speed oscillates at 0.4 Hz with some
 * noise, so every task has something to show: a peak in the spectrum, a circle in X/Y, and
 * spikes for the moving average to smooth.
 */
function messages(): MessageEvent[] {
  let seed = 1;
  const noise = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
  return Array.from({ length: 200 }, (_, i) => {
    const t = i / 10;
    const angle = t * 0.5;
    return {
      topic: TOPIC,
      schemaName: SCHEMA,
      receiveTime: fromSec(t),
      sizeInBytes: 0,
      message: {
        pose: { pose: { position: { x: 5 * Math.cos(angle), y: 5 * Math.sin(angle), z: 0 } } },
        twist: {
          twist: {
            linear: { x: 1.5 + 0.5 * Math.sin(2 * Math.PI * 0.4 * t) + 0.4 * noise(), y: 0, z: 0 },
          },
        },
      },
    };
  });
}

const config: Partial<PlotConfig> = {
  paths: [{ value: DEMO_SPEED, enabled: true, timestampMethod: "receiveTime" }],
  xAxisVal: "timestamp",
  showLegend: true,
  legendDisplay: "floating",
};

const demo: PanelDemo = {
  caption: "Sample data: a robot's speed while it drives a circle for 20 s.",
  fixture: {
    datatypes,
    topics: [{ name: TOPIC, schemaName: SCHEMA }],
    frame: { [TOPIC]: messages() },
    activeData: { startTime: fromSec(0), endTime: fromSec(19.9), isPlaying: false },
  },
  config,
};
export default demo;
