// SPDX-License-Identifier: MPL-2.0

// The settings trees shown in the 3D and Image panel guides, built by the same builders the
// panels use. Topic layers get one representative node per kind; where fields depend on another
// setting (color mode, display type, …) the variants are merged so every field appears once.

import { t } from "i18next";

import type { Topic } from "@digitalis/suite";
import type {
  DocumentedFields,
  DocumentedNode,
  DocumentedNodes,
} from "@digitalis/suite-base/panels/shared/documentedSettings";

import type { RendererConfig } from "../IRenderer";
import { DEFAULT_FOLLOW_MODE } from "../constants";
import { DEFAULT_CAMERA_STATE, DEFAULT_PUBLISH_SETTINGS } from "../defaults";
import { POINTCLOUD_DATATYPES } from "../ros";
import {
  customLayersRootNode,
  defaultIsStaticTransformTopic,
  frameFields,
  frameSettingsNode,
  publishSettingsNode,
  sceneSettingsNode,
  topicsRootNode,
  transformSettingsNode,
  viewSettingsNode,
} from "./global";
import {
  DEFAULT_IMAGE_CONFIG,
  imageAnnotationsRootNode,
  imageModeSettingsNode,
  imageOverlayNode,
  imageOverlaysRootNode,
} from "./imageMode";
import {
  customUrdfSettingsNode,
  gridSettingsNode,
  MAP_DEFAULTS,
  MAP_LAYER_SOURCE_KINDS,
  mapSettingsNode,
  urdfJointNode,
  urdfJointsNodes,
  urdfLinkNode,
  urdfLinksNodes,
  urdfSettingsNode,
} from "./layers";
import {
  cameraInfoSettingsNode,
  foxgloveGridSettingsNode,
  gridMapSettingsNode,
  imageProjectionSettingsNode,
  laserScanSettingsNode,
  markerSettingsNode,
  occupancyGridSettingsNode,
  pointCloudSettingsNode,
  polygonSettingsNode,
  poseArraySettingsNode,
  poseSettingsNode,
  sceneEntitySettingsNode,
} from "./topics";
import { bitVoxelGridSettingsNode, packedVoxelGridSettingsNode } from "./voxelGrids";

/** One node with the fields of all `variants`, labeled `label`. */
function merged(label: string, ...variants: DocumentedNode[]): DocumentedNode {
  const fields: DocumentedFields = {};
  for (const node of variants) {
    for (const [key, field] of Object.entries(node.fields ?? {})) {
      if (field != undefined) {
        fields[key] = field;
      }
    }
  }
  return { ...variants[0], label, fields };
}

const COLOR_MODES = ["flat", "gradient", "colormap"] as const;

const DEFAULT_CONFIG: RendererConfig = {
  cameraState: DEFAULT_CAMERA_STATE,
  followTf: undefined,
  fixedFrame: undefined,
  followMode: DEFAULT_FOLLOW_MODE,
  // Editable shows the adjustment fields, which are hidden by default.
  scene: { transforms: { editable: true } },
  transforms: {},
  topics: {},
  layers: {},
  publish: DEFAULT_PUBLISH_SETTINGS,
  imageMode: {},
};

function topicNodes(): DocumentedNodes {
  const topic = (schemaName: string): Topic => ({ name: "", schemaName });
  const pointCloud = topic([...POINTCLOUD_DATATYPES][0]!);
  const fields = ["x", "y", "z", "intensity"];
  const example = urdfJointNode(
    {
      name: "joint",
      jointType: "revolute",
      origin: { xyz: { x: 0, y: 0, z: 0 }, rpy: { x: 0, y: 0, z: 0 } },
      parent: "parent_link",
      child: "child_link",
      axis: { x: 0, y: 0, z: 1 },
      calibration: { rising: 0, falling: 0 },
      dynamics: { damping: 0, friction: 0 },
      limit: { lower: -1, upper: 1, effort: 0, velocity: 0 },
      mimic: { joint: "other_joint", multiplier: 1, offset: 0 },
      safetyController: { softLowerLimit: -1, softUpperLimit: 1, kPosition: 0, kVelocity: 0 },
    },
    undefined,
    0,
  );
  return {
    pointCloud: merged(
      "Point cloud",
      ...COLOR_MODES.map((colorMode) => pointCloudSettingsNode(pointCloud, fields, { colorMode })),
      pointCloudSettingsNode(pointCloud, fields, { pointShape: "cube" }),
      pointCloudSettingsNode(pointCloud, fields, { colorFromCamera: true }, { cameraTopics: [] }),
      pointCloudSettingsNode(
        pointCloud,
        [...fields, "velocity"],
        { speedArrows: true },
        { hasSpeedArrows: true },
      ),
    ),
    laserScan: { ...laserScanSettingsNode(topic(""), {}), label: "Laser scan" },
    marker: markerSettingsNode({ name: "Marker" }, {}),
    sceneEntity: sceneEntitySettingsNode({ name: "Scene entities" }, {}),
    pose: merged(
      "Pose",
      poseSettingsNode(topic(""), { type: "axis" }, { hasCovariance: true }),
      poseSettingsNode(topic(""), { type: "arrow" }, { hasCovariance: true }),
    ),
    poseArray: merged(
      "Pose array and path",
      ...(["axis", "arrow", "line"] as const).map((type) =>
        poseArraySettingsNode(topic(""), { type }),
      ),
    ),
    polygon: polygonSettingsNode({ name: "Polygon" }, {}),
    occupancyGrid: merged(
      "Occupancy grid",
      occupancyGridSettingsNode(topic(""), { colorMode: "custom" }),
      occupancyGridSettingsNode(topic(""), { colorMode: "map" }),
    ),
    grid: merged(
      "Grid",
      ...COLOR_MODES.map((colorMode) => foxgloveGridSettingsNode(topic(""), { colorMode }, fields)),
    ),
    voxelGrid: merged(
      "Voxel grid",
      ...(["by type", "gradient"] as const).map((colorMode) =>
        bitVoxelGridSettingsNode(topic(""), { colorMode }),
      ),
      ...COLOR_MODES.map((colorMode) =>
        packedVoxelGridSettingsNode(topic(""), { colorMode }, fields),
      ),
    ),
    gridMap: merged(
      "Grid map",
      ...(["colormap", "gradient"] as const).map((colorMode) =>
        gridMapSettingsNode(topic(""), { colorMode }, ["elevation"]),
      ),
    ),
    cameraInfo: { ...cameraInfoSettingsNode(topic(""), {}), label: "Camera calibration" },
    image: merged(
      "Image",
      imageProjectionSettingsNode(topic(""), {}, []),
      imageProjectionSettingsNode(topic(""), { renderMode: "planeProjection" }, []),
      ...COLOR_MODES.map((colorMode) =>
        imageProjectionSettingsNode(topic(""), { renderMode: "pointCloud", colorMode }, []),
      ),
    ),
    urdf: merged(
      "Robot description",
      ...([false, true] as const).map((jointStates) =>
        urdfSettingsNode(
          "Robot description",
          { controlMode: jointStates ? "jointStates" : "transforms", showAxis: jointStates },
          [],
          {
            ...urdfJointsNodes({ example }),
            ...urdfLinksNodes({ link: urdfLinkNode("link", undefined) }),
          },
        ),
      ),
    ),
  };
}

