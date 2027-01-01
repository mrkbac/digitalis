// SPDX-License-Identifier: MPL-2.0

import type { PanelDocs } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import { WORLD } from "@digitalis/suite-base/components/PanelDocs/demoWorld/topics";
import { sharedI18nObject } from "@digitalis/suite-base/i18n";
import { DELTA_OVERLAY_BUTTONS } from "@digitalis/suite-base/panels/shared/deltaOverlayButtons";

import { PLOT_BUTTONS } from "./buttons";
import { DEFAULT_PLOT_CONFIG } from "./constants";
import { buildSettingsTree } from "./utils/buildSettingsTree";
import type { PlotConfig, PlotPath } from "./utils/config";

const series = (value: string, extra: Partial<PlotPath> = {}): PlotPath => ({
  value,
  enabled: true,
  timestampMethod: "receiveTime",
  ...extra,
});

// Paths into the demo data (demo.ts), kept here so the docs chunk doesn't pull in the demo.
export const DEMO_TOPIC = WORLD.odom;
export const DEMO_SPEED = `${DEMO_TOPIC}.twist.twist.linear.x`;
const DEMO_X = `${DEMO_TOPIC}.pose.pose.position.x`;
const DEMO_Y = `${DEMO_TOPIC}.pose.pose.position.y`;

const docs: PanelDocs = {
  intro:
    "Plots numeric values from any message path over time, against an index, or against another path.",
  buttons: [...Object.values(PLOT_BUTTONS), ...Object.values(DELTA_OVERLAY_BUTTONS)],
  settings: (config) =>
    buildSettingsTree(
      { ...DEFAULT_PLOT_CONFIG, ...config },
      sharedI18nObject.getFixedT(null, "plot"),
    ),
  demo: async () => await import("./demo"),
  tasks: [
    {
      title: "Plot a value over time",
      intro: "Each series is one line, with time on the X axis.",
      steps: [
        "Click **Add series** in the legend.",
        "Type a path, e.g. `/odom.pose.pose.position.x`.",
        "Or drop a number from **Raw Messages** onto the plot.",
      ],
    },
    {
      title: "Plot one value against another",
      intro:
        "Draw a robot's path, or any value as a function of another. A dot marks the playhead.",
      steps: [
        "Open **Settings › X Axis**.",
        "Set **Value** to **Path (accumulated)**.",
        "Enter the X path in **Message path**.",
      ],
      demo: {
        xAxisVal: "custom",
        xAxisPath: { value: DEMO_X, enabled: true },
        paths: [series(DEMO_Y)],
      } satisfies Partial<PlotConfig>,
    },
    {
      title: "Mark a limit",
      intro: "See at a glance where a signal crosses a threshold.",
      steps: [
        "In **Settings › Series**, click **Add reference line**.",
        "Set **Value** to the limit.",
        "Set **Shade** to color the area past it.",
      ],
      demo: {
        paths: [series(DEMO_SPEED), series("1.2", { referenceLineShade: "above" })],
      } satisfies Partial<PlotConfig>,
    },
    {
      title: "Shade while a condition holds",
      intro: "See what a signal does while something else is true.",
      steps: [
        "Add a series with a condition as its path, e.g. `/odom.twist.twist.linear.x > 1.2`.",
        "Set **Draw as** to **Shading while true**. For a mode number, use **Shading by value**.",
      ],
      demo: {
        paths: [series(DEMO_SPEED), series(`${DEMO_SPEED} > 1.2`, { drawAs: "shade" })],
      } satisfies Partial<PlotConfig>,
    },
    {
      title: "Smooth a noisy signal",
      intro: "Average out sensor noise so the trend shows. The smoothed line lags a little.",
      steps: [
        "Open the series in **Settings › Series**.",
        "Set **Rolling window (samples)** to 5.",
        "Set **Rolling function** to show the RMS or standard deviation, or to replace outliers.",
      ],
      demo: {
        paths: [series(DEMO_SPEED, { smoothing: 5, label: "Smoothed" }), series(DEMO_SPEED)],
      } satisfies Partial<PlotConfig>,
    },
    {
      title: "Fit small and large values in one plot",
      intro:
        "Scale and shift one line. The legend, tooltips and exports keep its values, and the legend shows the scale.",
      steps: [
        "Click **Scale and shift** next to the series in the legend.",
        "Click **Fit**, or drag the plot to shift the line and scroll or pinch to scale it.",
        "For exact numbers, set **Scale** and **Offset** in **Settings › Series**.",
      ],
      demo: {
        paths: [series(DEMO_X), series(DEMO_SPEED, { yScale: 5 })],
      } satisfies Partial<PlotConfig>,
    },
    {
      title: "See where a sensor dropped out",
      intro: "The line has a gap where messages stopped.",
      steps: [
        "Add a series of a topic that sends at a steady rate.",
        "To draw across gaps, turn off **Break at dropouts** in **Settings › Series**.",
      ],
    },
    {
      title: "See how late messages arrive",
      intro: "Spot a lagging sensor or network.",
      steps: [
        "Click **Add series** in the legend.",
        "Type a topic and `.delay()`, e.g. `/imu.delay()`. It is in seconds.",
        "Below 0, the clocks of sender and receiver differ.",
      ],
    },
    {
      title: "See a signal's frequencies",
      intro: "Find vibrations: each peak is a frequency in the signal.",
      steps: ["Open **Settings › General**.", "Set **Display** to **Frequency spectrum (FFT)**."],
      demo: { plotMode: "fft" } satisfies Partial<PlotConfig>,
    },
  ],
  sections: [
    {
      title: "Data",
      items: [
        ["Message path", "A topic and the field to plot: `/odom.twist.twist.linear.x`."],
        ["Math", "Add a modifier to change values, e.g. `.mul(3.6)` turns m/s into km/h."],
        [
          "Unwrap angles",
          "`.unwrap()` removes the jumps where an angle in radians wraps around, e.g. `.unwrap().derivative()` for a turn rate.",
        ],
        [
          "Other topics",
          "Use another topic's field as an argument, e.g. `/a.data.sub(/b.data)`. Each message uses the value received last at or before it. Points with no number from it yet, or a non-numeric one, are left out. End the path in `.max_age(0.5)` to also leave out points whose value from it is more than 0.5 s old.",
        ],
      ],
    },
  ],
};
export default docs;
