// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";
import { TRANSFORM_SCHEMAS } from "@digitalis/suite-base/panels/ThreeDeeRender/schemas";

import { TRANSFORM_TREE_BUTTONS } from "./buttons";
import { buildSettingsTree, DEFAULT_ROTATION_CONVENTION, resolveTopics } from "./settings";
import type { TransformTreeConfig } from "./types";

// The topic of the demo data (demo.ts), kept here so the docs chunk doesn't pull in the demo.
export const DEMO_TOPIC = WORLD.tf;

const docs: PanelDocs = {
  intro:
    "Inspect the coordinate frame tree with live transforms, publish rates and broken or stale frames.",
  schemas: TRANSFORM_SCHEMAS,
  // A double-click still opens these topics in 3D
  peekForSchemas: TRANSFORM_SCHEMAS,
  buttons: Object.values(TRANSFORM_TREE_BUTTONS),
  settings: (config) => {
    const merged = { ...config } as TransformTreeConfig;
    return buildSettingsTree(
      // One example topic, so the per-topic fields are listed too.
      resolveTopics(merged, [DEMO_TOPIC]),
      new Set(),
      merged.rotationConvention ?? DEFAULT_ROTATION_CONVENTION,
      sharedI18nObject.getFixedT(null, "transformTree"),
    );
  },
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Find broken frames",
      intro: "Rows with a warning icon went stale or have more than one parent.",
      steps: [
        "Check the warnings count above the table.",
        "Find the rows with a warning icon.",
        "Read the cause in the icon's tooltip.",
      ],
      demo: {} satisfies Partial<TransformTreeConfig>,
    },
    {
      title: "Fix a sensor's mounting offset",
      intro: "Correct a wrong transform without re-recording; 3D panels update live.",
      steps: [
        "Select the frame's row to open the offset editor.",
        "Type the correction under **Offset**, or the values you want under **Result**.",
        "Open **Copy as…** and pick **URDF joint** to keep the fix.",
      ],
    },
    {
      title: "Measure between two frames",
      intro: "Get the distance and rotation from one frame to another.",
      steps: [
        "Click **Measure from here** on the first frame's row.",
        "Click **Measure to here** on the second frame's row.",
        "Read **Distance** in the card below the table.",
      ],
    },
    {
      title: "Add a frame the recording lacks",
      intro: "Give a sensor missing from the transforms a parent, so 3D panels can draw it.",
      steps: [
        "Click **Attach frame…** above the table.",
        "Enter the **Frame** and its **Parent**.",
        "Click **Attach**, then adjust it like any other frame.",
      ],
    },
  ],
  sections: [
    {
      title: "Offset editor",
      items: [
        ["Reset", "Removes the offset from the frame."],
        ["Show original", "Temporarily render the recorded transforms, ignoring all offsets."],
      ],
    },
    {
      title: "Warnings",
      items: [
        ["Multiple parents", "A frame was published with more than one parent."],
        ["Stale", "No update for several expected periods."],
        ["Disconnected trees", "The frames form more than one tree; the badge lists their roots."],
      ],
    },
  ],
};

export default docs;
