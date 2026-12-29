// SPDX-License-Identifier: MPL-2.0

import { produce } from "immer";
import * as _ from "lodash-es";

import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { PanelConfig } from "@digitalis/suite-base/types/panels";
import { getPanelTypeFromId, PANEL_TITLE_CONFIG_KEY } from "@digitalis/suite-base/util/layout";

type ConfigById = LayoutData["configById"];

/** Whether this app saved the layout, rather than Foxglove */
type LayoutOrigin = { isOwnLayout: boolean };

/** Id written for a secondary axis that had none; the same one Plot uses for new axes. */
const SECONDARY_AXIS_ID = "secondary";

/**
 * Moves the value of `from` to `to`, translated by `values`. A layout holding both names had the
 * old one in use (this app ignored the other, e.g. in an imported layout), so the old one wins.
 */
function rename(
  config: PanelConfig,
  from: string,
  to: string,
  values: Readonly<Record<string, unknown>> = {},
): void {
  if (!(from in config)) {
    return;
  }
  const value: unknown = config[from];
  delete config[from];
  if (value != undefined) {
    config[to] = typeof value === "string" && Object.hasOwn(values, value) ? values[value] : value;
  }
}

function objectsIn(value: unknown): PanelConfig[] {
  return Array.isArray(value) ? value.filter((item) => _.isPlainObject(item)) : [];
}

function migratePlot(config: PanelConfig, { isOwnLayout }: LayoutOrigin): void {
  rename(config, "timeWindow", "timeWindowMode");
  rename(config, "playheadPosition", "playbackBarPosition");
  rename(config, "timestampFormat", "xAxisDisplayMethod");
  rename(config, "axisScales", "axisScalesMode", { equal: "lockedScales" });
  rename(config, "showYAxisGrid", "showYAxisGridLines");

  const paths = objectsIn(config.paths);
  for (const path of paths) {
    // Foxglove leaves it out for series that are on; this app always writes it
    path.enabled ??= true;
    rename(path, "interpolation", "lineInterpolation");
    rename(path, "xValue", "xValuePath");
    if ("referenceLineDashed" in path) {
      // A series that was a reference line before may still have it; it had no effect there
      const isReferenceLine =
        typeof path.value === "string" && path.value.trim() !== "" && !isNaN(Number(path.value));
      if (path.referenceLineDashed != undefined && isReferenceLine) {
        path.lineStyle = path.referenceLineDashed === false ? "solid" : "dashed";
      }
      delete path.referenceLineDashed;
    }
  }

  migrateSecondaryAxis(config, paths);

  // Foxglove's name for a plot of the latest message's values against each other. Former versions of
  // this app ignored it, so a layout they saved has "custom" in use.
  if (!isOwnLayout && config.xAxisVal === "custom" && config.timeRange === "latest") {
    config.xAxisVal = "currentCustom";
  }
  // Left in, it would change a "custom" axis picked later
  delete config.timeRange;
}

function migrateSecondaryAxis(config: PanelConfig, paths: PanelConfig[]): void {
  const axis: PanelConfig = {};
  // Foxglove's own older form
  if (_.isPlainObject(config.rightYAxis) && config.secondaryAxes == undefined) {
    Object.assign(axis, config.rightYAxis);
  }
  delete config.rightYAxis;
  for (const [from, to] of [
    ["y2AxisLabel", "label"],
    ["showY2AxisLabels", "showTickLabels"],
    ["showY2AxisGrid", "showGridLines"],
    ["minY2Value", "min"],
    ["maxY2Value", "max"],
    ["y2AxisLogScale", "logScale"],
  ] as const) {
    if (config[from] != undefined) {
      axis[to] = config[from];
    }
    delete config[from];
  }

  const isOnOldAxis = (path: PanelConfig) =>
    path.axis === "secondary" || (path.axis == undefined && path.useRightYAxis === true);
  if (!_.isEmpty(axis) || paths.some(isOnOldAxis)) {
    const [first, ...others] = objectsIn(config.secondaryAxes);
    config.secondaryAxes = [{ id: SECONDARY_AXIS_ID, ...first, ...axis }, ...others];
  }
  for (const path of paths) {
    if (isOnOldAxis(path)) {
      path.yAxisId = (config.secondaryAxes as { id: string }[])[0]!.id;
    } else if (path.axis != undefined) {
      delete path.yAxisId;
    }
    delete path.axis;
    delete path.useRightYAxis;
  }
}

function migrateStateTransitions(config: PanelConfig): void {
  for (const path of objectsIn(config.paths)) {
    rename(path, "display", "displayMode");
  }
}

function migrateNotes(config: PanelConfig): void {
  rename(config, "text", "markdown");
}

function migrateGauge(config: PanelConfig): void {
  rename(config, "displayMode", "style", { arc: "dial", slider: "bar" });
}

