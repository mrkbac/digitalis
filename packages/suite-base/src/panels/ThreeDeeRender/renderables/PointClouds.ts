// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Time, toNanoSec } from "@foxglove/rostime";
import { NumericType, PointCloud } from "@foxglove/schemas";
import * as _ from "lodash-es";
import * as THREE from "three/webgpu";

import {
  filterFrames,
  type PointFrames,
  pointLayout,
  type PointLayout,
  type MessagePathFilter,
  type PointMask,
  comparisonInFrame,
  pointComparisons,
  pointNumbers,
} from "@digitalis/message-path";
import { SettingsTreeAction } from "@digitalis/suite";
import {
  followComputedPointField,
  parseComputedPointFields,
  parseComputedPointFilter,
  type ComputedPointField,
} from "@digitalis/suite-base/components/MessagePathSyntax/computedPointFields";
import { fillInGlobalVariablesInFilter } from "@digitalis/suite-base/components/MessagePathSyntax/useCachedGetMessagePathDataItems";
import type { GlobalVariables } from "@digitalis/suite-base/hooks/useGlobalVariables";
import { DynamicBufferGeometry } from "@digitalis/suite-base/panels/ThreeDeeRender/DynamicBufferGeometry";
import { ElasticCapacity } from "@digitalis/suite-base/panels/ThreeDeeRender/ElasticCapacity";
import {
  createGeometry,
  createPointBuffers,
  disposePointBuffers,
  pointCloudColorEncoding,
  pointStyle,
  DECAY_HISTORY_LIMITS,
  STIXEL_HISTORY_LIMITS,
  RenderObjectHistory,
  placeScans,
  type PointBuffers,
  heldHistory,
  keepRingForSeek,
  notePlayedScan,
  KeptHistories,
  pointDecodeKey,
  type DecayHistoryIngest,
  type PlayedScans,
  type ScanEntry,
  PointsRenderable,
  DECAY_LIMITED,
  keepDecayingTopics,
  pointDecayTime,
  updateDecayRing,
  isSameRecord,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/pointExtensionUtils";
import {
  colorFieldComputedPrefix,
  isIntensityField,
} from "@digitalis/suite-base/panels/ThreeDeeRender/settingsNodes/colorMode";
import {
  DEFAULT_DECAY_MAX_POINTS_MILLIONS,
  DEFAULT_POINT_SETTINGS,
  DEFAULT_SPEED_ARROW_SECONDS,
  LayerSettingsPointExtension,
  POINT_CLOUD_REQUIRED_FIELDS,
  pointCloudColorCamera,
  type PointCloudCameraSettings,
  pointCloudSettingsNode,
  speedFieldOf,
  type SpeedArrowSettings,
} from "@digitalis/suite-base/panels/ThreeDeeRender/settingsNodes/topics";
import type { MessageEvent, RosObject, RosValue } from "@digitalis/suite-base/players/types";

import type { AnyRendererSubscription } from "../IRenderer";
import { BaseUserData, ChildUserData, Renderable } from "../Renderable";
import type { Renderer } from "../Renderer";
import { PartialMessage, PartialMessageEvent, SceneExtension } from "../SceneExtension";
import { SettingsTreeEntry, SettingsTreeNodeWithActionHandler } from "../SettingsManager";
import { POINTCLOUD_DATATYPES as FOXGLOVE_POINTCLOUD_DATATYPES } from "../foxglove";
import { sameBytes } from "../math";
import {
  normalizeByteArray,
  normalizeHeader,
  normalizeTime,
  normalizePose,
  numericTypeToPointFieldType,
} from "../normalizeMessages";
import {
  PointCloud2,
  POINTCLOUD_DATATYPES as ROS_POINTCLOUD_DATATYPES,
  PointField,
  PointFieldType,
} from "../ros";
import { topicIsConvertibleToSchema } from "../topicIsConvertibleToSchema";
import { makePose, Pose } from "../transforms";
import { normalizePackedElementField } from "./FoxgloveGrid";
import { ALL_SUPPORTED_IMAGE_SCHEMAS } from "./ImageMode/schemas";
import { Images } from "./Images";
import {
  autoSelectColorSettings,
  colorHasTransparency,
  getColorConverter,
  writeColor,
} from "./colorMode";
import {
  type ColorRamp,
  createColorRamp,
  type ValueRange,
  valueRangeOf,
  writeRampColors,
} from "./pointClouds/ColorRamps";
import {
  DecayPointRing,
  type ReadScanSource,
  type RingArrows,
  type RingColoring,
  type RingScanInfo,
} from "./pointClouds/DecayPointRing";
import { KeptSources, type ScanSource } from "./pointClouds/ScanSource";
import { OWN_ORIGIN } from "./pointClouds/SpeedArrows";
import type { TimeSpan } from "./pointClouds/TimeSpans";
import {
  applyCameraFallback,
  paintPointColors,
  type PointCloudCameraFrame,
} from "./pointClouds/cameraColor";
import { FieldReader, getReader, isSupportedField } from "./pointClouds/fieldReaders";
import {
  isRelativeTo,
  createPointFilter,
  isPointVisible,
  pointFilterMask,
  shaderFieldsOf,
  type PointFilter,
} from "./pointClouds/pointFilter";
import { findFramesIn, fitsShaderFrames, isSameFrames } from "./pointClouds/pointFrames";
import { missingTransformMessage, MISSING_TRANSFORM } from "./transforms";

type PointCloudFieldReaders = {
  xReader: FieldReader;
  yReader: FieldReader;
  zReader: FieldReader;
  packedColorReader: FieldReader;
  redReader: FieldReader;
  greenReader: FieldReader;
  blueReader: FieldReader;
  alphaReader: FieldReader;
  /** Byte offsets of x/y/z when all three are 4-byte aligned float32, enabling a typed-array fast path */
  float32XyzOffsets: [number, number, number] | undefined;
};

type LayerSettingsPointClouds = LayerSettingsPointExtension &
  PointCloudCameraSettings &
  SpeedArrowSettings & {
    stixelsEnabled: boolean;
    colorFieldComputed: "distance" | undefined;
    /** Filters of a message path, like `{intensity>10}`: only points they match are drawn */
    pointFilter?: string;
    /** Fields to color by and to filter, like `distance = @norm; height = z.@add(1.8)` */
    computedFields?: string;
    /** Limit on accumulated decay points, in millions; DEFAULT_DECAY_MAX_POINTS_MILLIONS if unset */
    decayMaxPoints?: number;
  };

/** The decay point budget for these settings, in points */
function decayMaxPoints(settings: LayerSettingsPointClouds): number {
  const millions = settings.decayMaxPoints;
  return millions != undefined && Number.isFinite(millions) && millions > 0
    ? Math.round(millions * 1e6)
    : DEFAULT_DECAY_MAX_POINTS_MILLIONS * 1e6;
}

/** Stixels draw two vertices per point: the budget that covers the same decay window as the points */
function stixelMaxVertices(settings: LayerSettingsPointClouds): number {
  return 2 * decayMaxPoints(settings);
}

const DEFAULT_SETTINGS = {
  ...DEFAULT_POINT_SETTINGS,
  stixelsEnabled: false,
  colorFieldComputed: undefined,
};

type PointCloudHistoryUserData = BaseUserData & {
  settings: LayerSettingsPointClouds;
  topic: string;
  latestPointCloud: PointCloud | PointCloud2;
  historyOnly?: boolean;
  recordId?: string;
  latestOriginalMessage: Record<string, RosValue> | undefined;
  stixelMaterial: THREE.LineBasicMaterial;
};

const ALL_POINTCLOUD_DATATYPES = new Set<string>([
  ...FOXGLOVE_POINTCLOUD_DATATYPES,
  ...ROS_POINTCLOUD_DATATYPES,
]);

function setColorFieldComputed(settings: LayerSettingsPointClouds): void {
  if (settings.colorField === colorFieldComputedPrefix + "distance") {
    settings.colorFieldComputed = "distance";
  }
}

function hideUnpaintedPoints(settings: LayerSettingsPointClouds): boolean {
  return (
    settings.hideUnpaintedCameraPoints === true &&
    (settings.colorFromCamera ?? settings.colorCameraTopic != undefined)
  );
}

const INVALID_COMPUTED_FIELD = "INVALID_COMPUTED_FIELD";
const INVALID_POINT_FILTER = "INVALID_POINT_FILTER";
const INVALID_POINTCLOUD = "INVALID_POINTCLOUD";
const MISSING_FILTER_FRAME = "MISSING_FILTER_FRAME";
const MISSING_SENSOR_FRAME = "MISSING_SENSOR_FRAME";
const CAMERA_DECODE_WAIT_MS = 120;
const MAX_WAITING_SCANS = 16;
const tempCameraPose = makePose();

type ScanSources = {
  kept?: KeptSources;
  readSource?: ReadScanSource;
  /** The computed fields the topic has now */
  computedFields?: () => readonly ComputedPointField[];
};

type CloudArrows = RingArrows & {
  speedsOfCloud: (cloud: PointCloud | PointCloud2, frames: PointFrames) => Float64Array;
};

/** Finds the frames `names` for a cloud that is not in a history */
type FindCloudFrames = (cloud: PointCloud | PointCloud2, names: readonly string[]) => PointFrames;

function findCloudFramesIn(renderer: Renderer): FindCloudFrames {
  const findFrames = findFramesIn(renderer);
  return (cloud, names) =>
    findFrames(
      {
        pose: getPose(cloud),
        frameId: renderer.normalizeFrameId(getFrameId(cloud)),
        messageTime: toNanoSec(getTimestamp(cloud)),
      },
      names,
    );
}

type WaitingScan = {
  pointCloud: PointCloud | PointCloud2;
  originalMessage: RosObject;
  receiveTime: bigint;
  deadline: number;
  recordId: string | undefined;
};

const tempColor = { r: 0, g: 0, b: 0, a: 0 };
const tempFieldReaders: PointCloudFieldReaders = {
  xReader: zeroReader,
  yReader: zeroReader,
  zReader: zeroReader,
  packedColorReader: zeroReader,
  redReader: zeroReader,
  greenReader: zeroReader,
  blueReader: zeroReader,
  alphaReader: zeroReader,
  float32XyzOffsets: undefined,
};

type PointCloudUserData = ChildUserData & {
  pointCloud: PointCloud | PointCloud2;
  originalMessage: Record<string, RosValue> | undefined;
};

class PointCloudRenderable extends PointsRenderable<PointCloudUserData> {
  public computedFields: readonly ComputedPointField[] = [];
  readonly #findFrames: FindCloudFrames;
  /** What the geometry buffers currently hold, to skip re-decoding unchanged data */
  public decoded: { pointCloud: PointCloud | PointCloud2; key: string } | undefined;

  public constructor(
    name: string,
    userData: PointCloudUserData,
    buffers: PointBuffers,
    findFrames: FindCloudFrames,
  ) {
    super(name, userData, buffers);
    this.#findFrames = findFrames;
  }

  public override details(): Record<string, RosValue> {
    return this.userData.originalMessage ?? {};
  }

  public override instanceDetails(instanceId: number): Record<string, RosValue> | undefined {
    const { pointCloud } = this.userData;
    return pointDetails(pointCloud, instanceId, this.computedFields, this.#findFrames);
  }
}

/** The values of all fields of a point; undefined if the cloud has fewer points */
function pointDetails(
  pointCloud: PointCloud | PointCloud2,
  index: number,
  computed: readonly ComputedPointField[],
  findFrames: FindCloudFrames,
): Record<string, RosValue> | undefined {
  const { data } = pointCloud;
  const stride = getStride(pointCloud);
  if ((index + 1) * stride > data.byteLength) {
    return undefined;
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const details: Record<string, RosValue> = {};
  for (const field of pointCloud.fields) {
    const reader = getReader(field, stride);
    if (reader) {
      details[field.name] = reader(view, index * stride);
    }
  }
  if (computed.length > 0) {
    const layout = filterLayout(pointCloud);
    const frames = findFrames(pointCloud, filterFrames(computed.map(({ number }) => number)));
    for (const { name, number } of computed) {
      details[name] = pointNumbers(layout, number, { first: index, count: 1, frames })[0];
    }
  }
  return details;
}

function cloudSource(
  pointCloud: PointCloud | PointCloud2,
  message: RosObject,
  computedFields: () => readonly ComputedPointField[],
  findFrames: FindCloudFrames,
): ScanSource {
  return {
    message,
    payload: pointCloud.data,
    pointDetails: (index) => pointDetails(pointCloud, index, computedFields(), findFrames),
    layout: () => filterLayout(pointCloud),
  };
}

function normalizeCloudEvent(messageEvent: MessageEvent): PointCloud | PointCloud2 {
  return ROS_POINTCLOUD_DATATYPES.has(messageEvent.schemaName)
    ? normalizePointCloud2(messageEvent.message as PartialMessage<PointCloud2>)
    : normalizePointCloud(messageEvent.message as PartialMessage<PointCloud>);
}

function normalizeCloudMessage(message: RosObject): PointCloud | PointCloud2 {
  return "header" in message ? normalizePointCloud2(message) : normalizePointCloud(message);
}

/** Types with numbers that float32 can't hold */
const PRECISE_ROS_TYPES = new Set([
  PointFieldType.INT32,
  PointFieldType.UINT32,
  PointFieldType.FLOAT64,
]);
const PRECISE_TYPES = new Set([NumericType.INT32, NumericType.UINT32, NumericType.FLOAT64]);

const POSITION_FIELDS = ["x", "y", "z"].map((name, index) => ({
  name,
  offset: index * 4,
  type: NumericType.FLOAT32,
}));

/** What is left of a scan whose message is gone: a cloud of its positions */
function positionCloud(positions: Float32Array): PointCloud {
  return {
    timestamp: { sec: 0, nsec: 0 },
    frame_id: "",
    pose: makePose(),
    point_stride: 12,
    fields: POSITION_FIELDS,
    data: new Uint8Array(positions.buffer, positions.byteOffset, positions.byteLength),
  };
}

/** Whether the positions of points are enough to color them, for clouds with the fields `names` */
function isColoredByPosition(
  settings: LayerSettingsPointClouds,
  names: ReadonlySet<string>,
  computed: MessagePathFilter | undefined,
): boolean {
  const { colorMode, colorField, colorFieldComputed } = settings;
  if (colorMode === "flat") {
    return true;
  }
  if (colorMode !== "colormap" && colorMode !== "gradient") {
    return false;
  }
  const isPosition = (name: string) =>
    names.has(name) && POSITION_FIELDS.some((field) => field.name === name);
  if (computed) {
    return pointComparisons(computed).every(
      (read) =>
        comparisonInFrame(read) != undefined || // only positions are known in other frames
        (read.path.length > 0 &&
          read.path.every(isPosition) &&
          (read.modifiers ?? []).every(
            (part) => part.type === "modifier" && part.args.every((arg) => typeof arg === "number"),
          )),
    );
  }
  return colorFieldComputed === "distance" || (colorField != undefined && isPosition(colorField));
}

export class PointCloudHistoryRenderable extends Renderable<PointCloudHistoryUserData> {
  public override pickable = false; // Picking happens on child renderables
  /** The latest scan, drawn and picked as a regular renderable */
  #latest: ScanEntry<PointCloudRenderable>;
  #stixelsHistory: RenderObjectHistory<StixelsRenderable>;
  /**
   * With a decay time, scans older than the latest accumulate here. The latest stays a regular
   * PointCloudRenderable, so picking it still shows the message and per-point fields.
   */
  #decayRing: DecayPointRing | undefined;
  /** Decodes scans older than the latest before they are copied into the ring */
  #scratch: DynamicBufferGeometry | undefined;
  // Whether a read-back scan used #scratch since the last frame
  #scratchUsed = false;
  #latestUnpaintedColors: Uint8Array | undefined;
  #latestPaintedPoints: Uint8Array | undefined;
  #latestCameraFrame: PointCloudCameraFrame | undefined;
  #latestProjectionAttempt: { version: number; fixedFrameId: string | undefined } | undefined;
  #historyProjectionAttempt: { version: number; fixedFrameId: string | undefined } | undefined;
  public waitingToRepaint = false;
  /** The last valid filter, which stays while another one is being typed */
  #filter: PointFilter | undefined;
  /** The fields of `settings.computedFields`, as written and with their variables filled in */
  #computed: { text: string; names: string; fields: readonly ComputedPointField[] } | undefined;
  #filledComputed: readonly ComputedPointField[] = [];
  /** For the sources of scans, which can outlast this renderable through a seek */
  readonly #computedFields: () => readonly ComputedPointField[];
  /** What `#filter` was made from */
  #filterInput: { text: string; fields: string; variables: unknown } | undefined;
  #latestMask: PointMask | undefined;
  /** How the speeds were last found, for clouds that lack the field, e.g. empty ones */
  #speed: { setting: string; number: MessagePathFilter } | undefined;
  readonly #findFrames: FindCloudFrames;
  /** The other frames that the filter and color of the latest scan use, as they were applied */
  #latestFrames: PointFrames = new Map();
  #needsStixels = false;
  #filteredScan:
    | {
        pointCloud: PointCloud | PointCloud2;
        filter: PointFilter | undefined;
        frames: PointFrames;
      }
    | undefined;
  readonly #sources: ScanSources;
  /** Unset while only read-back scans are drawn */
  public played: PlayedScans | undefined;

  /** `buffers`: taken from an earlier renderable of this topic, see takeBuffers */
  public constructor(
    topic: string,
    renderer: Renderer,
    userData: PointCloudHistoryUserData,
    buffers?: PointBuffers,
    /** How to look up the messages of older scans, see DecayPointRing */
    sources: ScanSources = {},
    /** Older scans kept through a seek */
    decayRing?: DecayPointRing,
  ) {
    super(topic, renderer, userData);
    this.#sources = sources;
    this.#findFrames = findCloudFramesIn(renderer);
    this.#computedFields = sources.computedFields ?? (() => this.#filledComputed);
    this.#decayRing = decayRing;
    if (decayRing) {
      this.add(decayRing);
    }

    const isDecay = userData.settings.decayTime > 0;
    // Rewritten by every message, also with a decay time (older scans are copied to the ring)
    const latestBuffers =
      buffers ?? createPointBuffers(topic, createGeometry(topic, THREE.DynamicDrawUsage));
    latestBuffers.geometry.resize(0);

    const points = new PointCloudRenderable(
      topic,
      {
        pose: getPose(userData.latestPointCloud),
        topic,
        pointCloud: userData.latestPointCloud,
        originalMessage: userData.latestOriginalMessage,
      },
      latestBuffers,
      this.#findFrames,
    );
    points.setStyle(pointStyle(userData.settings));
    this.#latest = {
      messageTime: userData.messageTime,
      receiveTime: userData.receiveTime,
      frameId: userData.frameId,
      renderable: points,
    };
    this.add(points);

    const stixelGeometry = createStixelGeometry(
      topic,
      isDecay ? THREE.StaticDrawUsage : THREE.DynamicDrawUsage,
    );
    const stixels = new StixelsRenderable(
      topic,
      {
        pose: getPose(userData.latestPointCloud),
        topic,
      },
      stixelGeometry,
      userData.stixelMaterial,
    );
    this.#stixelsHistory = new RenderObjectHistory({
      initial: {
        messageTime: userData.messageTime,
        receiveTime: userData.receiveTime,
        frameId: userData.frameId,
        renderable: stixels,
      },
      parentRenderable: this,
      renderer,
      limits: STIXEL_HISTORY_LIMITS, // maxPoints set before each trim
    });

    this.add(stixels);
  }

  public computedFields(): readonly ComputedPointField[] {
    return this.#filledComputed;
  }

  /** The buffers of the latest scan, for the renderable that replaces this one. Dispose it next. */
  public takeBuffers(): PointBuffers {
    return this.#latest.renderable.takeBuffers();
  }

  public override dispose(): void {
    this.userData.latestOriginalMessage = undefined;
    this.userData.stixelMaterial.dispose();
    this.#latest.renderable.dispose();
    this.#stixelsHistory.dispose();
    this.#decayRing?.dispose();
    this.#scratch?.dispose();
    this.renderer.settings.errors.remove(this.userData.settingsPath, DECAY_LIMITED);
    this.renderer.settings.errors.remove(this.userData.settingsPath, INVALID_POINT_FILTER);
    this.renderer.settings.errors.remove(this.userData.settingsPath, INVALID_COMPUTED_FIELD);
    this.renderer.settings.errors.remove(this.userData.settingsPath, MISSING_FILTER_FRAME);
    this.renderer.settings.errors.remove(this.userData.settingsPath, MISSING_SENSOR_FRAME);
    super.dispose();
  }

  /** The older scans, for the renderable that replaces this one after a seek, if they still hold */
  public takeHistory(): DecayPointRing | undefined {
    const { settings } = this.userData;
    const ring = this.#decayRing;
    const { decoded, geometry } = this.#latest.renderable;
    if (
      !ring ||
      !this.played ||
      !decoded ||
      settings.stixelsEnabled ||
      // Painted by the picture at the playhead
      pointCloudColorCamera(settings) != undefined ||
      !keepRingForSeek(this.renderer, ring, {
        settings,
        latest: this.#latest,
        latestPoints: geometry.drawRange.count,
        played: this.played,
        decodeKey: this.#ringDecodeKey(settings),
        pushLatest: () => {
          this.#pushLatest(ring);
        },
      })
    ) {
      return undefined;
    }
    this.remove(ring);
    this.#decayRing = undefined;
    return ring;
  }

  public decayRing(): DecayPointRing | undefined {
    return this.#decayRing;
  }

  /** Whether older scans must be read again to filter or color them */
  public needsHistory(): boolean {
    return (
      this.#needsStixels || this.#hasOldStixelColors() || this.#decayRing?.needsSources() === true
    );
  }

  /** Reads the computed fields in `settings`, for clouds with the fields `names` */
  #updateComputedFields(settings: LayerSettingsPointClouds, names: readonly string[]): void {
    const text = settings.computedFields ?? "";
    const input = { text, names: names.join("\n") };
    if (this.#computed?.text !== text || this.#computed.names !== input.names) {
      const { computed, problem } = parseComputedPointFields(text, names, this.userData.topic);
      const { errors } = this.renderer.settings;
      if (problem) {
        errors.add(this.userData.settingsPath, INVALID_COMPUTED_FIELD, problem.message);
      } else if (this.#computed) {
        errors.remove(this.userData.settingsPath, INVALID_COMPUTED_FIELD);
      }
      this.#computed = { ...input, fields: computed };
    }
    const variables: GlobalVariables = Object.fromEntries(this.renderer.variables);
    this.#filledComputed = this.#computed.fields.map((field) => ({
      ...field,
      number: fillInGlobalVariablesInFilter(field.number, variables),
    }));
    this.#latest.renderable.computedFields = this.#filledComputed;
  }

  /** The filter in `settings`, for clouds with the fields of `pointCloud` */
  #updateFilter(
    settings: LayerSettingsPointClouds,
    pointCloud: PointCloud | PointCloud2,
  ): PointFilter | undefined {
    const names = pointCloud.fields.filter(isSupportedField).map(({ name }) => name);
    if (settings.computedFields || this.#computed) {
      this.#updateComputedFields(settings, names);
    }
    const computed = this.#computed?.fields ?? [];
    const filterText = settings.pointFilter ?? "";
    const text = computed.length > 0 ? `${filterText} ${settings.computedFields}` : filterText;
    if (filterText === "" && !this.#filterInput && this.#decayRing?.isFiltered() !== true) {
      return undefined;
    }
    const { variables } = this.renderer;
    const { columns } = filterLayout(pointCloud);
    // Stixels are lines made on the CPU, which then has to know the points anyway
    const usesGpu = !settings.stixelsEnabled;
    const shaderFields = usesGpu ? shaderFieldsOf(columns) : undefined;
    const types = names.map((name) => `${name} ${columns.get(name)?.type ?? ""}`).join("\n");
    const fields = `${usesGpu ? "GPU" : "CPU"}\n${types}`;
    const input = { text, fields, variables };
    const last = this.#filterInput;
    if (last?.text === text && last.fields === fields && last.variables === variables) {
      return this.#filter;
    }
    const previous = this.#filter?.key;
    const parsed = parseComputedPointFilter(filterText, names, computed, this.userData.topic);
    const { errors } = this.renderer.settings;
    if (parsed.problem) {
      const message = `Filter not applied: ${parsed.problem.message}`;
      errors.add(this.userData.settingsPath, INVALID_POINT_FILTER, message);
    } else {
      errors.remove(this.userData.settingsPath, INVALID_POINT_FILTER);
      this.#filter = createPointFilter(text, parsed.filters, variables, columns, shaderFields);
    }
    this.#filterInput = filterText === "" ? undefined : input;
    this.#decayRing?.setFilter(this.#filter);
    if (settings.stixelsEnabled && previous !== this.#filter?.key) {
      this.#dropOlderStixels(settings);
    }
    return this.#filter;
  }

  /** Stixels keep only the lines they draw, so a filter needs older ones to be read again */
  #dropOlderStixels(settings: LayerSettingsPointClouds): void {
    this.#stixelsHistory.clearHistory();
    this.#needsStixels = settings.decayTime > 0;
  }

  public applySettings(settings: LayerSettingsPointClouds): void {
    const cameraTopic = pointCloudColorCamera(settings);
    const cameraChanged =
      pointCloudColorCamera(this.userData.settings) !== cameraTopic ||
      (cameraTopic != undefined &&
        (this.userData.settings.cameraColorProjection ?? "raw") !==
          (settings.cameraColorProjection ?? "raw"));
    if (cameraChanged) {
      this.#decayRing?.recolor();
      this.#stixelsHistory.forEach(({ renderable }) => {
        renderable.recolor();
      });
      this.waitingToRepaint = cameraTopic != undefined;
      this.#historyProjectionAttempt = undefined;
    }
    const hide = hideUnpaintedPoints(settings);
    const wasHidden = hideUnpaintedPoints(this.userData.settings);
    if (hide !== wasHidden || (cameraChanged && hide)) {
      this.#decayRing?.updateCameraFallback({ hide });
      this.#stixelsHistory.forEach(({ renderable }) => {
        renderable.updateCameraFallback({ hide });
      });
    }
    if (this.userData.historyOnly === true) {
      this.userData.settings = settings;
      setColorFieldComputed(settings);
      this.#updateFilter(settings, this.userData.latestPointCloud);
      this.#decayRing?.setColoring(this.#coloring(settings));
      this.#decayRing?.setArrows(this.#arrows(settings));
      this.#decayRing?.setStyle(pointStyle(settings), { preserveColors: true });
      this.#updateStixelMaterial(settings);
      return;
    }
    this.updatePointCloud(
      this.userData.latestPointCloud,
      this.userData.latestOriginalMessage,
      settings,
      this.userData.receiveTime,
      cameraChanged ? undefined : this.#latestCameraFrame,
    );
  }

  public repaintFromCamera(camera: PointCloudCameraFrame): void {
    const { transformTree, fixedFrameId } = this.renderer;
    const previous = this.#historyProjectionAttempt;
    if (
      previous &&
      previous.version === transformTree.version &&
      previous.fixedFrameId === fixedFrameId
    ) {
      return;
    }
    this.waitingToRepaint = false;
    this.#historyProjectionAttempt = undefined;
    const { settings, latestPointCloud, latestOriginalMessage, receiveTime } = this.userData;
    const paint = (
      scan: RingScanInfo,
      positions: Float32Array,
      colors: Uint8Array,
      count: number,
      paintedPoints: Uint8Array,
    ) => {
      const pose = transformTree.apply(
        tempCameraPose,
        scan.pose,
        camera.frameId,
        fixedFrameId,
        scan.frameId,
        camera.time,
        scan.messageTime,
      );
      if (!pose) {
        this.waitingToRepaint = true;
        this.#historyProjectionAttempt ??= { version: transformTree.version, fixedFrameId };
      } else {
        paintPointColors(
          positions,
          colors,
          count,
          camera,
          pose,
          pointCloudColorEncoding(settings),
          paintedPoints,
        );
      }
    };
    const hide = hideUnpaintedPoints(settings);
    this.#decayRing?.recolor(paint, { hideUnpainted: hide });
    this.#stixelsHistory.forEach((entry) => {
      const { renderable } = entry;
      renderable.recolor((positions, colors, count, painted) => {
        paint({ ...entry, pose: renderable.userData.pose }, positions, colors, count, painted);
      });
      if (hide) {
        renderable.updateCameraFallback({ hide });
      }
    });
    if (this.userData.historyOnly !== true) {
      this.updatePointCloud(latestPointCloud, latestOriginalMessage, settings, receiveTime, camera);
    }
  }

  public updatePointCloud(
    this: PointCloudHistoryRenderable,
    pointCloud: PointCloud | PointCloud2,
    originalMessage: RosObject | undefined,
    settings: LayerSettingsPointClouds,
    receiveTime: bigint,
    cameraFrame?: PointCloudCameraFrame,
  ): void {
    this.#latestCameraFrame = cameraFrame;
    this.#latestProjectionAttempt = undefined;
    const messageTime = toNanoSec(getTimestamp(pointCloud));
    this.userData.receiveTime = receiveTime;
    this.userData.messageTime = messageTime;
    this.userData.frameId = this.renderer.normalizeFrameId(getFrameId(pointCloud));
    this.userData.latestPointCloud = pointCloud;
    this.userData.latestOriginalMessage = originalMessage;

    const prevSettings = this.userData.settings;
    const prevIsDecay = prevSettings.decayTime > 0;
    this.userData.settings = settings;

    const stixelsHistory = this.#stixelsHistory;
    const style = pointStyle(settings);
    this.#latest.renderable.setStyle(style);
    this.#decayRing?.setStyle(style, { preserveColors: true });
    this.#updateStixelMaterial(settings);

    setColorFieldComputed(settings);

    const stixelsEnabledChanged = prevSettings.stixelsEnabled !== settings.stixelsEnabled;
    // when stixels are switched off we can clear its history
    if (!settings.stixelsEnabled && stixelsEnabledChanged) {
      stixelsHistory.clearHistory();
    }

    if (
      !this.#validatePointCloud(pointCloud) ||
      // Parse the fields and create typed readers for x/y/z and color
      !this.#getPointCloudFieldReaders(tempFieldReaders, pointCloud, settings)
    ) {
      this.#decayRing?.setColoring(this.#coloring(settings));
      this.#decayRing?.setArrows(this.#arrows(settings));
      return;
    }
    // A clean cloud clears the previous message's error (only then, so a cloud that keeps
    // failing or warning doesn't remove and re-add it on every message)
    if (!this.#warned) {
      this.renderer.settings.errors.removeFromTopic(this.userData.topic, INVALID_POINTCLOUD);
    }

    if (this.userData.recordId != undefined) {
      this.#decayRing?.removeRecord(this.userData.recordId);
      if (settings.stixelsEnabled) {
        stixelsHistory.removeOlderRecord(this.userData.recordId);
      }
    }
    const latestPointsEntry = this.#latest;
    latestPointsEntry.receiveTime = receiveTime;
    latestPointsEntry.messageTime = messageTime;
    latestPointsEntry.recordId = this.userData.recordId;
    latestPointsEntry.frameId = this.userData.frameId;
    latestPointsEntry.renderable.userData.pose = getPose(pointCloud);
    latestPointsEntry.renderable.userData.pointCloud = pointCloud;
    latestPointsEntry.renderable.userData.originalMessage = originalMessage;
    latestPointsEntry.renderable.userData.messageTime = messageTime;

    const pointCount = Math.trunc(pointCloud.data.length / getStride(pointCloud));
    const latestPoints = latestPointsEntry.renderable;
    const filter = this.#updateFilter(settings, pointCloud);
    const frames = this.#findFrames(pointCloud, this.#frameNames(settings));
    this.#latestFrames = frames;
    this.#decayRing?.setColoring(this.#coloring(settings));
    this.#decayRing?.setArrows(this.#arrows(settings));
    const filtered = this.#filteredScan;
    if (
      filtered?.pointCloud !== pointCloud ||
      filtered.filter !== filter ||
      !isSameFrames(filtered.frames, frames)
    ) {
      this.#filteredScan = { pointCloud, filter, frames };
      if (filter?.shader && fitsShaderFrames(filter.shader, frames)) {
        this.#latestMask = undefined;
        latestPoints.setFilter(filter.shader, {
          cloud: pointCloud,
          layout: filterLayout(pointCloud),
          frames,
          cpuMask: _.once(() => filterMask(filter, pointCloud, frames)),
        });
      } else {
        this.#latestMask = filterMask(filter, pointCloud, frames);
        latestPoints.setMask(this.#latestMask);
      }
    }
    latestPointsEntry.renderable.geometry.resize(pointCount);
    const positionAttribute = latestPoints.geometry.attributes.position!;
    const colorAttribute = latestPoints.geometry.attributes.color!;

    const latestStixelEntry = stixelsHistory.latest();

    const isDecay = settings.decayTime > 0;
    if (!isDecay && prevIsDecay !== isDecay) {
      latestStixelEntry.renderable.geometry.setUsage(THREE.DynamicDrawUsage);
    }

    latestStixelEntry.receiveTime = receiveTime;
    latestStixelEntry.messageTime = messageTime;
    latestStixelEntry.recordId = this.userData.recordId;
    latestStixelEntry.renderable.userData.pose = latestPointsEntry.renderable.userData.pose;
    latestStixelEntry.frameId = this.userData.frameId;
    // An empty object still gets a shader and a draw
    latestStixelEntry.renderable.visible = settings.stixelsEnabled;
    if (settings.stixelsEnabled) {
      latestStixelEntry.renderable.geometry.resize(pointCount * 2);
    } else {
      latestStixelEntry.renderable.geometry.resize(0);
    }
    const stixelPositionAttribute = latestStixelEntry.renderable.geometry.attributes.position!;
    const stixelColorAttribute = latestStixelEntry.renderable.geometry.attributes.color!;
    // Use the fixed frame to account for motion between the scan and the camera exposure.
    const { transformTree, fixedFrameId } = this.renderer;
    const pointToCamera =
      cameraFrame == undefined
        ? undefined
        : transformTree.apply(
            tempCameraPose,
            getPose(pointCloud),
            cameraFrame.frameId,
            fixedFrameId,
            this.userData.frameId,
            cameraFrame.time,
            messageTime,
          );
    if (cameraFrame && !pointToCamera) {
      this.#latestProjectionAttempt = { version: transformTree.version, fixedFrameId };
    }

    // Settings changes that don't affect the buffers (point size, shape, decay, ...) re-submit the
    // same message; skip the full decode for those
    const colorFrames = this.#colorFrames(settings);
    const decodeKey = JSON.stringify([
      this.#ringDecodeKey(settings),
      settings.colorFieldComputed,
      settings.stixelsEnabled,
      pointCloudColorCamera(settings),
      hideUnpaintedPoints(settings),
      cameraFrame?.time.toString(),
      cameraFrame?.projection,
      pointToCamera != undefined,
      settings.stixelsEnabled ? filter?.key : undefined,
      Array.from(frames, ([name, rows]) =>
        settings.stixelsEnabled || colorFrames.includes(name) ? [name, Array.from(rows)] : [],
      ),
    ])!;
    const decoded = latestPoints.decoded;
    if (decoded?.pointCloud === pointCloud && decoded.key === decodeKey) {
      return;
    }
    latestPoints.decoded = { pointCloud, key: decodeKey };
    latestStixelEntry.renderable.colorKey = this.#ringDecodeKey(settings);

    const { unpaintedColors, paintedPoints, range } = this.#updatePointCloudBuffers(
      pointCloud,
      tempFieldReaders,
      pointCount,
      settings,
      positionAttribute,
      colorAttribute,
      stixelPositionAttribute,
      stixelColorAttribute,
      cameraFrame,
      pointToCamera,
      this.#latestMask,
      frames,
    );
    latestPoints.valueRange = range;
    this.#latestUnpaintedColors = unpaintedColors;
    this.#latestPaintedPoints = paintedPoints;
    latestStixelEntry.renderable.setCameraCoverage(unpaintedColors, paintedPoints);
  }

  #updateStixelMaterial(settings: LayerSettingsPointClouds): void {
    const current = this.userData.stixelMaterial;
    const hide = hideUnpaintedPoints(settings);
    if (
      current.alphaTest === (hide ? 1 / 255 : 0) &&
      current.transparent === (colorHasTransparency(settings) || hide)
    ) {
      return;
    }
    current.dispose();
    const material = createStixelMaterial(settings);
    this.userData.stixelMaterial = material;
    this.#stixelsHistory.forEach(({ renderable }) => {
      renderable.updateMaterial(material);
    });
  }

  public startFrame(currentTime: bigint, renderFrameId: string, fixedFrameId: string): void {
    const attempt = this.#latestProjectionAttempt;
    const isProjectable =
      attempt != undefined &&
      (attempt.version !== this.renderer.transformTree.version ||
        attempt.fixedFrameId !== this.renderer.fixedFrameId);
    if (this.userData.historyOnly !== true && (isProjectable || this.#hasNewFrames())) {
      const { latestPointCloud, latestOriginalMessage, settings, receiveTime } = this.userData;
      this.updatePointCloud(
        latestPointCloud,
        latestOriginalMessage,
        settings,
        receiveTime,
        this.#latestCameraFrame,
      );
    }
    // A history-only layer has no latest scan until playback supplies one
    const historyOnly = this.userData.historyOnly === true;
    let posesResolved =
      historyOnly ||
      placeScans(
        this.renderer,
        this.userData.settingsPath,
        [this.#latest],
        currentTime,
        renderFrameId,
        fixedFrameId,
      );
    posesResolved =
      this.#updateDecayRing(currentTime, renderFrameId, fixedFrameId) && posesResolved;
    this.#latest.renderable.updateRamp(this.#ramp(this.userData.settings), this.#decayRing);
    this.#updateLatestArrows();
    this.#latest.renderable.syncPoints();
    // A frame with no read-back scan ends the burst after a seek: don't keep its buffers
    if (!this.#scratchUsed) {
      this.#scratch?.dispose();
      this.#scratch = undefined;
    }
    this.#scratchUsed = false;
    const hasFoundFrame = this.#decayRing?.takeFoundFrame() === true;
    if (this.userData.settings.stixelsEnabled) {
      if (hasFoundFrame) {
        this.#dropOlderStixels(this.userData.settings);
        this.renderer.emit("historyNeeded", this.renderer);
      }
      this.#stixelsHistory.setMaxPoints(stixelMaxVertices(this.userData.settings));
      this.#stixelsHistory.updateHistoryFromCurrentTime(currentTime);
      posesResolved =
        this.#stixelsHistory.updatePoses(currentTime, renderFrameId, fixedFrameId, {
          skipLatest: historyOnly,
        }) && posesResolved;
    }
    if (posesResolved) {
      this.renderer.settings.errors.remove(this.userData.settingsPath, MISSING_TRANSFORM);
    }
    this.#reportMissingFrame();
  }

  /** The other frames that the filter and the color use */
  #frameNames(settings: LayerSettingsPointClouds): readonly string[] {
    return _.union(this.#filter?.frames, this.#colorFrames(settings));
  }

  /** Whether the transforms from the latest scan to these frames changed */
  #hasNewFrames(): boolean {
    const { latestPointCloud, settings } = this.userData;
    const names = this.#frameNames(settings);
    return (
      names.length > 0 &&
      !isSameFrames(this.#findFrames(latestPointCloud, names), this.#latestFrames)
    );
  }

  #reportMissingFrame(): void {
    const { settings, settingsPath, frameId, messageTime, historyOnly } = this.userData;
    const { transformTree, settings: rendererSettings } = this.renderer;
    const { errors } = rendererSettings;
    const missing =
      historyOnly === true
        ? undefined
        : this.#frameNames(settings).find((name) => !this.#latestFrames.has(name));
    const scan =
      missing != undefined ? { missing, frameId, messageTime } : this.#decayRing?.missingFrame();
    if (!scan) {
      errors.remove(settingsPath, MISSING_FILTER_FRAME);
      return;
    }
    const frame = this.renderer.normalizeFrameId(scan.missing);
    const { frameId: from, messageTime: time } = scan;
    const reason = missingTransformMessage(transformTree, frame, frame, from, time, time);
    const message = `in("${scan.missing}") not applied, so all points show. ${reason}`;
    errors.add(settingsPath, MISSING_FILTER_FRAME, message);
  }

  public isLatestScan(
    pointCloud: PointCloud | PointCloud2,
    receiveTime: bigint,
    recordId: string | undefined,
  ): boolean {
    const latest = this.userData;
    if (latest.historyOnly === true || !this.#latest.renderable.decoded) {
      return false;
    }
    return isSameRecord(
      {
        recordId,
        receiveTime,
        messageTime: toNanoSec(getTimestamp(pointCloud)),
        payload: pointCloud.data,
      },
      { ...latest, payload: latest.latestPointCloud.data },
    );
  }

  #pushLatest(ring: DecayPointRing): void {
    const { receiveTime, messageTime, recordId, frameId, renderable: latest } = this.#latest;
    const { pose, pointCloud, originalMessage = {} } = latest.userData;
    const count = latest.geometry.drawRange.count;
    const { position, color } = latest.geometry.attributes;
    ring.push(
      {
        receiveTime,
        messageTime,
        recordId,
        frameId,
        pose,
        source: cloudSource(pointCloud, originalMessage, this.#computedFields, this.#findFrames),
        range: latest.valueRange,
        colorFrames: this.#latestFrames,
        filtered: { mask: this.#latestMask, key: this.#filteredScan?.filter?.key },
      },
      (position!.array as Float32Array).subarray(0, count * 3),
      (color!.array as Uint8Array).subarray(0, count * 4),
      this.#latestUnpaintedColors,
      this.#latestPaintedPoints,
    );
  }

  public pushHistory(
    this: PointCloudHistoryRenderable,
    pointCloud: PointCloud | PointCloud2,
    settings: LayerSettingsPointClouds,
    receiveTime: bigint,
  ): void {
    const messageTime = toNanoSec(getTimestamp(pointCloud));
    const stixelsHistory = this.#stixelsHistory;
    const stixelMaterial = this.userData.stixelMaterial;
    const topic = this.userData.topic;

    // The latest scan moves into the decay ring; updatePointCloud() then decodes the new message
    // into the latest renderable's buffers
    const latest = this.#latest.renderable;
    if (latest.decoded && latest.geometry.drawRange.count > 0) {
      this.#pushLatest(this.#ring(settings));
    }

    if (settings.stixelsEnabled) {
      const stixelGeometry = createStixelGeometry(topic, THREE.StaticDrawUsage);
      const stixels = new StixelsRenderable(
        topic,
        {
          pose: getPose(pointCloud),
          topic,
        },
        stixelGeometry,
        stixelMaterial,
      );
      stixelsHistory.addHistoryEntry({
        receiveTime,
        messageTime,
        frameId: this.renderer.normalizeFrameId(getFrameId(pointCloud)),
        renderable: stixels,
      });
      this.add(stixels);
    }
  }

  /**
   * Decodes a scan older than the latest one (read back after a seek) straight into the decay ring
   * (and the stixel history), leaving the latest scan as it is. A scan the history already holds
   * (e.g. played, then read back) is skipped; that is checked only when both times tie.
   */
  public addOlderScan(
    pointCloud: PointCloud | PointCloud2,
    settings: LayerSettingsPointClouds,
    receiveTime: bigint,
    recordId?: string,
    camera?: PointCloudCameraFrame,
    originalMessage: RosObject = {},
    { onlyHeld = false }: { onlyHeld?: boolean } = {},
  ): void {
    const filter = this.#updateFilter(settings, pointCloud);
    if (onlyHeld) {
      // Other reads can have begun before the stixels were dropped, and so miss some
      this.#needsStixels = false;
    }
    if (filter && recordId != undefined) {
      this.#decayRing?.refilter(
        recordId,
        cloudSource(pointCloud, originalMessage, this.#computedFields, this.#findFrames),
      );
    }
    if (recordId != undefined && settings.speedArrows === true) {
      this.#decayRing?.setArrows(this.#arrows(settings));
      this.#decayRing?.readSpeeds(
        recordId,
        cloudSource(pointCloud, originalMessage, this.#computedFields, this.#findFrames),
      );
    }
    if (
      recordId != undefined &&
      this.#decayRing?.holdsRecord(recordId) === true &&
      this.#decayRing.hasCurrentColors(recordId) &&
      (!settings.stixelsEnabled ||
        this.#stixelsHistory.find(
          receiveTime,
          toNanoSec(getTimestamp(pointCloud)),
          () => false,
          recordId,
        )?.renderable.colorKey === this.#ringDecodeKey(settings))
    ) {
      return;
    }
    // An older cloud that can't be drawn is just skipped; the latest one stays
    const skip = () => {};
    if (
      !this.#validatePointCloud(pointCloud, skip) ||
      !this.#getPointCloudFieldReaders(tempFieldReaders, pointCloud, settings, skip)
    ) {
      return;
    }
    const messageTime = toNanoSec(getTimestamp(pointCloud));
    const count = Math.trunc(pointCloud.data.length / getStride(pointCloud));
    this.#scratch ??= createGeometry(`${this.userData.topic}:older`, THREE.StaticDrawUsage);
    this.#scratchUsed = true;
    this.#scratch.resize(count);
    const { position, color } = this.#scratch.attributes;
    const positions = (position!.array as Float32Array).subarray(0, count * 3);
    const colors = (color!.array as Uint8Array).subarray(0, count * 4);
    const frameId = this.renderer.normalizeFrameId(getFrameId(pointCloud));
    const pose = getPose(pointCloud);
    const pointToCamera =
      camera == undefined
        ? undefined
        : this.renderer.transformTree.apply(
            tempCameraPose,
            pose,
            camera.frameId,
            this.renderer.fixedFrameId,
            frameId,
            camera.time,
            messageTime,
          );
    // Stixels keep one renderable per scan; one decode fills the points and the stixels
    const stixels = settings.stixelsEnabled
      ? new StixelsRenderable(
          this.userData.topic,
          { pose, topic: this.userData.topic },
          createStixelGeometry(this.userData.topic, THREE.StaticDrawUsage),
          this.userData.stixelMaterial,
        )
      : undefined;
    stixels?.geometry.resize(count * 2);
    const frames = this.#findFrames(pointCloud, this.#frameNames(settings));
    const { unpaintedColors, paintedPoints, range } = this.#updatePointCloudBuffers(
      pointCloud,
      tempFieldReaders,
      count,
      settings,
      position!,
      color!,
      stixels?.geometry.attributes.position ?? position!,
      stixels?.geometry.attributes.color ?? color!,
      camera,
      pointToCamera,
      stixels && filterMask(filter, pointCloud, frames),
      frames,
    );
    this.#ring(settings).push(
      {
        receiveTime,
        messageTime,
        recordId,
        frameId,
        pose,
        source: cloudSource(pointCloud, originalMessage, this.#computedFields, this.#findFrames),
        range,
        colorFrames: frames,
      },
      positions,
      colors,
      unpaintedColors,
      paintedPoints,
      { onlyHeld },
    );

    if (!stixels) {
      return;
    }
    // Inserted into the stixel history in time order, unless it holds this scan already
    const colorKey = this.#ringDecodeKey(settings);
    const held = this.#stixelsHistory.find(
      receiveTime,
      messageTime,
      (renderable) => renderable.isAt(positions),
      recordId,
    )?.renderable;
    if (held) {
      if (held.colorKey !== colorKey) {
        held.setColors(unpaintedColors ?? colors, { hide: hideUnpaintedPoints(settings) });
        held.colorKey = colorKey;
      }
      stixels.dispose();
      return;
    }
    stixels.colorKey = colorKey;
    stixels.setCameraCoverage(unpaintedColors, paintedPoints);
    this.add(stixels);
    this.#stixelsHistory.setMaxPoints(stixelMaxVertices(settings));
    this.#stixelsHistory.insertOlderEntry({
      receiveTime,
      messageTime,
      recordId,
      frameId,
      renderable: stixels,
    });
  }

  /** The decay ring, created on first use, with the point budget of `settings` */
  #ring(settings: LayerSettingsPointClouds): DecayPointRing {
    if (!this.#decayRing) {
      this.#decayRing = new DecayPointRing(
        this.userData.topic,
        pointStyle(settings),
        {
          maxEntries: DECAY_HISTORY_LIMITS.maxEntries,
          maxPoints: decayMaxPoints(settings),
        },
        { ...this.#sources, findFrames: findFramesIn(this.renderer) },
      );
      this.#decayRing.setFilter(this.#filter);
      this.add(this.#decayRing);
      if (this.played) {
        // Without a decay time, playback left out scans until now
        this.played.since = this.#latest.receiveTime;
      }
    }
    this.#decayRing.setColoring(this.#coloring(settings));
    this.#decayRing.setArrows(this.#arrows(settings));
    // A limit changed since the last frame applies to this scan already
    this.#decayRing.setMaxPoints(decayMaxPoints(settings));
    return this.#decayRing;
  }

  /** Expires, poses and budget-checks the decay ring. Returns whether all its scans resolved. */
  #updateDecayRing(currentTime: bigint, renderFrameId: string, fixedFrameId: string): boolean {
    const ring = this.#decayRing;
    if (!ring) {
      return true;
    }
    if (this.userData.settings.decayTime <= 0) {
      ring.removeFromParent();
      ring.dispose();
      this.#decayRing = undefined;
      this.renderer.settings.errors.remove(this.userData.settingsPath, DECAY_LIMITED);
      return true;
    }
    return updateDecayRing(
      this.renderer,
      this.userData,
      ring,
      decayMaxPoints(this.userData.settings),
      this.#latest.renderable,
      currentTime,
      renderFrameId,
      fixedFrameId,
    );
  }

  /** What the colors of older scans were made with */
  #ringDecodeKey(settings: LayerSettingsPointClouds): string {
    const color = this.#colorNumber(settings);
    const key = pointDecodeKey(settings, { asValues: this.#usesValues(settings) });
    return color ? `${key} ${numberKey(color)}` : key;
  }

  /** The colors for the values of the points, undefined if points get finished colors */
  #ramp(settings: LayerSettingsPointClouds): ColorRamp | undefined {
    return this.#usesValues(settings) ? createColorRamp(settings) : undefined;
  }

  /**
   * Whether points get values that the GPU colors. They need finished colors where stixels are
   * drawn with them, where a camera paints over them, and for numbers that float32 can't tell
   * apart, e.g. times.
   */
  #usesValues(settings: LayerSettingsPointClouds): boolean {
    if (
      (settings.colorMode !== "colormap" && settings.colorMode !== "gradient") ||
      settings.stixelsEnabled ||
      pointCloudColorCamera(settings) != undefined ||
      hideUnpaintedPoints(settings)
    ) {
      return false;
    }
    const number = this.#colorNumber(settings);
    const names = number
      ? pointComparisons(number).flatMap(({ path }) => path)
      : [settings.colorField];
    return !this.userData.latestPointCloud.fields.some(
      (field) =>
        names.includes(field.name) &&
        !(number?.expression && isRelativeTo(number.expression, field.name)) &&
        ("datatype" in field
          ? PRECISE_ROS_TYPES.has(field.datatype)
          : PRECISE_TYPES.has(field.type)),
    );
  }

  /** The computed field to color by, if it is one */
  #colorNumber(settings: LayerSettingsPointClouds): MessagePathFilter | undefined {
    return this.#filledComputed.find(({ name }) => name === settings.colorField)?.number;
  }

  /** The other frames that points are colored in */
  #colorFrames(settings: LayerSettingsPointClouds): string[] {
    const number = this.#colorNumber(settings);
    const isByNumber = settings.colorMode === "colormap" || settings.colorMode === "gradient";
    return number && isByNumber ? filterFrames([number]) : [];
  }

  #invalidError = (message: string): void => {
    this.renderer.settings.errors.addToTopic(this.userData.topic, INVALID_POINTCLOUD, message);
    const latest = this.#latest.renderable;
    latest.geometry.resize(0);
    latest.decoded = undefined;
  };

  /** Whether the last validated cloud had a tolerated problem */
  #warned = false;

  #warn(message: string): void {
    this.#warned = true;
    this.renderer.settings.errors.addToTopic(this.userData.topic, INVALID_POINTCLOUD, message);
  }

  /** `report` gets why a cloud can't be drawn (by default an error that blanks the latest scan) */
  #validatePointCloud(pointCloud: PointCloud | PointCloud2, report = this.#invalidError): boolean {
    this.#warned = false;
    return "header" in pointCloud
      ? this.#validateRosPointCloud(pointCloud, report)
      : this.#validateFoxglovePointCloud(pointCloud, report);
  }

  #validateFoxglovePointCloud(pointCloud: PointCloud, report: (message: string) => void): boolean {
    const data = pointCloud.data;

    if (data.length % pointCloud.point_stride !== 0) {
      const message = `PointCloud data length ${data.length} is not a multiple of point_stride ${pointCloud.point_stride}`;
      report(message);
      return false;
    }

    if (pointCloud.fields.length === 0) {
      const message = `PointCloud has no fields`;
      report(message);
      return false;
    }

    return true;
  }

  #validateRosPointCloud(pointCloud: PointCloud2, report: (message: string) => void): boolean {
    const data = pointCloud.data;

    if (pointCloud.is_bigendian) {
      const message = `PointCloud2 is_bigendian=true is not supported`;
      report(message);
      return false;
    }

    if (data.length % pointCloud.point_step !== 0) {
      const message = `PointCloud2 data length ${data.length} is not a multiple of point_step ${pointCloud.point_step}`;
      report(message);
      return false;
    }

    if (pointCloud.fields.length === 0) {
      const message = `PointCloud2 has no fields`;
      report(message);
      return false;
    }

    if (data.length < pointCloud.height * pointCloud.row_step) {
      const message = `PointCloud2 data length ${data.length} is less than height ${pointCloud.height} * row_step ${pointCloud.row_step}`;
      this.#warn(message);
      // Allow this error for now since we currently ignore row_step
    }

    if (pointCloud.width * pointCloud.point_step > pointCloud.row_step) {
      const message = `PointCloud2 width ${pointCloud.width} * point_step ${pointCloud.point_step} is greater than row_step ${pointCloud.row_step}`;
      this.#warn(message);
      // Allow this error for now since we currently ignore row_step
    }

    return true;
  }

  #getPointCloudFieldReaders(
    output: PointCloudFieldReaders,
    pointCloud: PointCloud | PointCloud2,
    settings: LayerSettingsPointClouds,
    report = this.#invalidError,
  ): boolean {
    let xReader: FieldReader | undefined;
    let yReader: FieldReader | undefined;
    let zReader: FieldReader | undefined;
    let packedColorReader: FieldReader | undefined;
    let redReader: FieldReader | undefined;
    let greenReader: FieldReader | undefined;
    let blueReader: FieldReader | undefined;
    let alphaReader: FieldReader | undefined;
    const float32Offsets = new Map<string, number>();

    const stride = getStride(pointCloud);

    // Determine the minimum bytes needed per point based on offset/size of each
    // field, so we can ensure point_step is >= this value
    let minBytesPerPoint = 0;

    for (const field of pointCloud.fields) {
      // Skip this field, we don't support counts other than 1
      if (!isSupportedField(field)) {
        continue;
      }
      const type = "type" in field ? numericTypeToPointFieldType(field.type) : field.datatype;

      if (field.offset < 0) {
        const message = `PointCloud field "${field.name}" has invalid offset ${field.offset}. Must be >= 0`;
        report(message);
        return false;
      }

      if (type === PointFieldType.FLOAT32 && field.offset % 4 === 0) {
        float32Offsets.set(field.name, field.offset);
      } else {
        float32Offsets.delete(field.name);
      }

      if (field.name === "x") {
        xReader = getReader(field, stride);
        if (!xReader) {
          const typeName = pointFieldTypeName(type);
          const message = `PointCloud field "x" is invalid. type=${typeName}, offset=${field.offset}, stride=${stride}`;
          report(message);
          return false;
        }
      } else if (field.name === "y") {
        yReader = getReader(field, stride);
        if (!yReader) {
          const typeName = pointFieldTypeName(type);
          const message = `PointCloud field "y" is invalid. type=${typeName}, offset=${field.offset}, stride=${stride}`;
          report(message);
          return false;
        }
      } else if (field.name === "z") {
        zReader = getReader(field, stride);
        if (!zReader) {
          const typeName = pointFieldTypeName(type);
          const message = `PointCloud field "z" is invalid. type=${typeName}, offset=${field.offset}, stride=${stride}`;
          report(message);
          return false;
        }
      } else if (field.name === "red") {
        redReader = getReader(field, stride, /*normalize*/ true);
      } else if (field.name === "green") {
        greenReader = getReader(field, stride, /*normalize*/ true);
      } else if (field.name === "blue") {
        blueReader = getReader(field, stride, /*normalize*/ true);
      } else if (field.name === "alpha") {
        alphaReader = getReader(field, stride, /*normalize*/ true);
      }

      const byteWidth = pointFieldWidth(type);
      minBytesPerPoint = Math.max(minBytesPerPoint, field.offset + byteWidth);

      if (field.name === settings.colorField) {
        // If the selected color mode is rgb/rgba and the field only has one channel with at least a
        // four byte width, force the color data to be interpreted as four individual bytes. This
        // overcomes a common problem where the color field data type is set to float32 or something
        // other than uint32
        const forceType =
          (settings.colorMode === "rgb" || settings.colorMode === "rgba") && byteWidth >= 4
            ? "type" in field
              ? NumericType.UINT32
              : PointFieldType.UINT32
            : undefined;
        packedColorReader = getReader(field, stride, /*normalize*/ false, forceType);
        if (!packedColorReader) {
          const typeName = pointFieldTypeName(type);
          const message = `PointCloud field "${field.name}" is invalid. type=${typeName}, offset=${field.offset}, stride=${stride}`;
          report(message);
          return false;
        }
      }
    }

    if (settings.colorFieldComputed === "distance") {
      packedColorReader = (view: DataView, pointOffset: number) => {
        const x = xReader?.(view, pointOffset) ?? 0;
        const y = yReader?.(view, pointOffset) ?? 0;
        const z = zReader?.(view, pointOffset) ?? 0;
        // Math.hypot is several times slower and the overflow safety it buys is irrelevant here
        return Math.sqrt(x * x + y * y + z * z);
      };
    }
    if (minBytesPerPoint > stride) {
      const message = `PointCloud stride ${stride} is less than minimum bytes per point ${minBytesPerPoint}`;
      report(message);
      return false;
    }

    const positionReaderCount = (xReader ? 1 : 0) + (yReader ? 1 : 0) + (zReader ? 1 : 0);
    if (positionReaderCount < 2) {
      const message = `PointCloud must contain at least two of x/y/z fields`;
      report(message);
      return false;
    }

    output.xReader = xReader ?? zeroReader;
    output.yReader = yReader ?? zeroReader;
    output.zReader = zReader ?? zeroReader;
    output.packedColorReader = packedColorReader ?? xReader ?? yReader ?? zReader ?? zeroReader;
    output.redReader = redReader ?? zeroReader;
    output.greenReader = greenReader ?? zeroReader;
    output.blueReader = blueReader ?? zeroReader;
    output.alphaReader = alphaReader ?? zeroReader;
    const xOffset = float32Offsets.get("x");
    const yOffset = float32Offsets.get("y");
    const zOffset = float32Offsets.get("z");
    output.float32XyzOffsets =
      xOffset != undefined &&
      yOffset != undefined &&
      zOffset != undefined &&
      stride % 4 === 0 &&
      pointCloud.data.byteOffset % 4 === 0
        ? [xOffset, yOffset, zOffset]
        : undefined;
    return true;
  }

  #updatePointCloudBuffers(
    pointCloud: PointCloud | PointCloud2,
    readers: PointCloudFieldReaders,
    pointCount: number,
    settings: LayerSettingsPointClouds,
    positionAttribute: THREE.BufferAttribute,
    colorAttribute: THREE.BufferAttribute,
    stixelPositionAttribute: THREE.BufferAttribute,
    stixelColorAttribute: THREE.BufferAttribute,
    cameraFrame: PointCloudCameraFrame | undefined,
    pointToCamera: Pose | undefined,
    stixelMask: PointMask | undefined,
    frames: PointFrames,
  ): {
    unpaintedColors: Uint8Array | undefined;
    paintedPoints: Uint8Array | undefined;
    range: ValueRange | undefined;
  } {
    const data = pointCloud.data;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const pointStep = getStride(pointCloud);
    const { xReader, yReader, zReader, float32XyzOffsets } = readers;

    // Hot loops for large clouds: write the typed arrays directly. BufferAttribute.setXYZ/W
    // re-normalizes every component through a type switch.
    const positions = positionAttribute.array as Float32Array;
    const colors = colorAttribute.array as Uint8Array;
    const stixelsEnabled = settings.stixelsEnabled;

    // Update position attribute
    if (float32XyzOffsets) {
      // Aligned float32 x/y/z (nearly every lidar): index a Float32Array instead of three DataView
      // reader calls per point
      const floats = new Float32Array(data.buffer, data.byteOffset, data.byteLength >> 2);
      const floatStride = pointStep >> 2;
      const ox = float32XyzOffsets[0] >> 2;
      const oy = float32XyzOffsets[1] >> 2;
      const oz = float32XyzOffsets[2] >> 2;
      for (let i = 0, p = 0, f = 0; i < pointCount; i++, p += 3, f += floatStride) {
        positions[p] = floats[f + ox]!;
        positions[p + 1] = floats[f + oy]!;
        positions[p + 2] = floats[f + oz]!;
      }
    } else {
      for (let i = 0, p = 0; i < pointCount; i++, p += 3) {
        const pointOffset = i * pointStep;
        positions[p] = xReader(view, pointOffset);
        positions[p + 1] = yReader(view, pointOffset);
        positions[p + 2] = zReader(view, pointOffset);
      }
    }
    if (stixelsEnabled) {
      const stixelPositions = stixelPositionAttribute.array as Float32Array;
      for (let i = 0, p = 0, sp = 0; i < pointCount; i++, p += 3, sp += 6) {
        stixelPositions[sp] = stixelPositions[sp + 3] = positions[p]!;
        stixelPositions[sp + 1] = stixelPositions[sp + 4] = positions[p + 1]!;
        stixelPositions[sp + 2] = positions[p + 2]!;
        stixelPositions[sp + 5] = 0;
        if (!isPointVisible(stixelMask, i)) {
          stixelPositions.fill(0, sp, sp + 6); // a line without a length draws nothing
        }
      }
    }

    const range = this.#writePointColors(pointCloud, readers, settings, colors, frames);

    const hide = hideUnpaintedPoints(settings);
    const unpaintedColors =
      hide || (cameraFrame && pointToCamera) ? colors.slice(0, pointCount * 4) : undefined;
    let paintedPoints: Uint8Array | undefined;
    if (cameraFrame && pointToCamera) {
      paintedPoints = new Uint8Array(pointCount);
      paintPointColors(
        positions,
        colors,
        pointCount,
        cameraFrame,
        pointToCamera,
        pointCloudColorEncoding(settings),
        paintedPoints,
      );
    }
    if (hide && unpaintedColors) {
      applyCameraFallback(colors, unpaintedColors, paintedPoints, {
        hide: true,
      });
    }
    if (stixelsEnabled) {
      // Both stixel vertices get the point's color
      const colors32 = new Uint32Array(colors.buffer, colors.byteOffset, pointCount);
      const stixelColors32 = new Uint32Array(
        (stixelColorAttribute.array as Uint8Array).buffer,
        0,
        pointCount * 2,
      );
      for (let i = 0; i < pointCount; i++) {
        stixelColors32[i * 2] = stixelColors32[i * 2 + 1] = colors32[i]!;
      }
    }

    positionAttribute.needsUpdate = true;
    colorAttribute.needsUpdate = true;
    stixelPositionAttribute.needsUpdate = true;
    stixelColorAttribute.needsUpdate = true;
    return { unpaintedColors, paintedPoints, range };
  }

  /**
   * Writes the RGBA of each point to `colors`, before a camera paints them, or a float32 value of
   * each and returns their range
   */
  #writePointColors(
    pointCloud: PointCloud | PointCloud2,
    { packedColorReader, redReader, greenReader, blueReader, alphaReader }: PointCloudFieldReaders,
    settings: LayerSettingsPointClouds,
    colors: Uint8Array,
    frames: PointFrames,
  ): ValueRange | undefined {
    const asValues = this.#usesValues(settings);
    const { data } = pointCloud;
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const pointStep = getStride(pointCloud);
    const pointCount = Math.trunc(data.length / pointStep);
    const colorMode = settings.colorMode;
    if (colorMode === "rgba-fields") {
      for (let i = 0; i < pointCount; i++) {
        const pointOffset = i * pointStep;
        writeColor(
          colors,
          i,
          redReader(view, pointOffset),
          greenReader(view, pointOffset),
          blueReader(view, pointOffset),
          alphaReader(view, pointOffset),
        );
      }
    } else if (colorMode === "rgb" || colorMode === "rgba") {
      // 0xaarrggbb, same as getColorBgra() but straight to bytes
      const explicitAlpha = Math.round(settings.explicitAlpha * 255);
      for (let i = 0, c = 0; i < pointCount; i++, c += 4) {
        const num = packedColorReader(view, i * pointStep) >>> 0;
        colors[c] = (num >>> 16) & 0xff;
        colors[c + 1] = (num >>> 8) & 0xff;
        colors[c + 2] = num & 0xff;
        colors[c + 3] = colorMode === "rgba" ? num >>> 24 : explicitAlpha;
      }
    } else if (colorMode === "flat") {
      if (pointCount > 0) {
        getColorConverter({ ...settings, colorMode }, 0, 0)(tempColor, 0);
        writeColor(colors, 0, tempColor.r, tempColor.g, tempColor.b, tempColor.a);
        const colors32 = new Uint32Array(colors.buffer, colors.byteOffset, pointCount);
        colors32.fill(colors32[0]!);
      }
    } else {
      const computed = this.#colorNumber(settings);
      const values = computed
        ? pointNumbers(filterLayout(pointCloud), computed, { frames })
        : colorValueScratch(pointCount);
      for (let i = 0; i < pointCount; i++) {
        const value = computed ? values[i]! : packedColorReader(view, i * pointStep);
        values[i] = asValues ? Math.fround(value) : value;
      }
      const isIntensity = settings.colorField != undefined && isIntensityField(settings.colorField);
      const colored = values.subarray(0, pointCount);
      const range = valueRangeOf(colored, { isIntensity });
      if (asValues) {
        new Float32Array(colors.buffer, colors.byteOffset, pointCount).set(colored);
        return range;
      }
      const colors32 = new Uint32Array(colors.buffer, colors.byteOffset, pointCount);
      writeRampColors(colored, createColorRamp(settings)!, range, colors32);
    }
    return undefined;
  }

  /** How `settings` color the older scans */
  #coloring(settings: LayerSettingsPointClouds): RingColoring {
    const { fields } = this.userData.latestPointCloud;
    const names = new Set(fields.filter(isSupportedField).map(({ name }) => name));
    const needsSource = !isColoredByPosition(settings, names, this.#colorNumber(settings));
    return {
      key: this.#ringDecodeKey(settings),
      ramp: this.#ramp(settings),
      needsSource,
      hidesUnpainted: hideUnpaintedPoints(settings),
      frames: this.#colorFrames(settings),
      colorsOf: (scan, source, positions, frames) => {
        const cloud = source ? normalizeCloudMessage(source.message) : positionCloud(positions());
        const skip = () => {};
        if (
          !this.#validatePointCloud(cloud, skip) ||
          !this.#getPointCloudFieldReaders(tempFieldReaders, cloud, settings, skip)
        ) {
          return undefined;
        }
        const colors = new Uint8Array(Math.trunc(cloud.data.length / getStride(cloud)) * 4);
        const range = this.#writePointColors(cloud, tempFieldReaders, settings, colors, frames);
        this.#colorStixels(scan, positions, colors, settings);
        return { colors, range };
      },
    };
  }

  /** How `settings` show the speeds of points, undefined for no arrows */
  #arrows(settings: LayerSettingsPointClouds): CloudArrows | undefined {
    if (settings.speedArrows !== true) {
      return undefined;
    }
    const setting = `${settings.speedField ?? ""};${settings.computedFields ?? ""}`;
    const number = this.#speedNumber(settings);
    if (number) {
      this.#speed = { setting, number };
    } else if (this.#speed?.setting !== setting) {
      return undefined;
    }
    return this.#arrowsFor(this.#speed.number, settings);
  }

  /** What gives the speed of a point, undefined if the latest cloud doesn't have it */
  #speedNumber(settings: LayerSettingsPointClouds): MessagePathFilter | undefined {
    const { fields } = this.userData.latestPointCloud;
    const names = fields.filter(isSupportedField).map(({ name }) => name);
    const computed = this.#filledComputed;
    const field = speedFieldOf(settings, [...names, ...computed.map(({ name }) => name)]);
    const number = computed.find(({ name }) => name === field)?.number;
    if (number || field == undefined || !names.includes(field)) {
      return number;
    }
    return { type: "filter", path: [field], nameLoc: 0, valueLoc: 0, repr: field };
  }

  #arrowsFor(number: MessagePathFilter, settings: LayerSettingsPointClouds): CloudArrows {
    const frames = filterFrames([number]);
    const speedsOf = (cloud: PointCloud | PointCloud2, found: PointFrames) =>
      pointNumbers(filterLayout(cloud), number, { frames: found });
    const { speedArrowSeconds, speedOriginFrame } = settings;
    return {
      key: numberKey(number),
      seconds: speedArrowSeconds ?? DEFAULT_SPEED_ARROW_SECONDS,
      originFrame: speedOriginFrame,
      frames,
      speedsOf: (source, found) => speedsOf(normalizeCloudMessage(source.message), found),
      speedsOfCloud: speedsOf,
    };
  }

  #updateLatestArrows(): void {
    const { settings, settingsPath, latestPointCloud: cloud, frameId, messageTime } = this.userData;
    const { renderable } = this.#latest;
    const { errors } = this.renderer.settings;
    // While there is no latest scan, no point is drawn that could have an arrow
    const arrows = renderable.decoded ? this.#arrows(settings) : undefined;
    const { originFrame } = arrows ?? {};
    const needed = [...(originFrame != undefined ? [originFrame] : []), ...(arrows?.frames ?? [])];
    const frames = this.#findFrames(cloud, needed);
    const originRows = originFrame == undefined ? OWN_ORIGIN : frames.get(originFrame);
    const speedFrames = arrows?.frames.map((name) => Array.from(frames.get(name) ?? []));
    renderable.setArrows(
      arrows && {
        ...arrows,
        key: `${arrows.key} ${JSON.stringify(speedFrames)}`,
        cloud,
        testsAlpha: hideUnpaintedPoints(settings),
        originRows,
        speedsOf: () => arrows.speedsOfCloud(cloud, frames),
      },
    );
    const missing = needed.find((name) => !frames.has(name));
    const latest = missing != undefined ? { missing, frameId, messageTime } : undefined;
    const scan = renderable.decoded ? latest : this.#decayRing?.missingArrowFrame();
    if (!scan) {
      errors.remove(settingsPath, MISSING_SENSOR_FRAME);
      return;
    }
    const frame = this.renderer.normalizeFrameId(scan.missing);
    const { frameId: from, messageTime: time } = scan;
    const { transformTree } = this.renderer;
    const reason = missingTransformMessage(transformTree, frame, frame, from, time, time);
    errors.add(settingsPath, MISSING_SENSOR_FRAME, `No speed arrows. ${reason}`);
  }

  /** The older stixels of a scan get its new colors */
  #colorStixels(
    { recordId, receiveTime, messageTime }: RingScanInfo,
    positions: () => Float32Array,
    colors: Uint8Array,
    settings: LayerSettingsPointClouds,
  ): void {
    if (!settings.stixelsEnabled) {
      return;
    }
    const entry = this.#stixelsHistory.find(
      receiveTime,
      messageTime,
      (stixels) => stixels.isAt(positions()),
      recordId,
    );
    if (entry && entry !== this.#stixelsHistory.latest()) {
      entry.renderable.setColors(colors, { hide: hideUnpaintedPoints(settings) });
      entry.renderable.colorKey = this.#ringDecodeKey(settings);
    }
  }

  /** Whether stixels of older scans have older colors, e.g. because the ring left out the scan */
  #hasOldStixelColors(): boolean {
    const { settings } = this.userData;
    if (!settings.stixelsEnabled || settings.decayTime <= 0) {
      return false;
    }
    const key = this.#ringDecodeKey(settings);
    const latest = this.#stixelsHistory.latest();
    let isOld = false;
    this.#stixelsHistory.forEach((entry) => {
      const { colorKey } = entry.renderable; // undefined while it is empty
      isOld ||= entry !== latest && colorKey != undefined && colorKey !== key;
    });
    return isOld;
  }
}

