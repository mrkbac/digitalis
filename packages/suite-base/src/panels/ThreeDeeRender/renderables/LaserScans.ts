// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { Time, toNanoSec } from "@foxglove/rostime";
import { LaserScan as FoxgloveLaserScan } from "@foxglove/schemas";
import * as THREE from "three/webgpu";

import { SettingsTreeAction } from "@digitalis/suite";
import {
  createGeometry,
  createPointBuffers,
  PointsRenderable,
  DECAY_HISTORY_LIMITS,
  DECAY_LIMITED,
  keepDecayingTopics,
  pointDecayTime,
  updateDecayRing,
  isSameRecord,
  pointStyle,
  placeScans,
  heldHistory,
  keepRingForSeek,
  notePlayedScan,
  KeptHistories,
  pointDecodeKey,
  type DecayHistoryIngest,
  type PlayedScans,
  type ScanEntry,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/pointExtensionUtils";
import {
  DEFAULT_POINT_SETTINGS,
  LayerSettingsPointExtension,
} from "@digitalis/suite-base/panels/ThreeDeeRender/settingsNodes/topics";
import type { MessageEvent, RosObject, RosValue } from "@digitalis/suite-base/players/types";
import { emptyPose } from "@digitalis/suite-base/util/Pose";

import type { DynamicBufferGeometry } from "../DynamicBufferGeometry";
import type { AnyRendererSubscription } from "../IRenderer";
import { BaseUserData, ChildUserData, Renderable } from "../Renderable";
import type { Renderer } from "../Renderer";
import { PartialMessage, PartialMessageEvent, SceneExtension } from "../SceneExtension";
import { SettingsTreeEntry, SettingsTreeNodeWithActionHandler } from "../SettingsManager";
import { LASERSCAN_DATATYPES as FOXGLOVE_LASERSCAN_DATATYPES } from "../foxglove";
import { normalizeFloat32Array, normalizeTime, normalizePose } from "../normalizeMessages";
import { LASERSCAN_DATATYPES as ROS_LASERSCAN_DATATYPES, LaserScan as RosLaserScan } from "../ros";
import { laserScanSettingsNode } from "../settingsNodes/topics";
import { topicIsConvertibleToSchema } from "../topicIsConvertibleToSchema";
import { Pose } from "../transforms";
import { getColorConverter, typicalRange, writeColor } from "./colorMode";
import {
  DecayPointRing,
  type ReadScanSource,
  type RingColoring,
} from "./pointClouds/DecayPointRing";
import { KeptSources, type ScanSource } from "./pointClouds/ScanSource";
import type { TimeSpan } from "./pointClouds/TimeSpans";
import { MISSING_TRANSFORM } from "./transforms";

type LayerSettingsLaserScan = LayerSettingsPointExtension;
const DEFAULT_SETTINGS = DEFAULT_POINT_SETTINGS;

type NormalizedLaserScan = {
  timestamp: Time;
  frame_id: string;
  pose: Pose;
  start_angle: number;
  end_angle: number;
  range_min: number;
  range_max: number;
  /** ROS scans give the beam spacing; others spread the beams evenly from start to end */
  angle_increment?: number;
  ranges: Float32Array;
  intensities: Float32Array;
};

type LaserScanHistoryUserData = BaseUserData & {
  settings: LayerSettingsLaserScan;
  topic: string;
  latestLaserScan: NormalizedLaserScan;
  historyOnly?: boolean;
  recordId?: string;
  latestOriginalMessage: Record<string, RosValue> | undefined;
};

const ALL_LASERSCAN_DATATYPES = new Set<string>([
  ...FOXGLOVE_LASERSCAN_DATATYPES,
  ...ROS_LASERSCAN_DATATYPES,
]);

const INVALID_LASERSCAN = "INVALID_LASERSCAN";

const tempColor = { r: 0, g: 0, b: 0, a: 0 };

type LaserScanUserData = ChildUserData & {
  laserScan: NormalizedLaserScan;
  originalMessage: Record<string, RosValue> | undefined;
};

class LaserScanRenderable extends PointsRenderable<LaserScanUserData> {
  public override details(): Record<string, RosValue> {
    return this.userData.originalMessage ?? {};
  }

  public override instanceDetails(instanceId: number): Record<string, RosValue> | undefined {
    const position = this.partPose(instanceId);
    return {
      ...(typeof position === "object" && position.position),
      ...beamDetails(this.userData.laserScan, instanceId),
    };
  }
}

function beamDetails(laserScan: NormalizedLaserScan, index: number): Record<string, RosValue> {
  const range = laserScan.ranges[index];
  // Intensities are optional
  return laserScan.intensities.length > 0
    ? { range, intensity: laserScan.intensities[index] }
    : { range };
}

function laserSource(laserScan: NormalizedLaserScan, message: RosObject): ScanSource {
  return {
    message,
    payload: laserScan.ranges,
    pointDetails: (index) => beamDetails(laserScan, index),
  };
}

function normalizeLaserMessage(original: unknown): NormalizedLaserScan {
  const message = original as PartialMessage<RosLaserScan | FoxgloveLaserScan>;
  return "header" in message
    ? normalizeRosLaserScan(message)
    : normalizeFoxgloveLaserScan(message as PartialMessage<FoxgloveLaserScan>);
}

class LaserScanHistoryRenderable extends Renderable<LaserScanHistoryUserData> {
  public override pickable = false; // Picking happens on child renderables
  /** The latest scan, drawn and picked as a regular renderable */
  #latest: ScanEntry<LaserScanRenderable>;
  /** With a decay time, scans older than the latest accumulate here */
  #decayRing: DecayPointRing | undefined;
  /** Decodes scans older than the latest before they are copied into the ring */
  #scratch: DynamicBufferGeometry | undefined;
  // Whether a read-back scan used #scratch since the last frame
  #scratchUsed = false;
  readonly #sources: { kept: KeptSources; readSource: ReadScanSource };
  /** Unset while only read-back scans are drawn */
  public played: PlayedScans | undefined;

  public constructor(
    topic: string,
    renderer: Renderer,
    userData: LaserScanHistoryUserData,
    /** How to look up the messages of older scans, see DecayPointRing */
    sources: { kept: KeptSources; readSource: ReadScanSource },
    /** Older scans kept through a seek */
    decayRing?: DecayPointRing,
  ) {
    super(topic, renderer, userData);
    this.#sources = sources;
    this.#decayRing = decayRing;
    if (decayRing) {
      this.add(decayRing);
    }

    const geometry = createGeometry(topic, THREE.DynamicDrawUsage);
    geometry.resize(0);
    const points = new LaserScanRenderable(
      topic,
      {
        pose: userData.latestLaserScan.pose,
        topic,
        laserScan: userData.latestLaserScan,
        originalMessage: userData.latestOriginalMessage,
      },
      createPointBuffers(topic, geometry),
    );

    this.#latest = {
      messageTime: userData.messageTime,
      receiveTime: userData.receiveTime,
      frameId: userData.frameId,
      renderable: points,
    };
    this.add(points);
  }
  public override dispose(): void {
    this.userData.latestOriginalMessage = undefined;
    this.#latest.renderable.dispose();
    this.#decayRing?.dispose();
    this.#scratch?.dispose();
    this.renderer.settings.errors.remove(this.userData.settingsPath, DECAY_LIMITED);
    super.dispose();
  }

  public updateLaserScan(
    laserScan: NormalizedLaserScan,
    originalMessage: RosObject | undefined,
    settings: LayerSettingsLaserScan,
    receiveTime: bigint,
  ): void {
    const messageTime = toNanoSec(laserScan.timestamp);
    this.userData.receiveTime = receiveTime;
    this.userData.messageTime = messageTime;
    this.userData.frameId = this.renderer.normalizeFrameId(laserScan.frame_id);
    this.userData.latestLaserScan = laserScan;
    this.userData.latestOriginalMessage = originalMessage;

    this.userData.settings = settings;
    this.#decayRing?.setColoring(laserColoring(settings));
    const invalid = laserScanError(laserScan, settings);
    if (invalid != undefined) {
      invalidLaserScanError(this.renderer, this, invalid);
      return;
    }
    this.renderer.settings.errors.removeFromTopic(this.userData.topic, INVALID_LASERSCAN);

    const latestEntry = this.#latest;
    const latest = latestEntry.renderable;
    const style = pointStyle(settings);
    latest.setStyle(style);
    this.#decayRing?.setStyle(style);

    // With a decay time, the previous scan moves into the ring before it is overwritten. A settings
    // change redraws the same scan, which must not add it to the history
    const previousCount = latest.geometry.drawRange.count;
    // (the same message read back after a seek and played counts as the same scan)
    const sameScan =
      laserScan === latest.userData.laserScan ||
      isSameRecord(
        { recordId: this.userData.recordId, receiveTime, messageTime, payload: laserScan.ranges },
        { ...latestEntry, payload: latest.userData.laserScan.ranges },
      );
    if (settings.decayTime > 0 && previousCount > 0 && !sameScan) {
      this.#pushLatest(this.#ring(settings));
    }

    if (this.userData.recordId != undefined) {
      this.#decayRing?.removeRecord(this.userData.recordId);
    }
    latestEntry.receiveTime = receiveTime;
    latestEntry.messageTime = messageTime;
    latestEntry.recordId = this.userData.recordId;
    latestEntry.frameId = this.userData.frameId;
    latest.userData.pose = laserScan.pose;
    latest.userData.laserScan = laserScan;
    latest.userData.originalMessage = originalMessage;
    latest.userData.messageTime = messageTime;

    decodeLaserScan(laserScan, settings, latest.geometry);
  }

  #pushLatest(ring: DecayPointRing): void {
    const { receiveTime, messageTime, recordId, frameId, renderable: latest } = this.#latest;
    const count = latest.geometry.drawRange.count;
    const { position, color } = latest.geometry.attributes;
    ring.push(
      {
        receiveTime,
        messageTime,
        recordId,
        frameId,
        pose: latest.userData.pose,
        source: laserSource(latest.userData.laserScan, latest.userData.originalMessage ?? {}),
      },
      (position!.array as Float32Array).subarray(0, count * 3),
      (color!.array as Uint8Array).subarray(0, count * 4),
    );
  }

  /** The older scans, for the renderable that replaces this one after a seek, if they still hold */
  public takeHistory(): DecayPointRing | undefined {
    const ring = this.#decayRing;
    const latestPoints = this.#latest.renderable.geometry.drawRange.count;
    if (
      !ring ||
      !this.played ||
      latestPoints === 0 ||
      !keepRingForSeek(this.renderer, ring, {
        settings: this.userData.settings,
        latest: this.#latest,
        latestPoints,
        played: this.played,
        decodeKey: pointDecodeKey(this.userData.settings),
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

  /**
   * Decodes a scan older than the latest one (e.g. read back after a seek) straight into the decay
   * ring, leaving the latest scan as it is
   */
  public addOlderScan(
    laserScan: NormalizedLaserScan,
    settings: LayerSettingsLaserScan,
    receiveTime: bigint,
    recordId: string | undefined,
    originalMessage: RosObject,
    options?: { onlyHeld?: boolean },
  ): void {
    if (
      recordId != undefined &&
      this.#decayRing?.holdsRecord(recordId) === true &&
      this.#decayRing.hasCurrentColors(recordId)
    ) {
      return;
    }
    // (a scan the ring already holds, e.g. played and then read back, is skipped by its push)
    if (laserScanError(laserScan, settings) != undefined) {
      return;
    }
    this.#scratch ??= createGeometry(`${this.userData.topic}:older`, THREE.StaticDrawUsage);
    this.#scratchUsed = true;
    decodeLaserScan(laserScan, settings, this.#scratch);
    const { position, color } = this.#scratch.attributes;
    const count = laserScan.ranges.length;
    this.#ring(settings).push(
      {
        receiveTime,
        messageTime: toNanoSec(laserScan.timestamp),
        recordId,
        frameId: this.renderer.normalizeFrameId(laserScan.frame_id),
        pose: laserScan.pose,
        source: laserSource(laserScan, originalMessage),
      },
      (position!.array as Float32Array).subarray(0, count * 3),
      (color!.array as Uint8Array).subarray(0, count * 4),
      undefined,
      undefined,
      options,
    );
  }

  #ring(settings: LayerSettingsLaserScan): DecayPointRing {
    if (!this.#decayRing) {
      this.#decayRing = new DecayPointRing(
        this.userData.topic,
        pointStyle(settings),
        DECAY_HISTORY_LIMITS,
        this.#sources,
      );
      this.add(this.#decayRing);
      if (this.played) {
        // Without a decay time, playback left out scans until now
        this.played.since = this.#latest.receiveTime;
      }
    }
    this.#decayRing.setColoring(laserColoring(settings));
    return this.#decayRing;
  }

  public invalidateLastEntry() {
    this.#latest.renderable.geometry.resize(0);
  }

  public startFrame(currentTime: bigint, renderFrameId: string, fixedFrameId: string): void {
    // A history-only layer has no latest scan until playback supplies one
    let resolved =
      this.userData.historyOnly === true ||
      placeScans(
        this.renderer,
        this.userData.settingsPath,
        [this.#latest],
        currentTime,
        renderFrameId,
        fixedFrameId,
      );
    this.#latest.renderable.syncPoints();
    // A frame with no read-back scan ends the burst after a seek: don't keep its buffers
    if (!this.#scratchUsed) {
      this.#scratch?.dispose();
      this.#scratch = undefined;
    }
    this.#scratchUsed = false;
    resolved = this.#updateDecayRing(currentTime, renderFrameId, fixedFrameId) && resolved;
    if (resolved) {
      this.renderer.settings.errors.remove(this.userData.settingsPath, MISSING_TRANSFORM);
    }
  }

  /** Expires, budgets and poses the decay ring; returns whether all its scans resolved */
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
      DECAY_HISTORY_LIMITS.maxPoints,
      this.#latest.renderable.geometry.drawRange.count,
      currentTime,
      renderFrameId,
      fixedFrameId,
    );
  }
}

export class LaserScans extends SceneExtension<LaserScanHistoryRenderable> {
  public static extensionId = "foxglove.LaserScans";
  readonly #keptSources = new KeptSources();
  readonly #keptHistories = new KeptHistories();

  public constructor(renderer: Renderer) {
    super(LaserScans.extensionId, renderer);
  }

  public override dispose(): void {
    this.#keptHistories.dispose();
    super.dispose();
  }

  public override getSubscriptions(): readonly AnyRendererSubscription[] {
    return [
      {
        type: "schema",
        schemaNames: ROS_LASERSCAN_DATATYPES,
        subscription: {
          handler: this.#handleLaserScan,
          filterQueue: (msgs) => keepDecayingTopics(this.renderer, msgs),
        },
      },
      {
        type: "schema",
        schemaNames: FOXGLOVE_LASERSCAN_DATATYPES,
        subscription: {
          handler: this.#handleLaserScan,
          filterQueue: (msgs) => keepDecayingTopics(this.renderer, msgs),
        },
      },
    ];
  }

  public override settingsNodes(): SettingsTreeEntry[] {
    const configTopics = this.renderer.config.topics;
    const handler = this.handleSettingsAction;
    const entries: SettingsTreeEntry[] = [];
    for (const topic of this.renderer.topics ?? []) {
      const isLaserScan = topicIsConvertibleToSchema(topic, ALL_LASERSCAN_DATATYPES);
      if (!isLaserScan) {
        continue;
      }
      const config = (configTopics[topic.name] ?? {}) as Partial<LayerSettingsLaserScan>;
      const node: SettingsTreeNodeWithActionHandler = {
        ...laserScanSettingsNode(topic, config),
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

    for (const [topic, renderable] of this.renderables) {
      if (!renderable.userData.settings.visible) {
        renderable.removeFromParent();
        renderable.dispose();
        this.renderables.delete(topic);
        continue;
      }
      renderable.startFrame(currentTime, renderFrameId, fixedFrameId);
    }
  }

  public override handleSettingsAction = (action: SettingsTreeAction): void => {
    const path = action.payload.path;
    if (action.action !== "update" || path.length !== 3) {
      return;
    }

    this.saveSetting(path, action.payload.value);

    // Update the renderable
    const topicName = path[1]!;
    const renderable = this.renderables.get(topicName);
    if (renderable) {
      const prevSettings = this.renderer.config.topics[topicName];
      const settings = { ...DEFAULT_SETTINGS, ...prevSettings };

      if (renderable.userData.historyOnly === true) {
        renderable.userData.settings = settings;
        renderable.decayRing()?.setColoring(laserColoring(settings));
      } else {
        renderable.updateLaserScan(
          renderable.userData.latestLaserScan,
          renderable.userData.latestOriginalMessage,
          settings,
          renderable.userData.receiveTime,
        );
      }
    }
  };

  #handleLaserScan = (
    messageEvent: PartialMessageEvent<RosLaserScan | FoxgloveLaserScan>,
  ): void => {
    const laserScan = normalizeLaserMessage(messageEvent.message);
    const receiveTime = toNanoSec(messageEvent.receiveTime);
    const renderable = this.#getOrCreateRenderable(messageEvent, laserScan);
    renderable.userData.historyOnly = undefined;
    renderable.played = notePlayedScan(this.renderer, renderable.played, messageEvent);
    renderable.userData.recordId = messageEvent.recordId;
    renderable.updateLaserScan(
      laserScan,
      messageEvent.message as RosObject,
      renderable.userData.settings,
      receiveTime,
    );
  };

  #getOrCreateRenderable(
    messageEvent: MessageEvent,
    laserScan: NormalizedLaserScan,
  ): LaserScanHistoryRenderable {
    const { topic, receiveTime } = messageEvent;
    let renderable = this.renderables.get(topic);
    if (!renderable) {
      // Set the initial settings from default values merged with any user settings
      const userSettings = (this.renderer.config.topics[topic] ??
        {}) as Partial<LayerSettingsLaserScan>;
      const settings = { ...DEFAULT_SETTINGS, ...userSettings };
      if (settings.colorField == undefined) {
        settings.colorField = "intensity";
        settings.colorMode = "colormap";
        settings.colorMap = "turbo";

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
      }

      const messageTime = toNanoSec(laserScan.timestamp);
      renderable = new LaserScanHistoryRenderable(
        topic,
        this.renderer,
        {
          receiveTime: toNanoSec(receiveTime),
          messageTime,
          frameId: this.renderer.normalizeFrameId(laserScan.frame_id),
          pose: laserScan.pose,
          settingsPath: ["topics", topic],
          settings,
          topic,
          latestLaserScan: laserScan,
          latestOriginalMessage: messageEvent.message as RosObject,
        },
        {
          kept: this.#keptSources,
          readSource: async (scan) => {
            const event = await this.renderer.readScan(topic, scan);
            return (
              event && laserSource(normalizeLaserMessage(event.message), event.message as RosObject)
            );
          },
        },
        this.#keptHistories.take(topic),
      );

      this.add(renderable);
      this.renderables.set(topic, renderable);
    }

    return renderable;
  }

  public readonly historySchemas: ReadonlySet<string> = new Set([
    ...ROS_LASERSCAN_DATATYPES,
    ...FOXGLOVE_LASERSCAN_DATATYPES,
  ]);

  public keepHistory(): void {
    this.#keptHistories.keep(this.renderer, this.renderables);
  }

  public heldHistory(topic: string, span: TimeSpan): ReturnType<DecayHistoryIngest["heldHistory"]> {
    return heldHistory(this.renderables.get(topic)?.decayRing(), span);
  }

  public needsHistoryOf(topic: string): boolean {
    return this.renderables.get(topic)?.decayRing()?.needsSources() === true;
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
    const laserScan = normalizeLaserMessage(messageEvent.message);
    if (!renderable) {
      renderable = this.#getOrCreateRenderable(messageEvent, laserScan);
      renderable.userData.historyOnly = true;
    }
    const { settings, historyOnly } = renderable.userData;
    const sameAsDrawn =
      historyOnly !== true &&
      isSameRecord(
        {
          recordId,
          receiveTime,
          messageTime: toNanoSec(laserScan.timestamp),
          payload: laserScan.ranges,
        },
        { ...renderable.userData, payload: renderable.userData.latestLaserScan.ranges },
      );
    if (settings.decayTime <= 0 || sameAsDrawn) {
      return undefined;
    }
    renderable.addOlderScan(
      laserScan,
      settings,
      receiveTime,
      recordId,
      messageEvent.message as RosObject,
      options,
    );
    return toNanoSec(laserScan.timestamp);
  }
}

/** Why a scan can't be drawn with these settings, or undefined if it can */
function laserScanError(
  laserScan: NormalizedLaserScan,
  settings: LayerSettingsLaserScan,
): string | undefined {
  const { intensities, ranges } = laserScan;
  if (intensities.length !== 0 && intensities.length !== ranges.length) {
    return `LaserScan intensities length (${intensities.length}) does not match ranges length (${ranges.length})`;
  }
  const { colorField } = settings;
  if (colorField !== "intensity" && colorField !== "range") {
    return `LaserScan color field must be either 'intensity' or 'range', found '${colorField}'`;
  }
  return undefined;
}

/** Writes a scan's points and colors into `geometry` */
function decodeLaserScan(
  laserScan: NormalizedLaserScan,
  settings: LayerSettingsLaserScan,
  geometry: DynamicBufferGeometry,
): void {
  const { ranges } = laserScan;
  geometry.resize(ranges.length);
  const positions = geometry.attributes.position!.array as Float32Array;
  const colorAttribute = geometry.attributes.color!;
  writeLaserColors(laserScan, settings, colorAttribute.array as Uint8Array);

  // Ranges to points in the scan plane; out-of-range returns are NaN, which is never drawn
  const { start_angle: angleMin, range_min: rangeMin, range_max: rangeMax } = laserScan;
  // The beam spacing a ROS scan states: its beam count need not fit (angle_max - angle_min)
  // exactly, e.g. when it is rounded up. A single beam is at the start angle (and would divide
  // 0 by 0).
  const angleIncrement =
    laserScan.angle_increment != undefined &&
    Number.isFinite(laserScan.angle_increment) &&
    laserScan.angle_increment !== 0
      ? laserScan.angle_increment
      : ranges.length > 1
        ? (laserScan.end_angle - angleMin) / (ranges.length - 1)
        : 0;
  for (let i = 0; i < ranges.length; i++) {
    const range = ranges[i]!;
    const inRange = range >= rangeMin && range <= rangeMax;
    const angle = angleMin + angleIncrement * i;
    positions[i * 3] = inRange ? range * Math.cos(angle) : NaN;
    positions[i * 3 + 1] = inRange ? range * Math.sin(angle) : NaN;
    positions[i * 3 + 2] = 0;
  }

  geometry.attributes.position!.needsUpdate = true;
  colorAttribute.needsUpdate = true;
}

/** Writes the RGBA of each beam to `colors` */
function writeLaserColors(
  { intensities, ranges }: NormalizedLaserScan,
  settings: LayerSettingsLaserScan,
  colors: Uint8Array,
): void {
  const { colorField } = settings;
  // Determine min/max color values (if needed)
  let minColorValue = settings.minValue ?? Number.POSITIVE_INFINITY;
  let maxColorValue = settings.maxValue ?? Number.NEGATIVE_INFINITY;
  if (settings.minValue == undefined || settings.maxValue == undefined) {
    for (let i = 0; i < ranges.length; i++) {
      const colorValue = colorField === "range" ? ranges[i] : intensities[i];
      if (Number.isFinite(colorValue)) {
        minColorValue = Math.min(minColorValue, colorValue!);
        maxColorValue = Math.max(maxColorValue, colorValue!);
      }
    }
    // With one end set, the typical range could lie on the wrong side of it
    if (
      colorField === "intensity" &&
      settings.minValue == undefined &&
      settings.maxValue == undefined
    ) {
      [minColorValue, maxColorValue] = typicalRange(intensities) ?? [minColorValue, maxColorValue];
    }
    minColorValue = settings.minValue ?? minColorValue;
    maxColorValue = settings.maxValue ?? maxColorValue;
  }

  // Build a method to convert raw color field values to RGBA
  const colorConverter =
    settings.colorMode === "rgba-fields"
      ? () => NaN // should never happen: rgba-fields is not supported for LaserScans
      : getColorConverter(
          settings as typeof settings & { colorMode: typeof settings.colorMode },
          minColorValue,
          maxColorValue,
        );

  for (let i = 0; i < ranges.length; i++) {
    const colorValue = colorField === "range" ? ranges[i]! : (intensities[i] ?? 0);
    colorConverter(tempColor, colorValue);
    writeColor(colors, i, tempColor.r, tempColor.g, tempColor.b, tempColor.a);
  }
}

function laserColoring(settings: LayerSettingsLaserScan): RingColoring {
  return {
    key: pointDecodeKey(settings),
    needsSource: true,
    colorsOf: (_scan, source) => {
      const laserScan = normalizeLaserMessage(source?.message ?? {});
      if (laserScanError(laserScan, settings) != undefined) {
        return undefined;
      }
      const colors = new Uint8Array(laserScan.ranges.length * 4);
      writeLaserColors(laserScan, settings, colors);
      return colors;
    },
  };
}

function invalidLaserScanError(
  renderer: Renderer,
  renderable: LaserScanHistoryRenderable,
  message: string,
): void {
  renderer.settings.errors.addToTopic(renderable.userData.topic, INVALID_LASERSCAN, message);
  renderable.invalidateLastEntry();
}

function normalizeFoxgloveLaserScan(
  message: PartialMessage<FoxgloveLaserScan>,
): NormalizedLaserScan {
  return {
    timestamp: normalizeTime(message.timestamp),
    frame_id: message.frame_id ?? "",
    pose: normalizePose(message.pose),
    start_angle: message.start_angle ?? 0,
    end_angle: message.end_angle ?? 0,
    range_min: -Infinity,
    range_max: Infinity,
    ranges: normalizeFloat32Array(message.ranges),
    intensities: normalizeFloat32Array(message.intensities),
  };
}

function normalizeRosLaserScan(message: PartialMessage<RosLaserScan>): NormalizedLaserScan {
  return {
    timestamp: normalizeTime(message.header?.stamp),
    frame_id: message.header?.frame_id ?? "",
    pose: emptyPose(),
    start_angle: message.angle_min ?? 0,
    end_angle: message.angle_max ?? 0,
    range_min: message.range_min ?? -Infinity,
    range_max: message.range_max ?? Infinity,
    angle_increment: message.angle_increment,
    ranges: normalizeFloat32Array(message.ranges),
    intensities: normalizeFloat32Array(message.intensities),
  };
}
