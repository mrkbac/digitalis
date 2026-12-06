// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

import { DEMO_PATH } from "./docs";
import type { PieChartConfig } from "./types";

const TOPIC = "/power";
const SCHEMA = "demo_msgs/PowerUsage";

// Just the field the demo shows.
const datatypes: RosDatatypes = new Map([
  [SCHEMA, { definitions: [{ name: "watts", type: "float32", isArray: true }] }],
]);

const config: Partial<PieChartConfig> = { path: DEMO_PATH, title: "Power use" };

const demo: PanelDemo = {
  caption: "Sample data: a robot's power use in watts, split over four consumers.",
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
          message: { watts: new Float32Array([120, 45, 20, 8]) },
        },
      ],
    },
    activeData: { startTime: fromSec(0), endTime: fromSec(10), isPlaying: false },
  },
  config,
};
export default demo;
