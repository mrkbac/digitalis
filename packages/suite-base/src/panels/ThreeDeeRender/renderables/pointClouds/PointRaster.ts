// SPDX-FileCopyrightText: Copyright (C) 2023-2026 Bayerische Motoren Werke Aktiengesellschaft (BMW AG)<lichtblick@bmwgroup.com>
// SPDX-License-Identifier: MPL-2.0

import {
  Continue,
  Discard,
  Fn,
  If,
  Loop,
  Return,
  all,
  atomicLoad,
  atomicMax,
  atomicStore,
  cameraFar,
  cameraNear,
  dot,
  float,
  floatBitsToUint,
  instanceIndex,
  instancedArray,
  int,
  invocationLocalIndex,
  ivec2,
  log2,
  positionGeometry,
  screenCoordinate,
  max,
  min,
  select,
  sRGBTransferEOTF,
  storage,
  uint,
  uintBitsToFloat,
  uniform,
  uvec2,
  uvec4,
  vec3,
  vec4,
  viewZToLogarithmicDepth,
  viewZToOrthographicDepth,
  viewZToPerspectiveDepth,
  workgroupId,
} from "three/tsl";
import * as THREE from "three/webgpu";

import { pickOutput, pickPixel } from "../../Picker";
import { isMasked } from "./PointMaskPass";
import type { PointSource, RasterPoints } from "./RasterPoints";
import { DensityGrid, MAX_WORKGROUPS, TileBudget, TileCuller, TileView } from "./TileCuller";

/** Point sets drawn at once; a set's index lives in the top bits of each pixel's point id */
export const MAX_POINT_SETS = 64;
const SET_SHIFT = 26;
/** Points per set addressable by a pixel's point id */
export const MAX_SET_POINTS = 1 << SET_SHIFT;
/** Largest point footprint radius in device pixels the resolve pass searches */
const MAX_RADIUS = 8;

// Depth shading, see PointRaster.#depthShade
const SHADE_RADIUS = 1.5;
const SHADE_CAP = 0.25;
const SHADE_STRENGTH = 8;
const MAX_SHADE = 0.55;
const SHADE_DIRECTIONS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [-1, -1],
  [1, -1],
  [-1, 1],
] as const;

/** Invocations that share the points of one tile */
const TILE_WORKGROUP = 64;
/** While only transforms change, as they do all the time, density is measured this often (ms) */
const MEASURE_INTERVAL = 500;

/** No point here */
const EMPTY = 0;

type RasterCamera = THREE.PerspectiveCamera | THREE.OrthographicCamera;

type SetPasses = {
  version: number;
  screenVersion: number;
  depth: THREE.ComputeNode;
  color: THREE.ComputeNode;
  modelView: THREE.UniformNode<"mat4", THREE.Matrix4>;
  count: THREE.UniformNode<"uint", number>;
  setBits: THREE.UniformNode<"uint", number>;
  /** Footprint the depth and color passes write per point (0: just the point's pixel) */
  splatRadius: THREE.UniformNode<"int", number>;
  splatR2: THREE.UniformNode<"float", number>;
  square: THREE.UniformNode<"uint", number>;
  /** Chooses what to draw of a set in tiles */
  tiles?: {
    culler: TileCuller;
    /**
     * What its density was measured for, and when: its `tilesVersion` and that of the set with the
     * poses, how many sets shared them, and the `posesVersion`
     */
    measured?: { tiles: number; owner: number; parts: number; poses: number; at: number };
  };
};

type ScreenBuffers = {
  pixels: number;
  /** Nearest point's key per pixel (atomic) */
  keys: THREE.StorageBufferNode<"uint">;
  /** Nearest point's RGBA8 color and (set << SET_SHIFT | index) per pixel */
  nearest: THREE.StorageBufferNode<"uvec2">;
  clear: THREE.ComputeNode;
};

type Uint = THREE.Node<"uint">;

/**
 * Draws every {@link RasterPoints} in a scene with compute shaders instead of the rasterizer: a
 * depth pass keeps the nearest point per pixel (atomic max of an inverted view distance), a color
 * pass stores that point's color and id, and a full-screen quad in the scene resolves each pixel to
 * the nearest point whose footprint covers it, writing that point's real depth. So meshes and
 * points occlude each other through the normal depth test, transparent objects blend over points,
 * and picking reads the same buffers. Cost per point is a few loads and one atomic, independent of
 * point size; this is what makes tens of millions of points per frame possible.
 *
 * The resolve search costs (2r+1)² loads for every pixel on screen, r being the largest searched
 * footprint. A set whose points cover fewer pixels than the screen has (e.g. a few thousand large
 * radar points) instead writes each point's whole footprint in the depth and color passes, so it
 * doesn't widen the search for the whole screen.
 */
