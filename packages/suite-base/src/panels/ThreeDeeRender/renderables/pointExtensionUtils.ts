// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

// This Source Code Form is subject to the terms of the Mozilla Public
// License, v2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/

import { toNanoSec } from "@foxglove/rostime";
import i18next from "i18next";
import * as THREE from "three/webgpu";

import type { PointFrames, PointLayout, PointMask } from "@digitalis/message-path";
import { DynamicBufferGeometry } from "@digitalis/suite-base/panels/ThreeDeeRender/DynamicBufferGeometry";
import {
  BaseUserData,
  ChildUserData,
  Renderable,
} from "@digitalis/suite-base/panels/ThreeDeeRender/Renderable";
import type { Renderer } from "@digitalis/suite-base/panels/ThreeDeeRender/Renderer";
import {
  MISSING_TRANSFORM,
  missingTransformMessage,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/transforms";
import {
  makePose,
  MAX_DURATION,
  Pose,
} from "@digitalis/suite-base/panels/ThreeDeeRender/transforms";
import { updatePose } from "@digitalis/suite-base/panels/ThreeDeeRender/updatePose";
import type { MessageEvent } from "@digitalis/suite-base/players/types";

import { LAYER_DEFAULT } from "../layers";
import type { LayerSettingsPointExtension } from "../settingsNodes/topics";
import { colorHasTransparency } from "./colorMode";
import { type ColorRamp, ColorRamps, PointWords, type ValueRange } from "./pointClouds/ColorRamps";
import type { DecayPointRing, RingStyle } from "./pointClouds/DecayPointRing";
import { storedFields, storedKey, writeStoredFields } from "./pointClouds/PointMaskPass";
import { RasterPoints } from "./pointClouds/RasterPoints";
import { createOrigins, setOrigin, SpeedArrows } from "./pointClouds/SpeedArrows";
import type { TimeSpan } from "./pointClouds/TimeSpans";
import type { FilterShader } from "./pointClouds/filterShader";
import { isPointVisible } from "./pointClouds/pointFilter";
import { FRAME_FLOATS, writeFrames } from "./pointClouds/pointFrames";

/**
 * Creates a THREE.Points object for a point cloud and scan messages
 * @param topic - topic name string for naming geometry
 * @param usage - THREE draw usage (ex: THREE.StaticDrawUsage)
 * @returns
 */
export function createGeometry(topic: string, usage: THREE.Usage): DynamicBufferGeometry {
  const geometry = new DynamicBufferGeometry(usage);
  geometry.name = `${topic}:PointScans:geometry`;
  geometry.createAttribute("position", Float32Array, 3);
  geometry.createAttribute("color", Uint8Array, 4, true);
  return geometry;
}

export function pointCloudColorEncoding<T extends LayerSettingsPointExtension>(
  settings: T,
): "srgb" | "linear" {
  switch (settings.colorMode) {
    case "flat":
    case "colormap":
    case "gradient":
      // converted to linear by getColorConverter
      return "linear";
    case "rgb":
    case "rgba":
    case "rgba-fields":
      return "srgb";
  }
}

const tempPoint = new THREE.Vector3();

/** How a point layer draws its points, from its settings */
export function pointStyle<T extends LayerSettingsPointExtension>(settings: T): RingStyle {
  const shape = settings.pointShape;
  return {
    shape: shape === "cube" || shape === "sphere" ? shape : "point",
    square: shape === "square",
    pointSize: settings.pointSize,
    cubeSize: settings.cubeSize,
    outline: settings.cubeOutline === true,
    transparent: colorHasTransparency(settings),
    encoding: pointCloudColorEncoding(settings),
  };
}

/** The arrays of a {@link PointsRenderable} and what draws them, with their GPU buffers and shaders */
export type PointBuffers = { geometry: DynamicBufferGeometry; points: RasterPoints };

export function createPointBuffers(topic: string, geometry: DynamicBufferGeometry): PointBuffers {
  const points = new RasterPoints(`${topic}:PointCloud:points`, { ramps: new ColorRamps() });
  points.userData.computeBounds = (box: THREE.Box3) => {
    const positions = points.positionAttribute().array as Float32Array;
    const mask = points.visiblePoints();
    for (let i = 0; i < points.drawCount * 3; i += 3) {
      tempPoint.fromArray(positions, i);
      if (!isPointVisible(mask, i / 3)) {
        continue;
      }
      if (Number.isFinite(tempPoint.x + tempPoint.y + tempPoint.z)) {
        box.expandByPoint(tempPoint);
      }
    }
  };
  return { geometry, points };
}

export function disposePointBuffers({ geometry, points }: PointBuffers): void {
  points.filterFrames()?.dispose();
  points.speedArrows()?.origins().dispose();
  points.dispose();
  geometry.dispose();
}

/**
 * Points decoded into a geometry's position/color arrays (CPU), drawn by a {@link RasterPoints}
 * that reads those same arrays. Picking reports the point index as the instance.
 */
export class PointsRenderable<TUserData extends ChildUserData = ChildUserData> extends Renderable<
  TUserData,
  /*TRenderer=*/ undefined
> {
  public geometry: DynamicBufferGeometry;
  public override pickableInstances = true;
  #points: RasterPoints;
  /** Of the values that the points have in place of colors, undefined if they have colors */
  public valueRange: ValueRange | undefined;
  /** Attribute versions last uploaded */
  #uploaded = { position: -1, color: -1 };
  /** What the points' `filterFields` were written from */
  #words: { cloud: object; fields: string } | undefined;
  /** What the speeds of the arrows were written from */
  #speeds: { cloud: object; key: string } | undefined;

  public constructor(name: string, userData: TUserData, buffers: PointBuffers) {
    super(name, undefined, userData);
    this.geometry = buffers.geometry;
    this.#points = buffers.points;
    this.add(this.#points);
  }

  public override dispose(): void {
    disposePointBuffers({ geometry: this.geometry, points: this.#points });
  }

  /**
   * Hands the buffers over to another renderable, emptied but with their GPU buffers and shaders.
   * This renderable must not be drawn anymore; disposing it leaves the buffers alone.
   */
  public takeBuffers(): PointBuffers {
    const { geometry } = this;
    const points = this.#points;
    points.removeFromParent();
    // A selected scan is highlighted by its layer
    points.traverse((object) => {
      object.layers.set(LAYER_DEFAULT);
    });
    points.drawCount = 0;
    this.geometry = new DynamicBufferGeometry();
    this.#points = new RasterPoints(points.name);
    return { geometry, points };
  }

  /** Draws only the points in `mask`, or all without one */
  public setMask(mask: PointMask | undefined): void {
    this.#words = undefined;
    this.#points.filterFrames()?.dispose();
    this.#points.setMask(mask);
  }

  /** Draws only the points that match `shader`, tested on the GPU. `cloud` is what `layout` is of. */
  public setFilter(
    shader: FilterShader,
    {
      cloud,
      layout,
      frames,
      cpuMask,
    }: {
      cloud: object;
      layout: PointLayout;
      /** All that `shader` needs, see fitsShaderFrames */
      frames: PointFrames;
      cpuMask: () => PointMask | undefined;
    },
  ): void {
    const fields = storedKey(shader);
    const size = layout.count * storedFields(shader).length;
    let words: Uint32Array | undefined;
    if (size > 0) {
      const last = this.#points.filterFields();
      const isWritten = this.#words?.cloud === cloud && this.#words.fields === fields;
      // Room to grow: a new buffer needs a new shader
      words = last && last.length >= size ? last : new Uint32Array(Math.ceil(size * 1.25));
      if (!isWritten || words !== last) {
        writeStoredFields(shader, layout, words);
      }
    }
    this.#words = { cloud, fields };
    this.#points.setFilter(shader, {
      fields: words,
      frames: this.#writeFrames(shader, frames),
      cpuMask,
    });
    this.#points.markFields(0, layout.count);
    this.#points.clearFilterQueue();
    this.#points.queueFilter(0, layout.count);
  }

  #writeFrames(
    shader: FilterShader,
    frames: PointFrames,
  ): THREE.StorageBufferAttribute | undefined {
    const size = shader.frames.length * FRAME_FLOATS;
    let rows = this.#points.filterFrames();
    if (rows?.array.length !== size) {
      rows?.dispose();
      rows = size > 0 ? new THREE.StorageBufferAttribute(new Float32Array(size), 4) : undefined;
    }
    if (rows) {
      writeFrames(shader, frames, rows.array as Float32Array);
      rows.needsUpdate = true;
    }
    return rows;
  }

  /**
   * Draws arrows for the speeds of the points, or none. `cloud` and `key` say what `speedsOf`
   * reads, `originRows` where the sensor is (see setOrigin).
   */
  public setArrows(
    arrows:
      | {
          cloud: object;
          key: string;
          seconds: number;
          testsAlpha: boolean;
          originRows: ArrayLike<number> | undefined;
          speedsOf: () => ArrayLike<number>;
        }
      | undefined,
  ): void {
    const points = this.#points;
    if (!arrows) {
      points.speedArrows()?.origins().dispose();
      points.setSpeedArrows(undefined);
      this.#speeds = undefined;
      return;
    }
    const drawn = points.speedArrows() ?? new SpeedArrows(createOrigins(1));
    points.setSpeedArrows(drawn);
    drawn.setSeconds(arrows.seconds);
    drawn.testsAlpha = arrows.testsAlpha;
    setOrigin(drawn.origins(), 0, arrows.originRows);
    const { cloud, key } = arrows;
    if (this.#speeds?.cloud !== cloud || this.#speeds.key !== key) {
      const speeds = arrows.speedsOf();
      if (drawn.speeds().length < speeds.length) {
        // Room to grow: a new buffer needs a new shader
        drawn.setSpeeds(new Float32Array(Math.ceil(speeds.length * 1.25)));
      }
      drawn.speeds().set(speeds);
      drawn.markSpeeds(0, speeds.length);
      this.#speeds = { cloud, key };
    }
  }

  /** The layer's older scans are part of the same cloud */
  public override pickedWith(): THREE.Object3D {
    return this.parent ?? this;
  }

  public override partPose(instanceId: number | undefined): Pose | "gone" | undefined {
    if (instanceId == undefined) {
      return undefined;
    }
    if (!isPointVisible(this.#points.visiblePoints(), instanceId)) {
      return "gone";
    }
    // The buffers keep their size when a scan has fewer points
    const position = this.geometry.attributes.position;
    if (!position || instanceId >= Math.min(this.geometry.drawRange.count, position.count)) {
      return "gone";
    }
    const pose = makePose();
    tempPoint.fromBufferAttribute(position, instanceId);
    if (!Number.isFinite(tempPoint.x + tempPoint.y + tempPoint.z)) {
      return "gone"; // e.g. a laser beam without a return
    }
    pose.position = { x: tempPoint.x, y: tempPoint.y, z: tempPoint.z };
    return pose;
  }

  public setStyle(style: RingStyle): void {
    const points = this.#points;
    points.pointSize = style.pointSize;
    points.square = style.square;
    points.encoding = style.encoding;
    points.setShape(style.shape, {
      cubeSize: style.cubeSize,
      outline: style.outline,
      transparent: style.transparent,
    });
  }

  /** The range of the values it draws */
  public shownRange(): ValueRange | undefined {
    return this.geometry.drawRange.count > 0 ? this.valueRange : undefined;
  }

  /** Colors the values of the points, over the range of the older scans in `ring` too */
  public updateRamp(ramp: ColorRamp | undefined, ring: DecayPointRing | undefined): void {
    const ownRange = this.shownRange();
    const range = ring ? ring.updateRamp(ownRange) : ownRange;
    const ramps = this.#points.ramps();
    if (this.valueRange && ramp && range) {
      ramps?.setRamp(ramp, range);
      ramps?.setWords(PointWords.Value);
    } else {
      ramps?.setWords(PointWords.Color);
    }
  }

  /** Points the GPU at the geometry's current arrays and uploads new data; call before rendering */
  public syncPoints(): void {
    const { position, color } = this.geometry.attributes;
    const points = this.#points;
    if (!position || !color) {
      points.drawCount = 0;
      return;
    }
    const count = Math.min(this.geometry.drawRange.count, position.count);
    points.setArrays(position.array as Float32Array, color.array as Uint8Array);
    if (position.version !== this.#uploaded.position || color.version !== this.#uploaded.color) {
      this.#uploaded = { position: position.version, color: color.version };
      points.markRange(0, count);
    }
    points.drawCount = count;
    points.updateShapes();
  }
}

type RenderObjectHistoryUserData = BaseUserData & {
  topic: string;
  settings: LayerSettingsPointExtension;
};

/** An object kept in a decay history. The history owns it and disposes it on eviction. */
export type HistoryRenderable = THREE.Object3D & {
  dispose(): void;
  /** Its draw count is this entry's share of {@link HistoryLimits.maxPoints}. */
  readonly geometry: THREE.BufferGeometry;
};

/** Required caps on a decay history; the decay time alone does not bound a fast or dense topic. */
export type HistoryLimits = {
  maxEntries: number;
  /** Total points drawn across all entries. */
  maxPoints: number;
};

/**
 * 10 M points is a few hundred MB of GPU buffers. The number of scans is only limited by the 16 bits
 * per point that name its scan, one of which stands for hidden points: 100 Hz for 10 minutes. A
 * point decay ring past these thins evenly, so they only set how dense the history can be.
 */
export const DECAY_HISTORY_LIMITS: HistoryLimits = { maxEntries: 65_535, maxPoints: 10_000_000 };

/** Each scan of a stixel history is an object with its own draw call */
export const STIXEL_HISTORY_LIMITS: HistoryLimits = { ...DECAY_HISTORY_LIMITS, maxEntries: 1_000 };

export const DECAY_LIMITED = "DECAY_LIMITED";

export function pointDecayTime(settings: Renderer["config"]["topics"][string] | undefined): number {
  return settings != undefined && "decayTime" in settings && typeof settings.decayTime === "number"
    ? settings.decayTime
    : 0;
}

/** A layer's queue between frames: every message of topics with a decay time, else only the latest */
export function keepDecayingTopics<T>(
  renderer: Renderer,
  msgs: MessageEvent<T>[],
): MessageEvent<T>[] {
  if (msgs.length === 0) {
    return msgs;
  }
  const finalQueue: MessageEvent<T>[] = [];
  for (const [topic, topicMsgs] of Map.groupBy(msgs, (msg) => msg.topic)) {
    if (pointDecayTime(renderer.config.topics[topic]) > 0) {
      finalQueue.push(...topicMsgs);
    } else {
      finalQueue.push(topicMsgs[topicMsgs.length - 1]!);
    }
  }
  return finalQueue;
}

/**
 * Tells apart distinct records received at the same time with the same header stamp (e.g. the
 * segments of one sweep published together): a 53-bit hash of the whole payload, about 0.3 ms per
 * MB. Used for sources without stable record IDs, only on a tie of both times.
 */
export function payloadFingerprint(payload: ArrayBufferView): number {
  const bytes = new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength);
  let a = Math.imul(0x811c9dc5 ^ bytes.length, 16777619);
  let b = 0x9747b28c ^ bytes.length;
  const wordCount = bytes.length >> 2;
  const mix = (word: number) => {
    a = Math.imul(a ^ word, 16777619);
    b = Math.imul(b ^ word, 0x5bd1e995) ^ (b >>> 15);
  };
  // The same little-endian words whatever the alignment of the view
  if ((bytes.byteOffset & 3) === 0) {
    for (const word of new Uint32Array(bytes.buffer, bytes.byteOffset, wordCount)) {
      mix(word);
    }
  } else {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let w = 0; w < wordCount; w++) {
      mix(view.getUint32(w * 4, true));
    }
  }
  for (let i = wordCount * 4; i < bytes.length; i++) {
    a = Math.imul(a ^ bytes[i]!, 16777619);
    b = Math.imul(b ^ bytes[i]!, 0x5bd1e995) ^ (b >>> 15);
  }
  return (a >>> 0) * 2 ** 21 + (b >>> 11);
}

