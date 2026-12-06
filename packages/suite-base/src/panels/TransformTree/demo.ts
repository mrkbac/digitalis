// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { MessageEvent } from "@digitalis/suite-base/players/types";

import { DEMO_TOPIC as TOPIC } from "./docs";
import type { TransformTreeConfig } from "./types";

const SCHEMA = "tf2_msgs/TFMessage";
const RATE_HZ = 10;
const DURATION_SEC = 10;

type Transform = [parent: string, child: string, x: number, y: number, z: number, yaw: number];

function transformStamped(sec: number, [parent, child, x, y, z, yaw]: Transform) {
  return {
    header: { stamp: fromSec(sec), frame_id: parent },
    child_frame_id: child,
    transform: {
      translation: { x, y, z },
      rotation: { x: 0, y: 0, z: Math.sin(yaw / 2), w: Math.cos(yaw / 2) },
    },
  };
}

/** The transforms a robot driving a slow arc publishes at second `t`. */
function transforms(t: number): Transform[] {
  const result: Transform[] = [
    ["map", "odom", 1.5, -0.5, 0, 0.1],
    ["odom", "base_link", 2 * Math.sin(t / 5), 1 - 2 * Math.cos(t / 5), 0, t / 5],
    ["base_link", "lidar", 0.25, 0, 0.42, 0],
    ["base_link", "imu", 0, 0, 0.12, 0],
    ["base_link", "wheel_left", 0, 0.22, 0.05, 0],
    ["base_link", "wheel_right", 0, -0.22, 0.05, 0],
  ];
  // The camera driver stops after 4 s, so its frame goes stale.
  if (t < 4) {
    result.push(["base_link", "camera", 0.3, 0, 0.35, 0]);
  }
  // A misconfigured node publishes the IMU once under another parent.
  if (t === 0.5) {
    result.push(["odom", "imu", 0, 0, 0.12, 0]);
  }
  return result;
}

function messages(): MessageEvent[] {
  return Array.from({ length: DURATION_SEC * RATE_HZ }, (_, i) => {
    const t = i / RATE_HZ;
    return {
      topic: TOPIC,
      schemaName: SCHEMA,
      receiveTime: fromSec(t),
      sizeInBytes: 0,
      message: { transforms: transforms(t).map((transform) => transformStamped(t, transform)) },
    };
  });
}

const config: Partial<TransformTreeConfig> = {};

const demo: PanelDemo = {
  caption: "Sample data: 10 s of a robot's transforms, with a stale camera and a doubled IMU.",
  fixture: {
    topics: [{ name: TOPIC, schemaName: SCHEMA }],
    frame: { [TOPIC]: messages() },
    activeData: {
      startTime: fromSec(0),
      endTime: fromSec(DURATION_SEC),
      isPlaying: false,
    },
  },
  config,
};
export default demo;
