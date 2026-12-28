// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";
import type { RendererConfig } from "@digitalis/suite-base/panels/ThreeDeeRender/IRenderer";
import { IMAGE_BUTTONS } from "@digitalis/suite-base/panels/ThreeDeeRender/buttons";
import { ALL_SUPPORTED_ANNOTATION_SCHEMAS } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/ImageMode/annotations/normalizeAnnotations";
import {
  ALL_SUPPORTED_CALIBRATION_SCHEMAS,
  ALL_SUPPORTED_IMAGE_SCHEMAS,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/ImageMode/schemas";
import { imageGuideSettings } from "@digitalis/suite-base/panels/ThreeDeeRender/settingsNodes/guide";

// Topics of the demo data (demo.ts), kept here so the docs chunk doesn't pull in the demo.
export const DEMO_IMAGE_TOPIC = WORLD.frontCamera;
export const DEMO_ANNOTATIONS_TOPIC = WORLD.annotations;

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
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Draw annotations on an image",
      intro: "Check what a detector or planner drew on the camera.",
      steps: ["Open **Settings › Image annotations**.", "Turn on the annotations topic."],
      demo: {
        imageMode: {
          imageTopic: DEMO_IMAGE_TOPIC,
          annotations: { [DEMO_ANNOTATIONS_TOPIC]: { visible: true } },
        },
      } satisfies Partial<RendererConfig>,
    },
    {
      title: "Turn a camera that is mounted upside down",
      intro: "Show the image the right way up without touching the data.",
      steps: ["Open **Settings › General**.", "Set **Rotation** to `180°`."],
      demo: {
        imageMode: { imageTopic: WORLD.thermalCamera, rotation: 180 },
      } satisfies Partial<RendererConfig>,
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
      title: "Read a pixel's color or depth",
      intro: "One-channel images show the original number, not the color it is drawn with.",
      steps: [
        "Open the menu on a pixel and choose **Read this pixel**.",
        "Play the recording to watch its value change.",
        "Close the readout to stop.",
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