export class PointRaster {
  readonly #renderer: THREE.WebGPURenderer;
  readonly #scene: THREE.Scene;
  readonly #logDepth: boolean;
  readonly #quad: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicNodeMaterial>;
  /** Per set: radius² in device pixels (float bits), color encoding, owning object id */
  readonly #setInfo = new THREE.StorageBufferAttribute(new Uint32Array(MAX_POINT_SETS * 4), 4);
  readonly #projection = uniform(new THREE.Matrix4());
  readonly #width = uniform(1, "uint");
  readonly #height = uniform(1, "uint");
  readonly #radius = uniform(0, "int");
  readonly #isOrthographic = uniform(0, "uint");
  /** Device pixels to the points compared for depth shading */
  readonly #shadeRadius = uniform(1, "int");
  readonly #tileView = new TileView();
  #densityGrid: DensityGrid | undefined;
  #tileBudget: TileBudget | undefined;
  #screen: ScreenBuffers;
  #screenVersion = 0;
  #drawnSets = 0;
  // Per-frame scratch, reused (prepare runs every frame, twice with a selection)
  readonly #size = new THREE.Vector2();
  readonly #infoFloats = new Float32Array(this.#setInfo.array.buffer);
  readonly #drawn: RasterPoints[] = [];
  /** Per drawn set: footprint radius the passes write, or -1 when the resolve pass searches it */
  readonly #splat: number[] = [];
  /** Per drawn set: footprint radius² in device pixels */
  readonly #r2: number[] = [];
  /** Per drawn set: pixels its footprint reaches from the point's pixel */
  readonly #reach: number[] = [];
  readonly #passes: SetPasses[] = [];
  readonly #tileOwners = new Set<RasterPoints>();
  readonly #tileGroup: number[] = [];
  /**
   * The pixel ratio at rest, when the renderer's is lower for a while: points then cover about as
   * much of the picture as they do at rest. Undefined when it is the renderer's own.
   */
  public restPixelRatio: number | undefined;
  /** Camera layers the screen buffers were last rasterized for */
  public preparedLayers = -1;
  /**
   * Visible point sets prepare() couldn't draw: past MAX_POINT_SETS, or positions larger than the
   * device's storage binding limit. Added to, never cleared here; the caller clears it per frame.
   */
  public readonly skipped = new Map<RasterPoints, "tooManySets" | "tooLarge">();

