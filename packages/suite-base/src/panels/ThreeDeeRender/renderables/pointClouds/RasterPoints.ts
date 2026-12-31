// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import {
  Fn,
  dot,
  float,
  instanceIndex,
  normalLocal,
  positionLocal,
  select,
  sRGBTransferEOTF,
  storage,
  uint,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";

import { type PointMask } from "@digitalis/message-path";

import type { ColorRamps } from "./ColorRamps";
import { isMasked, PointMaskPass, slotOf, storedFields } from "./PointMaskPass";
import { MAX_SET_POINTS, releaseRasterData } from "./PointRaster";
import { TILE_WORDS } from "./TileCuller";
import type { FilterShader } from "./filterShader";

/** How a set's color bytes are encoded */
export type PointColorEncoding = "srgb" | "linear";

/** Screen-sized points (compute rasterized) or instanced meshes sized in meters */
export type PointShape = "point" | "cube" | "sphere";

/**
 * Computes point `i` in a shader instead of reading the storage buffers: its position in the set's
 * space (NaN to skip it) and its packed RGBA8 color. Built once per set version.
 */
export type PointSource = (i: THREE.Node<"uint">) => {
  position: THREE.Node<"vec3">;
  color: THREE.Node<"uint">;
  /** False skips the point (default: drawn when its position is finite) */
  valid?: THREE.Node<"bool">;
};

/** Floats per scan pose: the 3 rows of an affine matrix */
export const POSE_FLOATS = 12;

const UNIT_GEOMETRY: Record<"cube" | "sphere", THREE.BufferGeometry> = {
  cube: new THREE.BoxGeometry(1, 1, 1),
  // Diameter 1 like the cube's edge; 10x6 segments look round at ~100 triangles per point
  sphere: new THREE.SphereGeometry(0.5, 10, 6),
};
const UNIT_CUBE_EDGES = new THREE.EdgesGeometry(UNIT_GEOMETRY.cube);

/** Queued partial uploads per buffer before falling back to one full upload */
const MAX_UPDATE_RANGES = 64;

/**
 * One set of points: positions (xyz float32) and colors (RGBA8) in storage buffers, in this
 * object's space, shared by every way of drawing them. As `"point"` shape the {@link PointRaster}
 * draws them in compute shaders with a fixed size in CSS pixels; as cubes or spheres they are one
 * instanced mesh reading the same buffers. Optionally every point has a scan slot, and is first
 * placed by its slot's pose (3 affine rows); a slot whose first row is zero hides its points. Like
 * any object, its world matrix, visibility and layers apply.
 *
 * Colors with alpha below 1 are drawn with screen-door transparency as points (rasterized points
 * aren't sorted), and blended as shapes.
 */
export class RasterPoints extends THREE.Object3D {
  public readonly isRasterPoints = true;
  /** Diameter in CSS pixels, for the point shape */
  public pointSize = 2;
  /** Draw points as squares instead of circles */
  public square = false;
  /** Points [0, drawCount) are drawn; per-slot poses hide unused ones */
  public drawCount = 0;
  /** How the color bytes are encoded */
  public encoding: PointColorEncoding = "linear";
  /** Tiles [0, tileCount) can be drawn; see setTiles */
  public tileCount = 0;
  /** Points of tiles to draw at once; more are only drawn where the pixels need them */
  public drawBudget: number | undefined;
  /** Whether some points in tiles are hidden by their slot or color, which makes them less dense */
  public hasHidden = false;
  /** @internal PointRaster bookkeeping */
  public rasterData: unknown;
  /** Computes points instead of reading the buffers (points shape only); see setSource */
  #source: PointSource | undefined;