/** The same for numbers that are computed alike */
function numberKey({ path, modifiers, expression }: MessagePathFilter): string {
  const parts = [path, modifiers, expression].map((part) =>
    JSON.stringify(part, (_key, value: unknown) =>
      typeof value === "bigint" ? `${value}n` : value,
    ),
  );
  return parts.join();
}

/** Filters clouds again whose filter or computed fields use a variable */
export function updateVariableFilters(renderables: Iterable<PointCloudHistoryRenderable>): void {
  for (const renderable of renderables) {
    const { settings } = renderable.userData;
    if (`${settings.pointFilter ?? ""}${settings.computedFields ?? ""}`.includes("$")) {
      renderable.applySettings(settings);
    }
  }
}

export class PointClouds extends SceneExtension<PointCloudHistoryRenderable> {
  public static extensionId = "foxglove.PointClouds";
  #fieldsByTopic = new Map<string, string[]>();
  #waitingScans = new Map<string, WaitingScan[]>();
  readonly #keptSources = new KeptSources();
  readonly #keptHistories = new KeptHistories();
  #cameraTimeout: ReturnType<typeof setTimeout> | undefined;
  /** By topic, from the renderables a seek removed, until the next frame is drawn */
  #spareBuffers = new Map<string, PointBuffers>();

