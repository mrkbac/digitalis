// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { produce } from "immer";
import * as _ from "lodash-es";

import { filterMap } from "@digitalis/den/collection";
import {
  filterComparisons,
  MessagePath,
  parseMessagePath,
  topicArgsOf,
} from "@digitalis/message-path";
import { SettingsTreeAction, Topic } from "@digitalis/suite";
import { topicSelectField } from "@digitalis/suite-base/components/SettingsTreeEditor/types";
import { PLOTABLE_ROS_TYPES } from "@digitalis/suite-base/panels/shared/constants";
import type {
  DocumentedFields,
  DocumentedNode,
  DocumentedNodes,
} from "@digitalis/suite-base/panels/shared/documentedSettings";
import { showHideAllValue, topicListNode } from "@digitalis/suite-base/panels/shared/topicList";
import { omitUndefined } from "@digitalis/suite-base/util/omitUndefined";
import { lineColors } from "@digitalis/suite-base/util/plotColors";

import type { Units } from "./geo";
import {
  applyLayerStackAction,
  layerStackActions,
  layerStackChildren,
  MAP_SOURCE_KINDS,
} from "./layerSettings";
import { MapLayer, SourceParams } from "./layers";
import type { SavedMeasurement } from "./measure";
import { isFramedSchema, isPositionSchema } from "./support";

export type HistoryStyle = "points" | "line" | "both" | "none";
export type ColorBy = "topic" | "speed" | "path";
/** What the values of a heading path mean: compass is clockwise from north, yaw counterclockwise from east. */
export type HeadingFormat = "compass-deg" | "compass-rad" | "yaw-deg" | "yaw-rad";
export type TopicConfig = {
  history?: HistoryStyle;
  /** Diameter in pixels */
  pointSize?: number;
  /** Draw only this many seconds of the track before the current time; undefined = all of it. */
  timeWindowSeconds?: number;
  accuracy?: boolean;
  /** Color the track by the topic color, ground speed, or a numeric message path. */
  colorBy?: ColorBy;
  colorPath?: string;
  /** Color scale bounds; undefined = automatic. */
  colorMin?: number;
  colorMax?: number;
  colorReverse?: boolean;
  /** Numeric message path of the heading; undefined = the direction of travel. */
  headingPath?: string;
  headingFormat?: HeadingFormat;
};

// Persisted panel state
export type Config = {
  center?: { lat: number; lon: number };
  zoomLevel?: number;
  bearing?: number;
  pitch?: number;
  /** Top-most layer first. */
  layers: MapLayer[];
  projection: "mercator" | "globe";
  units: Units;
  followTopic: string;
  followMode: "center" | "heading";
  /** Glide between positions while following instead of jumping to each one. */
  smoothFollow: boolean;
  allowRotation: boolean;
  showScale: boolean;
  /** Not `showCoordinates`, which earlier versions saved as true in every layout. */
  showCursorCoordinates: boolean;
  disabledTopics: string[];
  /**
   * Odometry and path topics that are on. They start hidden, as placing them reads all transforms.
   */
  shownFramedTopics: string[];
  topicColors: Record<string, string>;
  topicConfig: Record<string, TopicConfig>;
  measurements: SavedMeasurement[];
};

/**
 * Fields read from layouts of other origin. Foxglove's Map, like this panel's Leaflet version, has a
 * base map (`layer`) and draws `layers` over it. This panel's `layers` hold the base map too, and
 * more kinds of sources and options than Foxglove's types can name, so they keep their own form.
 */
type ImportedConfig = Omit<Partial<Config>, "layers" | "topicConfig"> & {
  layer?: string;
  customTileUrl?: string;
  maxNativeZoom?: number;
  layers?: (MapLayer | FoxgloveLayer)[];
  topicConfig?: Record<string, TopicConfig & { historyMode?: string }>;
  /** Former name of `topicConfig`, with the radius as `pointSize` */
  topicStyles?: Record<string, TopicConfig & { trailSeconds?: number }>;
};

