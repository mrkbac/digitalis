// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";

import { THREE_DEE_BUTTONS } from "./buttons";
import { THREE_DEE_DEFAULT_SCHEMAS, THREE_DEE_SCHEMAS } from "./schemas";
import { threeDeeGuideSettings } from "./settingsNodes/guide";
import type { LayerSettingsPointExtension } from "./settingsNodes/topics";

// The demo's point cloud topic (demo.ts), kept here so the docs chunk doesn't pull in the demo.
export const DEMO_POINTS_TOPIC = WORLD.lidar;

const docs: PanelDocs = {
  intro: "Renders robots, point clouds, markers, maps, images, and transforms in one 3D scene.",
  schemas: THREE_DEE_SCHEMAS,
  defaultForSchemas: THREE_DEE_DEFAULT_SCHEMAS,
  buttons: Object.values(THREE_DEE_BUTTONS),
  settings: threeDeeGuideSettings,
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Follow the robot",
      intro: "Keep the camera on the robot while it drives.",
      steps: [
        "Open **Settings › Frame**.",
        "Set **Display frame** to the robot's frame, e.g. `base_link`.",
        "Set **Follow mode** to **Pose** to turn with the robot.",
      ],
    },
    {
      title: "Color a point cloud by a field",
      intro: "See intensity, height, or any other field at a glance.",
      steps: [
        "Open the point cloud in **Settings › Topics**.",
        "Set **Color mode** to **Color map**.",
        "Set **Color by** to a field, e.g. `intensity`.",
      ],
      demo: {
        topics: {
          [DEMO_POINTS_TOPIC]: {
            visible: true,
            pointSize: 3,
            colorMode: "colormap",
            colorMap: "turbo",
            colorField: "intensity",
          } satisfies Partial<LayerSettingsPointExtension>,
        },
      },
    },
    {
      title: "Build up a map from scans",
      intro: "Keep past scans in place to see the area the robot passed.",
      steps: [
        "Open the point cloud or laser scan in **Settings › Topics**.",
        "Set **Decay time** to how many seconds to keep, e.g. `30`.",
      ],
    },
    {
      title: "See what moves in a radar point cloud",
      intro: "Draw the speed of each point as an arrow.",
      steps: [
        "Open the point cloud in **Settings › Topics**.",
        "Switch **Speed arrows** on.",
        "Check **Speed field**, e.g. `velocity`.",
        "Set **Filter** to e.g. `{velocity.abs()>1}` to hide what stands still.",
      ],
    },
    {
      title: "Load a robot model from a URDF file",
      intro: "Robot description topics show on their own. Add a file for anything else.",
      steps: [
        "Click **Add URDF** in **Settings › Custom layers**.",
        "Set **Source** to **URL**.",
        "Enter the file's address in **URL**.",
      ],
    },
    {
      title: "Find out why an object is in the wrong place",
      intro: "See every transform and recorded sample behind its position.",
      steps: [
        "Click **Inspect objects**.",
        "Select the object in the scene.",
        "Open **Placement**.",
        "Open a transform to see its samples and their times.",
        "Step playback to see what changed.",
      ],
    },
    {
      title: "Correct a sensor's position by eye",
      intro: "Move or turn a frame until its data fits. The recording stays as it is.",
      steps: [
        "Click **Adjust frames**.",
        "Pick the sensor's axes or label.",
        "Drag an arrow to move it, or a ring to rotate it.",
        "Click **Exact values and copy** to type values or copy the corrected transform.",
      ],
    },
    {
      title: "Measure a distance",
      intro: "Check how far apart two things are in the scene.",
      steps: [
        "Click **Measure**.",
        "Pick the **Distance** tool.",
        "Place two points in the scene.",
      ],
    },
  ],
  sections: [
    {
      title: "Measuring",
      items: [["Results in", "Report values in the display frame or any other frame."]],
    },
  ],
};

export default docs;
