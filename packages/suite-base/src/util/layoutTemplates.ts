// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import * as _ from "lodash-es";

import {
  MessagePathStructureItem,
  quoteFieldNameIfNeeded,
  quoteTopicNameIfNeeded,
} from "@digitalis/message-path";
import { Immutable } from "@digitalis/suite";
import { messagePathStructures } from "@digitalis/suite-base/components/MessagePathSyntax/messagePathsForDatatype";
import type { MessagePipelineContext } from "@digitalis/suite-base/components/MessagePipeline";
import { selectTopicStatsOrEmpty } from "@digitalis/suite-base/components/MessagePipeline/selectors";
import { selectIsLive } from "@digitalis/suite-base/components/PlayerStatus/usePlayerStatus";
import { LayoutData } from "@digitalis/suite-base/context/CurrentLayoutContext/actions";
import { imageKind, isRawImage } from "@digitalis/suite-base/panels/CameraGrid/layout";
import { makeTile } from "@digitalis/suite-base/panels/CameraGrid/types";
import { ALLOWED_DATATYPES as DIAGNOSTIC_DATATYPES } from "@digitalis/suite-base/panels/DiagnosticSummary/constants";
import { SUPPORTED_DATATYPES as LOG_DATATYPES } from "@digitalis/suite-base/panels/Log/conversion";
import { isFixSchema, isGeoJSONSchema } from "@digitalis/suite-base/panels/Map/support";
import * as foxglove from "@digitalis/suite-base/panels/ThreeDeeRender/foxglove";
import * as ros from "@digitalis/suite-base/panels/ThreeDeeRender/ros";
import { newRow } from "@digitalis/suite-base/panels/Watch/config";
import { DEFAULT_GRID_LAYERS } from "@digitalis/suite-base/providers/CurrentLayoutProvider/defaultLayout";
import { RosDatatypes } from "@digitalis/suite-base/types/RosDatatypes";
import { LayoutNode } from "@digitalis/suite-base/types/layouts";
import { addFoxgloveSchema } from "@digitalis/suite-base/util/foxgloveSchemas";
import {
  getPanelIdForType,
  getPanelTypeFromId,
  PANEL_TITLE_CONFIG_KEY,
} from "@digitalis/suite-base/util/layout";
import {
  pickCameras,
  pickClouds,
  pickGrid,
  pickSignals,
  SignalGroup,
} from "@digitalis/suite-base/util/overviewTopics";
import { TAB_PANEL_TYPE } from "@digitalis/suite-base/util/tabLayout";

/** The part of a data source topic that templates look at. */
export type TemplateTopic = { name: string; schemaName?: string };

export type LayoutTemplateId = "overview" | "camera" | "navigation" | "diagnostics" | "signals";

export type LayoutTemplateResult = {
  data: LayoutData;
  /** Topics the layout reads, sorted; empty when nothing in the data source matched. */
  topics: string[];
};

export type LayoutTemplate = {
  /** Also the i18n key of the title in the `layoutTemplates` namespace. */
  id: LayoutTemplateId;
  build: (
    topics: readonly TemplateTopic[],
    datatypes: Immutable<RosDatatypes>,
    options?: TemplateOptions,
  ) => LayoutTemplateResult;
};

export type TemplateOptions = {
  /** A live connection has to carry every topic shown, a recording is already here. */
  isLive?: boolean;
  /** Id for a new panel; random unless given. */
  makePanelId?: (type: string) => string;
};

/** The topics templates choose from: a recording often lists topics nobody published on. */
export function templateTopics(ctx: MessagePipelineContext): readonly TemplateTopic[] {
  // A live connection only counts what arrived so far
  return selectIsLive(ctx)
    ? ctx.sortedTopics
    : topicsWithMessages(ctx.sortedTopics, selectTopicStatsOrEmpty(ctx));
}

export function topicsWithMessages<T extends TemplateTopic>(
  topics: readonly T[],
  topicStats: ReadonlyMap<string, { numMessages?: number }>,
): readonly T[] {
  // Some sources don't count
  return topicStats.size === 0
    ? topics
    : topics.filter((topic) => (topicStats.get(topic.name)?.numMessages ?? 0) > 0);
}