  public constructor(renderer: Renderer) {
    super(PointClouds.extensionId, renderer);
    renderer.on("variablesChange", this.#handleVariablesChange);
  }

  public override removeAllRenderables(): void {
    this.#clearWaitingScans();
    // The scan at the new time reuses the buffers: new ones would need new shaders on every seek
    for (const [topic, renderable] of this.renderables) {
      this.#spareBuffers.set(topic, renderable.takeBuffers());
      this.renderer.disposeAfterDraw({
        dispose: () => {
          this.#disposeSpareBuffers(topic);
        },
      });
    }
    super.removeAllRenderables();
  }

  #disposeSpareBuffers(topic: string): void {
    const buffers = this.#spareBuffers.get(topic);
    if (buffers) {
      this.#spareBuffers.delete(topic);
      disposePointBuffers(buffers);
    }
  }

  /** A filter can compare with a variable, and a computed field can use one */
  #handleVariablesChange = (): void => {
    updateVariableFilters(this.renderables.values());
    this.renderer.queueAnimationFrame();
  };

  public needsHistoryOf(topic: string): boolean {
    return this.renderables.get(topic)?.needsHistory() === true;
  }

  public override dispose(): void {
    this.renderer.off("variablesChange", this.#handleVariablesChange);
    this.#clearWaitingScans();
    this.#keptHistories.dispose();
    for (const topic of this.#spareBuffers.keys()) {
      this.#disposeSpareBuffers(topic);
    }
    super.dispose();
  }

  #clearWaitingScans(): void {
    this.#waitingScans.clear();
    clearTimeout(this.#cameraTimeout);
    this.#cameraTimeout = undefined;
  }

  public override getSubscriptions(): readonly AnyRendererSubscription[] {
    return [
      {
        type: "schema",
        schemaNames: ROS_POINTCLOUD_DATATYPES,
        subscription: {
          handler: this.#handleRosPointCloud,
          filterQueue: (msgs) => keepDecayingTopics(this.renderer, msgs),
        },
      },
      {
        type: "schema",
        schemaNames: FOXGLOVE_POINTCLOUD_DATATYPES,
        subscription: {
          handler: this.#handleFoxglovePointCloud,
          filterQueue: (msgs) => keepDecayingTopics(this.renderer, msgs),
        },
      },
    ];
  }

  public override settingsNodes(): SettingsTreeEntry[] {
    const configTopics = this.renderer.config.topics;
    const handler = this.handleSettingsAction;
    const entries: SettingsTreeEntry[] = [];
    const frames = [...this.renderer.transformTree.frames().keys()].sort();
    const cameraTopics = (this.renderer.topics ?? [])
      .filter((topic) => topicIsConvertibleToSchema(topic, ALL_SUPPORTED_IMAGE_SCHEMAS))
      .map((topic) => topic.name)
      .sort();
    for (const topic of this.renderer.topics ?? []) {
      const isPointCloud = topicIsConvertibleToSchema(topic, ALL_POINTCLOUD_DATATYPES);
      if (!isPointCloud) {
        continue;
      }
      const config = (configTopics[topic.name] ?? {}) as Partial<LayerSettingsPointClouds>;
      const messageFields = this.#fieldsByTopic.get(topic.name) ?? POINT_CLOUD_REQUIRED_FIELDS;
      const node: SettingsTreeNodeWithActionHandler = {
        ...pointCloudSettingsNode(topic, messageFields, config, {
          decayLimit: true,
          hasSpeedArrows: true,
          cameraTopics,
          frames,
        }),
        handler,
      };
      entries.push({ path: ["topics", topic.name], node });
    }
    return entries;
  }

  public override startFrame(
    currentTime: bigint,
    renderFrameId: string,
    fixedFrameId: string,
  ): void {
    // Not super.startFrame(): each renderable places its own scans, which can differ in frame

    this.#flushWaitingScans();
    for (const [topic, renderable] of this.renderables) {
      if (!renderable.userData.settings.visible) {
        renderable.removeFromParent();
        renderable.dispose();
        this.renderables.delete(topic);
        continue;
      }
      if (renderable.waitingToRepaint) {
        const camera = this.#cameraFrame(renderable.userData.settings);
        if (camera) {
          renderable.repaintFromCamera(camera);
        }
      }
      renderable.startFrame(currentTime, renderFrameId, fixedFrameId);
    }
  }

  public override handleSettingsAction = (action: SettingsTreeAction): void => {
    const path = action.payload.path;
    if (action.action !== "update" || path.length !== 3) {
      return;
    }

    const topicName = path[1]!;
    const value = action.payload.value;
    if (path[2] === "colorMode") {
      this.renderer.updateConfig((draft) => {
        const config = draft.topics[topicName];
        draft.topics[topicName] = {
          ...config,
          colorFromCamera: value === "camera",
          ...(value !== "camera" && { colorMode: value }),
        } as Partial<LayerSettingsPointClouds>;
      });
      this.updateSettingsTree();
    } else if (path[2] === "cameraFallbackColorMode") {
      this.renderer.updateConfig((draft) => {
        draft.topics[topicName] = {
          ...draft.topics[topicName],
          hideUnpaintedCameraPoints: value === "hide",
          ...(value !== "hide" && { colorMode: value }),
        } as Partial<LayerSettingsPointClouds>;
      });
      this.updateSettingsTree();
    } else {
      const {
        computedFields = "",
        colorField,
        speedField,
      } = (this.renderer.config.topics[topicName] ?? {}) as Partial<LayerSettingsPointClouds>;
      if (path[2] === "computedFields") {
        const after = typeof value === "string" ? value : "";
        for (const [key, field] of Object.entries({ colorField, speedField })) {
          const name = field && followComputedPointField(field, computedFields, after);
          if (name !== field) {
            this.saveSetting(["topics", topicName, key], name);
          }
        }
      }
      this.saveSetting(path, value);
    }

    const renderable = this.renderables.get(topicName);
    if (renderable) {
      const prevSettings = this.renderer.config.topics[topicName];
      const settings: LayerSettingsPointClouds = { ...DEFAULT_SETTINGS, ...prevSettings };
      renderable.applySettings(settings);
    }
  };

  #handleFoxglovePointCloud = (messageEvent: PartialMessageEvent<PointCloud>): void => {
    const { topic, schemaName } = messageEvent;
    const pointCloud = normalizePointCloud(messageEvent.message);
    const receiveTime = toNanoSec(messageEvent.receiveTime);
    const messageTime = toNanoSec(pointCloud.timestamp);
    const frameId = pointCloud.frame_id;

    const renderable = this.#handlePointCloud(
      topic,
      schemaName,
      pointCloud,
      receiveTime,
      messageTime,
      messageEvent.message as RosObject,
      frameId,
      { recordId: messageEvent.recordId },
    );
    renderable.played = notePlayedScan(this.renderer, renderable.played, messageEvent);
  };

  #handleRosPointCloud = (messageEvent: PartialMessageEvent<PointCloud2>): void => {
    const { topic, schemaName } = messageEvent;
    const pointCloud = normalizePointCloud2(messageEvent.message);
    const receiveTime = toNanoSec(messageEvent.receiveTime);
    const messageTime = toNanoSec(pointCloud.header.stamp);
    const frameId = pointCloud.header.frame_id;

    const renderable = this.#handlePointCloud(
      topic,
      schemaName,
      pointCloud,
      receiveTime,
      messageTime,
      messageEvent.message as RosObject,
      frameId,
      { recordId: messageEvent.recordId },
    );
    renderable.played = notePlayedScan(this.renderer, renderable.played, messageEvent);
  };

  #handlePointCloud(
    topic: string,
    schemaName: string,
    pointCloud: PointCloud | PointCloud2,
    receiveTime: bigint,
    messageTime: bigint,
    originalMessage: RosObject,
    frameId: string,
    options: { historyOnly?: true; recordId?: string },
  ): PointCloudHistoryRenderable {
    // Update the mapping of topic to point cloud field names if necessary
    let fields = this.#fieldsByTopic.get(topic);
    // Compare the supported fields by name, without allocating per message: another recording on
    // the same topic can have as many fields with other names (x,y,z,intensity vs x,y,z,rgb)
    let numSupportedFields = 0;
    let sameFields = fields != undefined;
    for (const field of pointCloud.fields) {
      if (isSupportedField(field)) {
        sameFields &&= fields?.[numSupportedFields] === field.name;
        numSupportedFields++;
      }
    }
    let fieldsForTopicUpdated = false;
    if (!sameFields || fields?.length !== numSupportedFields) {
      // Omit fields with count != 1 (only applies to ros pointclouds)
      // can't use filterMap here because of incompatible types
      fields = pointCloud.fields.filter(isSupportedField).map((field) => field.name);
      this.#fieldsByTopic.set(topic, fields);
      fieldsForTopicUpdated = true;
      this.updateSettingsTree();
    }

    let renderable = this.renderables.get(topic);
    if (!renderable) {
      // Set the initial settings from default values merged with any user settings
      const userSettings = (this.renderer.config.topics[topic] ??
        {}) as Partial<LayerSettingsPointClouds>;
      const settings: LayerSettingsPointClouds = { ...DEFAULT_SETTINGS, ...userSettings };

      // want to avoid setting this if fields didn't update
      if (settings.colorField == undefined && fieldsForTopicUpdated) {
        autoSelectColorSettings(settings, fields, {
          supportsPackedRgbModes: ROS_POINTCLOUD_DATATYPES.has(schemaName),
          supportsRgbaFieldsMode: FOXGLOVE_POINTCLOUD_DATATYPES.has(schemaName),
        });

        // Update user settings with the newly selected color field
        this.renderer.updateConfig(
          (draft) => {
            const updatedUserSettings = { ...userSettings };
            updatedUserSettings.colorField = settings.colorField;
            updatedUserSettings.colorMode = settings.colorMode;
            updatedUserSettings.colorMap = settings.colorMap;
            draft.topics[topic] = updatedUserSettings;
          },
          { isAutomatic: true },
        );
        this.updateSettingsTree();
      }

      setColorFieldComputed(settings);
      const stixelMaterial = createStixelMaterial(settings);

      const computedFields = () => this.renderables.get(topic)?.computedFields() ?? [];
      renderable = new PointCloudHistoryRenderable(
        topic,
        this.renderer,
        {
          receiveTime,
          messageTime,
          frameId: this.renderer.normalizeFrameId(frameId),
          pose: makePose(),
          settingsPath: ["topics", topic],
          settings,
          topic,
          latestPointCloud: pointCloud,
          latestOriginalMessage: originalMessage,
          stixelMaterial,
        },
        this.#spareBuffers.get(topic),
        {
          kept: this.#keptSources,
          computedFields,
          readSource: async (scan) => {
            const event = await this.renderer.readScan(topic, scan);
            return (
              event &&
              cloudSource(
                normalizeCloudEvent(event),
                event.message as RosObject,
                computedFields,
                findCloudFramesIn(this.renderer),
              )
            );
          },
        },
        this.#keptHistories.take(topic),
      );
      this.#spareBuffers.delete(topic);

      this.add(renderable);
      this.renderables.set(topic, renderable);
    }

    if (options.historyOnly === true) {
      renderable.userData.historyOnly = true;
      return renderable;
    }
    const { settings } = renderable.userData;

    if (pointCloudColorCamera(settings) == undefined && !this.#waitingScans.has(topic)) {
      this.#applyScan(renderable, pointCloud, originalMessage, receiveTime, options.recordId);
      return renderable;
    }
    let queue = this.#waitingScans.get(topic);
    if (!queue) {
      queue = [];
      this.#waitingScans.set(topic, queue);
    }
    queue.push({
      pointCloud,
      originalMessage,
      receiveTime,
      deadline: performance.now() + CAMERA_DECODE_WAIT_MS,
      recordId: options.recordId,
    });
    return renderable;
  }

  #cameraFrame(
    settings: LayerSettingsPointClouds,
    scanTime?: bigint,
  ): PointCloudCameraFrame | undefined {
    const cameraTopic = pointCloudColorCamera(settings);
    if (cameraTopic == undefined) {
      return undefined;
    }
    const images = this.renderer.sceneExtensions.get(Images.extensionId);
    const frame =
      images instanceof Images ? images.pointCloudCameraFrame(cameraTopic, scanTime) : undefined;
    return frame ? { ...frame, projection: settings.cameraColorProjection } : undefined;
  }

  #flushWaitingScans(): void {
    const now = performance.now();
    let nextDeadline = Infinity;
    for (const [topic, queue] of this.#waitingScans) {
      const renderable = this.renderables.get(topic);
      if (renderable?.userData.settings.visible !== true) {
        this.#waitingScans.delete(topic);
        continue;
      }
      const colorCameraTopic = pointCloudColorCamera(renderable.userData.settings);
      let processed = 0;
      for (const scan of queue) {
        const camera = this.#cameraFrame(
          renderable.userData.settings,
          toNanoSec(getTimestamp(scan.pointCloud)),
        );
        if (
          colorCameraTopic != undefined &&
          !camera &&
          scan.deadline > now &&
          queue.length - processed <= MAX_WAITING_SCANS
        ) {
          nextDeadline = Math.min(nextDeadline, scan.deadline);
          break;
        }
        this.#applyScan(
          renderable,
          scan.pointCloud,
          scan.originalMessage,
          scan.receiveTime,
          scan.recordId,
          camera,
        );
        ++processed;
      }
      queue.splice(0, processed);
      if (queue.length === 0) {
        this.#waitingScans.delete(topic);
      }
    }
    clearTimeout(this.#cameraTimeout);
    this.#cameraTimeout = Number.isFinite(nextDeadline)
      ? setTimeout(
          () => {
            this.renderer.queueAnimationFrame();
          },
          Math.max(1, nextDeadline - now),
        )
      : undefined;
  }

  #applyScan(
    renderable: PointCloudHistoryRenderable,
    cloud: PointCloud | PointCloud2,
    originalMessage: RosObject,
    receiveTime: bigint,
    recordId: string | undefined,
    camera?: PointCloudCameraFrame,
  ): void {
    const { settings } = renderable.userData;
    if (settings.decayTime > 0 && !renderable.isLatestScan(cloud, receiveTime, recordId)) {
      renderable.pushHistory(cloud, settings, receiveTime);
    }
    renderable.userData.historyOnly = undefined;
    renderable.userData.recordId = recordId;
    renderable.updatePointCloud(cloud, originalMessage, settings, receiveTime, camera);
  }

  public readonly historySchemas: ReadonlySet<string> = new Set([
    ...ROS_POINTCLOUD_DATATYPES,
    ...FOXGLOVE_POINTCLOUD_DATATYPES,
  ]);

  public keepHistory(): void {
    this.#keptHistories.keep(this.renderer, this.renderables);
  }

  public heldHistory(topic: string, span: TimeSpan): ReturnType<DecayHistoryIngest["heldHistory"]> {
    return heldHistory(this.renderables.get(topic)?.decayRing(), span);
  }

  public coverHistory(topic: string, span: TimeSpan): void {
    this.renderables.get(topic)?.decayRing()?.covered.add(span);
  }

  /** See {@link DecayHistoryIngest} */
  public addHistoricalMessage(
    messageEvent: MessageEvent,
    options?: { onlyHeld?: boolean },
  ): bigint | undefined {
    let renderable = this.renderables.get(messageEvent.topic);
    const receiveTime = toNanoSec(messageEvent.receiveTime);
    const { recordId } = messageEvent;
    if (!renderable && pointDecayTime(this.renderer.config.topics[messageEvent.topic]) <= 0) {
      return undefined;
    }
    // Playback owns anything newer than a drawn scan, if the seek drew one.
    if (
      renderable &&
      renderable.userData.historyOnly !== true &&
      receiveTime > renderable.userData.receiveTime
    ) {
      return undefined;
    }
    const pointCloud = normalizeCloudEvent(messageEvent);
    const stamp = toNanoSec(getTimestamp(pointCloud));
    renderable ??= this.#handlePointCloud(
      messageEvent.topic,
      messageEvent.schemaName,
      pointCloud,
      receiveTime,
      stamp,
      messageEvent.message as RosObject,
      getFrameId(pointCloud),
      { historyOnly: true },
    );
    const { settings, historyOnly } = renderable.userData;
    const sameAsDrawn =
      historyOnly !== true &&
      isSameRecord(
        { recordId, receiveTime, messageTime: stamp, payload: pointCloud.data },
        { ...renderable.userData, payload: renderable.userData.latestPointCloud.data },
      );
    if (settings.decayTime <= 0 || sameAsDrawn) {
      return undefined;
    }
    renderable.addOlderScan(
      pointCloud,
      settings,
      receiveTime,
      recordId,
      this.#cameraFrame(settings, stamp),
      messageEvent.message as RosObject,
      options,
    );
    return stamp;
  }
}

