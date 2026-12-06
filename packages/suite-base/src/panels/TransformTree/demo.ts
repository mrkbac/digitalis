// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { worldFixture } from "@digitalis/suite-base/components/PanelDocs/demoWorld";

import type { TransformTreeConfig } from "./types";

const config: Partial<TransformTreeConfig> = {};

const demo: PanelDemo = {
  caption: "The demo robot's transforms, with a stale rear camera and a doubled IMU.",
  fixture: worldFixture(),
  config,
};
export default demo;
