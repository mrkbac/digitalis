// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import type { TopicStats } from "@digitalis/suite-base/players/types";

import type { TopicHealthConfig } from "./health";

const at = (sec: number) => ({ sec, nsec: 0 });

// [topic, schema, messages over 20 s, last message at]: the rear lidar runs slow, the GPS stopped.
const TOPICS: [string, string, number, number][] = [
  ["/imu", "sensor_msgs/Imu", 2001, 20],
  ["/gps", "sensor_msgs/NavSatFix", 101, 10],
  ["/tf", "tf2_msgs/TFMessage", 1001, 20],
  ["/lidar/front/points", "sensor_msgs/PointCloud2", 201, 20],
  ["/lidar/rear/points", "sensor_msgs/PointCloud2", 121, 20],
  ["/camera/front/image", "sensor_msgs/CompressedImage", 601, 20],
  ["/diagnostics", "diagnostic_msgs/DiagnosticArray", 21, 20],
];

const topicStats = new Map<string, TopicStats>(
  TOPICS.map(([name, , numMessages, last]) => [
    name,
    { numMessages, firstMessageTime: at(0), lastMessageTime: at(last) },
  ]),
);

const config: Partial<TopicHealthConfig> = {
  topics: { "/lidar/front/points": { expectedHz: 10 }, "/lidar/rear/points": { expectedHz: 10 } },
};

const demo: PanelDemo = {
  caption: "Sample data: 20 s of a robot's sensors; the rear lidar runs slow and the GPS stopped.",
  fixture: {
    topics: TOPICS.map(([name, schemaName]) => ({ name, schemaName })),
    capabilities: [PLAYER_CAPABILITIES.playbackControl],
    activeData: { startTime: at(0), endTime: at(20), currentTime: at(18), topicStats },
  },
  config,
};
export default demo;
