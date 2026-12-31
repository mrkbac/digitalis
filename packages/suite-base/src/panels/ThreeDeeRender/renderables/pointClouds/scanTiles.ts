// SPDX-License-Identifier: MPL-2.0

/** Points per tile. Small enough to cull closely, large enough that a scan has only a few hundred. */
export const TILE_POINTS = 1024;
/** Tiles up to this many points are always drawn whole, so their order doesn't matter */
export const MIN_TILE_DRAW = 64;

/** Cells from side to side, in x and y */
const CELLS = 64;
const Z_CELLS = 4;
/** Points without a position go last */
const KEYS = CELLS * CELLS * Z_CELLS + 1;

/** The place of each column of cells on a Hilbert curve, which has no jumps between neighbors */
const HILBERT = Uint16Array.from({ length: CELLS * CELLS }, (_, i) => {
  let x = i % CELLS;
  let y = Math.floor(i / CELLS);
  let place = 0;
  for (let size = CELLS / 2; size > 0; size /= 2) {
    const right = (x & size) > 0 ? 1 : 0;
    const top = (y & size) > 0 ? 1 : 0;
    place += size * size * ((3 * right) ^ top);
    if (top === 0) {
      if (right === 1) {
        x = CELLS - 1 - x;
        y = CELLS - 1 - y;
      }
      [x, y] = [y, x];
    }
  }
  return place;
});

const starts = new Uint32Array(KEYS + 1);
let keys = new Uint32Array(0);

/**
 * The order to store the points of a scan in, as numbers of its points, so that each
 * {@link TILE_POINTS} of them are neighbors: a tile. It sorts them in one pass over a grid whose
 * cells are smaller near the sensor, where scans are dense. Within a tile, any first part of the
 * points is spread evenly over it, so that drawing fewer of them thins the tile out. Undefined if
 * they can stay as they are.
 */
export function createTileOrder(positions: Float32Array): Uint32Array | undefined {
  const count = positions.length / 3;
  if (count <= MIN_TILE_DRAW) {
    return undefined;
  }
  const sorted = count > TILE_POINTS ? sortByCell(positions, count) : undefined;
  const order = new Uint32Array(count);
  for (let first = 0; first < count; first += TILE_POINTS) {
    const size = Math.min(TILE_POINTS, count - first);
    const step = goldenStep(size);
    for (let i = 0, at = 0; i < size; i++) {
      order[first + i] = sorted ? sorted[first + at]! : first + at;
      at += step;
      if (at >= size) {
        at -= size;
      }
    }
  }
  return order;
}

/** About `size` / the golden ratio and coprime to it: steps of it visit every point once */
function goldenStep(size: number): number {
  let step = Math.max(1, Math.round(size * 0.6180339887));
  while (greatestCommonDivisor(step, size) !== 1) {
    step++;
  }
  return step;
}

function greatestCommonDivisor(a: number, b: number): number {
  return b === 0 ? a : greatestCommonDivisor(b, a % b);
}

/** The numbers of the points, ordered by the cell that they are in */
function sortByCell(positions: Float32Array, count: number): Uint32Array {
  let reach = 0;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < count * 3; i += 3) {
    const x = Math.abs(positions[i]!);
    const y = Math.abs(positions[i + 1]!);
    const z = positions[i + 2]!;
    // False for NaN and Infinity too
    if (x + y + Math.abs(z) < Infinity) {
      if (x > reach) {
        reach = x;
      }
      if (y > reach) {
        reach = y;
      }
      if (z < minZ) {
        minZ = z;
      }
      if (z > maxZ) {
        maxZ = z;
      }
    }
  }
  if (keys.length < count) {
    keys = new Uint32Array(Math.ceil(count * 1.25));
  }
  const cellKeys = keys;
  const half = CELLS / 2;
  const scale = reach > 0 ? (half - 0.001) / Math.sqrt(reach) : 0;
  const scaleZ = maxZ > minZ ? (Z_CELLS - 0.001) / (maxZ - minZ) : 0;
  starts.fill(0);
  for (let i = 0, at = 0; i < count; i++, at += 3) {
    const x = positions[at]!;
    const y = positions[at + 1]!;
    const z = positions[at + 2]!;
    let key = KEYS - 1;
    if (Math.abs(x) + Math.abs(y) + Math.abs(z) < Infinity) {
      const rootX = Math.sqrt(Math.abs(x)) * scale;
      const rootY = Math.sqrt(Math.abs(y)) * scale;
      const cx = (x < 0 ? half - rootX : half + rootX) | 0;
      const cy = (y < 0 ? half - rootY : half + rootY) | 0;
      key = HILBERT[cy * CELLS + cx]! * Z_CELLS + (((z - minZ) * scaleZ) | 0);
    }
    cellKeys[i] = key;
    starts[key + 1]!++;
  }
  for (let key = 1; key <= KEYS; key++) {
    starts[key]! += starts[key - 1]!;
  }
  const sorted = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    sorted[starts[cellKeys[i]!]!++] = i;
  }
  return sorted;
}

/**
 * 4 floats per tile: the sphere around its points, with a radius of -1 if none has a position.
 * `positions` are in the order that they are stored in.
 */
export function createTileSpheres(positions: Float32Array): Float32Array {
  const count = positions.length / 3;
  const spheres = new Float32Array(Math.ceil(count / TILE_POINTS) * 4);
  for (let first = 0, at = 0; first < count; first += TILE_POINTS, at += 4) {
    const end = Math.min(count, first + TILE_POINTS) * 3;
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = first * 3; i < end; i += 3) {
      const x = positions[i]!;
      const y = positions[i + 1]!;
      const z = positions[i + 2]!;
      if (Math.abs(x) + Math.abs(y) + Math.abs(z) < Infinity) {
        minX = x < minX ? x : minX;
        minY = y < minY ? y : minY;
        minZ = z < minZ ? z : minZ;
        maxX = x > maxX ? x : maxX;
        maxY = y > maxY ? y : maxY;
        maxZ = z > maxZ ? z : maxZ;
      }
    }
    if (minX > maxX) {
      spheres[at + 3] = -1;
      continue;
    }
    // Around the box, from its center as float32 has it; a little larger, because it is rounded too
    const x = Math.fround((minX + maxX) / 2);
    const y = Math.fround((minY + maxY) / 2);
    const z = Math.fround((minZ + maxZ) / 2);
    const [dx, dy, dz] = [
      Math.max(maxX - x, x - minX),
      Math.max(maxY - y, y - minY),
      Math.max(maxZ - z, z - minZ),
    ];
    spheres[at] = x;
    spheres[at + 1] = y;
    spheres[at + 2] = z;
    spheres[at + 3] = Math.hypot(dx, dy, dz) * 1.000001;
  }
  return spheres;
}

/** Copies the points in the order that they are stored in, or as they are without one */
export function copyPositions(
  positions: Float32Array,
  order: Uint32Array | undefined,
  out: Float32Array,
): void {
  if (!order) {
    out.set(positions);
    return;
  }
  for (let i = 0, at = 0; i < order.length; i++, at += 3) {
    const from = order[i]! * 3;
    out[at] = positions[from]!;
    out[at + 1] = positions[from + 1]!;
    out[at + 2] = positions[from + 2]!;
  }
}