type RecordKey = {
  recordId?: string;
  receiveTime: bigint;
  messageTime: bigint;
  payload: ArrayBufferView;
};

/**
 * Whether two scans are the same record: by record ID when both have one, else by both times and,
 * only on that tie, the payload fingerprint.
 */
export function isSameRecord(a: RecordKey, b: RecordKey): boolean {
  return a.recordId != undefined && b.recordId != undefined
    ? a.recordId === b.recordId
    : a.receiveTime === b.receiveTime &&
        a.messageTime === b.messageTime &&
        payloadFingerprint(a.payload) === payloadFingerprint(b.payload);
}

/**
 * A scene extension that takes messages read back after a seek straight into its decay history,
 * decoded right away (never through the renderer's message queue) and unsynchronized, since
 * historical scans have nothing to wait for. The drawn scan and anything newer are left to
 * playback, which delivers them through timestamp sync.
 */
export type DecayHistoryIngest = {
  /** Schemas it takes history for */
  readonly historySchemas: ReadonlySet<string>;
  /** Returns the header stamp of a scan it added to the history (to place it), else undefined */
  addHistoricalMessage(
    messageEvent: MessageEvent,
    options?: {
      /** Read again for a setting: scans the history left out stay out */
      onlyHeld?: boolean;
    },
  ): bigint | undefined;
  /** Call before a seek to the renderer's current time clears the layer: holds on to older scans */
  keepHistory(): void;
  /** The scans received in a span that it holds already, and what of the span to read for the rest */
  heldHistory(topic: string, span: TimeSpan): { missing: TimeSpan[]; oldestStamp?: bigint };
  /** Notes that it was given every scan received in a span */
  coverHistory(topic: string, span: TimeSpan): void;
  /** Whether scans it holds must be read again to apply a setting to them */
  needsHistoryOf?(topic: string): boolean;
};

