// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type {
  DiagnosticStatusArrayMsg,
  DiagnosticStatusMessage,
} from "@digitalis/suite-base/panels/DiagnosticStatus/types";
import type { MessageEvent } from "@digitalis/suite-base/players/types";

import { LEVELS } from "./constants";
import { DEMO_BATTERY, DEMO_TOPIC as TOPIC } from "./docs";
import type { DiagnosticSummaryConfig } from "./types";

const SCHEMA = "diagnostic_msgs/DiagnosticArray";
const DURATION_SEC = 20;

const status = (
  hardware_id: string,
  name: string,
  level: number,
  message: string,
  values: Record<string, string>,
): DiagnosticStatusMessage => ({
  hardware_id,
  name,
  level,
  message,
  values: Object.entries(values).map(([key, value]) => ({ key, value })),
});

/** The checks a robot reports at second `t`. */
function statuses(t: number): DiagnosticStatusMessage[] {
  const leftTemp = 48 + 1.37 * t;
  const charge = 40 - 1.13 * t;
  const lidarDown = t >= 8 && t < 11;
  const result = [
    status(
      "motor_driver",
      "Left motor",
      leftTemp > 65 ? LEVELS.WARN : LEVELS.OK,
      leftTemp > 65 ? "Temperature high" : "OK",
      {
        "Temperature (°C)": leftTemp.toFixed(5),
        "Current (A)": (3.2 + 0.05 * t).toFixed(5),
      },
    ),
    status("motor_driver", "Right motor", LEVELS.OK, "OK", {
      "Temperature (°C)": (47 + 0.21 * t).toFixed(5),
      "Current (A)": (3.1 + 0.02 * t).toFixed(5),
    }),
    status(
      DEMO_BATTERY.hardwareId,
      DEMO_BATTERY.name,
      charge < 25 ? LEVELS.WARN : LEVELS.OK,
      charge < 25 ? "Low charge" : "OK",
      {
        "Charge (%)": charge.toFixed(1),
        "Voltage (V)": (23.1 + charge / 50).toFixed(3),
      },
    ),
    status(
      "lidar_front",
      "Scan rate",
      lidarDown ? LEVELS.ERROR : LEVELS.OK,
      lidarDown ? "No scans received" : "OK",
      {
        "Rate (Hz)": lidarDown ? "0" : "10.0",
      },
    ),
    status("camera_front", "Frame rate", LEVELS.OK, "OK", { "Rate (Hz)": "30.0" }),
  ];
  // The IMU stops reporting, so it turns stale.
  if (t < 12) {
    result.push(status("imu", "Orientation", LEVELS.OK, "OK", { "Rate (Hz)": "100.0" }));
  }
  return result;
}

/** One DiagnosticArray per second for 20 s. */
export function diagnosticMessages(): MessageEvent<DiagnosticStatusArrayMsg>[] {
  return Array.from({ length: DURATION_SEC }, (_, t) => ({
    topic: TOPIC,
    schemaName: SCHEMA,
    receiveTime: fromSec(t),
    sizeInBytes: 0,
    message: { header: { frame_id: "", stamp: fromSec(t), seq: t }, status: statuses(t) },
  }));
}

export const diagnosticsFixture: PanelDemo["fixture"] = {
  topics: [{ name: TOPIC, schemaName: SCHEMA }],
  frame: { [TOPIC]: diagnosticMessages() },
  activeData: { startTime: fromSec(0), endTime: fromSec(DURATION_SEC - 1), isPlaying: false },
};

const config: Partial<DiagnosticSummaryConfig> = {};

const demo: PanelDemo = {
  caption: "Sample data: 20 s of a robot's diagnostics, with a few checks going bad.",
  fixture: diagnosticsFixture,
  config,
};
export default demo;
