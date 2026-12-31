// SPDX-License-Identifier: MPL-2.0

import {
  Fn,
  If,
  Loop,
  atomicAdd,
  atomicLoad,
  atomicStore,
  dot,
  float,
  floor,
  instanceIndex,
  instancedArray,
  int,
  max,
  min,
  select,
  storage,
  uint,
  uintBitsToFloat,
  uniform,
  vec3,
  vec4,
  uniformArray,
} from "three/tsl";
import * as THREE from "three/webgpu";

import type { ColorRamps } from "./ColorRamps";
import { isMasked } from "./PointMaskPass";
import { MIN_TILE_DRAW, TILE_POINTS } from "./scanTiles";

type Uint = THREE.Node<"uint">;
type Float = THREE.Node<"float">;

/** Words per tile: center (xyz) and radius as floats, then first point, point count and scan slot */
export const TILE_WORDS = 8;
/** Workgroups in one dimension, the least that every device allows */
export const MAX_WORKGROUPS = 65_535;

/** Counts points per cell of 1 m; two halves with a hash each, so that few cells share a count */
const GRID_HALF = 1 << 20;
/** Points of a tile that are counted, for all of them */
const SAMPLES = 32;
/** Where some are hidden, all have to be looked at: a tile that shows none is left out */
const HIDDEN_SAMPLES = TILE_POINTS;
/** Counts are kept in quarters of a point */
const COUNT_SCALE = 4;

/**
 * Points to draw per device pixel at the least. More of them mostly hide each other; without them,
 * single points in sparse places start to be missing.
 */
const MIN_POINTS_PER_PIXEL = 2;
/** Points per pixel to try, for as many as the budget allows; between them it is interpolated */
const TRIED = [2, 8, 32, 128, 512];
/** Stands for all points in view */
const ALL = 1e12;

const floatOf = (value: Uint): Float => uintBitsToFloat(value) as unknown as Float;

const smaller = (a: Uint, b: Uint): Uint => select(a.lessThan(b), a, b);

/** Densities of tiles that show no point, and of those where that isn't known for all */
const NOTHING = -1;
const SPARSE = 0.25;

/** What the culler reads of a point set */
export type TiledPoints = {
  positions: THREE.StorageBufferAttribute;
  colors: THREE.StorageBufferAttribute;
  slots: THREE.StorageBufferAttribute;
  tiles: THREE.StorageBufferAttribute;
  poses: THREE.StorageBufferAttribute;
  mask: THREE.StorageBufferAttribute | undefined;
  ramps?: ColorRamps;
};

/** The view that tiles are chosen for */
export class TileView {
  /** The planes at the sides of the view, in view space, facing inwards */
  public readonly planes = Array.from({ length: 4 }, () => new THREE.Vector4());
  public readonly planesNode = uniformArray(this.planes, "vec4");
  /** Device pixels per meter, at 1 m distance in a perspective view */
  public readonly pixelsPerMeter = uniform(1);
  public readonly isOrthographic = uniform(0, "uint");

  public update(camera: THREE.PerspectiveCamera | THREE.OrthographicCamera, height: number): void {
    const e = camera.projectionMatrix.elements;
    for (const [index, plane] of this.planes.entries()) {
      const row = index >> 1;
      const sign = index % 2 === 0 ? 1 : -1;
      // Inside is where -w <= x <= w, and the same for y
      plane.set(
        e[3] + sign * e[row]!,
        e[7] + sign * e[row + 4]!,
        e[11] + sign * e[row + 8]!,
        e[15] + sign * e[row + 12]!,
      );
      plane.divideScalar(Math.hypot(plane.x, plane.y, plane.z));
    }
    this.pixelsPerMeter.value = (height / 2) * Math.abs(e[5]);
    this.isOrthographic.value = camera instanceof THREE.OrthographicCamera ? 1 : 0;
  }
}