export function isDecayHistoryIngest(extension: object): extension is DecayHistoryIngest {
  return "addHistoricalMessage" in extension;
}

/**
 * Expires, budget-checks and poses a layer's decay ring, and shows the notice that the limits shape
 * it (the latest scan alone fills the point budget, scans in the window were dropped for it, or the
 * ring keeps only 1 in N incoming scans) or clears it. Returns whether all its scans resolved.
 */
export function updateDecayRing(
  renderer: Renderer,
  {
    settings,
    settingsPath,
    historyOnly,
  }: {
    settings: LayerSettingsPointExtension;
    settingsPath: readonly string[];
    historyOnly?: boolean;
  },
  ring: DecayPointRing,
  maxPoints: number,
  latest: PointsRenderable,
  currentTime: bigint,
  renderFrameId: string,
  fixedFrameId: string,
): boolean {
  const latestPoints = latest.geometry.drawRange.count;
  const windowStart = currentTime - BigInt(Math.round(settings.decayTime * 1e9));
  ring.expire(windowStart);
  if (historyOnly === true) {
    ring.setStyle(pointStyle(settings));
  }
  // The latest scan counts toward the limits too, as when it was part of the history
  ring.enforceLimits({ maxPoints, reservePoints: latestPoints });

  const errors = renderer.settings.errors;
  const evictedUntil = ring.budgetEvictedUntil();
  const droppedInWindow = evictedUntil != undefined && evictedUntil >= windowStart;
  // No history fits next to the latest scan: it alone fills the budget, or the budget just dropped
  // the last history scan because one more scan its size doesn't fit (not merely an empty ring
  // whose scans expired)
  const noRoom =
    latestPoints >= maxPoints ||
    (ring.scanCount() === 0 && latestPoints * 2 > maxPoints && droppedInWindow);
  const state = noRoom
    ? "threeDee:decayHistoryLimited"
    : droppedInWindow
      ? "threeDee:decayHistoryDropped"
      : ring.stride() > 1
        ? "threeDee:decayHistoryThinned"
        : undefined;
  if (state == undefined) {
    errors.remove(settingsPath, DECAY_LIMITED);
    ring.noticeKey = undefined;
  } else {
    const locale = i18next.language;
    const key = `${locale} ${maxPoints} ${state} ${ring.stride()}`;
    // Format the text only when it changes (errors can also be cleared elsewhere, e.g. on a topic reset)
    if (key !== ring.noticeKey || !errors.hasError(settingsPath, DECAY_LIMITED)) {
      const values = {
        maxPoints: maxPoints.toLocaleString(locale),
        maxScans: DECAY_HISTORY_LIMITS.maxEntries.toLocaleString(locale),
        stride: ring.stride().toLocaleString(locale),
      };
      errors.add(settingsPath, DECAY_LIMITED, i18next.t(state, values));
    }
    ring.noticeKey = key;
  }

  ring.updateColors();
  ring.updateSpeeds();
  // Before `updatePoses`, which draws a selected scan's highlight in the new colors
  ring.updateRamp(latest.shownRange());
  ring.updateFilter();
  const missingFrame = ring.updatePoses(
    renderer.transformTree,
    currentTime,
    renderFrameId,
    fixedFrameId,
    { isTreePartial: renderer.isReadingTransforms },
  );
  if (ring.posesPending() || ring.filterPending() || ring.colorsPending() || ring.speedsPending()) {
    // Paused redraws stop on their own: draw again until every scan is placed, colored and filtered
    renderer.queueAnimationFrame();
  }
  if (missingFrame != undefined) {
    errors.add(
      settingsPath,
      MISSING_TRANSFORM,
      missingTransformMessage(
        renderer.transformTree,
        renderFrameId,
        fixedFrameId,
        missingFrame.frameId,
        currentTime,
        missingFrame.messageTime,
      ),
    );
    return false;
  }
  return true;
}

