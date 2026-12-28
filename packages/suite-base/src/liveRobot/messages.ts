// SPDX-License-Identifier: MPL-2.0

import { FOCAL_LENGTH, IMAGE_SIZE } from "./camera";
import { POINT_STEP } from "./lidar";
import type { Person, Robot } from "./simulation";
import { clearance, DOCK, DROP_SPOT, WORLD_SIZE, type Box, type Color, type Point2 } from "./world";

export type Stamp = { sec: number; nanosec: number };

/** Where the sensors sit on the robot. */
export const LIDAR_MOUNT = { x: 0.27, y: 0, z: 1 };
export const CAMERA_MOUNT = { x: 0.36, y: 0, z: 0.62 };

const MAP_FRAME = "map";
const ROBOT_FRAME = "base_link";
const LIDAR_FRAME = "lidar";
const CAMERA_FRAME = "camera";
const UPRIGHT = { x: 0, y: 0, z: 0, w: 1 };

const yawToQuaternion = (yaw: number) => ({
  x: 0,
  y: 0,
  z: Math.sin(yaw / 2),
  w: Math.cos(yaw / 2),
});
const rgba = ([r, g, b]: Color, a = 1) => ({ r, g, b, a });
const header = (stamp: Stamp, frame: string) => ({ stamp, frame_id: frame });

export function transforms(stamp: Stamp, robot: Robot): object {
  const { x, y, yaw } = robot;
  return {
    transforms: [
      {
        header: header(stamp, "odom"),
        child_frame_id: ROBOT_FRAME,
        transform: { translation: { x, y, z: 0 }, rotation: yawToQuaternion(yaw) },
      },
    ],
  };
}

export function staticTransforms(stamp: Stamp): object {
  const mount = (parent: string, child: string, translation: object, rotation: object) => ({
    header: header(stamp, parent),
    child_frame_id: child,
    transform: { translation, rotation },
  });
  return {
    transforms: [
      mount(MAP_FRAME, "odom", { x: 0, y: 0, z: 0 }, UPRIGHT),
      mount(ROBOT_FRAME, LIDAR_FRAME, LIDAR_MOUNT, UPRIGHT),
      // Optical: z forward, x to the right
      mount(ROBOT_FRAME, CAMERA_FRAME, CAMERA_MOUNT, { x: -0.5, y: 0.5, z: -0.5, w: 0.5 }),
    ],
  };
}

export function odometry(stamp: Stamp, { x, y, yaw, speed, turn }: Robot): object {
  return {
    header: header(stamp, "odom"),
    child_frame_id: ROBOT_FRAME,
    pose: { pose: { position: { x, y, z: 0 }, orientation: yawToQuaternion(yaw) } },
    twist: { twist: { linear: { x: speed, y: 0, z: 0 }, angular: { x: 0, y: 0, z: turn } } },
  };
}

export function pointCloud(
  stamp: Stamp,
  { data, count }: { data: Uint8Array; count: number },
): object {
  return {
    header: header(stamp, LIDAR_FRAME),
    height: 1,
    width: count,
    fields: ["x", "y", "z", "intensity"].map((name, i) => ({
      name,
      offset: i * 4,
      datatype: 7, // FLOAT32
      count: 1,
    })),
    is_bigendian: false,
    point_step: POINT_STEP,
    row_step: data.byteLength,
    data,
    is_dense: true,
  };
}

export const cameraImage = (stamp: Stamp, data: Uint8Array): object => ({
  header: header(stamp, CAMERA_FRAME),
  format: "jpeg",
  data,
});

export function cameraInfo(stamp: Stamp): object {
  const { width, height } = IMAGE_SIZE;
  const [f, cx, cy] = [FOCAL_LENGTH, width / 2, height / 2];
  return {
    header: header(stamp, CAMERA_FRAME),
    width,
    height,
    distortion_model: "plumb_bob",
    d: [0, 0, 0, 0, 0],
    k: [f, 0, cx, 0, f, cy, 0, 0, 1],
    r: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    p: [f, 0, cx, 0, 0, f, cy, 0, 0, 0, 1, 0],
  };
}