type FoxgloveLayer = { type: string; enabled?: boolean; opacity?: number; customTileUrl?: string };

export const DEFAULT_POINT_SIZE = 6;

/** MapLibre copies this onto the move events of the camera moves made to follow a topic. */
const FOLLOW_MOVE = "lichtblickFollowMove";
export const FOLLOW_MOVE_EVENT = { [FOLLOW_MOVE]: true };

/** Like FOLLOW_MOVE, for framing the first data and for resizing: views the user didn't pick. */
const AUTOMATIC_MOVE = "digitalisAutomaticMove";
export const AUTOMATIC_MOVE_EVENT = { [AUTOMATIC_MOVE]: true };

export function isAutomaticMove(event: object): boolean {
  return AUTOMATIC_MOVE in event;
}

export function isFollowMove(event: object): boolean {
  return FOLLOW_MOVE in event;
}

/**
 * Whether a finished camera move should be saved to the layout. Following moves the map on every
 * frame; saving each move would rewrite the layout (and its undo history) many times a second and
 * mark it edited. A follow move that ends after Follow was turned off is the final view: save it.
 */
export function shouldSaveView(event: object, config: Pick<Config, "followTopic">): boolean {
  return !isFollowMove(event) || config.followTopic === "";
}

function isFoxgloveLayer(layer: MapLayer | FoxgloveLayer): layer is FoxgloveLayer {
  return "type" in layer && !("source" in layer);
}

/** Undefined for the kinds of map this panel has no source for. */
function convertFoxgloveLayer(layer: FoxgloveLayer, index: number): MapLayer | undefined {
  const base = {
    id: `layer-${index}`,
    visible: layer.enabled ?? true,
    opacity: layer.opacity ?? 1,
  };
  switch (layer.type) {
    case "street":
      return { ...base, source: "osm" };
    case "satellite":
      return { ...base, source: "esri-imagery" };
    case "custom":
      return {
        ...base,
        source: "custom",
        custom: { kind: "raster", url: layer.customTileUrl ?? "" },
      };
    default:
      return undefined;
  }
}

/** The layers of this panel, or undefined for a layout of another origin. */
function ownLayers(config: ImportedConfig): MapLayer[] | undefined {
  const layers = config.layers?.filter((layer): layer is MapLayer => !isFoxgloveLayer(layer));
  return layers?.length === config.layers?.length ? layers : undefined;
}

function convertTopicConfig(config: ImportedConfig): Config["topicConfig"] {
  if (config.topicStyles) {
    return _.mapValues(config.topicStyles, ({ trailSeconds, pointSize, ...style }) =>
      omitUndefined({
        ...style,
        pointSize: pointSize != undefined ? pointSize * 2 : undefined,
        timeWindowSeconds: trailSeconds,
      }),
    );
  }
  return _.mapValues(config.topicConfig, ({ historyMode, ...style }) => {
    if (historyMode === "none") {
      return { ...style, history: "none" as const };
    }
    // Only the other modes cut the track to the time window
    return historyMode === "all" ? _.omit(style, "timeWindowSeconds") : style;
  });
}

function migrateLayers(legacy: ImportedConfig): MapLayer[] {
  const overlays = filterMap(legacy.layers ?? [], (layer, index) =>
    isFoxgloveLayer(layer) ? convertFoxgloveLayer(layer, index) : undefined,
  );
  return [...overlays, ...migrateBaseLayer(legacy)];
}

function migrateBaseLayer(legacy: ImportedConfig): MapLayer[] {
  const base = { id: "base", visible: true, opacity: 1 };
  switch (legacy.layer) {
    case "map":
      return [{ ...base, source: "osm" }];
    case "satellite":
      return [{ ...base, source: "esri-imagery" }];
    case "custom":
      return [
        {
          ...base,
          source: "custom",
          custom: {
            kind: "raster",
            url: legacy.customTileUrl ?? "",
            maxZoom: legacy.maxNativeZoom,
          },
        },
      ];
    default:
      // New panel.
      return [{ ...base, source: "ofm-liberty" }];
  }
}