/**
 * Whatever changes how a scan is decoded, unlike how its points are drawn or which are shown. With
 * `asValues` the points get values, which the GPU colors.
 */
export function pointDecodeKey(
  settings: LayerSettingsPointExtension,
  { asValues }: { asValues: boolean },
): string {
  if (asValues) {
    return JSON.stringify(["values", settings.colorField])!;
  }
  return JSON.stringify([
    settings.colorMode,
    settings.colorField,
    settings.colorMap,
    settings.flatColor,
    settings.gradient,
    settings.explicitAlpha,
    settings.minValue,
    settings.maxValue,
  ])!;
}

/** Hands over the older scans before a seek, if they can be kept (see {@link keepRingForSeek}) */
type HistoryHolder = { takeHistory: () => DecayPointRing | undefined };

/** The decay rings of a layer's topics that outlast a seek, until its first frame */
export class KeptHistories {
  readonly #rings = new Map<string, DecayPointRing>();

  /** Before a seek clears `renderables` */
  public keep(renderer: Renderer, renderables: ReadonlyMap<string, HistoryHolder>): void {
    this.dispose();
    for (const [topic, renderable] of renderables) {
      const ring = renderable.takeHistory();
      if (ring) {
        this.#rings.set(topic, ring);
        renderer.disposeAfterDraw({
          dispose: () => {
            // Unless a renderable took it, or a later seek kept another one
            if (this.#rings.get(topic) === ring) {
              this.#rings.delete(topic);
              ring.dispose();
            }
          },
        });
      }
    }
  }