let colorValueScratchArray = new Float64Array(0);
// Shared by every topic: sizes take turns, so it only shrinks once clouds stay small.
const colorValueScratchCapacity = new ElasticCapacity(65_536);
/** Reused per-point color value buffer; only valid until the next call. */
function colorValueScratch(pointCount: number): Float64Array {
  const capacity = colorValueScratchCapacity.fit(pointCount);
  if (capacity != undefined) {
    colorValueScratchArray = new Float64Array(capacity);
  }
  return colorValueScratchArray;
}

function pointFieldTypeName(type: PointFieldType): string {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  return PointFieldType[type] ?? `${type}`;
}

function pointFieldWidth(type: PointFieldType): number {
  switch (type) {
    case PointFieldType.INT8:
    case PointFieldType.UINT8:
      return 1;
    case PointFieldType.INT16:
    case PointFieldType.UINT16:
    case PointFieldType.FLOAT16:
      return 2;
    case PointFieldType.INT32:
    case PointFieldType.UINT32:
    case PointFieldType.FLOAT32:
      return 4;
    case PointFieldType.FLOAT64:
      return 8;
    default:
      return 0;
  }
}

function zeroReader(): number {
  return 0;
}

function normalizePointField(field: PartialMessage<PointField> | undefined): PointField {
  if (!field) {
    return { name: "", offset: 0, datatype: PointFieldType.UNKNOWN, count: 0 };
  }
  return {
    name: field.name ?? "",
    offset: field.offset ?? 0,
    datatype: field.datatype ?? PointFieldType.UNKNOWN,
    count: field.count ?? 0,
  };
}