  public constructor(
    renderer: THREE.WebGPURenderer,
    scene: THREE.Scene,
    { logDepth }: { logDepth: boolean },
  ) {
    this.#renderer = renderer;
    this.#scene = scene;
    this.#logDepth = logDepth;
    this.#screen = this.#allocateScreen(1);
    this.#quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicNodeMaterial());
    this.#quad.name = "PointRaster:resolve";
    this.#quad.frustumCulled = false;
    this.#quad.layers.enableAll();
    this.#quad.visible = false;
    this.#buildMaterials();
    scene.add(this.#quad);
  }

  public dispose(): void {
    this.#drawn.length = 0;
    this.#passes.length = 0;
    this.#densityGrid?.dispose();
    this.#tileBudget?.dispose();
    this.#quad.removeFromParent();
    this.#quad.geometry.dispose();
    this.#quad.material.dispose();
    (this.#quad.userData.pickingMaterial as THREE.Material | undefined)?.dispose();
  }

  /** Number of point sets drawn by the last prepare(), for tests and stats */
  public drawnSets(): number {
    return this.#drawnSets;
  }

  /**
   * Rasterizes the visible point sets for `camera` into the screen buffers. Call right before
   * drawing the scene with the same camera.
   */
  public prepare(camera: RasterCamera): void {
    this.#rasterize(camera, undefined);
    this.preparedLayers = camera.layers.mask;
  }

  /**
   * Rasterizes only the point sets a pick can hit with `camera`: pickable ones (not
   * `userData.picking = false`) outside `hidden`. The depth pass keeps one point per pixel, so
   * sets a pick must see through can't take part at all. Call right before picking; the next
   * prepare() rasterizes for display again.
   */
  public preparePick(camera: RasterCamera, hidden: ReadonlySet<THREE.Object3D>): void {
    this.#rasterize(camera, hidden);
    this.preparedLayers = -1;
  }

  /** `pickHidden`: rasterize for a pick that skips these objects (see preparePick) */
  #rasterize(camera: RasterCamera, pickHidden: ReadonlySet<THREE.Object3D> | undefined): void {
    const renderer = this.#renderer;
    const size = renderer.getDrawingBufferSize(this.#size);
    const width = Math.max(1, size.x);
    const height = Math.max(1, size.y);
    if (width * height > this.#screen.pixels) {
      this.#replaceScreen(width * height);
    }
    // WebGPU rejects a binding above the device limit, which would invalidate the whole frame
    const maxBinding = maxBindingSize(renderer);
    this.#width.value = width;
    this.#height.value = height;
    // The camera's first render would switch it to WebGPU clip space, but the points are culled with
    // its projection before that. In a 2D view that would drop them all from the first frame
    if (camera.coordinateSystem !== renderer.coordinateSystem) {
      camera.coordinateSystem = renderer.coordinateSystem;
      camera.updateProjectionMatrix();
    }
    this.#projection.value.copy(camera.projectionMatrix);
    this.#isOrthographic.value =
      (camera as Partial<THREE.OrthographicCamera>).isOrthographicCamera === true ? 1 : 0;

    this.#tileView.update(camera, height);

    const pixelRatio = renderer.getPixelRatio();
    this.#shadeRadius.value = Math.max(1, Math.round(SHADE_RADIUS * pixelRatio));
    const info = this.#setInfo.array as Uint32Array;
    const infoFloats = this.#infoFloats;
    const drawn = this.#drawn;
    drawn.length = 0;
    const splat = this.#splat;
    splat.length = 0;
    this.#r2.length = 0;
    let radius = 0;
    // Every visible point set in the scene; no registration, so nothing can leak
    this.#scene.traverseVisible((object) => {
      if ((object as Partial<RasterPoints>).isRasterPoints !== true) {
        return;
      }
      const points = object as RasterPoints;
      // Cubes and spheres are filtered here too, though the raster doesn't draw them
      points.runFilter(renderer);
      if (
        points.shape() !== "point" ||
        points.drawCount === 0 ||
        (points.capacity() === 0 && !points.source()) ||
        !points.layers.test(camera.layers) ||
        (pickHidden != undefined &&
          (points.userData.picking === false || isInside(points, pickHidden)))
      ) {
        return;
      }
      const skip =
        points.positionAttribute().array.byteLength > maxBinding
          ? "tooLarge"
          : drawn.length >= MAX_POINT_SETS
            ? "tooManySets"
            : undefined;
      if (skip) {
        if (pickHidden == undefined) {
          this.skipped.set(points, skip);
        }
        return;
      }
      drawn.push(points);
    });
    // One strategy for every set: a splatted footprint can replace the center a searched set's
    // pixels look for, leaving its edges empty
    const r2 = this.#r2;
    const reaches = this.#reach;
    reaches.length = 0;
    for (const points of drawn) {
      const r = footprintRadius(points, pixelRatio, this.restPixelRatio ?? pixelRatio);
      r2.push(r * r);
      reaches.push(Math.min(MAX_RADIUS, Math.ceil(r - 0.5)));
    }
    const splatted = splatsFootprints(drawn, reaches, width * height);
    for (const [index, points] of drawn.entries()) {
      const reach = reaches[index]!;
      splat.push(splatted ? reach : -1);
      if (!splatted) {
        radius = Math.max(radius, reach);
      }
      // A splatted point already covers its footprint; the search accepts it only at its own pixel
      infoFloats[index * 4] = splatted ? 0 : r2[index]!;
      info[index * 4 + 1] = points.encoding === "srgb" ? 1 : 0;
      info[index * 4 + 2] = points.id;
      info[index * 4 + 3] = points.square ? 1 : 0;
    }
    this.#setInfo.needsUpdate = true;
    this.#radius.value = radius;
    this.#drawnSets = drawn.length;
    this.#quad.visible = drawn.length > 0;
    // Before the empty return: cached passes retain their sets' storage arrays
    const passes = this.#passes;
    passes.length = 0;
    if (drawn.length === 0) {
      return;
    }

    void renderer.compute(this.#screen.clear, width * height);
    for (const [index, points] of drawn.entries()) {
      const set = this.#passesFor(points);
      set.setBits.value = index << SET_SHIFT;
      set.count.value = points.drawCount;
      const reach = this.#splat[index]!;
      set.splatRadius.value = Math.max(0, reach);
      set.splatR2.value = reach < 0 ? 0 : this.#r2[index]!;
      set.square.value = points.square ? 1 : 0;
      set.modelView.value.multiplyMatrices(camera.matrixWorldInverse, points.matrixWorld);
      passes.push(set);
    }
    this.#chooseTiles();
    for (const pass of ["depth", "color"] as const) {
      for (const [index, set] of passes.entries()) {
        void renderer.compute(
          set[pass],
          set.tiles ? set.tiles.culler.dispatch : drawn[index]!.drawCount,
        );
      }
    }
  }

  /** What was drawn of a set in tiles, for benchmarks */
  public async chosenTiles(points: RasterPoints): Promise<{ tiles: number; points: number }> {
    const { tiles } = points.rasterData as SetPasses;
    return (await tiles?.culler.stats(this.#renderer)) ?? { tiles: 0, points: points.drawCount };
  }

  #chooseTiles(): void {
    const drawn = this.#drawn;
    const owners = this.#tileOwners;
    const group = this.#tileGroup;
    for (const [first, { tiles }] of this.#passes.entries()) {
      const owner = drawn[first]!.posesOwner();
      if (!tiles || owners.has(owner)) {
        continue;
      }
      // Sets that share poses are parts of one: how dense a place is counts over all of them
      owners.add(owner);
      group.length = 0;
      for (let index = first; index < drawn.length; index++) {
        if (this.#passes[index]!.tiles && drawn[index]!.posesOwner() === owner) {
          group.push(index);
        }
      }
      this.#chooseTilesOf(owner, group);
    }
    owners.clear();
  }

  /** Chooses what to draw of the sets at `group` in the drawn ones, which share the poses of `owner` */
  #chooseTilesOf(owner: RasterPoints, group: readonly number[]): void {
    const renderer = this.#renderer;
    const grid = this.#densityGrid!;
    const budget = this.#tileBudget!;
    const now = performance.now();
    let isOutdated = false;
    for (const index of group) {
      const points = this.#drawn[index]!;
      const { measured } = this.#passes[index]!.tiles!;
      isOutdated ||=
        measured?.tiles !== points.tilesVersion() ||
        measured.owner !== owner.tilesVersion() ||
        measured.parts !== group.length ||
        (measured.poses !== owner.posesVersion() && now - measured.at >= MEASURE_INTERVAL);
    }
    if (isOutdated) {
      grid.reset(renderer);
      for (const index of group) {
        const points = this.#drawn[index]!;
        this.#passes[index]!.tiles!.culler.count(renderer, {
          tileCount: points.tileCount,
          hasHidden: points.hasHidden || points.maskAttribute() != undefined,
        });
      }
      for (const index of group) {
        const tiles = this.#passes[index]!.tiles!;
        tiles.culler.measure(renderer);
        tiles.measured = {
          tiles: this.#drawn[index]!.tilesVersion(),
          owner: owner.tilesVersion(),
          parts: group.length,
          poses: owner.posesVersion(),
          at: now,
        };
      }
    }
    budget.reset(renderer);
    for (const index of group) {
      const { modelView, tiles } = this.#passes[index]!;
      tiles!.culler.total(renderer, {
        modelView: modelView.value,
        tileCount: this.#drawn[index]!.tileCount,
      });
    }
    budget.choose(renderer, owner.drawBudget ?? defaultDrawBudget(renderer));
    for (const index of group) {
      this.#passes[index]!.tiles!.culler.cull(renderer);
    }
  }

  /** Grows the screen buffers, freeing the old ones and every set's passes that bind them */
  #replaceScreen(pixels: number): void {
    const old = this.#screen;
    this.#screen = this.#allocateScreen(pixels);
    this.#buildMaterials();
    // All sets, not just visible ones: a hidden set's passes would keep the old buffers alive
    this.#scene.traverse((object) => {
      if ((object as Partial<RasterPoints>).isRasterPoints === true) {
        releaseRasterData(object as RasterPoints);
      }
    });
    old.clear.dispose();
    for (const buffer of [old.keys, old.nearest]) {
      buffer.value.dispose();
    }
  }

  #allocateScreen(pixels: number): ScreenBuffers {
    this.#screenVersion++;
    const keys = instancedArray(pixels, "uint").toAtomic();
    const active = this.#width.mul(this.#height);
    const clear = Fn(() => {
      // The dispatch is rounded up to whole workgroups
      If(instanceIndex.lessThan(active), () => {
        atomicStore(keys.element(instanceIndex), uint(EMPTY));
      });
    })().computeKernel();
    return {
      pixels,
      keys,
      nearest: instancedArray(pixels, "uvec2"),
      clear,
    };
  }

  /** (Re)builds the resolve and picking materials for the current screen buffers */
  #buildMaterials(): void {
    const old = this.#quad.userData.pickingMaterial as THREE.Material | undefined;
    old?.dispose();
    this.#quad.material.dispose();

    const vertexNode = vec4(positionGeometry.xy, 0, 1);
    // Like three's own depth: orthographic views are never logarithmic
    const depthOf = (viewDistance: THREE.Node<"float">) => {
      const viewZ = viewDistance.negate();
      return select(
        this.#isOrthographic.equal(1),
        viewZToOrthographicDepth(viewZ, cameraNear, cameraFar),
        this.#logDepth
          ? viewZToLogarithmicDepth(viewZ, cameraNear, cameraFar)
          : viewZToPerspectiveDepth(viewZ, cameraNear, cameraFar),
      );
    };
    const resolved = this.#resolve(ivec2(screenCoordinate.xy));

    const material = new THREE.MeshBasicNodeMaterial();
    material.vertexNode = vertexNode;
    material.colorNode = vec4(resolved.color.rgb.mul(resolved.shade), 1);
    material.depthNode = depthOf(resolved.viewDistance);
    this.#quad.material = material;

    // Reports the point set and point under the cursor, not the quad. The pick target is 1x1, so
    // its screen coordinate is not the cursor's pixel
    const picked = this.#resolve(ivec2(pickPixel));
    const pick = new THREE.MeshBasicNodeMaterial();
    pick.vertexNode = vertexNode;
    pick.depthNode = depthOf(picked.viewDistance);
    pick.outputNode = pickOutput(picked.objectId, picked.index, picked.viewDistance);
    this.#quad.userData.pickingMaterial = pick;
  }

  #passesFor(points: RasterPoints): SetPasses {
    let passes = points.rasterData as SetPasses | undefined;
    if (passes?.version === points.version() && passes.screenVersion === this.#screenVersion) {
      return passes;
    }
    releaseRasterData(points);
    const modelView = passes?.modelView ?? uniform(new THREE.Matrix4());
    const count = passes?.count ?? uniform(0, "uint");
    const setBits = passes?.setBits ?? uniform(0, "uint");
    const splatRadius = passes?.splatRadius ?? uniform(0, "int");
    const splatR2 = passes?.splatR2 ?? uniform(0, "float");
    const square = passes?.square ?? uniform(0, "uint");
    const positions = storage(points.positionAttribute(), "float").toReadOnly();
    const colors = storage(points.colorAttribute(), "uint").toReadOnly();
    const ramps = points.source() ? undefined : points.ramps();
    /** Point `i` in the set's space and its packed RGBA8 color (or value, see ColorRamps) */
    const fetch: PointSource =
      points.source() ??
      ((i: Uint) => {
        const b = i.mul(3);
        return {
          position: vec3(
            float(positions.element(b)),
            float(positions.element(b.add(1))),
            float(positions.element(b.add(2))),
          ),
          color: uint(colors.element(i)),
        };
      });
    const slotAttribute = points.slotAttribute();
    const poseAttribute = points.poseAttribute();
    const slots = slotAttribute ? storage(slotAttribute, "uint").toReadOnly() : undefined;
    const poses = poseAttribute ? storage(poseAttribute, "vec4").toReadOnly() : undefined;
    const maskAttribute = points.maskAttribute();
    const mask = maskAttribute ? storage(maskAttribute, "uint").toReadOnly() : undefined;
    const tileAttribute = points.tileAttribute();
    const tiles =
      tileAttribute && slotAttribute && poseAttribute
        ? {
            culler: new TileCuller(
              {
                positions: points.positionAttribute(),
                colors: points.colorAttribute(),
                slots: slotAttribute,
                poses: poseAttribute,
                tiles: tileAttribute,
                mask: maskAttribute,
                ramps,
              },
              this.#tileView,
              (this.#densityGrid ??= new DensityGrid()),
              (this.#tileBudget ??= new TileBudget()),
            ),
          }
        : undefined;
    const { keys, nearest } = this.#screen;
    const projection = this.#projection;
    const width = this.#width;
    const height = this.#height;

    /** Projects point `i`; calls `body` with each on-screen pixel of its written footprint */
    const project = (
      i: Uint,
      skip: () => void,
      body: (pixel: Uint, key: Uint, i: Uint, color: Uint) => void,
    ) => {
      if (mask) {
        If(isMasked(mask, i), () => {
          skip();
        });
      }
      const point = fetch(i);
      const slot = slots
        ? uint(slots.element(i.shiftRight(1)))
            .shiftRight(i.bitAnd(1).mul(16))
            .bitAnd(0xffff)
            .toVar()
        : undefined;
      const word = point.color.toVar();
      const color = ramps ? ramps.colorNode(word, slot).toVar() : word;
      // Screen-door transparency: a stable per-point threshold from a hash of its index
      const alpha = color.shiftRight(24).toVar();
      If(alpha.lessThan(255).and(alpha.lessThanEqual(hash8(i))), () => {
        skip();
      });
      // Skip invalid points (e.g. NaN ranges) explicitly: with fast math, NaN comparisons below
      // can't be relied on to fail. Non-finite floats have all exponent bits set.
      const position = point.position.toVar();
      const exponents = uint(0x7f800000);
      const finite = bitsOf(position.x)
        .bitAnd(exponents)
        .notEqual(exponents)
        .and(bitsOf(position.y).bitAnd(exponents).notEqual(exponents))
        .and(bitsOf(position.z).bitAnd(exponents).notEqual(exponents));
      const valid = point.valid ? finite.and(point.valid) : finite;
      If(valid.not(), () => {
        skip();
      });
      const local = vec4(position, 1).toVar();
      if (slot && poses) {
        const row0 = vec4(poses.element(slot.mul(3))).toVar();
        If(all(row0.equal(vec4(0))), () => {
          skip();
        });
        local.assign(
          vec4(
            dot(row0, local),
            dot(vec4(poses.element(slot.mul(3).add(1))), local),
            dot(vec4(poses.element(slot.mul(3).add(2))), local),
            1,
          ),
        );
      }
      const view = modelView.mul(local).toVar();
      const distance = view.z.negate().toVar();
      const clip = projection.mul(view).toVar();
      const ndc = clip.xyz.div(clip.w).toVar();
      const inside = distance
        .greaterThan(0)
        .and(ndc.x.abs().lessThanEqual(1))
        .and(ndc.y.abs().lessThanEqual(1))
        .and(ndc.z.greaterThanEqual(0))
        .and(ndc.z.lessThanEqual(1));
      If(inside.not(), () => {
        skip();
      });
      const cx = int(min(ndc.x.mul(0.5).add(0.5).mul(float(width)), float(width).sub(1))).toVar();
      const cy = int(
        min(ndc.y.mul(-0.5).add(0.5).mul(float(height)), float(height).sub(1)),
      ).toVar();
      // Larger key = nearer; float bits of positive distances sort like the distances
      const key = uint(0xffffffff).sub(bitsOf(distance)).toVar();
      const w = int(width);
      const range = { start: splatRadius.negate(), end: splatRadius, condition: "<=" };
      Loop(range, range, ({ i: oy, j: ox }) => {
        const x = cx.add(ox);
        const y = cy.add(oy);
        // Same footprint test as the resolve pass
        const reach = max(float(ox).abs(), float(oy).abs());
        const d2 = select(square.equal(1), reach.mul(reach), float(ox.mul(ox).add(oy.mul(oy))));
        If(
          x
            .greaterThanEqual(0)
            .and(x.lessThan(w))
            .and(y.greaterThanEqual(0))
            .and(y.lessThan(int(height)))
            .and(d2.lessThanEqual(splatR2)),
          () => {
            body(uint(y.mul(w).add(x)), key, i, color);
          },
        );
      });
    };
    /** Runs `body` for each written pixel of all points that are to be drawn */
    const forPoints = (body: (pixel: Uint, key: Uint, i: Uint, color: Uint) => void) => {
      const chosen = tiles?.culler.chosen();
      if (!chosen) {
        return Fn(() => {
          If(instanceIndex.greaterThanEqual(count), () => {
            Return();
          });
          project(instanceIndex, Return, body);
        })().computeKernel();
      }
      // A workgroup per tile, whose invocations take turns with its points
      return Fn(() => {
        const at = workgroupId.y.mul(MAX_WORKGROUPS).add(workgroupId.x).toVar();
        If(at.greaterThanEqual(uint(chosen.element(uint(0)))), () => {
          Return();
        });
        const { drawn, indexOf } = TileCuller.pointsOf(chosen, at);
        Loop(
          {
            start: uint(invocationLocalIndex),
            end: drawn,
            type: "uint",
            condition: "<",
            update: TILE_WORKGROUP,
          },
          ({ i: j }) => {
            project(indexOf(j).toVar(), Continue, body);
          },
        );
      })().computeKernel([TILE_WORKGROUP]);
    };

    const depth = forPoints((pixel, key) => {
      atomicMax(keys.element(pixel), key);
    });
    const color = forPoints((pixel, key, i, pointColor) => {
      If(uint(atomicLoad(keys.element(pixel))).equal(key), () => {
        nearest.element(pixel).assign(uvec2(pointColor, setBits.bitOr(i)));
      });
    });

    passes = {
      version: points.version(),
      screenVersion: this.#screenVersion,
      depth,
      color,
      modelView,
      count,
      setBits,
      splatRadius,
      splatR2,
      square,
      tiles,
    };
    points.rasterData = passes;
    return passes;
  }

  /**
   * Eye-dome lighting: how bright a pixel at distance key `key` stays when points around it are
   * nearer. It sets edges of things apart from what is behind them, without normals. It only
   * darkens, and by at most {@link MAX_SHADE}, so that a color still reads as its value.
   */
  #depthShade(pixel: THREE.Node<"ivec2">, key: Uint): THREE.Node<"float"> {
    const { keys } = this.#screen;
    const width = int(this.#width);
    const height = int(this.#height);
    return Fn(() => {
      const distance = floatOf(uint(0xffffffff).sub(key)).toVar();
      const occlusion = float(0).toVar();
      for (const [dx, dy] of SHADE_DIRECTIONS) {
        const x = pixel.x.add(this.#shadeRadius.mul(dx));
        const y = pixel.y.add(this.#shadeRadius.mul(dy));
        If(
          x
            .greaterThanEqual(0)
            .and(x.lessThan(width))
            .and(y.greaterThanEqual(0))
            .and(y.lessThan(height)),
          () => {
            const near = uint(atomicLoad(keys.element(uint(y.mul(width).add(x))))).toVar();
            If(near.greaterThan(key), () => {
              const ratio = distance.div(floatOf(uint(0xffffffff).sub(near)));
              occlusion.addAssign(min(log2(ratio), SHADE_CAP));
            });
          },
        );
      }
      return max(
        float(1).sub(occlusion.mul(SHADE_STRENGTH / SHADE_DIRECTIONS.length)),
        1 - MAX_SHADE,
      );
    })();
  }

  /**
   * The nearest point covering `pixel`: searches the largest footprint radius and accepts a
   * candidate only within its own set's radius. Discards when there is none.
   */
  #resolve(pixel: THREE.Node<"ivec2">): {
    color: THREE.Node<"vec4">;
    shade: THREE.Node<"float">;
    viewDistance: THREE.Node<"float">;
    objectId: Uint;
    index: Uint;
  } {
    const { keys, nearest } = this.#screen;
    const info = storage(this.#setInfo, "uvec4").toReadOnly();
    const width = int(this.#width);
    const height = int(this.#height);
    const radius = this.#radius;
    const center = ivec2(pixel);
    const result = Fn(() => {
      const best = uint(EMPTY).toVar();
      const bestPixel = uint(0).toVar();
      // One shader for all radii: loop over the largest footprint square
      const range = { start: radius.negate(), end: radius, condition: "<=" };
      Loop(range, range, ({ i: oy, j: ox }) => {
        const x = center.x.add(ox);
        const y = center.y.add(oy);
        If(
          x
            .greaterThanEqual(0)
            .and(x.lessThan(width))
            .and(y.greaterThanEqual(0))
            .and(y.lessThan(height)),
          () => {
            const p = uint(y.mul(width).add(x)).toVar();
            const key = uint(atomicLoad(keys.element(p))).toVar();
            If(key.greaterThan(best), () => {
              const setInfo = uvec4(
                info.element(uvec2(nearest.element(p)).y.shiftRight(SET_SHIFT)),
              );
              const r2 = floatOf(setInfo.x);
              // Squares cover their whole footprint, circles the disk inside it
              const reach = max(float(ox).abs(), float(oy).abs());
              const d2 = select(
                setInfo.w.equal(1),
                reach.mul(reach),
                float(ox.mul(ox).add(oy.mul(oy))),
              );
              If(d2.lessThanEqual(r2), () => {
                best.assign(key);
                bestPixel.assign(p);
              });
            });
          },
        );
      });
      Discard(best.equal(EMPTY));
      return uvec4(best, bestPixel, 0, 0);
    })().toVar();
    const point = uvec2(nearest.element(result.y)).toVar();
    const id = point.y;
    const setInfo = uvec4(info.element(id.shiftRight(SET_SHIFT))).toVar();
    const c = point.x;
    const rgb = vec3(
      float(c.bitAnd(255)),
      float(c.shiftRight(8).bitAnd(255)),
      float(c.shiftRight(16).bitAnd(255)),
    ).div(255);
    return {
      shade: this.#depthShade(center, result.x),
      color: vec4(select(setInfo.y.equal(1), sRGBTransferEOTF(rgb), rgb) as THREE.Node<"vec3">, 1),
      viewDistance: floatOf(uint(0xffffffff).sub(result.x)),
      objectId: setInfo.z,
      index: id.bitAnd(MAX_SET_POINTS - 1),
    };
  }
}

function maxBindingSize(renderer: THREE.WebGPURenderer): number {
  const { device } = renderer.backend as { device?: GPUDevice | null };
  return device?.limits.maxStorageBufferBindingSize ?? Infinity;
}

/** A frame draws about this many points of a set in tiles, if the pixels don't need more */
function defaultDrawBudget(renderer: THREE.WebGPURenderer): number {
  // There is no way to ask how fast a GPU is, but phones have small limits
  return maxBindingSize(renderer) <= 256 * 1024 * 1024 ? 3_000_000 : 10_000_000;
}

/** Frees the raster's passes for `points` (they bind its buffers); they are rebuilt on use */
export function releaseRasterData(points: RasterPoints): void {
  const passes = points.rasterData as SetPasses | undefined;
  passes?.depth.dispose();
  passes?.color.dispose();
  passes?.tiles?.culler.dispose();
  points.rasterData = undefined;
}

/** Pixels that a point covers whose footprint has this radius in pixels */
function footprintPixels(r: number, { square }: { square: boolean }): number {
  const reach = Math.min(MAX_RADIUS, Math.ceil(r - 0.5));
  let pixels = 0;
  for (let y = -reach; y <= reach; y++) {
    for (let x = -reach; x <= reach; x++) {
      const d = square ? Math.max(Math.abs(x), Math.abs(y)) : Math.hypot(x, y);
      pixels += d <= r ? 1 : 0;
    }
  }
  return pixels;
}

/**
 * Radius in pixels of a set's points at `pixelRatio`. Small points can only cover 1, 5 or 9 pixels
 * and so on, so with fewer pixels than at rest, the plain radius can cover far less of the picture:
 * the same points then look sparse. Takes the radius that covers most nearly the same.
 */
export function footprintRadius(
  { pointSize, square }: { pointSize: number; square: boolean },
  pixelRatio: number,
  restPixelRatio: number,
): number {
  const radiusAt = (ratio: number) => Math.max(0.5, (pointSize * ratio) / 2);
  const plain = radiusAt(pixelRatio);
  if (pixelRatio === restPixelRatio) {
    return plain;
  }
  const wanted =
    footprintPixels(radiusAt(restPixelRatio), { square }) * (pixelRatio / restPixelRatio) ** 2;
  let best = plain;
  let bestRatio = Infinity;
  // The radii at which another pixel is covered
  for (const candidate of [0.5, 1, Math.SQRT2, 2, Math.sqrt(5), Math.sqrt(8), 3, plain]) {
    const pixels = footprintPixels(candidate, { square });
    const ratio = Math.max(pixels / wanted, wanted / pixels);
    if (ratio < bestRatio) {
      best = candidate;
      bestRatio = ratio;
    }
  }
  return best;
}

/**
 * Whether writing each point's footprint is less work than searching around every pixel, for all
 * sets drawn together. Splatting visits each point's footprint twice (depth and color passes);
 * searching visits the largest footprint around every screen pixel. A 262k-point scan on a phone's
 * 3.4M pixels splats instead of searching 25 taps around each pixel, and a few large points don't
 * make many small ones search. Sets whose points cover only their own pixel draw the same either
 * way, so they don't count: many of them don't make larger points search and lose their edges
 * behind a nearer small point's center.
 */
export function splatsFootprints(
  sets: readonly { drawCount: number }[],
  reaches: readonly number[],
  pixels: number,
): boolean {
  let splatWork = 0;
  let maxReach = 0;
  for (const [index, { drawCount }] of sets.entries()) {
    const reach = reaches[index]!;
    if (reach > 0) {
      splatWork += 2 * drawCount * (2 * reach + 1) ** 2;
    }
    maxReach = Math.max(maxReach, reach);
  }
  return splatWork <= pixels * (2 * maxReach + 1) ** 2;
}

function isInside(object: THREE.Object3D, ancestors: ReadonlySet<THREE.Object3D>): boolean {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) {
    if (ancestors.has(o)) {
      return true;
    }
  }
  return false;
}

// three's TSL types don't type bitcasts
const bitsOf = (value: THREE.Node<"float">): Uint => floatBitsToUint(value) as unknown as Uint;
const floatOf = (value: Uint): THREE.Node<"float"> =>
  uintBitsToFloat(value) as unknown as THREE.Node<"float">;

/** An 8-bit hash of a point index, for screen-door transparency */
function hash8(i: Uint): Uint {
  const h = i.mul(0x9e3779b1).toVar();
  return h.bitXor(h.shiftRight(15)).mul(0x2c1b3c6d).shiftRight(24);
}