function migrateTeleop(config: PanelConfig): void {
  rename(config, "stopOnRelease", "autoSendStopOnRelease");
  // Foxglove's `stopButton` is an object: what its on-screen stop button sends
  if (typeof config.stopButton === "string") {
    rename(config, "stopButton", "gamepadStopButton");
  }
}

function migrateMap(config: PanelConfig): void {
  if (_.isEmpty(config.topicStyles)) {
    delete config.topicStyles;
    return;
  }
  rename(config, "topicStyles", "topicConfig");
  for (const style of objectsIn(_.values(config.topicConfig as PanelConfig))) {
    rename(style, "trailSeconds", "timeWindowSeconds");
    // The radius before, the diameter now
    if (typeof style.pointSize === "number") {
      style.pointSize *= 2;
    }
  }
}

/** Settings of both the 3D and the Image panel. */
function migrateScene(config: PanelConfig, origin: LayoutOrigin): void {
  const scene = _.isPlainObject(config.scene) ? (config.scene as PanelConfig) : {};
  if (_.isPlainObject(scene.transforms)) {
    rename(scene.transforms as PanelConfig, "axisScale", "axisSize");
  }

  const topics = _.isPlainObject(config.topics) ? (config.topics as PanelConfig) : {};
  for (const [name, topic] of Object.entries(topics)) {
    if (_.isPlainObject(topic)) {
      migrateSceneTopic(config, name, topic as PanelConfig, origin);
    }
  }
  migrateSceneMaps(config);
}

function migrateSceneTopic(
  config: PanelConfig,
  name: string,
  topic: PanelConfig,
  { isOwnLayout }: LayoutOrigin,
): void {
  rename(topic, "interpolation", "interpolationMethod", { nearest: "nearestNeighbor" });
  rename(topic, "lighting", "useLighting");
  rename(topic, "rgbTopic", "siblingRgbTopic");
  rename(topic, "depthScale", "customDepthScale");
  rename(topic, "depthDistanceType", "distanceType", { z: "zAxis" });
  if (topic.renderMode === "plane") {
    topic.renderMode = "planeProjection";
  } else if (topic.renderMode === "depth") {
    topic.renderMode = "pointCloud";
  }
  rename(topic, "bitColorMode", "colorMode", { type: "by type" });
  rename(topic, "markedPresentColor", "markedAndPresentColor");
  // Markers and scene entities have `showOutlines` too, under the same name in both apps
  if ("pointShape" in topic) {
    rename(topic, "showOutlines", "cubeOutline");
  }
  if ("sync" in topic) {
    config.syncedTopics = { ...(config.syncedTopics as PanelConfig), [name]: topic.sync === true };
    delete topic.sync;
  }

  // Foxglove names these differently for grid maps and ROS voxel grids than for every other
  // layer. This app has one name for a setting that all layers share.
  if (topic.colorMode === "colorMap") {
    topic.colorMode = "colormap";
  }
  // `gradient` is what was in use, e.g. in a layout imported and edited before
  if (topic.colorGradient != undefined) {
    topic.gradient ??= topic.colorGradient;
  }
  delete topic.colorGradient;
  // Here a grid map without an elevation layer is flat. Former versions of this app ignored
  // `elevationMode`, so a layout they saved has its elevation layer in use.
  if (!isOwnLayout && topic.elevationMode === "flat") {
    topic.elevationLayer = "";
  }
  delete topic.elevationMode;
}

const TILED_MAP_SOURCES: Readonly<Record<string, string>> = {
  map: "osm",
  satellite: "esri-imagery",
};

/**
 * A map layer here is a stack of sources, so it is one of its own and not Foxglove's, which is a
 * single source. Foxglove's become one stack: only one map is shown at a time here.
 */