export function normalizeConfig(initial: unknown): Config {
  const config = (initial ?? {}) as ImportedConfig;
  const layers = ownLayers(config);
  return {
    center: config.center,
    // Leaflet zoom levels are one higher than MapLibre's (256 vs. 512 px tiles) for the same scale.
    zoomLevel:
      layers == undefined && config.layer != undefined && config.zoomLevel != undefined
        ? config.zoomLevel - 1
        : config.zoomLevel,
    bearing: config.bearing,
    pitch: config.pitch,
    layers: layers ?? migrateLayers(config),
    projection: config.projection ?? "mercator",
    units: config.units ?? "metric",
    followTopic: config.followTopic ?? "",
    followMode: config.followMode ?? "center",
    smoothFollow: config.smoothFollow ?? false,
    allowRotation: config.allowRotation ?? true,
    showScale: config.showScale ?? true,
    showCursorCoordinates: config.showCursorCoordinates ?? false,
    disabledTopics: config.disabledTopics ?? [],
    shownFramedTopics: config.shownFramedTopics ?? [],
    topicColors: config.topicColors ?? {},
    topicConfig: convertTopicConfig(config),
    measurements: config.measurements ?? [],
  };
}

type MapTopic = { name: string; schemaName: string };

export function isTopicShown(
  config: Pick<Config, "disabledTopics" | "shownFramedTopics">,
  topic: MapTopic,
): boolean {
  return isFramedSchema(topic.schemaName)
    ? config.shownFramedTopics.includes(topic.name)
    : !config.disabledTopics.includes(topic.name);
}

export function showTopics(config: Config, topics: readonly MapTopic[]): Config {
  const names = topics.map((topic) => topic.name);
  return {
    ...config,
    disabledTopics: _.difference(config.disabledTopics, names),
    shownFramedTopics: _.union(
      config.shownFramedTopics,
      topics.filter((topic) => isFramedSchema(topic.schemaName)).map((topic) => topic.name),
    ),
  };
}

function hideTopics(config: Config, topics: readonly MapTopic[]): Config {
  const names = topics.map((topic) => topic.name);
  return {
    ...config,
    disabledTopics: _.union(
      config.disabledTopics,
      topics.filter((topic) => !isFramedSchema(topic.schemaName)).map((topic) => topic.name),
    ),
    shownFramedTopics: _.difference(config.shownFramedTopics, names),
    followTopic: names.includes(config.followTopic) ? "" : config.followTopic,
  };
}

/** Where an odometry or path topic is on the map, for its settings. */
export type Placement = {
  /** Undefined while the transforms are read, or until there is a message to place. */
  mismatch?: number;
  problem?: string;
};

/**
 * Why the track can't use the values of `path`, for its color or heading. Each fix takes one message's
 * value, read per topic over the whole recording, so time-series modifiers (`.@derivative`), other topics' fields
 * (`.@sub(/other.x)`) and `$variables` can't be evaluated.
 */
export function unsupportedValuePath(path: MessagePath): string | undefined {
  if (path.modifier != undefined) {
    return `@${path.modifier} works across messages and isn't supported here; use a per-message value`;
  }
  if (topicArgsOf(path).length > 0) {
    return "Fields of other topics can't be used in the path; use a field of this path's own topic";
  }
  const isVariable = (value: unknown) => typeof value === "object" && value != undefined;
  const hasVariable = path.messagePath.some((part) =>
    part.type === "slice"
      ? isVariable(part.start) || isVariable(part.end)
      : part.type === "filter"
        ? filterComparisons(part).some((comparison) => isVariable(comparison.value))
        : part.type === "modifier" &&
          part.args.some((arg) => isVariable(arg) && "variableName" in arg),
  );
  return hasVariable ? "Variables ($name) aren't supported here; use a fixed value" : undefined;
}

function valuePathError(path: string | undefined): string | undefined {
  if (!path) {
    return undefined;
  }
  const parsed = parseMessagePath(path);
  return parsed ? unsupportedValuePath(parsed) : "Invalid message path";
}