function normalizePointCloud(message: PartialMessage<PointCloud>): PointCloud {
  return {
    timestamp: normalizeTime(message.timestamp),
    frame_id: message.frame_id ?? "",
    pose: normalizePose(message.pose),
    point_stride: message.point_stride ?? 0,
    fields: message.fields?.map(normalizePackedElementField) ?? [],
    data: normalizeByteArray(message.data),
  };
}

/** The points without the padding that `row_step` allows at the end of each row */
function withoutRowPadding(cloud: PointCloud2): PointCloud2 {
  const { width, height, point_step, row_step, data } = cloud;
  const rowLength = width * point_step;
  if (rowLength === 0 || row_step <= rowLength || data.length < height * row_step) {
    return cloud;
  }
  const packed = new Uint8Array(rowLength * height);
  for (let row = 0; row < height; row++) {
    const start = row * row_step;
    packed.set(data.subarray(start, start + rowLength), row * rowLength);
  }
  return { ...cloud, row_step: rowLength, data: packed };
}

function normalizePointCloud2(message: PartialMessage<PointCloud2>): PointCloud2 {
  return withoutRowPadding({
    header: normalizeHeader(message.header),
    height: message.height ?? 0,
    width: message.width ?? 0,
    fields: message.fields?.map(normalizePointField) ?? [],
    is_bigendian: message.is_bigendian ?? false,
    point_step: message.point_step ?? 0,
    row_step: message.row_step ?? 0,
    data: normalizeByteArray(message.data),
    is_dense: message.is_dense ?? false,
  });
}