type Panel = { type: string; config: Record<string, unknown> };

const union = (...sets: ReadonlySet<string>[]) => new Set(sets.flatMap((set) => [...set]));

const CLOUD_DATATYPES = union(
  ros.POINTCLOUD_DATATYPES,
  foxglove.POINTCLOUD_DATATYPES,
  // Decoded into the ones above
  addFoxgloveSchema(new Set<string>(), "foxglove.CompressedPointCloud"),
  new Set(["point_cloud_interfaces/msg/CompressedPointCloud2"]),
);
const GRID_DATATYPES = union(ros.OCCUPANCY_GRID_DATATYPES, foxglove.GRID_DATATYPES);
const SCENE_DATATYPES = union(
  CLOUD_DATATYPES,
  GRID_DATATYPES,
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
const TF_DATATYPES = union(
  ros.TF_DATATYPES,
  ros.TRANSFORM_STAMPED_DATATYPES,
  foxglove.FRAME_TRANSFORM_DATATYPES,
  foxglove.FRAME_TRANSFORMS_DATATYPES,
);
/** Schemas a dedicated panel shows better than a plot; the signals template leaves them out. */
const NON_SIGNAL_DATATYPES = union(
  SCENE_DATATYPES,
  TF_DATATYPES,
  ros.IMAGE_DATATYPES,
  ros.COMPRESSED_IMAGE_DATATYPES,
  ros.CAMERA_INFO_DATATYPES,
  ros.IMAGE_MARKER_DATATYPES,
  ros.IMAGE_MARKER_ARRAY_DATATYPES,
  foxglove.RAW_IMAGE_DATATYPES,
  foxglove.COMPRESSED_IMAGE_DATATYPES,
  foxglove.COMPRESSED_VIDEO_DATATYPES,
  foxglove.CAMERA_CALIBRATION_DATATYPES,
  foxglove.IMAGE_ANNOTATIONS_DATATYPES,
  LOG_DATATYPES,
  new Set(DIAGNOSTIC_DATATYPES),
);

const ODOMETRY_DATATYPES = union(ros.ODOMETRY_DATATYPES, foxglove.ODOMETRY_DATATYPES);

/** What the map shows by itself. Odometry and paths start hidden there. */
const isPlaceSchema = (schema: string) => isFixSchema(schema) || isGeoJSONSchema(schema);

const MAX_PLOTS = 4;
const MAX_SERIES_PER_PLOT = 6;
const MAX_STATE_PATHS = 8;
const MAX_WATCH_ROWS = 12;
/** How deep into nested messages the signals template looks for fields. */
const MAX_FIELD_DEPTH = 4;
/** Header stamps and sequence numbers are bookkeeping, not signals. */
const SKIPPED_FIELD_TYPE = /(^|\/)(Header|Time|Duration|time|duration)$/;
/** Numeric fields with these names are enums worth a state timeline rather than a plot. */
const STATE_FIELD_NAME = /(^|_)(state|mode|status)$/i;

function namesWithSchema(
  topics: readonly TemplateTopic[],
  matches: (schemaName: string) => boolean,
): string[] {
  return topics
    .filter((topic) => topic.schemaName != undefined && matches(topic.schemaName))
    .map((topic) => topic.name)
    .sort();
}

type AddPanel = (panel: Panel) => { panels: string[] };

/** One panel visible, the others a tab away. */
function tabs(add: AddPanel, groups: readonly LayoutNode[]): LayoutNode | undefined {
  return groups.length > 1
    ? add({
        type: TAB_PANEL_TYPE,
        config: { activeTabIdx: 0, tabs: groups.map((layout) => ({ title: "", layout })) },
      })
    : groups[0];
}

/** Lays out panels with each panel in its own group; empty entries are dropped. */
function split(direction: "row" | "column", nodes: (LayoutNode | undefined)[], sizes?: number[]) {
  const present = nodes.flatMap((node, index) => (node ? [{ node, size: sizes?.[index] }] : []));
  if (present.length <= 1) {
    return present[0]?.node;
  }
  const keepSizes = present.every((entry) => entry.size != undefined);
  return {
    direction,
    children: present.map((entry) => entry.node),
    sizes: keepSizes ? present.map((entry) => entry.size!) : undefined,
  } satisfies LayoutNode;
}

function makeLayout(
  build: (add: AddPanel) => LayoutNode | undefined,
  makePanelId: (type: string) => string = getPanelIdForType,
) {
  const configById: LayoutData["configById"] = {};
  const layout = build(({ type, config }) => {
    const id = makePanelId(type);
    configById[id] = config;
    return { panels: [id] };
  });
  return {
    configById,
    layout,
    globalVariables: {},
    userNodes: {},
    playbackConfig: { speed: 1 },
  } satisfies LayoutData;
}

const result = (data: LayoutData, ...topicLists: string[][]): LayoutTemplateResult => ({
  data,
  topics: [...new Set(topicLists.flat())].sort(),
});

const camera: LayoutTemplate = {
  id: "camera",
  build: (topics) => {
    // Raw images can saturate the connection, so the grid only gets compressed ones.
    const images = namesWithSchema(
      topics,
      (schema) => imageKind(schema) != undefined && !isRawImage(schema),
    );
    const main =
      images[0] ?? namesWithSchema(topics, (schema) => imageKind(schema) != undefined)[0];
    const data = makeLayout((add) =>
      split(
        "row",
        [
          // One camera needs no grid.
          images.length > 1
            ? add({ type: "CameraGrid", config: { tiles: images.map(makeTile) } })
            : undefined,
          add({ type: "Image", config: main ? { imageMode: { imageTopic: main } } : {} }),
        ],
        [60, 40],
      ),
    );
    return result(data, images, main ? [main] : []);
  },
};

const navigation: LayoutTemplate = {
  id: "navigation",
  build: (topics) => {
    const scene = namesWithSchema(topics, (schema) => SCENE_DATATYPES.has(schema));
    const tf = namesWithSchema(topics, (schema) => TF_DATATYPES.has(schema));
    const gps = namesWithSchema(topics, isPlaceSchema);
    const data = makeLayout((add) =>
      split(
        "row",
        [
          // The 3D panel reads transforms on its own; only scene topics need switching on.
          add({
            type: "3D",
            config: { topics: Object.fromEntries(scene.map((name) => [name, { visible: true }])) },
          }),
          // The map shows every GPS topic unless the user hides it.
          gps.length > 0 ? add({ type: "map", config: {} }) : undefined,
        ],
        [65, 35],
      ),
    );
    return result(data, scene, tf, gps);
  },
};

const diagnostics: LayoutTemplate = {
  id: "diagnostics",
  build: (topics) => {
    const diag = namesWithSchema(topics, (schema) => DIAGNOSTIC_DATATYPES.includes(schema));
    const logs = namesWithSchema(topics, (schema) => LOG_DATATYPES.has(schema));
    // Diagnostics and log panels read every matching topic until the user picks some, so new
    // topics on a live source show up too.
    const data = makeLayout((add) =>
      split("column", [
        diag.length > 0
          ? split("row", [
              add({ type: "DiagnosticSummary", config: {} }),
              add({ type: "DiagnosticStatusPanel", config: {} }),
            ])
          : undefined,
        split("row", [
          logs.length > 0 ? add({ type: "RosOut", config: {} }) : undefined,
          add({ type: "TopicHealth", config: {} }),
        ]),
      ]),
    );
    return result(data, diag, logs);
  },
};

type Signal = {
  path: string;
  isState: boolean;
  /** A text that may be of any length, such as a log line, rather than one of a few states. */
  isText: boolean;
};

/** Scalar fields of a topic as message paths, skipping arrays, headers and timestamps. */
function topicSignals(topic: string, structure: MessagePathStructureItem): Signal[] {
  const signals: Signal[] = [];
  const visit = (item: MessagePathStructureItem, path: string, name: string, depth: number) => {
    if (item.structureType === "primitive") {
      const isNumber = item.primitiveType !== "string" && item.primitiveType !== "bool";
      const isNamedState = STATE_FIELD_NAME.test(name);
      signals.push({
        path,
        isState: !isNumber || isNamedState,
        isText: item.primitiveType === "string" && !isNamedState,
      });
    } else if (
      item.structureType === "message" &&
      depth < MAX_FIELD_DEPTH &&
      !SKIPPED_FIELD_TYPE.test(item.datatype)
    ) {
      for (const [field, next] of Object.entries(item.nextByName)) {
        visit(next, `${path}.${quoteFieldNameIfNeeded(field)}`, field, depth + 1);
      }
    }
  };
  visit(structure, quoteTopicNameIfNeeded(topic), "", 0);
  return signals;
}

/** The topics with values to plot or follow, sorted by name. */
function signalsByTopic(
  topics: readonly TemplateTopic[],
  datatypes: Immutable<RosDatatypes>,
): { topic: string; signals: Signal[] }[] {
  let structures: ReturnType<typeof messagePathStructures> = {};
  try {
    structures = messagePathStructures(datatypes);
  } catch {
    // A definition refers to a missing nested type: there is nothing to plot then.
  }
  return topics
    .filter((topic) => topic.schemaName != undefined && !NON_SIGNAL_DATATYPES.has(topic.schemaName))
    .map((topic) => {
      const structure = structures[topic.schemaName!];
      return {
        topic: topic.name,
        signals: structure ? topicSignals(topic.name, structure) : [],
      };
    })
    .filter((entry) => entry.signals.length > 0)
    .sort((a, b) => (a.topic < b.topic ? -1 : a.topic > b.topic ? 1 : 0));
}

const plotPanel = (paths: readonly string[]): Panel => ({
  type: "Plot",
  config: {
    paths: paths.map((value) => ({
      value,
      enabled: true,
      timestampMethod: "receiveTime",
    })),
  },
});

const signals: LayoutTemplate = {
  id: "signals",
  build: (topics, datatypes) => {
    const byTopic = signalsByTopic(topics, datatypes);
    const plotted = byTopic
      .map((entry) => ({
        topic: entry.topic,
        paths: entry.signals.filter((s) => !s.isState).map((s) => s.path),
      }))
      .filter((entry) => entry.paths.length > 0)
      .slice(0, MAX_PLOTS);
    const states = byTopic
      .flatMap((entry) => entry.signals.filter((s) => s.isState).map((s) => s.path))
      .slice(0, MAX_STATE_PATHS);
    const watched = [...states, ...plotted.flatMap((entry) => entry.paths)].slice(
      0,
      MAX_WATCH_ROWS,
    );
    const used = byTopic
      .filter(
        (entry) =>
          entry.signals.some((s) => states.includes(s.path) || watched.includes(s.path)) ||
          plotted.some((plot) => plot.topic === entry.topic),
      )
      .map((entry) => entry.topic);

    const data = makeLayout((add) =>
      split(
        "row",
        [
          // Leave one empty plot when nothing matched, so the layout isn't blank.
          plotted.length > 0
            ? split(
                "column",
                plotted.map((entry) => add(plotPanel(entry.paths.slice(0, MAX_SERIES_PER_PLOT)))),
              )
            : add(plotPanel([])),
          split("column", [
            watched.length > 0
              ? add({ type: "Watch", config: { rows: watched.map((path) => newRow(path)) } })
              : undefined,
            states.length > 0
              ? add({
                  type: "StateTransitions",
                  config: {
                    paths: states.map((value) => ({ value, timestampMethod: "receiveTime" })),
                  },
                })
              : undefined,
          ]),
        ],
        [60, 40],
      ),
    );
    return result(data, used);
  },
};

/** Values that sit in the same message or nested message go into one plot. */
function groupSignals(byTopic: readonly { topic: string; signals: Signal[] }[]): SignalGroup[] {
  return byTopic.flatMap(({ topic, signals: list }) => {
    const groups = new Map<string, SignalGroup>();
    for (const { path, isState } of list) {
      if (!isState) {
        const parentPath = path.slice(0, path.lastIndexOf("."));
        const parent = parentPath.slice(quoteTopicNameIfNeeded(topic).length + 1);
        const group = groups.get(parentPath) ?? { topic, parent, paths: [] };
        group.paths.push(path);
        groups.set(parentPath, group);
      }
    }
    return [...groups.values()];
  });
}

/** A plot named after what its series share, so that their labels stay short. */
function signalPlot({ topic, parent, paths }: SignalGroup): Panel {
  const shared = parent === "" ? topic : `${topic}.${parent}`;
  const { type, config } = plotPanel(paths.slice(0, MAX_SERIES_PER_PLOT));
  const series = config.paths as { value: string }[];
  return {
    type,
    config: {
      ...config,
      [PANEL_TITLE_CONFIG_KEY]: shared,
      // The title already names a single series
      showLegend: series.length > 1,
      paths: series.map((path) => ({
        ...path,
        label: path.value.slice(path.value.lastIndexOf(".") + 1),
      })),
    },
  };
}

/**
 * What a recording holds at a glance: the scene in 3D, its cameras, where it was and how it moved.
 * Only panels that have something to show are added, the most telling one first, because a phone
 * opens on that one.
 */
export const OVERVIEW_TEMPLATE: LayoutTemplate = {
  id: "overview",
  build: (topics, datatypes, { isLive = false, makePanelId } = {}) => {
    const named = (schemas: ReadonlySet<string>) =>
      namesWithSchema(topics, (schema) => schemas.has(schema));

    const grid = pickGrid(named(GRID_DATATYPES));
    const clouds = pickClouds(named(CLOUD_DATATYPES));
    const objects = namesWithSchema(
      topics,
      (schema) =>
        SCENE_DATATYPES.has(schema) &&
        !CLOUD_DATATYPES.has(schema) &&
        !GRID_DATATYPES.has(schema) &&
        // The same scans as a cloud, which costs less to draw
        !(clouds.length > 0 && ros.VELODYNE_SCAN_DATATYPES.has(schema)),
    );
    const tf = named(TF_DATATYPES);
    const placed = [...clouds, ...(grid != undefined ? [grid] : []), ...objects];
    const scene = placed.length > 0 ? placed : named(ODOMETRY_DATATYPES);
    const model = topics.filter((topic) => topic.name === "/robot_description");

    const cameras = pickCameras(
      namesWithSchema(topics, (schema) => imageKind(schema) != undefined).map((name) => ({
        name,
        isRaw: isRawImage(topics.find((topic) => topic.name === name)?.schemaName ?? ""),
      })),
      { withRaw: !isLive },
    );
    const places = namesWithSchema(topics, isPlaceSchema);
    const logs = named(LOG_DATATYPES);
    const diag = namesWithSchema(topics, (schema) => DIAGNOSTIC_DATATYPES.includes(schema));

    const byTopic = signalsByTopic(topics, datatypes);
    const hasScene = scene.length > 0 || tf.length > 0;
    const isVisual = hasScene || cameras.length > 0 || places.length > 0;
    const plots = pickSignals(groupSignals(byTopic), isVisual ? 2 : MAX_PLOTS);
    const states = isVisual
      ? []
      : byTopic
          .flatMap((entry) =>
            entry.signals
              .filter((s) => s.isState && !s.isText)
              .map(({ path }) => ({ topic: entry.topic, path })),
          )
          .slice(0, MAX_STATE_PATHS);
    let raw: string[] = [];

    const data = makeLayout((add) => {
      const scenePanel = hasScene
        ? add({
            type: "3D",
            config: {
              framesFirstData: true,
              // Something to stand on, where no scan or map shows the ground
              ...(clouds.length === 0 && grid == undefined && { layers: DEFAULT_GRID_LAYERS }),
              topics: Object.fromEntries(
                [...scene, ...model.map((topic) => topic.name)].map((name) => [
                  name,
                  { visible: true },
                ]),
              ),
            },
          })
        : undefined;
      const cameraPanel =
        cameras.length > 1
          ? add({
              type: "CameraGrid",
              config: { tiles: cameras.map(makeTile) },
            })
          : cameras[0] != undefined
            ? add({
                type: "Image",
                config: { imageMode: { imageTopic: cameras[0] } },
              })
            : undefined;
      // The map shows every GPS topic unless the user hides it.
      const mapPanel = places.length > 0 ? add({ type: "map", config: {} }) : undefined;
      const plotPanels = plots.map((group) => add(signalPlot(group)));
      const messagePanels = [
        diag.length > 0 ? add({ type: "DiagnosticSummary", config: {} }) : undefined,
        logs.length > 0 ? add({ type: "RosOut", config: {} }) : undefined,
      ].filter((panel) => panel != undefined);
      const [main, ...others] = [scenePanel, cameraPanel, mapPanel].filter(
        (panel) => panel != undefined,
      );

      if (main) {
        // One wide strip below, the rest a tab away
        const strip = tabs(add, [...plotPanels, ...messagePanels]);
        return split(
          "column",
          [split("row", [main, split("column", others)], [62, 38]), strip],
          [70, 30],
        );
      }
      if (plotPanels.length > 0 || states.length > 0) {
        return split(
          "row",
          [
            split("column", plotPanels),
            split("column", [
              states.length > 0
                ? add({
                    type: "StateTransitions",
                    config: {
                      paths: states.map(({ path }) => ({
                        value: path,
                        timestampMethod: "receiveTime",
                      })),
                    },
                  })
                : undefined,
              tabs(add, messagePanels),
            ]),
          ],
          [62, 38],
        );
      }
      if (messagePanels.length > 0) {
        return split("column", messagePanels);
      }
      const first = topics[0];
      raw = first ? [first.name] : [];
      return add({
        type: "RawMessages",
        config: first ? { topicPath: quoteTopicNameIfNeeded(first.name) } : {},
      });
    }, makePanelId);
    return result(
      data,
      scene,
      tf,
      cameras,
      places,
      [...plots, ...states].map(({ topic }) => topic),
      diag,
      logs,
      raw,
    );
  },
};

/** Whether a layout shows nothing but messages as text, for want of anything better. */
export function isBareOverview(layout: LayoutData): boolean {
  return Object.keys(layout.configById).every((id) =>
    ["DiagnosticSummary", "RosOut", "RawMessages"].includes(getPanelTypeFromId(id)),
  );
}

/**
 * Whether a layout has nothing to show from these topics: no panel reads one, and none is set up
 * for one either, which counts for the panels behind other tabs. Transforms alone are no picture.
 */
export function showsNothingFrom(
  layout: LayoutData,
  subscribedTopics: ReadonlySet<string>,
  topics: readonly TemplateTopic[],
): boolean {
  const configs = JSON.stringify(layout.configById) ?? "";
  return topics.every(
    ({ name, schemaName }) =>
      (schemaName != undefined && TF_DATATYPES.has(schemaName)) ||
      !(
        subscribedTopics.has(name) ||
        // The name itself, not a longer one that contains it
        new RegExp(`(?<![\\w/-])${_.escapeRegExp(name)}(?![\\w/-])`).test(configs)
      ),
  );
}

/**
 * The overview for the automatic layout. Its panel ids are the same every time, so a reload or the
 * next recording finds the panel that was selected or shown on a phone.
 */
export function automaticLayout(
  topics: readonly TemplateTopic[],
  datatypes: Immutable<RosDatatypes>,
  { isLive }: { isLive: boolean },
): LayoutData {
  const counts = new Map<string, number>();
  const makePanelId = (type: string) => {
    const count = (counts.get(type) ?? 0) + 1;
    counts.set(type, count);
    return `${type}!auto${count}`;
  };
  return OVERVIEW_TEMPLATE.build(topics, datatypes, { isLive, makePanelId }).data;
}

export const LAYOUT_TEMPLATES: readonly LayoutTemplate[] = [
  OVERVIEW_TEMPLATE,
  camera,
  navigation,
  diagnostics,
  signals,
];