  /** For the renderable of `topic` after the seek */
  public take(topic: string): DecayPointRing | undefined {
    const ring = this.#rings.get(topic);
    this.#rings.delete(topic);
    return ring;
  }

  public dispose(): void {
    for (const ring of this.#rings.values()) {
      ring.dispose();
    }
    this.#rings.clear();
  }
}

/** See {@link DecayHistoryIngest.heldHistory} */
export function heldHistory(
  ring: DecayPointRing | undefined,
  span: TimeSpan,
): ReturnType<DecayHistoryIngest["heldHistory"]> {
  return ring
    ? { missing: ring.covered.missing(span), oldestStamp: ring.oldestMessageTime() }
    : { missing: [span] };
}

/** What a layer drew as its latest scans, one after another, since the last seek */
export type PlayedScans = {
  /** Receive time of the first one that went on into the older scans */
  since: bigint;
  /** An extension converted one of them, which can give another one for the same record later */
  isConvertedByExtension: boolean;
  /** The topics of the data source then: they are other ones once its messages changed */
  topics: Renderer["topics"];
};

/** Notes another scan that playback gave a layer */
export function notePlayedScan(
  renderer: Renderer,
  played: PlayedScans | undefined,
  { receiveTime, isConvertedByExtension = false }: MessageEvent,
): PlayedScans {
  return {
    since: played?.since ?? toNanoSec(receiveTime),
    isConvertedByExtension: played?.isConvertedByExtension === true || isConvertedByExtension,
    topics: played?.topics ?? renderer.topics,
  };
}