function getTimestamp(pointCloud: PointCloud | PointCloud2): Time {
  return "header" in pointCloud ? pointCloud.header.stamp : pointCloud.timestamp;
}

function getFrameId(pointCloud: PointCloud | PointCloud2): string {
  return "header" in pointCloud ? pointCloud.header.frame_id : pointCloud.frame_id;
}

function getStride(pointCloud: PointCloud | PointCloud2): number {
  return "point_step" in pointCloud ? pointCloud.point_step : pointCloud.point_stride;
}

/** Every point in the data, in the order they are drawn */
function filterLayout({ fields, data, ...cloud }: PointCloud | PointCloud2): PointLayout {
  const point_step = "point_step" in cloud ? cloud.point_step : cloud.point_stride;
  return pointLayout({ fields, data, point_step })!;
}

function filterMask(
  filter: PointFilter | undefined,
  pointCloud: PointCloud | PointCloud2,
  frames: PointFrames,
): PointMask | undefined {
  return filter && pointFilterMask(filter, filterLayout(pointCloud), frames);
}

function getPose(pointCloud: PointCloud | PointCloud2): Pose {
  return "pose" in pointCloud ? pointCloud.pose : makePose();
}

export function createStixelMaterial(settings: LayerSettingsPointClouds): THREE.LineBasicMaterial {
  const hide = hideUnpaintedPoints(settings);
  const transparent = colorHasTransparency(settings) || hide;
  const material = new THREE.LineBasicMaterial({
    vertexColors: true,
    transparent,
    alphaTest: hide ? 1 / 255 : 0,
    depthWrite: true,
  });
  return material;
}

