// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { MessageEvent } from "@digitalis/suite-base/players/types";

import { DEMO_NOISY_NODE, DEMO_TOPIC as TOPIC } from "./docs";
import type { Config } from "./types";

const SCHEMA = "rosgraph_msgs/Log";

// rosgraph_msgs/Log levels
const DEBUG = 1;
const INFO = 2;
const WARN = 4;
const ERROR = 8;

type Line = [sec: number, level: number, name: string, msg: string];

/**
 * 30 s of a robot driving to a goal: a chatty camera driver, a lidar that times out twice, a
 * planner that replans, and a battery that runs low near the end.
 */
function lines(): Line[] {
  const result: Line[] = [];
  for (let i = 0; i < 60; i++) {
    result.push([i / 2, INFO, DEMO_NOISY_NODE, `Published frame ${i * 15}, 30.0 fps`]);
  }
  for (let sec = 0; sec < 30; sec += 5) {
    result.push([sec + 0.2, INFO, "/lidar_driver", "heartbeat"]);
    result.push([
      sec + 0.3,
      DEBUG,
      "/localization",
      `Pose covariance ${(0.02 + sec / 1000).toFixed(3)}`,
    ]);
  }
  result.push(
    [1.1, INFO, "/planner", "Planning path to goal (12.0, 4.5)"],
    [1.4, INFO, "/planner", "Path found: 34 waypoints"],
    [8.6, WARN, "/lidar_driver", "Scan timeout after 200 ms, retrying"],
    [8.9, ERROR, "/lidar_driver", "Scan timeout: no data for 500 ms"],
    [9.3, INFO, "/lidar_driver", "Scans received again"],
    [12.2, WARN, "/planner", "Path blocked by obstacle, replanning"],
    [12.5, INFO, "/planner", "Path found: 41 waypoints"],
    [19.7, WARN, "/lidar_driver", "Scan timeout after 200 ms, retrying"],
    [24.8, WARN, "/battery_monitor", "Battery at 18 %, return to dock soon"],
    [27.0, ERROR, "/planner", "Goal unreachable: costmap stale"],
    [29.5, INFO, "/planner", "Goal reached"],
  );
  return result.sort((a, b) => a[0] - b[0]);
}

function messages(): MessageEvent[] {
  return lines().map(([sec, level, name, msg]) => ({
    topic: TOPIC,
    schemaName: SCHEMA,
    receiveTime: fromSec(sec),
    sizeInBytes: 0,
    message: { header: { stamp: fromSec(sec) }, level, name, msg, file: "", function: "", line: 0 },
  }));
}

const config: Partial<Config> = { searchTerms: [], minLogLevel: DEBUG };

const demo: PanelDemo = {
  caption: "Sample data: 30 s of logs from a robot driving to a goal.",
  fixture: {
    topics: [{ name: TOPIC, schemaName: SCHEMA }],
    frame: { [TOPIC]: messages() },
    activeData: { startTime: fromSec(0), endTime: fromSec(30), isPlaying: false },
  },
  config,
};
export default demo;