  #capacity = 0;
  #positions = new THREE.StorageBufferAttribute(new Float32Array(0), 1);
  #colors = new THREE.StorageBufferAttribute(new Uint32Array(0), 1);
  #slots: THREE.StorageBufferAttribute | undefined;
  readonly #poses: THREE.StorageBufferAttribute | undefined;
  readonly #posesOf: RasterPoints | undefined;
  /** Colors of points that have a value in place of a color */
  readonly #ramps: ColorRamps | undefined;
  #tiles: THREE.StorageBufferAttribute | undefined;
  #tilesVersion = 0;
  #posesVersion = 0;
  /** One bit per point: only points whose bit is set are drawn. Without it nothing is tested. */
  #mask: THREE.StorageBufferAttribute | undefined;
  /** Writes the mask on the GPU; the mask's array then means nothing */
  #filter: PointMaskPass | undefined;
  #fields: THREE.StorageBufferAttribute | undefined;
  #frames: THREE.StorageBufferAttribute | undefined;
  /** The mask for the CPU, while the GPU has its own */
  #cpuMask: (() => PointMask | undefined) | undefined;
  /** Bumped whenever buffers are replaced, so shaders reading them are rebuilt */
  #version = 0;

  #shape: PointShape = "point";
  readonly #cubeSize = uniform(0.1);
  #outline = false;
  #transparent = false;
  #mesh?: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.MeshLambertNodeMaterial>;
  #edges?: THREE.LineSegments<THREE.InstancedBufferGeometry, THREE.LineBasicNodeMaterial>;
  /** Version, shape and encoding the meshes were built for */
  #meshKey = "";