function createStixelGeometry(topic: string, usage: THREE.Usage): DynamicBufferGeometry {
  const geometry = new DynamicBufferGeometry(usage);
  geometry.name = `${topic}:PointCloud:stixelGeometry`;
  geometry.createAttribute("position", Float32Array, 3);
  geometry.createAttribute("color", Uint8Array, 4, true);
  return geometry;
}

class StixelsRenderable extends Renderable<ChildUserData, /*TRenderer=*/ undefined> {
  #stixels: THREE.LineSegments<DynamicBufferGeometry, THREE.LineBasicMaterial>;
  public readonly geometry: DynamicBufferGeometry;
  /** What its layer colors were made with, see `RingColoring.key` */
  public colorKey: string | undefined;
  #cameraOriginalColors: Uint8Array | undefined;
  #cameraPaintedPoints: Uint8Array | undefined;
  #originalOpacity: Uint8Array | undefined;

  public constructor(
    name: string,
    userData: ChildUserData,
    geometry: DynamicBufferGeometry,
    material: THREE.LineBasicMaterial,
  ) {
    super(name, undefined, userData);
    this.geometry = geometry;
    const stixels = new THREE.LineSegments<DynamicBufferGeometry, THREE.LineBasicMaterial>(
      geometry,
      material,
    );
    // We don't calculate the bounding sphere for points, so frustum culling is disabled
    stixels.frustumCulled = false;
    stixels.name = `${userData.topic}:PointCloud:stixels`;
    this.#stixels = stixels;
    this.add(stixels);
  }