/**
 * Before a seek to the renderer's current time: prepares a layer's `ring` for the renderable that
 * replaces the layer's. Returns false if the older scans must be read again.
 */
export function keepRingForSeek(
  renderer: Renderer,
  ring: DecayPointRing,
  {
    settings,
    latest,
    latestPoints,
    played,
    decodeKey,
    pushLatest,
  }: {
    settings: LayerSettingsPointExtension;
    latest: { receiveTime: bigint };
    latestPoints: number;
    played: PlayedScans;
    /** What the ring's scans have to be decoded with, see `RingColoring.key` */
    decodeKey: string;
    /** Moves the latest scan into the ring */
    pushLatest: () => void;
  },
): boolean {
  const { currentTime, transformTree, fixedFrameId } = renderer;
  if (
    settings.decayTime <= 0 ||
    played.isConvertedByExtension ||
    played.topics !== renderer.topics
  ) {
    return false;
  }
  if (!renderer.hasSkippedMessages) {
    // Playback gave it all scans in between. Others may have been received with the first or last.
    const from = played.since + 1n;
    const expired = ring.expiredUntil();
    ring.covered.add({
      from: expired != undefined && expired > from ? expired : from,
      to: latest.receiveTime - 1n,
    });
  }
  const span = {
    from: currentTime - BigInt(Math.round(settings.decayTime * 1e9)),
    to: currentTime,
  };
  if (!ring.keepSpan(span, { decodeKey, reservePoints: latestPoints })) {
    return false;
  }
  if (latest.receiveTime >= span.from && latest.receiveTime <= span.to) {
    pushLatest();
    if (fixedFrameId != undefined) {
      // While the transforms around it are still there. An earlier seek may have taken the others.
      ring.updatePoses(transformTree, currentTime, fixedFrameId, fixedFrameId, {
        isTreePartial: true,
      });
    }
  }
  ring.holdPoses();
  return true;
}