function colorScaleFields(style: TopicConfig): DocumentedFields {
  return {
    colorPath:
      style.colorBy === "path"
        ? {
            label: "Value path",
            input: "messagepath",
            supportsMathModifiers: true,
            value: style.colorPath ?? "",
            validTypes: PLOTABLE_ROS_TYPES,
            error: valuePathError(style.colorPath),
            help: "A numeric field of any topic; its value at each fix's time sets the color.",
          }
        : undefined,
    colorMin: {
      label: "Scale min",
      input: "number",
      value: style.colorMin,
      placeholder: "auto",
      help: "Value at the low end of the color scale. Leave empty to fit the data.",
    },
    colorMax: {
      label: "Scale max",
      input: "number",
      value: style.colorMax,
      placeholder: "auto",
      help: "Value at the high end of the color scale. Leave empty to fit the data.",
    },
    colorReverse: {
      label: "Reverse colors",
      input: "boolean",
      value: style.colorReverse === true,
      help: "Flips the color scale, so low values get the high-end color.",
    },
  };
}

function topicNode(
  config: Config,
  topic: Omit<Topic, "datatype">,
  placement: Placement | undefined,
): DocumentedNode {
  const color = config.topicColors[topic.name];
  const style = config.topicConfig[topic.name] ?? {};
  const isNav = isPositionSchema(topic.schemaName);
  const isFramed = isFramedSchema(topic.schemaName);
  return {
    label: topic.name,
    visible: isTopicShown(config, topic),
    error: placement?.problem,
    fields: {
      placement:
        isFramed && isTopicShown(config, topic)
          ? {
              label: "Placed by GPS",
              input: "string",
              readonly: true,
              value:
                placement?.mismatch != undefined
                  ? `About ${placement.mismatch.toFixed(1)} m off`
                  : placement?.problem != undefined
                    ? "Not possible"
                    : "Reading…",
              help: "Typical distance between the GPS fixes and the same path in the topic's frame, which is laid over them. Needs transforms from the frame to the GPS antenna's frame.",
            }
          : undefined,
      colorBy: isNav
        ? {
            label: "Color by",
            input: "select",
            value: style.colorBy ?? "topic",
            options: [
              { label: "Topic color", value: "topic" },
              { label: "Speed", value: "speed" },
              { label: "Message path value", value: "path" },
            ],
            help: "Color the track by ground speed (from the fixes) or by a numeric value from any topic, matched by time.",
          }
        : undefined,
      ...(isNav && (style.colorBy ?? "topic") !== "topic" ? colorScaleFields(style) : {}),
      coloring: {
        label: (style.colorBy ?? "topic") === "topic" ? "Coloring" : "Current position",
        input: "select",
        value: color ? "Custom" : "Automatic",
        options: [
          { label: "Automatic", value: "Automatic" },
          { label: "Custom", value: "Custom" },
        ],
        help: "Automatic picks a color per topic from the palette; Custom lets you choose one.",
      },
      color: color
        ? {
            label: "Color",
            input: "rgb",
            value: color,
            help: "The color you chose for this topic.",
          }
        : undefined,
      history: isNav
        ? {
            label: "Track",
            input: "select",
            value: style.history ?? "points",
            options: [
              { label: "Points", value: "points" },
              { label: "Line", value: "line" },
              { label: "Points and line", value: "both" },
              { label: "Hidden", value: "none" },
            ],
            help: "How the recorded track is drawn. The current position is always shown.",
          }
        : undefined,
      // A yaw in the robot's own frame is no compass direction
      headingPath:
        isNav && !isFramed
          ? {
              label: "Heading path",
              input: "messagepath",
              supportsMathModifiers: true,
              value: style.headingPath ?? "",
              validTypes: PLOTABLE_ROS_TYPES,
              error: valuePathError(style.headingPath),
              help: "A numeric field that turns the arrow, e.g. `/imu.orientation.@rpy.yaw`. Leave empty for the direction of travel.",
            }
          : undefined,
      headingFormat:
        isNav && !isFramed && style.headingPath
          ? {
              label: "Heading unit",
              input: "select",
              value: style.headingFormat ?? "yaw-rad",
              options: [
                { label: "Yaw in radians (0 = east)", value: "yaw-rad" },
                { label: "Yaw in degrees (0 = east)", value: "yaw-deg" },
                { label: "Compass in degrees (0 = north)", value: "compass-deg" },
                { label: "Compass in radians (0 = north)", value: "compass-rad" },
              ],
              help: "Yaw turns counterclockwise from east, as in ROS. Compass turns clockwise from north.",
            }
          : undefined,
      timeWindowSeconds:
        isNav && style.history !== "none"
          ? {
              label: "Trail (seconds)",
              input: "number",
              value: style.timeWindowSeconds,
              min: 0,
              placeholder: "whole track",
              help: "Draws only the last seconds before the current time. Leave empty for the whole track.",
            }
          : undefined,
      pointSize: isNav
        ? {
            label: "Point size",
            input: "number",
            value: style.pointSize ?? DEFAULT_POINT_SIZE,
            min: 1,
            max: 40,
            step: 1,
            help: "Diameter in pixels of the track points and current position; lines scale with it.",
          }
        : undefined,
      accuracy:
        isNav && !isFramed
          ? {
              label: "Accuracy ellipse",
              input: "boolean",
              value: style.accuracy ?? true,
              help: "Draw the position covariance around the current fix.",
            }
          : undefined,
    },
  };
}