  public override dispose(): void {
    this.#stixels.geometry.dispose();
  }

  public override partPose(): "origin" {
    return "origin";
  }

  public setCameraCoverage(
    original: Uint8Array | undefined,
    painted: Uint8Array | undefined,
  ): void {
    this.#cameraOriginalColors = original;
    this.#cameraPaintedPoints = painted;
    this.#originalOpacity = undefined;
  }

  /** Whether the stixels are those of these points; hidden ones have no place */
  public isAt(positions: Float32Array): boolean {
    const tops = this.geometry.attributes.position!.array as Float32Array;
    if (this.geometry.drawRange.count * 3 !== positions.length * 2) {
      return false;
    }
    for (let i = 0; i < positions.length; i += 3) {
      const top = tops.subarray(i * 2, i * 2 + 3);
      const isHidden = top[0] === 0 && top[1] === 0 && top[2] === 0;
      if (!isHidden && !sameBytes(top, positions.subarray(i, i + 3))) {
        return false;
      }
    }
    return true;
  }

  /** Changes the layer colors, which a camera may have painted over */
  public setColors(layerColors: Uint8Array, { hide }: { hide: boolean }): void {
    this.updateCameraFallback({ hide: false });
    const attribute = this.geometry.attributes.color!;
    const count = Math.min(this.geometry.drawRange.count, attribute.count) / 2;
    if (layerColors.length !== count * 4) {
      return;
    }
    const colors = attribute.array as Uint8Array;
    for (let i = 0; i < count; i++) {
      const color = layerColors.subarray(i * 4, i * 4 + 4);
      if (this.#cameraPaintedPoints?.[i] === 1) {
        colors[i * 8 + 3] = colors[i * 8 + 7] = color[3]!;
      } else {
        colors.set(color, i * 8);
        colors.set(color, i * 8 + 4);
      }
    }
    if (this.#cameraOriginalColors) {
      this.#cameraOriginalColors = layerColors.slice();
    }
    this.updateCameraFallback({ hide });
    attribute.needsUpdate = true;
  }

  public recolor(
    paint?: (
      positions: Float32Array,
      colors: Uint8Array,
      count: number,
      painted: Uint8Array,
    ) => void,
  ): void {
    const attribute = this.geometry.attributes.color!;
    const count = Math.min(this.geometry.drawRange.count, attribute.count) / 2;
    const original = this.#cameraOriginalColors;
    if (count === 0 || (!paint && !original)) {
      this.updateCameraFallback({ hide: false });
      return;
    }
    this.updateCameraFallback({ hide: false });
    const target = new Uint32Array(attribute.array.buffer, attribute.array.byteOffset, count * 2);
    const colors = original?.slice() ?? new Uint8Array(count * 4);
    const packed = new Uint32Array(colors.buffer, colors.byteOffset, count);
    if (!original) {
      for (let i = 0; i < count; i++) {
        packed[i] = target[i * 2]!;
      }
    }
    if (paint) {
      const vertices = this.geometry.attributes.position!.array as Float32Array;
      const tops = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        tops.set(vertices.subarray(i * 6, i * 6 + 3), i * 3);
      }
      const baseline = original ?? colors.slice();
      const painted = new Uint8Array(count);
      paint(tops, colors, count, painted);
      this.setCameraCoverage(baseline, painted);
    } else {
      this.setCameraCoverage(undefined, undefined);
    }
    for (let i = 0; i < count; i++) {
      target[i * 2] = target[i * 2 + 1] = packed[i]!;
    }
    attribute.needsUpdate = true;
  }

  public updateCameraFallback({ hide }: { hide: boolean }): void {
    const attribute = this.geometry.attributes.color!;
    const colors = attribute.array as Uint8Array;
    const count = Math.min(this.geometry.drawRange.count, attribute.count) / 2;
    const original = this.#cameraOriginalColors;
    if (original == undefined && this.#originalOpacity == undefined && !hide) {
      return;
    }
    const hadSaved = this.#originalOpacity != undefined;
    const saved = (this.#originalOpacity ??= new Uint8Array(count));
    for (let i = 0; i < count; i++) {
      const offset = i * 8 + 3;
      if (hide && !original && !hadSaved) {
        saved[i] = colors[offset]!;
      }
      const alpha =
        hide && this.#cameraPaintedPoints?.[i] !== 1 ? 0 : (original?.[i * 4 + 3] ?? saved[i]!);
      colors[offset] = colors[offset + 4] = alpha;
    }
    if (!hide) {
      this.#originalOpacity = undefined;
    }
    attribute.needsUpdate = true;
  }

  public updateMaterial(material: THREE.LineBasicMaterial) {
    this.#stixels.material = material;
  }
}
