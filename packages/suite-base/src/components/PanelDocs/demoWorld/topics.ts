// SPDX-License-Identifier: MPL-2.0

/**
 * Topic names of the demo clip (./index.ts). Kept apart so a panel's docs.ts can name them without
 * pulling the demo player into the docs chunk.
 */
export const WORLD = {
  odom: "/odom",
  tf: "/tf",
  cmdVel: "/cmd_vel",
  imu: "/imu",
  lidar: "/lidar/points",
  cameras: ["/camera/front", "/camera/front_right", "/camera/thermal", "/camera/multispectral"],
  frontCamera: "/camera/front",
  /** Mounted upside down. */
  thermalCamera: "/camera/thermal",
  /** Stops 10 s in. */
  multispectralCamera: "/camera/multispectral",
  annotations: "/camera/front/annotations",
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
