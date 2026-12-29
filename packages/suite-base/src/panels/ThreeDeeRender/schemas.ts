// SPDX-License-Identifier: MPL-2.0

// Which topics the 3D panel shows, without the panel's code: for its guide, for the panel a topic
// opens in and for the automatic overview.

import { CLOUDINI_SCHEMA } from "@digitalis/suite-base/util/cloudini";
import { COMPRESSED_POINT_CLOUD_SCHEMAS } from "@digitalis/suite-base/util/draco";

import * as foxglove from "./foxglove";
import * as ros from "./ros";

const union = (...sets: Iterable<string>[]): ReadonlySet<string> =>
  new Set(sets.flatMap((set) => [...set]));

export const CLOUD_SCHEMAS = union(
  ros.POINTCLOUD_DATATYPES,
  foxglove.POINTCLOUD_DATATYPES,
  // Decoded into the ones above
  COMPRESSED_POINT_CLOUD_SCHEMAS,
  [CLOUDINI_SCHEMA],
);

export const GRID_SCHEMAS = union(ros.OCCUPANCY_GRID_DATATYPES, foxglove.GRID_DATATYPES);

/** What makes up a scene: clouds, maps, markers, paths and poses. */
export const SCENE_SCHEMAS = union(
  CLOUD_SCHEMAS,
  GRID_SCHEMAS,
  ros.GRID_MAP_DATATYPES,
  ros.LASERSCAN_DATATYPES,
  ros.VELODYNE_SCAN_DATATYPES,
  ros.VOXEL_GRID_DATATYPES,
  ros.MARKER_DATATYPES,
  ros.MARKER_ARRAY_DATATYPES,
  ros.NAV_PATH_DATATYPES,
  ros.POSE_STAMPED_DATATYPES,
  ros.POSE_WITH_COVARIANCE_STAMPED_DATATYPES,
  ros.POSE_ARRAY_DATATYPES,
  ros.POLYGON_STAMPED_DATATYPES,
  foxglove.LASERSCAN_DATATYPES,
  foxglove.VOXEL_GRID_DATATYPES,
  foxglove.SCENE_UPDATE_DATATYPES,
  foxglove.POSE_IN_FRAME_DATATYPES,
  foxglove.POSES_IN_FRAME_DATATYPES,
);

export const ODOMETRY_SCHEMAS = union(ros.ODOMETRY_DATATYPES, foxglove.ODOMETRY_DATATYPES);

export const TRANSFORM_SCHEMAS = union(
  ros.TF_DATATYPES,
  ros.TRANSFORM_STAMPED_DATATYPES,
  foxglove.FRAME_TRANSFORM_DATATYPES,
  foxglove.FRAME_TRANSFORMS_DATATYPES,
);

/** Topics that the 3D panel shows better than any other panel but Image. */
export const THREE_DEE_DEFAULT_SCHEMAS = union(
  TRANSFORM_SCHEMAS,
  SCENE_SCHEMAS,
  ODOMETRY_SCHEMAS,
  ros.POINT_STAMPED_DATATYPES,
  foxglove.POINT3_IN_FRAME_DATATYPES,
  ros.CAMERA_INFO_DATATYPES,
  foxglove.CAMERA_CALIBRATION_DATATYPES,
  ros.IMAGE_DATATYPES,
  ros.COMPRESSED_IMAGE_DATATYPES,
  foxglove.RAW_IMAGE_DATATYPES,
  foxglove.COMPRESSED_IMAGE_DATATYPES,
  foxglove.COMPRESSED_VIDEO_DATATYPES,
);

export const THREE_DEE_SCHEMAS = union(
  THREE_DEE_DEFAULT_SCHEMAS,
  // These show nothing without a robot model, which any text topic could be
  ros.JOINTSTATE_DATATYPES,
  foxglove.JOINT_STATES_DATATYPES,
  ros.URDF_TOPIC_SCHEMAS,
  // Shown as a base map
  ros.LOCATION_SCHEMAS,
);
