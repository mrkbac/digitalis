// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { IMAGE_BUTTONS } from "@digitalis/suite-base/panels/ThreeDeeRender/buttons";
import { ALL_SUPPORTED_ANNOTATION_SCHEMAS } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/ImageMode/annotations/normalizeAnnotations";
import {
  ALL_SUPPORTED_CALIBRATION_SCHEMAS,
  ALL_SUPPORTED_IMAGE_SCHEMAS,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/ImageMode/schemas";
import { imageGuideSettings } from "@digitalis/suite-base/panels/ThreeDeeRender/settingsNodes/guide";

const docs: PanelDocs = {
  intro:
    "Shows a camera image with annotations, and 3D topics projected onto it given a calibration.",
  schemas: [
    ...ALL_SUPPORTED_IMAGE_SCHEMAS,
    ...ALL_SUPPORTED_CALIBRATION_SCHEMAS,
    ...ALL_SUPPORTED_ANNOTATION_SCHEMAS,
  ],
  // Annotations and calibrations need an image, so only an image topic opens a new Image panel
  openInSchemas: ALL_SUPPORTED_IMAGE_SCHEMAS,
  buttons: Object.values(IMAGE_BUTTONS),
  settings: imageGuideSettings,
  tasks: [
    {
      title: "Draw detections on an image",
      intro: "Check what a detector saw, box by box.",
      steps: ["Open **Settings › Image annotations**.", "Turn on the detections topic."],
    },
    {
      title: "Turn a camera that is mounted upside down",
      intro: "Show the image the right way up without touching the data.",
      steps: ["Open **Settings › General**.", "Set **Rotation** to `180°`."],
    },
    {
      title: "Color a depth image",
      intro: "Raw one-channel images, like depth, get color settings.",
      steps: [
        "Set **Color mode** to **Color map**.",
        "Set **Value min** and **Value max** to the range to color.",
      ],
    },
    {
      title: "Overlay a segmentation mask",
      intro: "Draw a second image topic over the camera image.",
      steps: [
        "Open **Settings › Image overlays**.",
        "Turn on the mask topic.",
        "Set **Opacity** so the camera image shows through.",
      ],
    },
  ],
};
export default docs;
