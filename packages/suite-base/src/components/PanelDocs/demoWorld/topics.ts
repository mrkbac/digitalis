// SPDX-License-Identifier: MPL-2.0

/**
 * Topic names of the shared demo world (./index.ts). Kept apart so a panel's docs.ts can name
 * them without pulling the generator into the docs chunk.
 */
export const WORLD = {
  odom: "/odom",
  tf: "/tf",
  cmdVel: "/cmd_vel",
  lidar: "/lidar/points",
  cameras: ["/cam/front", "/cam/left", "/cam/right", "/cam/rear"],
  frontCamera: "/cam/front",
  rearCamera: "/cam/rear",
  detections: "/cam/front/detections",
  battery: "/battery",
  power: "/power",
  tilt: "/imu/tilt",
  state: "/robot/state",
  gps: "/gps/fix",
  diagnostics: "/diagnostics",
  rosout: "/rosout",
  microphone: "/microphone",
  say: "/robot/say",
  lightsService: "/lights/set_enabled",
} as const;
