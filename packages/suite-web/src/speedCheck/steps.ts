// SPDX-License-Identifier: MPL-2.0

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import SampleBoreasLayout from "@digitalis/suite-base/dataSources/SampleBoreasLayout.json";

/** What the step does by itself while it is measured. */
export type Gesture = "orbit" | "plot-drag" | "map-drag" | "scrub";

export type Step = {
  id: string;
  label: string;
  layout: LayoutData;
  isPlaying: boolean;
  gesture?: Gesture;
  measureMs: number;
};

const sample = SampleBoreasLayout as unknown as LayoutData;
const tabs = (
  sample.configById["Tab!main"] as { tabs: { title: string; layout: LayoutData["layout"] }[] }
).tabs;

function createLayout(layout: LayoutData["layout"], configs = sample.configById): LayoutData {
  return {
    ...sample,
    configById: Object.fromEntries(Object.entries(configs).filter(([id]) => id !== "Tab!main")),
    // Scripts ask for permission first
    userNodes: {},
    layout,
  };
}

const panel = (id: string) => createLayout({ panels: [id] });

function tab(title: string): LayoutData {
  const found = tabs.find((entry) => entry.title === title);
  if (!found) {
    throw new Error(`The sample layout has no tab "${title}"`);
  }
  return createLayout(found.layout);
}

const threeDeeWithoutMap = createLayout(
  { panels: ["3D!drive"] },
  {
    ...sample.configById,
    "3D!drive": { ...sample.configById["3D!drive"], layers: {} },
  },
);

export const STEPS: readonly Step[] = (
  [
    { id: "still", label: "Nothing moving", layout: panel("Notes!about"), isPlaying: false },
    { id: "drive", label: "Many panels, playing", layout: tab("Drive"), isPlaying: true },
    { id: "3d", label: "3D, playing", layout: panel("3D!drive"), isPlaying: true },
    {
      id: "3d-orbit-paused",
      label: "3D, turning the view",
      layout: panel("3D!drive"),
      isPlaying: false,
      gesture: "orbit",
    },
    {
      id: "3d-orbit",
      label: "3D, playing and turning the view",
      layout: panel("3D!drive"),
      isPlaying: true,
      gesture: "orbit",
    },
    {
      id: "3d-orbit-nomap",
      label: "3D without the map, playing and turning",
      layout: threeDeeWithoutMap,
      isPlaying: true,
      gesture: "orbit",
    },
    { id: "camera", label: "Camera video", layout: panel("Image!camera"), isPlaying: true },
    { id: "plots", label: "Plots, playing", layout: tab("Dynamics"), isPlaying: true },
    {
      id: "plot-drag",
      label: "Dragging a plot",
      layout: panel("Plot!speed"),
      isPlaying: false,
      gesture: "plot-drag",
    },
    { id: "map", label: "Map, playing", layout: panel("map!drive"), isPlaying: true },
    {
      id: "map-drag",
      label: "Dragging the map",
      layout: panel("map!drive"),
      isPlaying: false,
      gesture: "map-drag",
    },
    { id: "health", label: "Logs and tables, playing", layout: tab("Health"), isPlaying: true },
    {
      id: "scrub",
      label: "Moving through time",
      layout: tab("Drive"),
      isPlaying: false,
      gesture: "scrub",
    },
    { id: "drive-again", label: "Many panels again", layout: tab("Drive"), isPlaying: true },
  ] satisfies Omit<Step, "measureMs">[]
).map((step) => ({ ...step, measureMs: step.id === "still" ? 3000 : 8000 }));
