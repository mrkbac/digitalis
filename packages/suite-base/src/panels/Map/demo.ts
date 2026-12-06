// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { MessageEvent } from "@digitalis/suite-base/players/types";

import type { Config } from "./config";
import { DEMO_TOPIC as TOPIC } from "./docs";
import { NavSatFixService, NavSatFixStatus, type NavSatFixMsg } from "./types";

const SCHEMA = "sensor_msgs/NavSatFix";
const DURATION_SEC = 120;
const METERS_PER_DEGREE = 111_320;
const CENTER = { lat: 40.7812, lon: -73.9665 };

/**
 * A 2 min loop around a 150 m circle in a park, one fix per second. The speed swings between
 * slow and fast, so coloring by speed shows a pattern.
 */
function messages(): MessageEvent<NavSatFixMsg>[] {
  const cosLat = Math.cos((CENTER.lat * Math.PI) / 180);
  return Array.from({ length: DURATION_SEC }, (_, t) => {
    // Angle along the loop: one full turn, with a speed that varies twice per lap.
    const angle =
      2 * Math.PI * (t / DURATION_SEC) + 0.3 * Math.sin((4 * Math.PI * t) / DURATION_SEC);
    const east = 150 * Math.cos(angle);
    const north = 150 * Math.sin(angle);
    return {
      topic: TOPIC,
      schemaName: SCHEMA,
      receiveTime: fromSec(t),
      sizeInBytes: 0,
      message: {
        latitude: CENTER.lat + north / METERS_PER_DEGREE,
        longitude: CENTER.lon + east / (METERS_PER_DEGREE * cosLat),
        altitude: 30,
        status: {
          status: NavSatFixStatus.STATUS_FIX,
          service: NavSatFixService.SERVICE_GPS,
        },
      },
    };
  });
}

const config: Partial<Config> = {};

const demo: PanelDemo = {
  caption: "Sample data: a robot driving a 2 min loop through a park.",
  fixture: {
    topics: [{ name: TOPIC, schemaName: SCHEMA }],
    frame: { [TOPIC]: messages() },
    activeData: {
      startTime: fromSec(0),
      endTime: fromSec(DURATION_SEC - 1),
      isPlaying: false,
    },
  },
  config,
};
export default demo;
