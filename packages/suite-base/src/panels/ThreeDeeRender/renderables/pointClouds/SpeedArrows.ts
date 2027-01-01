// SPDX-License-Identifier: MPL-2.0

import {
  Fn,
  If,
  cameraNear,
  cameraProjectionMatrix,
  float,
  instanceIndex,
  min,
  mix,
  modelViewMatrix,
  positionGeometry,
  screenDPR,
  screenSize,
  storage,
  uint,
  uniform,
  varyingProperty,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";

import { isMasked, slotOf } from "./PointMaskPass";
import type { RasterPoints } from "./RasterPoints";
import { addRange } from "./uploadRanges";

// Radars measure how fast each point moves along the line from the sensor to it. An arrow on each
// point shows that: along this line, away from the sensor for positive speeds.

/** More arrows cover each other; then only 1 in 2, 3, … points gets one */
export const MAX_SPEED_ARROWS = 500_000;

/** CSS pixels */
const SHAFT_WIDTH = 1.75;
const HEAD_LENGTH = 7;
const HEAD_WIDTH = 7;
/** Shorter arrows are not drawn */
const MIN_LENGTH = 1;
/** Of the arrow, where it is too short for a full head */
const MAX_HEAD_PART = 0.6;

/** Moving away from the sensor, like redshift, and toward it */
const AWAY_COLOR = 0xff7a45;
const TOWARD_COLOR = 0x3d9bff;

/** The corners of a flat arrow: along it (0 tail, 1 where the head starts, 2 tip), side, in head */
const CORNERS = new Float32Array(
  [
    [0, -1, 0],
    [1, -1, 0],
    [1, 1, 0],
    [0, -1, 0],
    [1, 1, 0],
    [0, 1, 0],
    [1, -1, 1],
    [2, 0, 1],
    [1, 1, 1],
  ].flat(),
);

/** Flat arrows that face the camera, with a width in pixels but a length in meters */
class ArrowMaterial extends THREE.MeshBasicNodeMaterial {
  readonly #viewPosition: THREE.Node<"vec3">;

  public constructor(viewPosition: THREE.Node<"vec3">) {
    super({ side: THREE.DoubleSide });
    this.#viewPosition = viewPosition;
  }

  // Unlike a `vertexNode`, this leaves the depth to three.js, also a logarithmic one
  public override setupPositionView(): THREE.Node<"vec3"> {
    return this.#viewPosition;
  }
}

/** The speed arrows of a point set. They read its buffers, so a filter hides them with the points. */
export class SpeedArrows {
  readonly #seconds = uniform(1);
  /** 1 in this many points gets an arrow */
  readonly #step = uniform(1, "uint");
  /** m/s of each point, NaN where it is not known */
  #speeds = new THREE.StorageBufferAttribute(new Float32Array(0), 1);
  #origins: THREE.StorageBufferAttribute;
  #mesh: THREE.Mesh<THREE.InstancedBufferGeometry, ArrowMaterial> | undefined;
  /** What the mesh was built for */
  #built: { version: number; testsAlpha: boolean } | undefined;
  #version = 0;
  /** Leaves out points whose color is transparent. Only for points with finished colors. */
  public testsAlpha = false;

  /** `origins`: where the sensor is, in the points' space, a vec4 for each scan slot (see setOrigin) */
  public constructor(origins: THREE.StorageBufferAttribute) {
    this.#origins = origins;
  }

  /** An arrow is as long as its point moves in this time */
  public setSeconds(seconds: number): void {
    this.#seconds.value = seconds;
  }

  /** One speed per point (no copy; write them in place and call markSpeeds) */
  public setSpeeds(speeds: Float32Array): void {
    if (speeds !== this.#speeds.array) {
      this.#speeds.dispose();
      this.#speeds = new THREE.StorageBufferAttribute(speeds, 1);
      this.#version++;
    }
  }

  public speeds(): Float32Array {
    return this.#speeds.array as Float32Array;
  }

  public origins(): THREE.StorageBufferAttribute {
    return this.#origins;
  }

  /** Queues an upload of the speeds of points [start, start + count) */
  public markSpeeds(start: number, count: number): void {
    addRange(this.#speeds, start, count);
  }

  /** Call before drawing, once `points` is up to date */
  public update(points: RasterPoints): void {
    const count = Math.min(points.drawCount, this.#speeds.array.length);
    if (count === 0) {
      if (this.#mesh) {
        this.#mesh.visible = false;
      }
      return;
    }
    const version = points.version() + this.#version;
    if (this.#built?.version !== version || this.#built.testsAlpha !== this.testsAlpha) {
      this.#disposeMesh();
      this.#built = { version, testsAlpha: this.testsAlpha };
      this.#mesh = this.#createMesh(points);
      points.add(this.#mesh);
    }
    const mesh = this.#mesh!;
    const step = Math.ceil(count / MAX_SPEED_ARROWS);
    this.#step.value = step;
    mesh.geometry.instanceCount = Math.ceil(count / step);
    mesh.visible = true;
    mesh.layers.mask = points.layers.mask;
  }

  /** Leaves the origins to their owner */
  public dispose(): void {
    this.#disposeMesh();
    this.#built = undefined;
    this.#speeds.dispose();
  }

  #disposeMesh(): void {
    this.#mesh?.removeFromParent();
    this.#mesh?.geometry.dispose();
    this.#mesh?.material.dispose();
    this.#mesh = undefined;
  }

  #createMesh(points: RasterPoints): THREE.Mesh<THREE.InstancedBufferGeometry, ArrowMaterial> {
    const { position, color } = this.#nodes(points);
    const material = new ArrowMaterial(position);
    material.colorNode = color;
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(CORNERS, 3));
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `${points.name}:speedArrows`;
    mesh.frustumCulled = false;
    mesh.userData.picking = false; // the points are what there is to pick
    return mesh;
  }

  #nodes(points: RasterPoints): { position: THREE.Node<"vec3">; color: THREE.Node<"vec3"> } {
    const positions = storage(points.positionAttribute(), "float").toReadOnly();
    const speeds = storage(this.#speeds, "float").toReadOnly();
    const origins = storage(this.#origins, "vec4").toReadOnly();
    const slotAttribute = points.slotAttribute();
    const poseAttribute = points.poseAttribute();
    const maskAttribute = points.maskAttribute();
    const slots = slotAttribute && storage(slotAttribute, "uint").toReadOnly();
    const poses = poseAttribute && storage(poseAttribute, "vec4").toReadOnly();
    const mask = maskAttribute && storage(maskAttribute, "uint").toReadOnly();
    const colors = this.testsAlpha
      ? storage(points.colorAttribute(), "uint").toReadOnly()
      : undefined;
    const isAway = varyingProperty("float", "vSpeedIsAway");

    const position = Fn(() => {
      const i = instanceIndex.mul(this.#step).toVar();
      const slot = slots ? slotOf(slots, i).toVar() : uint(0);
      const b = i.mul(3);
      const point = vec3(
        float(positions.element(b)),
        float(positions.element(b.add(1))),
        float(positions.element(b.add(2))),
      ).toVar();
      const speed = float(speeds.element(i)).toVar();
      const ray = point.sub(vec4(origins.element(slot)).xyz).toVar();
      const distance = ray.length().toVar();
      isAway.assign(speed.greaterThan(0).select(1, 0));

      // All corners in one place draw nothing
      const result = vec3(0).toVar();
      // False for NaN, which has no order
      let isShown = distance.greaterThan(0).and(speed.abs().greaterThan(0));
      if (mask) {
        isShown = isShown.and(isMasked(mask, i).not());
      }
      if (colors) {
        isShown = isShown.and(uint(colors.element(i)).shiftRight(24).greaterThan(0));
      }
      If(isShown, () => {
        const start = vec4(point, 1).toVar();
        const end = vec4(point.add(ray.mul(speed.mul(this.#seconds).div(distance))), 1).toVar();
        const isPlaced = float(1).toVar();
        if (poses) {
          const row0 = vec4(poses.element(slot.mul(3))).toVar();
          const row1 = vec4(poses.element(slot.mul(3).add(1))).toVar();
          const row2 = vec4(poses.element(slot.mul(3).add(2))).toVar();
          isPlaced.assign(row0.xyz.equal(vec3(0)).all().select(0, 1));
          start.assign(vec4(start.dot(row0), start.dot(row1), start.dot(row2), 1));
          end.assign(vec4(end.dot(row0), end.dot(row1), end.dot(row2), 1));
        }
        const tail = modelViewMatrix.mul(start).xyz.toVar();
        const tip = modelViewMatrix.mul(end).xyz.toVar();
        // The part in front of the camera, because what is behind it has no place on the screen
        const nearZ = cameraNear.negate();
        const isTailBehind = tail.z.greaterThan(nearZ).toVar();
        const isTipBehind = tip.z.greaterThan(nearZ).toVar();
        If(isPlaced.greaterThan(0).and(isTailBehind.and(isTipBehind).not()), () => {
          const atNear = mix(tail, tip, nearZ.sub(tail.z).div(tip.z.sub(tail.z))).toVar();
          If(isTailBehind, () => {
            tail.assign(atNear);
          });
          If(isTipBehind, () => {
            tip.assign(atNear);
          });
          const tailClip = cameraProjectionMatrix.mul(vec4(tail, 1)).toVar();
          const tipClip = cameraProjectionMatrix.mul(vec4(tip, 1)).toVar();
          const pixels = screenSize.div(screenDPR).div(2);
          const way = tipClip.xy
            .div(tipClip.w)
            .sub(tailClip.xy.div(tailClip.w))
            .mul(pixels)
            .toVar();
          const length = way.length().toVar();
          If(length.greaterThan(MIN_LENGTH), () => {
            const headLength = min(HEAD_LENGTH, length.mul(MAX_HEAD_PART));
            const headPart = headLength.div(length);
            const along = positionGeometry.x;
            const onScreen = along
              .greaterThan(1.5)
              .select(1, along.greaterThan(0.5).select(float(1).sub(headPart), 0));
            // The same place on the line in space, where what is farther away looks shorter
            const weight = onScreen.mul(tailClip.w);
            const inSpace = weight.div(weight.add(float(1).sub(onScreen).mul(tipClip.w)));
            const center = mix(tail, tip, inSpace).toVar();
            const w = mix(tailClip.w, tipClip.w, inSpace);
            const width = positionGeometry.z
              .greaterThan(0.5)
              .select(headLength.mul(HEAD_WIDTH / HEAD_LENGTH), SHAFT_WIDTH);
            const aside = vec2(way.y.negate(), way.x)
              .div(length)
              .mul(positionGeometry.y)
              .mul(width.div(2));
            // From pixels back to meters at this distance
            const scale = vec2(
              cameraProjectionMatrix.mul(vec4(1, 0, 0, 0)).x,
              cameraProjectionMatrix.mul(vec4(0, 1, 0, 0)).y,
            );
            const offset = aside.div(pixels).mul(w).div(scale);
            result.assign(vec3(center.xy.add(offset), center.z));
          });
        });
      });
      return result;
    })();
    const color = mix(
      new THREE.Color(TOWARD_COLOR) as unknown as THREE.Node<"vec3">,
      new THREE.Color(AWAY_COLOR) as unknown as THREE.Node<"vec3">,
      isAway,
    );
    return { position, color: vec3(color) };
  }
}

/** For `setOrigin`: the sensor is at the points' own origin */
export const OWN_ORIGIN: readonly number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** Where the sensor of each of `slots` scans is, at the points' own origin at first */
export function createOrigins(slots: number): THREE.StorageBufferAttribute {
  return new THREE.StorageBufferAttribute(new Float32Array(slots * 4), 4);
}

/**
 * Puts the sensor of a scan at the origin of a frame. `rows` lead from the points to that frame;
 * without them it is not known, which hides the arrows.
 */
export function setOrigin(
  origins: THREE.StorageBufferAttribute,
  slot: number,
  rows: ArrayLike<number> | undefined,
): void {
  const out = origins.array as Float32Array;
  let isChanged = false;
  for (let axis = 0; axis < 3; axis++) {
    // The inverse of a rotation is its transpose
    const value = rows
      ? 0 - rows[axis]! * rows[3]! - rows[4 + axis]! * rows[7]! - rows[8 + axis]! * rows[11]!
      : NaN;
    const at = slot * 4 + axis;
    isChanged ||= !Object.is(out[at], Math.fround(value));
    out[at] = value;
  }
  if (isChanged) {
    addRange(origins, slot * 4, 4);
  }
}