  /**
   * `scanSlots`: number of per-scan poses; each point then has a slot. `posesOf`: another set that
   * has the poses. Sets in tiles that share them are drawn like one. `ramps` (shared like the
   * poses) color points that have a value in place of a color.
   */
  public constructor(
    name: string,
    {
      scanSlots,
      posesOf,
      ramps,
    }: { scanSlots?: number; posesOf?: RasterPoints; ramps?: ColorRamps } = {},
  ) {
    super();
    this.name = name;
    // Placed per point by the raster or the instanced shapes; there are no geometry bounds
    this.frustumCulled = false;
    this.#posesOf = posesOf;
    this.#ramps = posesOf?.ramps() ?? ramps;
    this.#poses = posesOf?.poseAttribute();
    if (scanSlots != undefined) {
      this.#poses = new THREE.StorageBufferAttribute(
        new Float32Array((scanSlots + 1) * POSE_FLOATS),
        4,
      );
    }
  }

  public capacity(): number {
    return this.#capacity;
  }
  public version(): number {
    return this.#version;
  }
  public source(): PointSource | undefined {
    return this.#source;
  }
  /** Draws `drawCount` points computed by `source` instead of the buffers (points shape only) */
  public setSource(source: PointSource | undefined): void {
    this.#source = source;
    this.#version++;
  }
  public shape(): PointShape {
    return this.#shape;
  }
  public positionAttribute(): THREE.StorageBufferAttribute {
    return this.#positions;
  }
  /** RGBA8 of each point, or a value if its `ramps` say so */
  public colorAttribute(): THREE.StorageBufferAttribute {
    return this.#colors;
  }
  public ramps(): ColorRamps | undefined {
    return this.#ramps;
  }
  public slotAttribute(): THREE.StorageBufferAttribute | undefined {
    return this.#slots;
  }
  public poseAttribute(): THREE.StorageBufferAttribute | undefined {
    return this.#poses;
  }
  public tileAttribute(): THREE.StorageBufferAttribute | undefined {
    return this.#tiles;
  }
  /** Bumped when tiles, or which of their points are shown, changed */
  public tilesVersion(): number {
    return this.#tilesVersion + (this.#ramps?.version() ?? 0);
  }
  /** Bumped when scans were placed */
  public posesVersion(): number {
    return this.#posesOf?.posesVersion() ?? this.#posesVersion;
  }
  /** The set whose poses it has, its own if it shares none */
  public posesOwner(): RasterPoints {
    return this.#posesOf ?? this;
  }
  public maskAttribute(): THREE.StorageBufferAttribute | undefined {
    return this.#mask;
  }

  /** Which points are drawn, as far as the CPU knows; undefined for all */
  public visiblePoints(): PointMask | undefined {
    return this.#cpuMask ? this.#cpuMask() : (this.#mask?.array as PointMask | undefined);
  }

  /**
   * Draws only the points that match `shader`, tested on the GPU. `fields` has its stored fields
   * for each point (no copy; call `markFields` after writing to it). Points are tested once they are
   * passed to `queueFilter`. `cpuMask` gives the same mask where the CPU has to know it. `frames`
   * has the shader's frames for each scan slot, or for all points without slots. The caller owns it.
   */
  public setFilter(
    shader: FilterShader,
    {
      fields,
      frames,
      cpuMask,
    }: {
      fields: Uint32Array | undefined;
      frames?: THREE.StorageBufferAttribute;
      cpuMask: () => PointMask | undefined;
    },
  ): void {
    if (this.#filter) {
      this.#filter.setShader(shader);
    } else {
      this.setMask(undefined);
      this.#filter = new PointMaskPass(shader);
    }
    this.#cpuMask = cpuMask;
    this.#frames = frames;
    if (fields !== this.#fields?.array) {
      this.#fields?.dispose();
      this.#fields = fields && new THREE.StorageBufferAttribute(fields, 1);
    }
    this.#fitFilterMask();
  }

  /** The array `setFilter` got as `fields` */
  public filterFields(): Uint32Array | undefined {
    return this.#fields?.array as Uint32Array | undefined;
  }

  /** What `setFilter` got as `frames` */
  public filterFrames(): THREE.StorageBufferAttribute | undefined {
    return this.#frames;
  }

  /** Tests points [start, start + count) in the next frame, or just shows them */
  public queueFilter(start: number, count: number, { showsAll = false } = {}): void {
    this.#filter?.queue(start, count, { showsAll });
    this.#tilesVersion++;
  }

  /** Forgets what is still to be tested, because the points moved */
  public clearFilterQueue(): void {
    this.#filter?.clearQueue();
  }

  /** The points still to be tested, for tests */
  public queuedFilter(): ReturnType<PointMaskPass["queued"]> {
    return this.#filter?.queued() ?? [];
  }

  /** Queues an upload of the filter's fields of points [start, start + count) */
  public markFields(start: number, count: number): void {
    if (this.#filter && this.#fields) {
      const perPoint = storedFields(this.#filter.shader()).length;
      addRange(this.#fields, start * perPoint, count * perPoint);
    }
  }

  /** Tests the queued points; call before drawing */
  public runFilter(renderer: THREE.WebGPURenderer): void {
    if (this.#filter && this.#mask && this.#capacity > 0) {
      this.#filter.run(renderer, {
        positions: this.#positions,
        fields: this.#fields,
        slots: this.#slots,
        frames: this.#frames,
        mask: this.#mask,
      });
    }
  }

  #dropFilter(): void {
    this.#filter?.dispose();
    this.#filter = undefined;
    this.#cpuMask = undefined;
    this.#frames = undefined;
    this.#fields?.dispose();
    this.#fields = undefined;
    this.#mask?.dispose();
    this.#mask = undefined;
    this.#version++;
  }

  /** Makes room for a bit per point. Returns whether the mask is new, so all is to be tested. */
  #fitFilterMask(): boolean {
    const words = Math.max(1, Math.ceil(this.#capacity / 32));
    if (this.#filter && this.#mask?.array.length !== words) {
      this.#mask?.dispose();
      this.#mask = new THREE.StorageBufferAttribute(new Uint32Array(words), 1);
      this.#version++;
      return true;
    }
    return false;
  }

  /**
   * Draws only the points whose bit is set, the lowest of each word first, or all without a mask.
   * Changing which points that are uploads the mask alone.
   */
  public setMask(mask: Uint32Array | undefined): void {
    if (this.#filter) {
      this.#dropFilter();
    }
    const current = this.#mask?.array as Uint32Array | undefined;
    if (!mask) {
      if (this.#mask) {
        this.#mask.dispose();
        this.#mask = undefined;
        this.#version++;
      }
      return;
    }
    if (current == undefined || mask.length > current.length) {
      // Room to grow: a new buffer needs new shaders
      const words = new Uint32Array(Math.max(1, Math.ceil(mask.length * 1.25)));
      words.set(mask);
      this.#mask?.dispose();
      this.#mask = new THREE.StorageBufferAttribute(words, 1);
      this.#version++;
      return;
    }
    current.set(mask);
    this.#tilesVersion++;
    addRange(this.#mask!, 0, mask.length);
  }

  /** The RGBA that each point is drawn in, also of hidden points, for checks */
  public drawnColors(): Uint8Array {
    const words = this.#colors.array as Uint32Array;
    const bytes = new Uint8Array(words.buffer, words.byteOffset, words.byteLength);
    const slots = this.#slots?.array as Uint32Array | undefined;
    const ramps = this.#ramps;
    if (!ramps) {
      return bytes;
    }
    const colors = new Uint8Array(bytes.length);
    const slotOf = (i: number) => slots && (slots[i >> 1]! >>> ((i & 1) * 16)) & 0xffff;
    for (let from = 0, i = 1; i <= words.length; i++) {
      if (i === words.length || slotOf(i) !== slotOf(from)) {
        const part = bytes.subarray(from * 4, i * 4);
        colors.set(ramps.colorsOf(part, ramps.wordsOf(slotOf(from))), from * 4);
        from = i;
      }
    }
    return colors;
  }

  /** 12 floats (3 affine rows) per slot, plus an all-zero hidden slot at the end. Call markPoses() */
  public poses(): Float32Array | undefined {
    return this.#poses?.array as Float32Array | undefined;
  }

  /**
   * Draws from these arrays (no copy; write them in place and call markRange). `colors` is RGBA
   * bytes and `slots` one slot per point, both on 4-byte aligned whole words. Replacing the arrays
   * uploads them in full.
   */
  public setArrays(positions: Float32Array, colors: Uint8Array, slots?: Uint16Array): void {
    const capacity = Math.min(positions.length / 3, colors.length / 4);
    if (capacity > MAX_SET_POINTS) {
      throw new Error(`A point set holds at most ${MAX_SET_POINTS} points`);
    }
    const slotWords = slots ? Math.ceil(slots.length / 2) : 0;
    const oldSlots = this.#slots?.array as Uint32Array | undefined;
    if (
      positions === this.#positions.array &&
      capacity === this.#capacity &&
      colors.buffer === (this.#colors.array as Uint32Array).buffer &&
      colors.byteOffset === (this.#colors.array as Uint32Array).byteOffset &&
      slots?.buffer === oldSlots?.buffer &&
      slots?.byteOffset === oldSlots?.byteOffset &&
      slotWords === (oldSlots?.length ?? 0)
    ) {
      return;
    }
    this.#disposeBuffers();
    this.#positions = new THREE.StorageBufferAttribute(positions, 1);
    this.#colors = new THREE.StorageBufferAttribute(
      new Uint32Array(colors.buffer, colors.byteOffset, capacity),
      1,
    );
    this.#slots = slots
      ? new THREE.StorageBufferAttribute(
          new Uint32Array(slots.buffer, slots.byteOffset, slotWords),
          1,
        )
      : undefined;
    this.#capacity = capacity;
    this.#version++;
    if (this.#fitFilterMask()) {
      this.queueFilter(0, capacity);
    }
  }

  /**
   * Draws the points shape by tiles: groups of neighboring points of one scan, of which only those
   * in view are drawn, and only as many points of each as the pixels can show. `tiles` has
   * TILE_WORDS words for each (no copy; call `markTiles` after writing to it).
   */
  public setTiles(tiles: Uint32Array): void {
    if (tiles !== this.#tiles?.array) {
      this.#tiles?.dispose();
      this.#tiles = tiles.length > 0 ? new THREE.StorageBufferAttribute(tiles, 1) : undefined;
      this.#version++;
    }
    this.#tilesVersion++;
  }

  /** Queues an upload of tiles [start, start + count) */
  public markTiles(start: number, count: number): void {
    if (this.#tiles) {
      addRange(this.#tiles, start * TILE_WORDS, count * TILE_WORDS);
      this.#tilesVersion++;
    }
  }

  /** Queues an upload of points [start, start + count) */
  public markRange(start: number, count: number): void {
    addRange(this.#positions, start * 3, count * 3);
    addRange(this.#colors, start, count);
    this.markSlots(start, count);
  }

  /** Queues an upload of the colors of points [start, start + count) */
  public markColors(start: number, count: number): void {
    addRange(this.#colors, start, count);
    this.#tilesVersion++;
  }

  /** Queues a color-only upload after a history edit. */
  public markAllColors(): void {
    markWhole(this.#colors);
    this.#tilesVersion++;
  }

  /** Queues an upload of the scan slots of points [start, start + count) */
  public markSlots(start: number, count: number): void {
    if (this.#slots) {
      this.#tilesVersion++;
      const first = start >> 1;
      addRange(this.#slots, first, ((start + count + 1) >> 1) - first);
    }
  }

  /** Queues an upload of the poses of `count` slots from `first`; `hasNew` if some had none */
  public markPoses(first: number, count: number, { hasNew = false } = {}): void {
    if (this.#poses) {
      if (hasNew) {
        this.#tilesVersion++;
      }
      addRange(this.#poses, first * POSE_FLOATS, count * POSE_FLOATS);
      this.#posesVersion++;
    }
  }

  /**
   * Points (`"point"`, sized by pointSize) or cubes/spheres of `cubeSize` meters, optionally with
   * cube edges. `transparent` blends shapes whose colors have alpha.
   */
  public setShape(
    shape: PointShape,
    {
      cubeSize = this.#cubeSize.value,
      outline = false,
      transparent = false,
    }: { cubeSize?: number; outline?: boolean; transparent?: boolean } = {},
  ): void {
    this.#shape = shape;
    this.#cubeSize.value = cubeSize;
    this.#outline = outline;
    this.#transparent = transparent;
    this.userData.isSeeThrough = transparent;
    this.updateShapes();
  }

  /** Brings the instanced shapes up to date with the buffers; call before rendering */
  public updateShapes(): void {
    const shape = this.#shape;
    if (shape === "point" || this.#capacity === 0) {
      this.#disposeShapes();
      return;
    }
    const key = `${this.#version}:${shape}:${this.encoding}:${this.#transparent}:${this.#outline}`;
    if (key !== this.#meshKey) {
      this.#disposeShapes();
      this.#meshKey = key;
      const { position, color, hidden } = this.#shapeNodes();
      const material = new THREE.MeshLambertNodeMaterial({ transparent: this.#transparent });
      material.positionNode = position;
      // colorNode's alpha is the opacity (an opacityNode would apply it twice)
      material.colorNode = color;
      this.#mesh = new THREE.Mesh(instancedCopy(UNIT_GEOMETRY[shape]), material);
      this.#mesh.name = `${this.name}:${shape}s`;
      this.#mesh.frustumCulled = false;
      // Keep the selection highlight (Renderer sets the layers of existing children only)
      this.#mesh.layers.mask = this.layers.mask;
      this.add(this.#mesh);
      if (shape === "cube" && this.#outline) {
        const edges = new THREE.LineBasicNodeMaterial({ color: 0x000000 });
        edges.positionNode = select(hidden, vec3(0), position);
        this.#edges = new THREE.LineSegments(instancedCopy(UNIT_CUBE_EDGES), edges);
        this.#edges.name = `${this.name}:outline`;
        this.#edges.frustumCulled = false;
        this.#edges.userData.picking = false;
        this.#edges.layers.mask = this.layers.mask;
        this.add(this.#edges);
      }
    }
    for (const object of [this.#mesh, this.#edges]) {
      if (object) {
        object.geometry.instanceCount = this.drawCount;
        object.visible = this.drawCount > 0;
      }
    }
  }

  public override dispose(): void {
    this.#disposeShapes();
    releaseRasterData(this);
    if (!this.#posesOf) {
      this.#ramps?.dispose();
    }
    this.#disposeBuffers();
    this.#capacity = 0;
    this.#positions = new THREE.StorageBufferAttribute(new Float32Array(0), 1);
    this.#colors = new THREE.StorageBufferAttribute(new Uint32Array(0), 1);
    this.#slots = undefined;
    this.#tiles?.dispose();
    this.#tiles = undefined;
    this.#dropFilter();
  }

  /** Frees the GPU copies of the point buffers now, rather than whenever they are collected */
  #disposeBuffers(): void {
    this.#positions.dispose();
    this.#colors.dispose();
    this.#slots?.dispose();
  }

  #disposeShapes(): void {
    for (const object of [this.#mesh, this.#edges]) {
      if (object) {
        object.removeFromParent();
        object.geometry.dispose();
        object.material.dispose();
      }
    }
    this.#mesh = undefined;
    this.#edges = undefined;
    this.#meshKey = "";
  }

  /** Vertex position (with the instance's scan pose applied to vertex and normal) and color */
  #shapeNodes(): {
    position: THREE.Node<"vec3">;
    color: THREE.Node<"vec4">;
    hidden: THREE.Node<"bool">;
  } {
    const positions = storage(this.#positions, "float").toReadOnly();
    const colors = storage(this.#colors, "uint").toReadOnly();
    const slots = this.#slots ? storage(this.#slots, "uint").toReadOnly() : undefined;
    const poses = this.#poses ? storage(this.#poses, "vec4").toReadOnly() : undefined;
    const cubeSize = this.#cubeSize;
    const i = instanceIndex;
    const b = i.mul(3);
    const center = vec3(
      float(positions.element(b)),
      float(positions.element(b.add(1))),
      float(positions.element(b.add(2))),
    );
    const local = positionLocal.mul(cubeSize).add(center);
    let hidden: THREE.Node<"bool"> = float(0).greaterThan(1);
    let position: THREE.Node<"vec3"> = local;
    const slot = slots && slotOf(slots, i);
    if (slot && poses) {
      const row0 = vec4(poses.element(slot.mul(3)));
      const row1 = vec4(poses.element(slot.mul(3).add(1)));
      const row2 = vec4(poses.element(slot.mul(3).add(2)));
      hidden = row0.xyz.equal(vec3(0)).all();
      position = Fn(() => {
        // Rotate the normal with the scan, as for its vertices
        normalLocal.assign(
          vec3(dot(row0.xyz, normalLocal), dot(row1.xyz, normalLocal), dot(row2.xyz, normalLocal)),
        );
        const h = vec4(local, 1);
        // A hidden scan collapses its instances to a point, so nothing is rasterized
        return select(hidden, vec3(0), vec3(dot(row0, h), dot(row1, h), dot(row2, h)));
      })();
    }
    const word = uint(colors.element(i));
    const c = this.#ramps?.colorNode(word, slot) ?? word;
    const rgb = vec3(
      float(c.bitAnd(255)),
      float(c.shiftRight(8).bitAnd(255)),
      float(c.shiftRight(16).bitAnd(255)),
    ).div(255);
    const linear = this.encoding === "srgb" ? (sRGBTransferEOTF(rgb) as THREE.Node<"vec3">) : rgb;
    const alpha = c.shiftRight(24);
    const color = vec4(linear, float(alpha).div(255));
    hidden = hidden.or(alpha.equal(0));
    if (this.#mask) {
      hidden = hidden.or(isMasked(storage(this.#mask, "uint").toReadOnly(), i));
    }
    return { position: select(hidden, vec3(0), position), color, hidden };
  }
}

/** Queues an upload of a part of `attribute` */
export function addRange(attribute: THREE.BufferAttribute, start: number, count: number): void {
  if (count <= 0) {
    return;
  }
  if (attribute.updateRanges.length >= MAX_UPDATE_RANGES) {
    // Not drawn for a while (hidden): upload it whole
    markWhole(attribute);
  } else {
    attribute.addUpdateRange(start, count);
    attribute.needsUpdate = true;
  }
}

/**
 * Queues a full upload as one range over the whole buffer, not as an empty range list: three
 * uploads only the listed ranges once there are any, so a later partial range would drop it.
 */
function markWhole(attribute: THREE.BufferAttribute): void {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, attribute.array.length);
  attribute.needsUpdate = true;
}

/**
 * Instanced geometry with cloned attributes: disposing a geometry deletes its attributes' GPU
 * buffers, which must not affect other point sets sharing the unit geometry.
 */
function instancedCopy(source: THREE.BufferGeometry): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  if (source.index) {
    geometry.setIndex(source.index.clone());
  }
  for (const [name, attribute] of Object.entries(source.attributes)) {
    geometry.setAttribute(name, (attribute as THREE.BufferAttribute).clone());
  }
  return geometry;
}