/** Two cells of the grid for a position; the smaller count is closer to the true one */
function cellsOf(position: THREE.Node<"vec3">): [Uint, Uint] {
  const hash = (multiplier: number) => {
    const cell = position.floor();
    const h = uint(int(cell.x))
      .mul(0x9e3779b1)
      .bitXor(uint(int(cell.y)).mul(0x85ebca77))
      .bitXor(uint(int(cell.z)).mul(0xc2b2ae3d))
      .mul(multiplier)
      .toVar();
    return h.bitXor(h.shiftRight(15)).mul(0x2c1b3c6d).shiftRight(12);
  };
  return [hash(1), hash(0x27d4eb2f).add(GRID_HALF)];
}

/**
 * Chooses on the GPU which tiles of a point set are in view, and how many of their points the
 * pixels can show. How dense a place is counts over all scans: a wall seen by a hundred scans
 * needs a hundredth of each.
 */
export class TileCuller {
  /** Word 0 has the number of chosen tiles, then follow 2 words each, see `pointsOf` */
  readonly #chosen: THREE.StorageBufferAttribute;
  /** Workgroups to draw the chosen tiles, one each */
  public readonly dispatch = new THREE.IndirectStorageBufferAttribute(new Uint32Array(3), 1);
  readonly #reset: THREE.ComputeNode;
  readonly #total: THREE.ComputeNode;
  readonly #cull: THREE.ComputeNode;
  readonly #finish: THREE.ComputeNode;
  readonly #count: THREE.ComputeNode;
  readonly #measure: THREE.ComputeNode;
  readonly #density: THREE.StorageBufferNode<"float">;
  readonly #tileCount = uniform(0, "uint");
  readonly #samples = uniform(SAMPLES, "uint");
  readonly #modelView = uniform(new THREE.Matrix4());