function migrateSceneMaps(config: PanelConfig): void {
  const layers = _.isPlainObject(config.layers) ? (config.layers as PanelConfig) : {};
  const tiledMaps: [string, PanelConfig][] = [];
  const ownMaps: PanelConfig[] = [];
  for (const [id, value] of Object.entries(layers)) {
    if (!_.isPlainObject(value)) {
      continue;
    }
    const layer = value as PanelConfig;
    if (layer.layerId === "foxglove.TiledMap") {
      tiledMaps.push([id, layer]);
    } else if (layer.layerId === "lichtblick.Map") {
      ownMaps.push(layer);
    }
  }

  // Only the first visible map was shown, so its settings are the ones that were in use
  const shownMap = ownMaps.find((layer) => layer.visible !== false) ?? ownMaps[0];
  for (const [from, to] of [
    ["locationTopic", "locationFixTopic"],
    ["enuFrame", "enuFrameId"],
  ] as const) {
    if (shownMap?.[from] != undefined) {
      config[to] = shownMap[from];
    }
    for (const layer of ownMaps) {
      delete layer[from];
    }
  }

  const zPosition = ([, layer]: [string, PanelConfig]) => Number(layer.zPosition ?? 0);
  const stack = tiledMaps.flatMap(([id, layer]) => {
    const { serverConfig = "map" } = layer;
    const isCustom = serverConfig === "custom";
    const source = isCustom ? "custom" : TILED_MAP_SOURCES[String(serverConfig)];
    return source == undefined
      ? [] // No such map here
      : [
          {
            z: zPosition([id, layer]),
            entry: {
              id,
              source,
              ...(isCustom && {
                custom: { kind: "raster", url: layer.customMapTileServer ?? "" },
              }),
              visible: layer.visible !== false,
              opacity: layer.opacity ?? 1,
            },
          },
        ];
  });
  const [first] = tiledMaps;
  if (first == undefined || stack.length === 0) {
    return;
  }
  for (const [id] of tiledMaps) {
    delete layers[id];
  }
  const [id, layer] = first;
  layers[id] = {
    instanceId: id,
    layerId: "lichtblick.Map",
    label: layer.label ?? "Map",
    ...(layer.order != undefined && { order: layer.order }),
    visible: stack.some(({ entry }) => entry.visible),
    // Top-most first
    layers: _.sortBy(stack, ({ z }) => -z).map(({ entry }) => entry),
    zOffset: Math.min(...stack.map(({ z }) => z)),
  };
}

function migrateThreeDee(config: PanelConfig, origin: LayoutOrigin): void {
  migrateScene(config, origin);
  if (_.isPlainObject(config.scene)) {
    const scene = config.scene as PanelConfig;
    if (scene.syncTimestamps != undefined) {
      config.synchronize = scene.syncTimestamps;
    }
    delete scene.syncTimestamps;
  }
  // Foxglove keeps it with the camera. Here the camera is what panels share and moving it saves.
  if (_.isPlainObject(config.cameraState) && "logDepth" in (config.cameraState as PanelConfig)) {
    const { logDepth, ...cameraState } = config.cameraState as PanelConfig;
    config.cameraState = cameraState;
    config.scene = { logDepth, ...(config.scene as PanelConfig) };
  }
}

function migrateImage(config: PanelConfig, origin: LayoutOrigin): void {
  migrateScene(config, origin);
  // In an Image panel this app only syncs what is drawn on the image, a setting of `imageMode`
  if (config.synchronize != undefined) {
    config.imageMode = {
      synchronize: config.synchronize,
      ...(config.imageMode as PanelConfig),
    };
    delete config.synchronize;
  }
  if (!_.isPlainObject(config.imageMode)) {
    return;
  }
  const imageMode = config.imageMode as PanelConfig;
  if (_.isPlainObject(imageMode.overlays)) {
    const overlays = Object.entries(imageMode.overlays as PanelConfig).filter(([, overlay]) =>
      _.isPlainObject(overlay),
    );
    imageMode.overlayTopics = overlays.map(([topic, overlay], order) => ({
      ...(overlay as PanelConfig),
      id: topic,
      topic,
      order,
    }));
  }
  delete imageMode.overlays;
  if (_.some(imageMode.overlayTopics as unknown[], (overlay) => !_.isPlainObject(overlay))) {
    imageMode.overlayTopics = objectsIn(imageMode.overlayTopics);
  }
  for (const overlay of objectsIn(imageMode.overlayTopics)) {
    rename(overlay, "alphaMode", "pixelAlphaMode", { white: "white-transparent", alpha: "none" });
    if (overlay.blendMode === "normal") {
      overlay.blendMode = "alpha";
    } else if (overlay.blendMode === "additive") {
      overlay.blendMode = "add";
    }
  }
}

const MIGRATIONS: Readonly<Record<string, (config: PanelConfig, origin: LayoutOrigin) => void>> = {
  Plot: migratePlot,
  StateTransitions: migrateStateTransitions,
  Gauge: migrateGauge,
  Notes: migrateNotes,
  Teleop: migrateTeleop,
  map: migrateMap,
  "3D": migrateThreeDee,
  Image: migrateImage,
};

/**
 * Translates settings saved under this app's former names to the names Foxglove uses. Panels'
 * settings have Foxglove's names wherever both apps have the setting, so layouts work in both.
 *
 * Panels without an old name keep their identity.
 */
export function migrateSettingNames(
  configById: ConfigById,
  origin: LayoutOrigin = { isOwnLayout: false },
): ConfigById {
  return _.mapValues(configById, (config, id) => {
    if (!_.isPlainObject(config)) {
      return config;
    }
    const type = getPanelTypeFromId(id);
    return produce(config, (draft) => {
      if (draft.lichtblickPanelTitle === "") {
        delete draft.lichtblickPanelTitle;
      }
      rename(draft, "lichtblickPanelTitle", PANEL_TITLE_CONFIG_KEY);
      if (Object.hasOwn(MIGRATIONS, type)) {
        MIGRATIONS[type]!(draft, origin);
      }
    });
  });
}
