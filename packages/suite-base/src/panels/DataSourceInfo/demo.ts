// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";
import type { TopicStats } from "@digitalis/suite-base/players/types";

const at = (sec: number) => ({ sec, nsec: 0 });

// [topic, schema, messages over 60 s]
const TOPICS: [string, string, number][] = [
  ["/camera/front/image", "sensor_msgs/CompressedImage", 1800],
  ["/lidar/points", "sensor_msgs/PointCloud2", 600],
  ["/imu", "sensor_msgs/Imu", 12000],
  ["/odom", "nav_msgs/Odometry", 3000],
  ["/tf", "tf2_msgs/TFMessage", 6000],
  ["/tf_static", "tf2_msgs/TFMessage", 1],
  ["/gps", "sensor_msgs/NavSatFix", 60],
  ["/diagnostics", "diagnostic_msgs/DiagnosticArray", 60],
  ["/rosout", "rosgraph_msgs/Log", 420],
];

const topicStats = new Map<string, TopicStats>(
  TOPICS.map(([name, , numMessages]) => [
    name,
    { numMessages, firstMessageTime: at(0), lastMessageTime: at(numMessages > 1 ? 60 : 0) },
  ]),
);

const demo: PanelDemo = {
  caption: "Sample data: the topic list and message counts of a one-minute recording.",
  fixture: {
    topics: TOPICS.map(([name, schemaName]) => ({ name, schemaName })),
    capabilities: [PLAYER_CAPABILITIES.playbackControl],
    activeData: { startTime: at(0), endTime: at(60), currentTime: at(0), topicStats },
  },
  config: {},
};
export default demo;
