// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { worldFixture } from "@digitalis/suite-base/components/PanelDocs/demoWorld";
import type { RendererConfig } from "@digitalis/suite-base/panels/ThreeDeeRender/IRenderer";

import { DEMO_DETECTIONS_TOPIC, DEMO_IMAGE_TOPIC } from "./docs";

const config: Partial<RendererConfig> = {
  imageMode: { imageTopic: DEMO_IMAGE_TOPIC },
};

const demo: PanelDemo = {
  caption: "The demo robot's front camera on its dock, with the crates its detector found.",
  fixture: worldFixture({ show: [DEMO_IMAGE_TOPIC, DEMO_DETECTIONS_TOPIC] }),
  config,
};
export default demo;
