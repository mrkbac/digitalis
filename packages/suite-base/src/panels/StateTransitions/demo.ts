// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { MessageEvent } from "@digitalis/suite-base/players/types";
import type { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";

import { DEMO_MODE, DEMO_TOPIC as TOPIC } from "./docs";
import type { StateTransitionConfig } from "./types";

const SCHEMA = "demo_msgs/RobotState";

// Just the fields the demo shows.
const datatypes: RosDatatypes = new Map([
  [
    SCHEMA,
    {
      definitions: [
        { name: "mode", type: "string", isArray: false },
        { name: "battery", type: "float64", isArray: false },
      ],
    },
  ],
]);

/** Mode from each start time (s) until the next. */
const MODES: [start: number, mode: string][] = [
  [0, "IDLE"],
  [4, "DRIVING"],
  [14, "DOCKING"],
  [18, "CHARGING"],
  [26, "IDLE"],
];

/**
 * A robot's mode and battery for 30 s at 2 Hz: it drives, docks and charges. The battery drains
 * below 30% while driving and docking, then charges back up.
 */
function messages(): MessageEvent[] {
  let battery = 0.5;
  return Array.from({ length: 60 }, (_, i) => {
    const t = i / 2;
    const mode = MODES.findLast(([start]) => start <= t)![1];
    battery += mode === "CHARGING" ? 0.03 : mode === "IDLE" ? -0.001 : -0.0125;
    return {
      topic: TOPIC,
      schemaName: SCHEMA,
      receiveTime: fromSec(t),
      sizeInBytes: 0,
      message: { mode, battery: Math.round(battery * 1000) / 1000 },
    };
  });
}

const config: Partial<StateTransitionConfig> = {
  paths: [{ value: DEMO_MODE, timestampMethod: "receiveTime" }],
};

const demo: PanelDemo = {
  caption: "Sample data: a robot's mode and battery while it drives, docks and charges for 30 s.",
  fixture: {
    datatypes,
    topics: [{ name: TOPIC, schemaName: SCHEMA }],
    frame: { [TOPIC]: messages() },
    activeData: { startTime: fromSec(0), endTime: fromSec(29.5), isPlaying: false },
  },
  config,
};
export default demo;
