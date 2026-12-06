// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";

import type { PublishConfig } from "./types";

const config: PublishConfig = {
  topicName: "/chatter",
  datatype: "std_msgs/String",
  advancedView: true,
  value: JSON.stringify({ data: "hello" }, undefined, 2),
};

const demo: PanelDemo = {
  caption: "A pretend connection that accepts messages; nothing leaves this page.",
  fixture: {
    topics: [{ name: "/chatter", schemaName: "std_msgs/String" }],
    datatypes: new Map([["std_msgs/String", { definitions: [{ name: "data", type: "string" }] }]]),
    capabilities: [PLAYER_CAPABILITIES.advertise],
    publish: () => {},
    setPublishers: () => {},
  },
  config,
};
export default demo;