/** Racks and walls as the robot's planner knows them. */
export function occupancyGrid(stamp: Stamp): object {
  const resolution = 0.1;
  const width = Math.round(WORLD_SIZE.x / resolution);
  const height = Math.round(WORLD_SIZE.y / resolution);
  const data = new Int8Array(width * height);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const x = (column + 0.5) * resolution - WORLD_SIZE.x / 2;
      const y = (row + 0.5) * resolution - WORLD_SIZE.y / 2;
      const room = clearance({ x, y });
      data[row * width + column] = room <= 0.05 ? 100 : room < 0.4 ? 35 : 0;
    }
  }
  return {
    header: header(stamp, MAP_FRAME),
    info: {
      map_load_time: stamp,
      resolution,
      width,
      height,
      origin: {
        position: { x: -WORLD_SIZE.x / 2, y: -WORLD_SIZE.y / 2, z: 0 },
        orientation: UPRIGHT,
      },
    },
    data,
  };
}

export const plan = (stamp: Stamp, path: readonly Point2[]): object => ({
  header: header(stamp, MAP_FRAME),
  poses: path.map(({ x, y }) => ({
    header: header(stamp, MAP_FRAME),
    pose: { position: { x, y, z: 0.05 }, orientation: UPRIGHT },
  })),
});

const MARKER = { cube: 1, sphere: 2, cylinder: 3, cubeList: 6, text: 9 };

function marker(stamp: Stamp, frame: string, ns: string, id: number, type: number) {
  return {
    header: header(stamp, frame),
    ns,
    id,
    type,
    action: 0,
    pose: { position: { x: 0, y: 0, z: 0 }, orientation: UPRIGHT },
    scale: { x: 1, y: 1, z: 1 },
    color: rgba([1, 1, 1]),
  };
}

const text = (stamp: Stamp, ns: string, id: number, at: Point2, z: number, label: string) => ({
  ...marker(stamp, MAP_FRAME, ns, id, MARKER.text),
  pose: { position: { ...at, z }, orientation: UPRIGHT },
  scale: { x: 0.26, y: 0.26, z: 0.26 },
  text: label,
});

const floorSpot = (stamp: Stamp, id: number, at: Point2, color: Color) => ({
  ...marker(stamp, MAP_FRAME, "spots", id, MARKER.cube),
  pose: { position: { ...at, z: 0.01 }, orientation: UPRIGHT },
  scale: { x: 1.4, y: 1.4, z: 0.02 },
  color: rgba(color, 0.75),
});

/** The warehouse, with one marker for all boxes of a kind and size. */
export function warehouse(stamp: Stamp, boxes: readonly Box[]): object {
  const groups = Map.groupBy(
    boxes.filter(({ kind }) => kind !== "wall"),
    ({ kind, size }) => `${kind} ${size.join(" ")}`,
  );
  return {
    markers: [
      ...Array.from(groups.values(), (group, id) => {
        const [x, y, z] = group[0]!.size;
        return {
          ...marker(stamp, MAP_FRAME, "racks", id, MARKER.cubeList),
          scale: { x, y, z },
          points: group.map((box) => ({ x: box.x, y: box.y, z: box.z })),
          colors: group.map(({ color }) => rgba(color)),
        };
      }),
      floorSpot(stamp, 1, DOCK, [0.2, 0.75, 0.45]),
      floorSpot(stamp, 2, DROP_SPOT, [0.98, 0.55, 0.12]),
      text(stamp, "labels", 1, DOCK, 1.6, "Charging"),
      text(stamp, "labels", 2, DROP_SPOT, 1.6, "Drop-off"),
    ],
  };
}