export function buildSettingsTree(
  config: Config,
  eligibleTopics: Omit<Topic, "datatype">[],
  saved: readonly SourceParams[],
  layerErrors: ReadonlyMap<string, string>,
  {
    placements = new Map(),
    hasSavedMaps = false,
  }: { placements?: ReadonlyMap<string, Placement>; hasSavedMaps?: boolean } = {},
): DocumentedNodes {
  const followOptions = eligibleTopics
    .filter((t) => isPositionSchema(t.schemaName) && isTopicShown(config, t))
    .map((t) => ({ label: t.name, value: t.name }));

  const general: DocumentedFields = {
    followTopic: topicSelectField({
      label: "Follow topic",
      input: "select",
      value: config.followTopic,
      options: [{ label: "Off", value: "" }, ...followOptions],
      help: "Keeps this topic's latest position centered on the map. Panning pauses it until you click Re-center.",
    }),
    followMode: config.followTopic
      ? {
          label: "Follow mode",
          input: "select",
          value: config.followMode,
          options: [
            { label: "Keep centered", value: "center" },
            { label: "Centered, heading up", value: "heading" },
          ],
          help: "Heading up rotates the map so the arrow points up: the direction of travel, or the topic's heading path.",
        }
      : undefined,
    smoothFollow: config.followTopic
      ? {
          label: "Smooth follow",
          input: "boolean",
          value: config.smoothFollow,
          help: "Glides between positions instead of jumping to each one. Redraws the map on every display frame while moving.",
        }
      : undefined,
    projection: {
      label: "Projection",
      input: "select",
      value: config.projection,
      options: [
        { label: "Flat (Web Mercator)", value: "mercator" },
        { label: "Globe", value: "globe" },
      ],
      help: "A flat map, or a globe that shows the Earth's curvature when zoomed out.",
    },
    units: {
      label: "Units",
      input: "select",
      value: config.units,
      options: [
        { label: "Metric", value: "metric" },
        { label: "Imperial", value: "imperial" },
        { label: "Nautical", value: "nautical" },
      ],
      help: "Units of the scale bar, measurements, elevations, and speeds.",
    },
    allowRotation: {
      label: "Rotate and tilt",
      input: "boolean",
      value: config.allowRotation,
      help: "Lets you rotate and tilt the map.",
    },
    showScale: {
      label: "Scale bar",
      input: "boolean",
      value: config.showScale,
      help: "Shows a scale bar on the map.",
    },
    showCursorCoordinates: {
      label: "Cursor coordinates",
      input: "boolean",
      value: config.showCursorCoordinates,
      help: "Shows the latitude, longitude, and terrain elevation under the cursor; it can be copied.",
    },
  };

  const layers: DocumentedNode = {
    label: "Map layers",
    help: "Stacked top-most first: base maps, overlays, elevation, or your own sources.",
    actions: layerStackActions(saved, { hasSavedMaps }),
    children: layerStackChildren(config.layers, saved, [...MAP_SOURCE_KINDS, "geodata"], (layer) =>
      layerErrors.get(layer.id),
    ),
  };

  return {
    general: { label: "General", fields: general },
    layers,
    topics: topicListNode({
      label: "Topics",
      help: "Every topic with a supported schema. Hide one to remove it from the map. Odometry and path topics start hidden; GPS and transforms place them.",
      children: Object.fromEntries(
        eligibleTopics.map((t) => [t.name, topicNode(config, t, placements.get(t.name))]),
      ),
    }),
  };
}