/** A scan's renderable with the times and frame it is placed by */
export type ScanEntry<TRenderable extends THREE.Object3D> = {
  recordId?: string;
  receiveTime: bigint;
  messageTime: bigint;
  /** The scan's own frame, which can differ between the scans of one topic */
  frameId: string;
  renderable: TRenderable;
};

/**
 * Places each entry at its scan's pose. Returns whether all transforms resolved, else adds the
 * MISSING_TRANSFORM error for the first that didn't; the caller clears it once everything sharing
 * `settingsPath` resolves.
 */
export function placeScans(
  renderer: Renderer,
  settingsPath: readonly string[],
  entries: Iterable<ScanEntry<THREE.Object3D>>,
  currentTime: bigint,
  renderFrameId: string,
  fixedFrameId: string,
): boolean {
  let missing: ScanEntry<THREE.Object3D> | undefined;
  for (const entry of entries) {
    const placed = updatePose(
      entry.renderable,
      renderer.transformTree,
      renderFrameId,
      fixedFrameId,
      entry.frameId,
      currentTime,
      entry.messageTime,
    );
    if (!placed) {
      missing ??= entry;
    }
  }
  if (missing == undefined) {
    return true;
  }
  renderer.settings.errors.add(
    settingsPath,
    MISSING_TRANSFORM,
    missingTransformMessage(
      renderer.transformTree,
      renderFrameId,
      fixedFrameId,
      missing.frameId,
      currentTime,
      missing.messageTime,
    ),
  );
  return false;
}

/**
 * One renderable per scan over the decay time, for stixels (points keep only the latest scan as a
 * renderable and copy older ones into a {@link DecayPointRing}).
 */
export class RenderObjectHistory<TRenderable extends HistoryRenderable> {
  #history: ScanEntry<TRenderable>[];
  #parentRenderable: Renderable<RenderObjectHistoryUserData>;
  #renderer: Renderer;
  readonly #limits: HistoryLimits;

  public constructor({
    initial,
    renderer,
    parentRenderable,
    limits,
  }: {
    initial: ScanEntry<TRenderable>;
    renderer: Renderer;
    parentRenderable: Renderable<RenderObjectHistoryUserData>;
    limits: HistoryLimits;
  }) {
    this.#history = [initial];
    this.#renderer = renderer;
    this.#parentRenderable = parentRenderable;
    this.#limits = { ...limits };
  }

  /** Changes the point budget, applied at the next trim */
  public setMaxPoints(maxPoints: number): void {
    this.#limits.maxPoints = maxPoints;
  }

  public addHistoryEntry(entry: ScanEntry<TRenderable>): void {
    this.#history.push(entry);
    this.#evictOldest(this.#history.length - this.#limits.maxEntries);
  }

