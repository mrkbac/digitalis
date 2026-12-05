// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";
import { DELTA_OVERLAY_BUTTONS } from "@digitalis/suite-base/panels/shared/deltaOverlayButtons";

import { PLOT_BUTTONS } from "./buttons";
import { DEFAULT_PLOT_CONFIG } from "./constants";
import { buildSettingsTree } from "./utils/buildSettingsTree";

const docs: PanelDocs = {
  intro:
    "Plots numeric values from any message path over time, against an index, or against another path.",
  buttons: [...Object.values(PLOT_BUTTONS), ...Object.values(DELTA_OVERLAY_BUTTONS)],
  settings: () => buildSettingsTree(DEFAULT_PLOT_CONFIG, sharedI18nObject.getFixedT(null, "plot")),
  tasks: [
    {
      title: "Plot a value over time",
      steps: [
        "Click **Add series** in the legend.",
        "Type a path, e.g. `/odom.pose.pose.position.x`.",
        "Or drop a number from **Raw Messages** onto the plot.",
      ],
    },
    {
      title: "Plot one value against another",
      steps: [
        "Open **Settings › X Axis**.",
        "Set **Value** to **Path (accumulated)**.",
        "Enter the X path in **Message path**.",
      ],
    },
    {
      title: "Mark a limit",
      steps: [
        "In **Settings › Series**, click **Add reference line**.",
        "Set **Value** to the limit.",
        "Set **Shade** to color the area past it.",
      ],
    },
    {
      title: "Smooth a noisy signal",
      steps: ["Open the series in **Settings › Series**.", "Set **Moving average** to 10."],
    },
    {
      title: "See a signal's frequencies",
      steps: ["Open **Settings › General**.", "Set **Display** to **Frequency spectrum (FFT)**."],
    },
  ],
  sections: [
    {
      title: "Data",
      items: [["Message path", "Any numeric field. Add `.@mul(3.6)` to scale it."]],
    },
  ],
};
export default docs;
