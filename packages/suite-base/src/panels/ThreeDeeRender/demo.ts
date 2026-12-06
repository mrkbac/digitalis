// SPDX-License-Identifier: MPL-2.0

import { fromSec } from "@foxglove/rostime";
import type { FrameTransform, PointCloud } from "@foxglove/schemas";

import type { PanelDemo } from "@digitalis/suite-base/components/PanelDocs/PanelDocs";
import type { MessageEvent } from "@digitalis/suite-base/players/types";

import type { RendererConfig } from "./IRenderer";
import { DEMO_POINTS_TOPIC } from "./docs";
import type { LayerSettingsPointExtension } from "./settingsNodes/topics";

const STAMP = fromSec(0);
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };
/** Bytes per point: x, y, z, intensity as float32. */
const STRIDE = 16;

/** A room's walls (10 × 7 m) and two boxes in it, as a lidar on the robot would see them. */
function scan(): Uint8Array {
  const points: [number, number, number, number][] = [];
  const wall = (x0: number, y0: number, x1: number, y1: number) => {
    const length = Math.hypot(x1 - x0, y1 - y0);
    for (let s = 0; s <= length; s += 0.1) {
      for (let z = 0; z <= 1.5; z += 0.15) {
        const t = s / length;
        points.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, z, 20 + 10 * Math.sin(s)]);
      }
    }
  };
  wall(-4, -3, 6, -3);
  wall(6, -3, 6, 4);
  wall(6, 4, -4, 4);
  wall(-4, 4, -4, -3);
  // Boxes with a reflective front: high intensity.
  const box = (cx: number, cy: number, size: number) => {
    for (let s = -size; s <= size; s += 0.1) {
      for (let z = 0; z <= size * 2; z += 0.1) {
        points.push([cx - size, cy + s, z, 90]);
        points.push([cx + s, cy - size, z, 60]);
      }
    }
  };
  box(3, 1.5, 0.5);
  box(1, -1.8, 0.4);

  const data = new Uint8Array(points.length * STRIDE);
  const view = new DataView(data.buffer);
  points.forEach(([x, y, z, intensity], index) => {
    const offset = index * STRIDE;
    view.setFloat32(offset, x, true);
    view.setFloat32(offset + 4, y, true);
    view.setFloat32(offset + 8, z, true);
    view.setFloat32(offset + 12, intensity, true);
  });
  return data;
}

const transform = (parent: string, child: string, x: number, z: number) =>
  ({
    topic: "/tf",
    schemaName: "foxglove.FrameTransform",
    receiveTime: STAMP,
    sizeInBytes: 0,
    message: {
      timestamp: STAMP,
      parent_frame_id: parent,
      child_frame_id: child,
      translation: { x, y: 0, z },
      rotation: IDENTITY,
    },
  }) satisfies MessageEvent<FrameTransform>;

const points: MessageEvent<PointCloud> = {
  topic: DEMO_POINTS_TOPIC,
  schemaName: "foxglove.PointCloud",
  receiveTime: STAMP,
  sizeInBytes: 0,
  message: {
    timestamp: STAMP,
    frame_id: "map",
    pose: { position: { x: 0, y: 0, z: 0 }, orientation: IDENTITY },
    point_stride: STRIDE,
    fields: [
      { name: "x", offset: 0, type: 7 },
      { name: "y", offset: 4, type: 7 },
      { name: "z", offset: 8, type: 7 },
      { name: "intensity", offset: 12, type: 7 },
    ],
    data: scan(),
  },
};

const pointSettings: Partial<LayerSettingsPointExtension> = {
  visible: true,
  pointSize: 3,
  colorMode: "flat",
  flatColor: "#9ab8ff",
  // Set, so the panel doesn't auto-pick a color map over the flat color.
  colorField: "intensity",
};

const config: Partial<RendererConfig> = {
  followTf: "base_link",
  cameraState: {
    distance: 16,
    perspective: true,
    phi: 50,
    target: [0, 0, 0],
    targetOffset: [0, 0, 0],
    targetOrientation: [0, 0, 0, 1],
    thetaOffset: 30,
    fovy: 45,
    near: 0.5,
    far: 5000,
  },
  scene: { enableStats: false },
  topics: {
    [DEMO_POINTS_TOPIC]: pointSettings,
  },
};

const demo: PanelDemo = {
  caption: "Sample data: one lidar scan of a room with two boxes, around a robot at base_link.",
  fixture: {
    topics: [
      { name: DEMO_POINTS_TOPIC, schemaName: "foxglove.PointCloud" },
      { name: "/tf", schemaName: "foxglove.FrameTransform" },
    ],
    frame: {
      [DEMO_POINTS_TOPIC]: [points],
      "/tf": [transform("map", "base_link", 0, 0), transform("base_link", "lidar", 0, 0.5)],
    },
    capabilities: [],
    activeData: { startTime: STAMP, endTime: STAMP, currentTime: STAMP, isPlaying: false },
  },
  config,
};
export default demo;
