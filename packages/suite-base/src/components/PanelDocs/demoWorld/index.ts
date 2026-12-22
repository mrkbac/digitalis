// SPDX-License-Identifier: MPL-2.0

/**
 * The one dataset every panel demo shows: 18 s of a wheeled robot at the end of an orchard row,
 * adapted from the CitrusFarm dataset (ci/create-docs-demo.py). It drives out of the row, turns
 * around and drives into the next one. Cameras, lidar, odometry, IMU, GPS and transforms are
 * real; battery, power, tilt, state, diagnostics, logs, a beeper and the front camera's path
 * overlay are generated from the real motion:
 *
 * - 2 s: the robot starts its turn; the turning alarm beeps.
 * - 10 s: the multispectral camera stops (error diagnostics, log timeouts, a stale topic).
 * - 11 s: the battery drops below 20 %.
 * - 13 s: it enters the next row.
 */

import { add, fromSec, Time } from "@foxglove/rostime";

import type { ParameterValue } from "@digitalis/suite";
import type {
  DemoConnection,
  DemoData,
} from "@digitalis/suite-base/components/PanelDocs/demoPlayer";
import type { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";
import { basicDatatypes } from "@digitalis/suite-base/util/basicDatatypes";
import delay from "@digitalis/suite-base/util/delay";

import { WORLD } from "./topics";

const CLIP_URL = "https://pub-28ff7cafca60457aa0fb10e79c70ff4b.r2.dev/docs-demo-v1.mcap";
const CLIP_CREDIT = {
  text: "Adapted from the CitrusFarm dataset, Hanzhe Teng et al., UC Riverside · CC BY-SA 4.0",
  url: "https://registry.opendata.aws/citrus-farm/",
};
const CLIP_START: Time = { sec: 1689715645, nsec: 0 };
const CLIP_SEC = 18;

const field = (name: string, type: string) => ({ name, type, isArray: false });

const datatypes: RosDatatypes = new Map([
  ...basicDatatypes,
  ["std_srvs/SetBool_Request", { definitions: [field("data", "bool")] }],
]);

// node -> [publishes, subscribes]
const NODES: Record<string, [string[], string[]]> = {
  "/lidar_driver": [[WORLD.lidar], []],
  "/camera_driver": [WORLD.cameras.filter((topic) => topic !== WORLD.multispectralCamera), []],
  "/camera_multispectral": [[WORLD.multispectralCamera], []],
  "/path_overlay": [[WORLD.annotations], [WORLD.frontCamera, WORLD.odom]],
  "/base_controller": [[WORLD.odom, WORLD.tf], [WORLD.cmdVel]],
  "/localization": [[], [WORLD.lidar, WORLD.odom, WORLD.gps, WORLD.imu]],
  // Loose ends: nobody reads /debug_markers, nobody publishes /map.
  "/planner": [
    [WORLD.cmdVel, "/debug_markers"],
    [WORLD.lidar, "/map"],
  ],
  "/battery_monitor": [[WORLD.battery, WORLD.power], []],
  "/state_machine": [[WORLD.state], [WORLD.battery]],
  "/imu_driver": [[WORLD.imu, WORLD.tilt], []],
  "/gps_driver": [[WORLD.gps], []],
  "/diagnostic_aggregator": [[WORLD.diagnostics], []],
};

function graph(index: 0 | 1): Map<string, Set<string>> {
  const result = new Map<string, Set<string>>();
  for (const [node, edges] of Object.entries(NODES)) {
    for (const topic of edges[index]) {
      result.set(topic, (result.get(topic) ?? new Set()).add(node));
    }
  }
  return result;
}

const parameters = new Map<string, ParameterValue>([
  ["/controller/max_speed", 1.5],
  ["/controller/max_turn_rate", 0.9],
  ["/controller/use_obstacle_stop", true],
  ["/camera_driver/exposure_us", 2000],
  ["/camera_driver/frame_rate", 10],
  ["/planner/row_spacing", 6.5],
  ["/planner/goal_tolerance", 0.1],
  ["/battery_monitor/return_below", 0.2],
]);

async function callService(service: string, request: unknown): Promise<unknown> {
  if (service !== WORLD.lightsService) {
    throw new Error(`Service "${service}" does not exist`);
  }
  await delay(300);
  const on = (request as { data?: unknown }).data === true;
  return { success: true, message: on ? "Lights on" : "Lights off" };
}

/** The demo robot as a live connection: its parameters, a service, and its ROS graph. */
export const WORLD_CONNECTION: DemoConnection = {
  parameters,
  callService,
  publishedTopics: graph(0),
  subscribedTopics: graph(1),
};

/**
 * A demo's data: the clip, open at `at` seconds (its end by default), or with `live`, the robot's
 * connection, for panels that talk to one.
 */
export function world({ at = CLIP_SEC, live = false } = {}): DemoData {
  if (live) {
    const topics = [...new Set([...graph(0).keys(), ...graph(1).keys()])];
    return {
      topics: topics.map((name) => ({ name, schemaName: "" })),
      datatypes,
      connection: WORLD_CONNECTION,
    };
  }
  return { url: CLIP_URL, credit: CLIP_CREDIT, currentTime: add(CLIP_START, fromSec(at)) };
}