export function peopleMarkers(stamp: Stamp, people: readonly Person[]): object {
  return {
    markers: people.flatMap((person) => {
      const { id, x, y, speed, color } = person;
      return [
        {
          ...marker(stamp, MAP_FRAME, "body", id, MARKER.cylinder),
          pose: { position: { x, y, z: 0.75 }, orientation: UPRIGHT },
          scale: { x: 0.46, y: 0.46, z: 1.5 },
          color: rgba(color, 0.9),
        },
        {
          ...marker(stamp, MAP_FRAME, "head", id, MARKER.sphere),
          pose: { position: { x, y, z: 1.64 }, orientation: UPRIGHT },
          scale: { x: 0.28, y: 0.28, z: 0.28 },
          color: rgba([0.96, 0.96, 0.96]),
        },
        text(stamp, "speed", id, person, 2.1, speed > 0 ? `${speed.toFixed(1)} m/s` : "waiting"),
      ];
    }),
  };
}

/** The box on the robot; without one, the marker is deleted. */
export function load(stamp: Stamp, { isLoaded }: Robot): object {
  return {
    markers: [
      {
        ...marker(stamp, ROBOT_FRAME, "load", 1, MARKER.cube),
        action: isLoaded ? 0 : 2,
        pose: { position: { x: -0.12, y: 0, z: 0.62 }, orientation: UPRIGHT },
        scale: { x: 0.42, y: 0.44, z: 0.34 },
        color: rgba([0.79, 0.61, 0.41]),
      },
    ],
  };
}

export const batteryState = (stamp: Stamp, { battery, state, speed }: Robot): object => ({
  header: header(stamp, ROBOT_FRAME),
  voltage: 22.4 + battery * 0.05,
  current: state === "CHARGING" ? 12 : -1.5 - Math.abs(speed) * 6,
  percentage: battery / 100,
  power_supply_status: state === "CHARGING" ? 1 : 2,
  present: true,
});

export const log = (stamp: Stamp, level: "info" | "warn", msg: string): object => ({
  stamp,
  level: level === "info" ? 20 : 30,
  name: "robot",
  msg,
});

export const ROBOT_DESCRIPTION = `<?xml version="1.0"?>
<robot name="demo_robot">
  <material name="shell"><color rgba="0.95 0.96 0.97 1"/></material>
  <material name="dark"><color rgba="0.16 0.18 0.22 1"/></material>
  <material name="accent"><color rgba="0.98 0.45 0.09 1"/></material>
  <material name="lens"><color rgba="0.1 0.55 0.85 1"/></material>
  <link name="base_link">
    <visual><origin xyz="0 0 0.25"/><geometry><box size="0.74 0.5 0.24"/></geometry><material name="shell"/></visual>
    <visual><origin xyz="0 0 0.15"/><geometry><box size="0.78 0.54 0.06"/></geometry><material name="accent"/></visual>
    <visual><origin xyz="-0.12 0 0.41"/><geometry><box size="0.5 0.48 0.08"/></geometry><material name="dark"/></visual>
    <visual><origin xyz="0.27 0 0.52"/><geometry><box size="0.1 0.26 0.32"/></geometry><material name="shell"/></visual>
    <visual><origin xyz="0.27 0 0.8"/><geometry><cylinder radius="0.03" length="0.3"/></geometry><material name="dark"/></visual>
    <visual><origin xyz="0.12 0.27 0.12" rpy="1.5708 0 0"/><geometry><cylinder radius="0.12" length="0.07"/></geometry><material name="dark"/></visual>
    <visual><origin xyz="0.12 -0.27 0.12" rpy="1.5708 0 0"/><geometry><cylinder radius="0.12" length="0.07"/></geometry><material name="dark"/></visual>
    <visual><origin xyz="-0.27 0.2 0.05"/><geometry><sphere radius="0.05"/></geometry><material name="dark"/></visual>
    <visual><origin xyz="-0.27 -0.2 0.05"/><geometry><sphere radius="0.05"/></geometry><material name="dark"/></visual>
    <visual><origin xyz="0.33 0 0.62"/><geometry><box size="0.04 0.2 0.08"/></geometry><material name="lens"/></visual>
    <visual><origin xyz="0.27 0 1.0"/><geometry><cylinder radius="0.08" length="0.1"/></geometry><material name="dark"/></visual>
    <visual><origin xyz="0.27 0 1.0"/><geometry><cylinder radius="0.083" length="0.03"/></geometry><material name="lens"/></visual>
  </link>
</robot>`;