function updateTopic(draft: Config, path: readonly string[], value: unknown) {
  const topic = path[1];
  if (topic == undefined) {
    return;
  }
  const style = (draft.topicConfig[topic] ??= {});
  switch (path[2]) {
    case "coloring":
      if (value === "Custom") {
        draft.topicColors[topic] = lineColors[0]!;
      } else {
        delete draft.topicColors[topic];
      }
      break;
    case "color":
      if (typeof value === "string") {
        draft.topicColors[topic] = value;
      }
      break;
    case "history":
      style.history = value as HistoryStyle;
      break;
    case "pointSize":
      style.pointSize = typeof value === "number" ? value : undefined;
      break;
    case "timeWindowSeconds":
      style.timeWindowSeconds = typeof value === "number" && value > 0 ? value : undefined;
      break;
    case "accuracy":
      style.accuracy = value === true;
      break;
    case "colorBy":
      style.colorBy = value === "speed" || value === "path" ? value : "topic";
      style.colorMin = style.colorMax = undefined;
      break;
    case "colorPath":
      style.colorPath = typeof value === "string" && value.length > 0 ? value : undefined;
      break;
    case "headingPath":
      style.headingPath = typeof value === "string" && value.length > 0 ? value : undefined;
      break;
    case "headingFormat":
      style.headingFormat = value as HeadingFormat;
      break;
    case "colorMin":
    case "colorMax":
      style[path[2]] = typeof value === "number" && isFinite(value) ? value : undefined;
      break;
    case "colorReverse":
      style.colorReverse = value === true;
      break;
  }
}

/**
 * Pure reducer for settings tree actions. "forget-saved" and "clear-offline-maps" are side effects
 * left to the caller.
 */
export function applySettingsAction(
  config: Config,
  action: SettingsTreeAction,
  saved: readonly SourceParams[],
  topics: readonly MapTopic[] = [],
): Config {
  const [section, name, field] = action.payload.path;
  if (section === "topics") {
    const showAll = showHideAllValue(action);
    if (showAll != undefined) {
      return showAll
        ? { ...showTopics(config, topics), disabledTopics: [] }
        : { ...hideTopics(config, topics), followTopic: "" };
    }
    if (action.action === "update" && field === "visible" && name != undefined) {
      const topic = topics.find((t) => t.name === name) ?? { name, schemaName: "" };
      return action.payload.value === true
        ? showTopics(config, [topic])
        : hideTopics(config, [topic]);
    }
  }
  return produce(config, (draft) => {
    switch (action.action) {
      case "update": {
        const { path, value } = action.payload;
        if (path[0] === "general" && path[1] != undefined) {
          (draft as Record<string, unknown>)[path[1]] = value;
          if (path[1] === "allowRotation" && value !== true) {
            draft.bearing = 0;
            draft.pitch = 0;
          }
        } else if (path[0] === "layers") {
          applyLayerStackAction(draft.layers, action, 1, saved);
        } else if (path[0] === "topics") {
          updateTopic(draft, path, value);
        }
        break;
      }
      case "reorder-node":
      case "perform-node-action":
        applyLayerStackAction(draft.layers, action, 1, saved);
        break;
    }
  });
}
