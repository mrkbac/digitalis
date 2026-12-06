// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";

// topic -> nodes
const published: Record<string, string[]> = {
  "/scan": ["/lidar_driver"],
  "/camera/image_raw": ["/camera_driver"],
  "/detections": ["/detector"],
  "/odom": ["/base_controller"],
  "/pose": ["/localization"],
  "/cmd_vel": ["/planner"],
  // Nobody subscribes.
  "/debug_markers": ["/planner"],
};
const subscribed: Record<string, string[]> = {
  "/scan": ["/localization", "/planner"],
  "/camera/image_raw": ["/detector"],
  "/detections": ["/planner"],
  "/odom": ["/localization"],
  "/pose": ["/planner"],
  "/cmd_vel": ["/base_controller"],
  // Nobody publishes.
  "/map": ["/planner"],
};

const toMap = (record: Record<string, string[]>) =>
  new Map(Object.entries(record).map(([topic, nodes]) => [topic, new Set(nodes)]));

const demo: PanelDemo = {
  caption: "Sample data: a small robot's nodes and topics, with two loose ends.",
  fixture: {
    topics: [],
    frame: {},
    activeData: { publishedTopics: toMap(published), subscribedTopics: toMap(subscribed) },
  },
  config: {},
};
export default demo;
