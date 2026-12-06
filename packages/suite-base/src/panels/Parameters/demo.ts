// SPDX-License-Identifier: MPL-2.0

import type { ParameterValue } from "@digitalis/suite";
import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { PLAYER_CAPABILITIES } from "@digitalis/suite-base/players/constants";

const parameters = new Map<string, ParameterValue>([
  ["/controller/max_speed", 1.5],
  ["/controller/max_turn_rate", 0.8],
  ["/controller/use_obstacle_stop", true],
  ["/camera/exposure_us", 8000],
  ["/camera/frame_id", "camera_front"],
  ["/planner/goal_tolerance", 0.1],
  ["/planner/inflation_radius", 0.35],
]);

const demo: PanelDemo = {
  caption: "A pretend robot's parameters. Edits are accepted but the list doesn't change here.",
  fixture: {
    capabilities: [PLAYER_CAPABILITIES.getParameters, PLAYER_CAPABILITIES.setParameters],
    activeData: { parameters },
    setParameter: () => {},
  },
  config: {},
};
export default demo;