function layerNodes(): DocumentedNodes {
  return {
    grid: gridSettingsNode({}, []),
    urdf: merged(
      "URDF",
      ...(["url", "topic", "param"] as const).map((sourceType) =>
        customUrdfSettingsNode(
          { sourceType, controlMode: "jointStates", showAxis: true },
          [],
          [],
          [],
          {},
        ),
      ),
    ),
    map: mapSettingsNode(MAP_DEFAULTS, {}, [], [], [], MAP_LAYER_SOURCE_KINDS, () => undefined),
  };
}

/** The 3D panel's settings for the panel guide, with `override` merged over its config. */
export function threeDeeGuideSettings(
  override?: Readonly<Record<string, unknown>>,
): DocumentedNodes {
  const config: RendererConfig = { ...DEFAULT_CONFIG, ...override };
  const frameNode = {
    label: t("threeDee:frame"),
    fields: frameFields(
      {
        parentFrameId: "parent",
        age: undefined,
        historySize: 1,
        adjusted: { offsetXyz: [0, 0, 0], offsetRpy: [0, 0, 0] },
      },
      config,
      undefined,
    ),
  };
  return {
    general: frameSettingsNode(config, [], undefined, [], undefined),
    cameraState: viewSettingsNode(config, undefined),
    scene: sceneSettingsNode(config.scene, {
      debugPicking: false,
      usedUpAxisSettings: new Set(["ignoreColladaUpAxis", "meshUpAxis"]),
    }),
    transformSettings: transformSettingsNode(config, {
      keyboardFrames: [],
      showOriginal: false,
      hasOffsets: true,
      topics: ["/tf", "/tf_static"],
      isStatic: defaultIsStaticTransformTopic,
    }),
    transforms: {
      label: t("threeDee:frames"),
      help: t("threeDee:framesHelp"),
      children: { frame: frameNode },
    },
    topics: { ...topicsRootNode(), children: topicNodes() },
    layers: {
      // The actions the Grids, Urdfs and Maps extensions register on the live panel.
      ...customLayersRootNode(
        0,
        [t("threeDee:addGrid"), t("threeDee:addURDF"), t("threeDee:addMap")].map((label) => ({
          type: "action",
          id: label,
          label,
        })),
      ),
      children: layerNodes(),
    },
    publish: publishSettingsNode({ ...config.publish, type: "pose_estimate" }),
  };
}

/** The Image panel's settings for the panel guide, with `override`'s image settings merged in. */
export function imageGuideSettings(override?: Readonly<Record<string, unknown>>): DocumentedNodes {
  const imageMode = (override as Partial<RendererConfig> | undefined)?.imageMode;
  return {
    imageMode: merged(
      "General",
      ...(["gradient", "colormap"] as const).map((colorMode) =>
        imageModeSettingsNode(
          { ...DEFAULT_IMAGE_CONFIG, ...imageMode, colorMode },
          { imageTopics: [], calibrationTopics: [], errors: {}, showColorMode: true },
        ),
      ),
    ),
    imageAnnotations: imageAnnotationsRootNode(),
    imageOverlays: merged(
      "Image overlays",
      imageOverlaysRootNode(),
      ...(["gradient", "colormap"] as const).map((colorMode) =>
        imageOverlayNode("", { colorMode }, { showColorMode: true }),
      ),
    ),
  };
}