  /** The entry with these times for which `same` (checked only on such a tie) holds */
  public find(
    receiveTime: bigint,
    messageTime: bigint,
    same: (renderable: TRenderable) => boolean,
    recordId?: string,
  ): ScanEntry<TRenderable> | undefined {
    return this.#history.find(
      (entry) =>
        entry.receiveTime === receiveTime &&
        entry.messageTime === messageTime &&
        (recordId != undefined && entry.recordId != undefined
          ? recordId === entry.recordId
          : same(entry.renderable)),
    );
  }

  /** Removes a read-back record when playback makes it the latest. */
  public removeOlderRecord(recordId: string): void {
    const at = this.#history.findIndex((entry) => entry.recordId === recordId);
    if (at >= 0 && at < this.#history.length - 1) {
      const { renderable } = this.#history.splice(at, 1)[0]!;
      this.#parentRenderable.remove(renderable);
      renderable.dispose();
    }
  }

  /** Adds an entry older than the latest one (read back after a seek), in time order */
  public insertOlderEntry(entry: ScanEntry<TRenderable>): void {
    let at = this.#history.length - 1; // the latest stays last
    while (at > 0 && this.#history[at - 1]!.receiveTime > entry.receiveTime) {
      at--;
    }
    this.#history.splice(at, 0, entry);
    this.#evictOldest(this.#history.length - this.#limits.maxEntries);
    // A read-back window inserts many entries before the next frame trims them: cap it here
    this.#enforcePointBudget();
  }

  /** Disposes the `count` oldest entries, always keeping the latest. */
  #evictOldest(count: number): void {
    if (count <= 0) {
      return;
    }
    const evicted = this.#history.splice(0, Math.min(count, this.#history.length - 1));
    for (const entry of evicted) {
      this.#parentRenderable.remove(entry.renderable);
      entry.renderable.dispose();
    }
  }

  /** Drops the oldest entries until the drawn points fit in {@link HistoryLimits.maxPoints}. */
  #enforcePointBudget(): void {
    let points = 0;
    for (let i = this.#history.length - 1; i >= 0; i--) {
      const count = this.#history[i]!.renderable.geometry.drawRange.count;
      points += Number.isFinite(count) ? count : 0;
      if (points > this.#limits.maxPoints) {
        this.#evictOldest(i + 1);
        return;
      }
    }
  }

  public forEach(callback: (entry: ScanEntry<TRenderable>) => void): void {
    this.#history.forEach(callback);
  }

  public updateHistoryFromCurrentTime(currentTime: bigint): void {
    // Remove expired entries from the history of points when decayTime is enabled
    const pointsHistory = this.#history;
    const decayTime = this.#parentRenderable.userData.settings.decayTime;
    const expireTime =
      decayTime > 0 ? currentTime - BigInt(Math.round(decayTime * 1e9)) : MAX_DURATION;
    let expired = 0;
    while (expired < pointsHistory.length - 1 && pointsHistory[expired]!.receiveTime < expireTime) {
      expired++;
    }
    this.#evictOldest(expired);
    this.#enforcePointBudget();
  }

  /**
   * See {@link placeScans}. History-only layers skip the latest slot, empty until playback supplies
   * a scan.
   */
  public updatePoses(
    currentTime: bigint,
    renderFrameId: string,
    fixedFrameId: string,
    { skipLatest = false }: { skipLatest?: boolean } = {},
  ): boolean {
    return placeScans(
      this.#renderer,
      this.#parentRenderable.userData.settingsPath,
      skipLatest ? this.#history.slice(0, -1) : this.#history,
      currentTime,
      renderFrameId,
      fixedFrameId,
    );
  }

  public latest(): ScanEntry<TRenderable> {
    if (this.#history.length === 0) {
      throw new Error("RenderObjectHistory is empty");
    }
    return this.#history[this.#history.length - 1]!;
  }

  /** Removes all but the last renderable, which would be the current object used in rendering. */
  public clearHistory(): void {
    for (const entry of this.#history.splice(0, this.#history.length - 1)) {
      entry.renderable.dispose();
      this.#parentRenderable.remove(entry.renderable);
    }
  }

  public dispose(): void {
    for (const entry of this.#history) {
      entry.renderable.dispose();
    }
    this.#history.length = 0;
  }
}
