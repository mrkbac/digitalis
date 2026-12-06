// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { MessageEvent } from "@digitalis/suite-base/players/types";
import type { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

import { DEMO_BATTERY } from "./docs";
import type { GaugeConfig } from "./types";

const BATTERY = "/battery";
const TILT = "/imu/tilt";
const BATTERY_SCHEMA = "sensor_msgs/BatteryState";
const TILT_SCHEMA = "demo_msgs/Tilt";

const float = (name: string) => ({ name, type: "float64", isArray: false });

// Just the fields the demo shows.
const datatypes: RosDatatypes = new Map([
  [BATTERY_SCHEMA, { definitions: [float("percentage")] }],
  [TILT_SCHEMA, { definitions: [float("roll"), float("pitch")] }],
]);

const event = (topic: string, schemaName: string, message: unknown): MessageEvent => ({
  topic,
  schemaName,
  receiveTime: fromSec(10),
  sizeInBytes: 0,
  message,
});

const config: Partial<GaugeConfig> = { path: DEMO_BATTERY, minValue: 0, maxValue: 1 };

const demo: PanelDemo = {
  caption: "Sample data: a battery at 72% charge and a robot tilted 24° to the side.",
  fixture: {
    datatypes,
    topics: [
      { name: BATTERY, schemaName: BATTERY_SCHEMA },
      { name: TILT, schemaName: TILT_SCHEMA },
    ],
    frame: {
      [BATTERY]: [event(BATTERY, BATTERY_SCHEMA, { percentage: 0.72 })],
      [TILT]: [event(TILT, TILT_SCHEMA, { roll: 24, pitch: -6 })],
    },
    activeData: { startTime: fromSec(0), endTime: fromSec(10), isPlaying: false },
  },
  config,
};
export default demo;
