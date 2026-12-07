// SPDX-License-Identifier: MPL-2.0

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { world } from "@digitalis/suite-base/components/PanelDocs/demoWorld";
import type { RendererConfig } from "@digitalis/suite-base/panels/ThreeDeeRender/IRenderer";

import { DEMO_ANNOTATIONS_TOPIC, DEMO_IMAGE_TOPIC } from "./docs";

const config: Partial<RendererConfig> = {
  imageMode: {
    imageTopic: DEMO_IMAGE_TOPIC,
    annotations: { [DEMO_ANNOTATIONS_TOPIC]: { visible: true } },
  },
};

const demo: PanelDemo = {
  caption: "The demo robot's front camera at the end of a row, with the path it is about to drive.",
  data: world({ at: 6 }),
  config,
};
export default demo;
