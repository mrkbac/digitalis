// SPDX-License-Identifier: MPL-2.0

import type { PointMask } from "@digitalis/message-path";
import type { RosValue } from "@digitalis/suite-base/players/types";

import { ChildUserData, Renderable } from "../../Renderable";
import { LAYER_SELECTED } from "../../layers";
import { makePose, Pose } from "../../transforms";
import type { RingStyle } from "./DecayPointRing";
import { RasterPoints } from "./RasterPoints";
import type { ScanSource } from "./ScanSource";
import { isPointVisible } from "./pointFilter";

/** What a {@link DecayScan} asks of the ring that holds its scan */
export type ScanAccess = {
  /**
   * The scan's positions and colors where they are now, and which of its points a filter shows;
   * undefined once the scan was dropped. Its points are stored in `order`, which has their numbers
   * in the message, or as they came if there is none.
   */
  arrays: () =>
    | {
        positions: Float32Array;
        colors: () => Uint8Array;
        mask?: PointMask;
        order?: Uint32Array;
      }
    | undefined;
  /** The scan's message, if it is still kept */
  source: () => ScanSource | undefined;
  /** Reads the scan's message again; resolves to undefined if it can't be read */
  readSource: () => Promise<ScanSource | undefined>;
  /** Names of the values a point of this topic has */
  fieldNames: () => readonly string[];
  style: () => RingStyle;
};

/**
 * One scan of a decay ring, as an object to hover and select. The ring draws all of its scans as one
 * point set, so this exists only for scans that were pointed at, and draws nothing until selected:
 * then it draws a copy of the scan to light it up.
 */
export class DecayScan extends Renderable<
  ChildUserData & { messageTime: bigint },
  /*TRenderer=*/ undefined
> {
  public override readonly pickableInstances = true;
  readonly #access: ScanAccess;
  #highlight: RasterPoints | undefined;
  /** A message read again after the ring dropped the scan */
  #lateSource: ScanSource | undefined;
  /** The message can't be read again, e.g. because a live source has no past */
  #isUnreadable = false;
  /** Found again by its scan only, not by name, so a selected one that is gone is deselected */
  public override readonly hasOwnName = false;

  public constructor(topic: string, messageTime: bigint, pose: Pose, access: ScanAccess) {
    super(`${topic} (${(Number(messageTime) / 1e9).toFixed(3)})`, undefined, {
      topic,
      messageTime,
      pose,
    });
    this.#access = access;
  }

  public override dispose(): void {
    this.#dropHighlight();
    this.removeFromParent();
    super.dispose();
  }

  #source(): ScanSource | undefined {
    return this.#access.source() ?? this.#lateSource;
  }

  public override details(): Record<string, RosValue> {
    return this.#source()?.message ?? {};
  }

  /** Values that have to be read first are undefined, see {@link loadDetails} */
  public override instanceDetails(index: number): Record<string, RosValue> | undefined {
    const position = this.#pointAt(index)?.position;
    const source = this.#source();
    if (!source && !position) {
      return undefined;
    }
    const values =
      source?.pointDetails(index) ??
      Object.fromEntries(
        this.#isUnreadable ? [] : this.#access.fieldNames().map((name) => [name, undefined]),
      );
    return position ? { ...values, ...position } : values;
  }

  public override loadDetails(): Promise<boolean> | undefined {
    if (this.#source() || this.#isUnreadable) {
      return undefined;
    }
    return this.#access.readSource().then(
      (source) => {
        this.#lateSource = this.#access.source() ? undefined : source;
        this.#isUnreadable = source == undefined;
        return source != undefined;
      },
      () => false, // e.g. a lost connection: the next look tries again
    );
  }

  public override partPose(index: number | undefined): Pose | "gone" | undefined {
    if (index == undefined) {
      return undefined;
    }
    const point = this.#pointAt(index);
    if (point?.isVisible !== true) {
      return "gone";
    }
    const pose = makePose();
    pose.position = point.position;
    return pose;
  }

  /** The number in the message of the scan's stored point `at` */
  public numberOf(at: number): number {
    return this.#access.arrays()?.order?.[at] ?? at;
  }

  /** The point with this number in the message */
  #pointAt(index: number): { position: Pose["position"]; isVisible: boolean } | undefined {
    const { positions, mask, order } = this.#access.arrays() ?? {};
    const at = order ? order.indexOf(index) : index;
    if (!positions || at < 0 || at * 3 >= positions.length) {
      return undefined;
    }
    const [x, y, z] = positions.subarray(at * 3) as unknown as [number, number, number];
    return { position: { x, y, z }, isVisible: isPointVisible(mask, at) };
  }

  /** Call every frame, after the scan was placed */
  public updateHighlight(): void {
    if (!this.layers.isEnabled(LAYER_SELECTED)) {
      this.#dropHighlight();
      return;
    }
    if (!this.#highlight) {
      const arrays = this.#access.arrays();
      if (!arrays) {
        return;
      }
      const points = new RasterPoints(`${this.name}:highlight`);
      points.layers.set(LAYER_SELECTED);
      // The ring moves its scans around in its arrays, so this needs its own
      points.setArrays(arrays.positions.slice(), arrays.colors().slice());
      points.setMask(arrays.mask);
      points.drawCount = arrays.positions.length / 3;
      this.#highlight = points;
      this.add(points);
      this.updateStyle();
    }
  }

  public updateStyle(): void {
    if (this.#highlight) {
      applyStyle(this.#highlight, this.#access.style());
    }
  }

  /** A filter shows other points of the scan */
  public updateMask(mask: PointMask | undefined): void {
    this.#highlight?.setMask(mask);
  }

  /** The scan's colors changed: the next frame copies them again */
  public updatePoints(): void {
    this.#dropHighlight();
  }

  #dropHighlight(): void {
    this.#highlight?.removeFromParent();
    this.#highlight?.dispose();
    this.#highlight = undefined;
  }
}

export function applyStyle(points: RasterPoints, style: RingStyle): void {
  points.pointSize = style.pointSize;
  points.square = style.square;
  points.encoding = style.encoding;
  points.setShape(style.shape, {
    cubeSize: style.cubeSize,
    outline: style.outline,
    transparent: style.transparent,
  });
}