  public constructor(points: TiledPoints, view: TileView, grid: DensityGrid, budget: TileBudget) {
    const capacity = points.tiles.array.length / TILE_WORDS;
    this.#chosen = new THREE.StorageBufferAttribute(new Uint32Array(1 + capacity * 2), 1);
    this.#density = instancedArray(capacity, "float");

    const tiles = storage(points.tiles, "uint").toReadOnly();
    const poses = storage(points.poses, "vec4").toReadOnly();
    const positions = storage(points.positions, "uint").toReadOnly();
    const colors = storage(points.colors, "uint").toReadOnly();
    const slots = storage(points.slots, "uint").toReadOnly();
    const mask = points.mask && storage(points.mask, "uint").toReadOnly();
    const chosen = storage(this.#chosen, "uint").toAtomic();
    const density = this.#density;
    const cells = grid.cells;

    /** Runs `body` for each tile that has points with a position, of a scan that has a pose */
    const forTiles = (
      body: (
        t: Uint,
        tile: { center: THREE.Node<"vec3">; radius: Float; slot: Uint; start: Uint; count: Uint },
        place: (position: THREE.Node<"vec3">) => THREE.Node<"vec3">,
      ) => void,
    ) =>
      Fn(() => {
        const t = instanceIndex;
        If(t.lessThan(this.#tileCount), () => {
          const word = (at: number) => uint(tiles.element(t.mul(TILE_WORDS).add(at)));
          const count = word(5).toVar();
          const radius = floatOf(word(3)).toVar();
          const slot = word(6).toVar();
          const row0 = vec4(poses.element(slot.mul(3))).toVar();
          If(
            count
              .greaterThan(0)
              .and(radius.greaterThanEqual(0))
              .and(row0.equal(vec4(0)).all().not()),
            () => {
              const row1 = vec4(poses.element(slot.mul(3).add(1))).toVar();
              const row2 = vec4(poses.element(slot.mul(3).add(2))).toVar();
              const center = vec3(floatOf(word(0)), floatOf(word(1)), floatOf(word(2)));
              body(t, { center, radius, slot, start: word(4).toVar(), count }, (position) => {
                const p = vec4(position, 1).toVar();
                return vec3(dot(row0, p), dot(row1, p), dot(row2, p));
              });
            },
          );
        });
      })().computeKernel();

    /** Runs `body` for the points of a tile that are looked at, if they are shown */
    const forSamples = (
      { slot: tileSlot, start, count }: { slot: Uint; start: Uint; count: Uint },
      body: (position: THREE.Node<"vec3">) => void,
    ) => {
      Loop(
        {
          start: uint(0),
          end: smaller(count, this.#samples),
          type: "uint",
          condition: "<",
        },
        ({ i: j }) => {
          const i = start.add(j).toVar();
          const bitsOf = (axis: number) => uint(positions.element(i.mul(3).add(axis))).toVar();
          const [x, y, z] = [bitsOf(0), bitsOf(1), bitsOf(2)];
          // By the bits, because a shader may ignore that there are NaN and Infinity
          const isFinite = (bits: Uint) => bits.bitAnd(0x7f800000).notEqual(0x7f800000);
          const slot = uint(slots.element(i.shiftRight(1)))
            .shiftRight(i.bitAnd(1).mul(16))
            .bitAnd(0xffff);
          const word = uint(colors.element(i)).toVar();
          const color = points.ramps?.colorNode(word, slot) ?? word;
          const isShown = isFinite(x)
            .and(isFinite(y))
            .and(isFinite(z))
            .and(slot.equal(tileSlot))
            .and(color.shiftRight(24).greaterThan(0));
          If(mask ? isShown.and(isMasked(mask, i).not()) : isShown, () => {
            body(vec3(floatOf(x), floatOf(y), floatOf(z)));
          });
        },
      );
    };

    this.#count = forTiles((_t, tile, place) => {
      const each = tile.count.mul(COUNT_SCALE).div(smaller(tile.count, this.#samples)).toVar();
      forSamples(tile, (position) => {
        const [a, b] = cellsOf(place(position).toVar());
        atomicAdd(cells.element(a), each);
        atomicAdd(cells.element(b), each);
      });
    });

    this.#measure = forTiles((t, tile, place) => {
      const inverse = float(0).toVar();
      const found = float(0).toVar();
      forSamples(tile, (position) => {
        const [a, b] = cellsOf(place(position).toVar());
        const inCell = smaller(
          uint(atomicLoad(cells.element(a))),
          uint(atomicLoad(cells.element(b))),
        ).toVar();
        // Few points of a tile in a dense place must not make the rest of it sparse
        inverse.addAssign(float(1).div(float(inCell).max(1)));
        found.addAssign(1);
      });
      density
        .element(t)
        .assign(
          select(
            found.greaterThan(0),
            found.div(max(inverse, 1e-12)).div(COUNT_SCALE),
            select(this.#samples.lessThan(tile.count), SPARSE, NOTHING),
          ),
        );
    });

    /** Runs `body` for each tile in view; `wanted` says how many points the pixels can show */
    const forTilesInView = (
      body: (
        t: Uint,
        tile: { start: Uint; slot: Uint; total: Float },
        wanted: (pointsPerPixel: Float) => Float,
      ) => void,
    ) =>
      forTiles((t, tile, place) => {
        const center = this.#modelView.mul(vec4(place(tile.center), 1)).toVar();
        const inside = view.planes
          .map((_plane, index) =>
            dot(
              view.planesNode.element(index) as unknown as THREE.Node<"vec4">,
              center,
            ).greaterThanEqual(tile.radius.negate()),
          )
          .reduce((all, one) => all.and(one), center.z.lessThan(tile.radius))
          .and(float(density.element(t)).greaterThan(0));
        If(inside, () => {
          // Pixels per meter at the side of the tile that is nearest to the camera
          const nearest = max(center.xyz.length().sub(tile.radius), 0.1);
          const pixels = view.pixelsPerMeter.div(select(view.isOrthographic.equal(1), 1, nearest));
          const total = float(tile.count).toVar();
          const onePerPixel = total
            .mul(pixels)
            .mul(pixels)
            .div(float(density.element(t)))
            .toVar();
          body(t, { start: tile.start, slot: tile.slot, total }, (pointsPerPixel) =>
            min(total, onePerPixel.mul(pointsPerPixel)),
          );
        });
      });

    const { totals, pointsPerPixel: chosenDensity } = budget;
    this.#reset = Fn(() => {
      atomicStore(chosen.element(uint(0)), uint(0));
    })().computeKernel([1]);

