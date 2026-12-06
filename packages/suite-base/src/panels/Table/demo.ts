// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

import { DEMO_PATH, DEMO_TOPIC as TOPIC } from "./docs";
import type { TableConfig } from "./index";

const SCHEMA = "diagnostic_msgs/DiagnosticArray";

const field = (
  name: string,
  type: string,
  extra: { isArray?: boolean; isComplex?: boolean } = {},
) => ({ name, type, isArray: false, ...extra });

// Just the fields the demo shows.
const datatypes: RosDatatypes = new Map([
  [
    SCHEMA,
    { definitions: [field("status", "DiagnosticStatus", { isArray: true, isComplex: true })] },
  ],
  [
    "DiagnosticStatus",
    {
      definitions: [
        field("name", "string"),
        field("level", "uint8"),
        field("message", "string"),
        field("values", "KeyValue", { isArray: true, isComplex: true }),
      ],
    },
  ],
  ["KeyValue", { definitions: [field("key", "string"), field("value", "string")] }],
]);

/** [name, level, message, temperature]: level 0 is OK, 1 a warning, 2 an error. */
const STATUS: [string, number, string, number][] = [
  ["battery", 1, "Charge low", 31],
  ["left motor", 0, "OK", 48],
  ["right motor", 2, "Overcurrent", 77],
  ["lidar", 0, "OK", 39],
  ["front camera", 0, "OK", 42],
  ["rear camera", 2, "No frames", 35],
  ["imu", 0, "OK", 33],
  ["gps", 1, "Weak fix", 30],
  ["wifi", 0, "OK", 36],
  ["cpu", 1, "High load", 71],
  ["disk", 0, "OK", 34],
  ["fan", 0, "OK", 32],
];

const config: TableConfig = { topicPath: DEMO_PATH };

const demo: PanelDemo = {
  caption: "Sample data: diagnostics of twelve robot components, some with warnings or errors.",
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
          message: {
            status: STATUS.map(([name, level, message, temperature]) => ({
              name,
              level,
              message,
              values: [{ key: "temperature", value: `${temperature} °C` }],
            })),
          },
        },
      ],
    },
    activeData: { startTime: fromSec(0), endTime: fromSec(10), isPlaying: false },
  },
  config,
};
export default demo;
