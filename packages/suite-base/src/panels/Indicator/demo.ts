// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

import { DEMO_PATH, DEMO_RULES } from "./docs";
import type { IndicatorConfig } from "./types";

const TOPIC = "/battery";
const SCHEMA = "sensor_msgs/BatteryState";

// Just the field the demo shows.
const datatypes: RosDatatypes = new Map([
  [SCHEMA, { definitions: [{ name: "percentage", type: "float64", isArray: false }] }],
]);

const config: Partial<IndicatorConfig> = {
  path: DEMO_PATH,
  style: "bulb",
  rules: [DEMO_RULES[0]!],
  fallbackColor: "#27ae60",
  fallbackLabel: "OK",
};

const demo: PanelDemo = {
  caption: "Sample data: a battery at 35% charge.",
  fixture: {
    datatypes,
    topics: [{ name: TOPIC, schemaName: SCHEMA }],
    frame: {
      [TOPIC]: [
        {
          topic: TOPIC,
          schemaName: SCHEMA,
          receiveTime: fromSec(10),
          sizeInBytes: 0,
          message: { percentage: 0.35 },
        },
      ],
    },
    activeData: { startTime: fromSec(0), endTime: fromSec(10), isPlaying: false },
  },
  config,
};
export default demo;