    this.#total = forTilesInView((_t, { total }, wanted) => {
      for (const [index, pointsPerPixel] of TRIED.entries()) {
        atomicAdd(totals.element(uint(index)), uint(wanted(float(pointsPerPixel))));
      }
      atomicAdd(totals.element(uint(TRIED.length)), uint(total));
    });

    this.#cull = forTilesInView((t, { start, slot, total }, wantedAt) => {
      const wanted = wantedAt(float(chosenDensity.element(uint(0)))).toVar();
      // Far away, some tiles are left out instead of drawing single points of each
      const least = min(total, MIN_TILE_DRAW);
      // Tiles of several sets can have the same number, but each scan has its slot
      const h = t.mul(0x9e3779b1).bitXor(slot.mul(0x85ebca77)).toVar();
      const chance = float(h.bitXor(h.shiftRight(15)).mul(0x2c1b3c6d).shiftRight(8)).div(1 << 24);
      If(wanted.greaterThan(least.mul(chance)), () => {
        const at = uint(atomicAdd(chosen.element(uint(0)), uint(1)))
          .mul(2)
          .toVar();
        atomicStore(chosen.element(at.add(1)), start);
        // Scans of a sensor that stands still have the same points in the same order, so each tile
        // begins with another one: together they show all places
        const first = uint(floor(chance.mul(total)));
        atomicStore(
          chosen.element(at.add(2)),
          uint(max(least, wanted.ceil()))
            .bitOr(uint(total).shiftLeft(11))
            .bitOr(first.shiftLeft(22)),
        );
      });
    });

    const dispatch = storage(this.dispatch, "uint");
    this.#finish = Fn(() => {
      const count = uint(atomicLoad(chosen.element(uint(0)))).toVar();
      dispatch.element(uint(0)).assign(smaller(count, uint(MAX_WORKGROUPS)));
      dispatch.element(uint(1)).assign(count.add(MAX_WORKGROUPS - 1).div(MAX_WORKGROUPS));
      dispatch.element(uint(2)).assign(uint(1));
    })().computeKernel([1]);
  }

  /** The chosen tiles, for the passes that draw them; read them with `pointsOf` */
  public chosen(): THREE.StorageBufferNode<"uint"> {
    return storage(this.#chosen, "uint").toReadOnly();
  }

  /** What to draw of the chosen tile `at`: `drawn` points, and the index of each of them */
  public static pointsOf(
    chosen: THREE.StorageBufferNode<"uint">,
    at: Uint,
  ): { drawn: Uint; indexOf: (j: Uint) => Uint } {
    const start = uint(chosen.element(at.mul(2).add(1))).toVar();
    const word = uint(chosen.element(at.mul(2).add(2))).toVar();
    const total = word.shiftRight(11).bitAnd(0x7ff).toVar();
    const first = word.shiftRight(22).toVar();
    return {
      drawn: word.bitAnd(0x7ff).toVar(),
      indexOf: (j) => {
        const i = first.add(j).toVar();
        return start.add(select(i.lessThan(total), i, i.sub(total)));
      },
    };
  }

  /**
   * Counts the points of all tiles in `DensityGrid`, which was reset before the first of the sets
   * that are drawn like one. Needed, like `measure` for all of them after it, when points came,
   * went or moved.
   */
  public count(
    renderer: THREE.WebGPURenderer,
    { tileCount, hasHidden }: { tileCount: number; hasHidden: boolean },
  ): void {
    this.#tileCount.value = tileCount;
    this.#samples.value = hasHidden ? HIDDEN_SAMPLES : SAMPLES;
    void renderer.compute(this.#count, tileCount);
  }

  /** Reads how dense the places of the tiles are */
  public measure(renderer: THREE.WebGPURenderer): void {
    void renderer.compute(this.#measure, this.#tileCount.value);
  }

  /** Adds what is in view to `TileBudget`, which was reset before the first of the sets */
  public total(
    renderer: THREE.WebGPURenderer,
    { modelView, tileCount }: { modelView: THREE.Matrix4; tileCount: number },
  ): void {
    this.#modelView.value.copy(modelView);
    this.#tileCount.value = tileCount;
    void renderer.compute(this.#total, tileCount);
  }

  /** Chooses the tiles to draw, as `TileBudget.choose` decided */
  public cull(renderer: THREE.WebGPURenderer): void {
    void renderer.compute(this.#reset, 1);
    void renderer.compute(this.#cull, this.#tileCount.value);
    void renderer.compute(this.#finish, 1);
  }

  /** How much the last `cull` chose, for benchmarks */
  public async stats(renderer: THREE.WebGPURenderer): Promise<{ tiles: number; points: number }> {
    const words = new Uint32Array(await renderer.getArrayBufferAsync(this.#chosen));
    let points = 0;
    for (let tile = 0; tile < words[0]!; tile++) {
      points += words[2 + tile * 2]! & 0x7ff;
    }
    return { tiles: words[0]!, points };
  }

  public dispose(): void {
    for (const node of [
      this.#count,
      this.#measure,
      this.#reset,
      this.#total,
      this.#cull,
      this.#finish,
    ]) {
      node.dispose();
    }
    this.#chosen.dispose();
    this.dispatch.dispose();
    this.#density.value.dispose();
  }
}

/** Scratch space for `TileCuller.measure`, which all point sets can share */
export class DensityGrid {
  public readonly cells = instancedArray(2 * GRID_HALF, "uint").toAtomic();
  readonly #clear = Fn(() => {
    atomicStore(this.cells.element(instanceIndex), uint(0));
  })().computeKernel();

  public reset(renderer: THREE.WebGPURenderer): void {
    void renderer.compute(this.#clear, 2 * GRID_HALF);
  }

  public dispose(): void {
    this.#clear.dispose();
    this.cells.value.dispose();
  }
}

/**
 * Decides how many points per pixel to draw: all points in view if there are at most `budget`,
 * else about that many, spread evenly over the picture, but no fewer than the pixels need. All
 * point sets can share it, one after the other.
 */
export class TileBudget {
  readonly #budget = uniform(0);
  /** For each of `TRIED`, and for all in view: how many points that would draw */
  public readonly totals = instancedArray(TRIED.length + 1, "uint").toAtomic();
  /** Points to draw per device pixel, the only element */
  public readonly pointsPerPixel = instancedArray(1, "float");
  readonly #reset = Fn(() => {
    for (let index = 0; index <= TRIED.length; index++) {
      atomicStore(this.totals.element(uint(index)), uint(0));
    }
  })().computeKernel([1]);
  readonly #choose = Fn(() => {
    const totalOf = (index: number) => float(uint(atomicLoad(this.totals.element(uint(index)))));
    const result = float(MIN_POINTS_PER_PIXEL).toVar();
    for (const [index, low] of TRIED.slice(0, -1).entries()) {
      const drawn = totalOf(index).toVar();
      If(drawn.lessThanEqual(this.#budget), () => {
        // Without steps, so that no points come and go at once while the view moves
        const share = this.#budget.sub(drawn).div(max(totalOf(index + 1).sub(drawn), 1));
        result.assign(
          float(TRIED[index + 1]! / low)
            .pow(min(share, 1))
            .mul(low),
        );
      });
    }
    If(totalOf(TRIED.length).lessThanEqual(this.#budget), () => {
      result.assign(ALL);
    });
    this.pointsPerPixel.element(uint(0)).assign(result);
  })().computeKernel([1]);

  public reset(renderer: THREE.WebGPURenderer): void {
    void renderer.compute(this.#reset, 1);
  }

  public choose(renderer: THREE.WebGPURenderer, budget: number): void {
    this.#budget.value = Math.min(budget, 2 ** 32);
    void renderer.compute(this.#choose, 1);
  }

  public dispose(): void {
    this.#reset.dispose();
    this.#choose.dispose();
    this.totals.value.dispose();
    this.pointsPerPixel.value.dispose();
  }
}
