// SPDX-License-Identifier: MPL-2.0

import {
  Fn,
  If,
  Return,
  cameraFar,
  cameraNear,
  cameraProjectionMatrix,
  float,
  instanceIndex,
  instancedArray,
  modelViewMatrix,
  sRGBTransferEOTF,
  select,
  storage,
  uint,
  uniform,
  uvec3,
  vec3,
  varying,
  vec4,
  vertexIndex,
  viewZToLogarithmicDepth,
  viewZToOrthographicDepth,
  wgsl,
  wgslFn,
} from "three/tsl";
import * as THREE from "three/webgpu";

import { MAX_POINT_SETS, createPointLoader } from "./PointRaster";
import type { RasterPoints } from "./RasterPoints";
import { pickOutput } from "../../Picker";

/** Most grid levels; each doubles the size of the cells */
const MAX_LEVELS = 6;
/** Hash slots for cells with points at the finest level; every level above has half as many */
const POINT_SLOTS = 1 << 19;
const ALL_POINT_SLOTS = POINT_SLOTS * 2;
/** Words per slot: key, cell (2), point count, position sum (3), color sum (3), a point's id */
const POINT_WORDS = 11;
/** After those: the slots of a cell's 8 finer cells, for all levels but the finest */
const CHILDREN = ALL_POINT_SLOTS * POINT_WORDS - POINT_SLOTS * 8;
/** Hash slots for cells the mesh runs through */
const MESH_SLOTS = 1 << 20;
/** Hash slots for the coarsest cells the search starts from */
const START_SLOTS = 1 << 19;
/** Cells one refinement step can visit */
const LIST_SIZE = 1 << 21;
const MAX_QUADS = 1 << 20;
/** Cells with points but no surface, such as thin poles, drawn as small cubes */
const MAX_CUBES = 1 << 16;
const WORKGROUP = 64;
const SET_SHIFT = 26;

/** Entries of the counter buffer after one list length per level */
const CELLS = 8;
const QUADS = 9;
const OVERFLOW = 10;
const CUBES = 11;

const helpers = wgsl(/* wgsl */ `
const MESH_NONE = 0xffffffffu;

fn meshHash(c: vec3i) -> u32 {
  let p = bitcast<vec3u>(c) * vec3u(0x8da6b343u, 0xd8163841u, 0xcb1ab31fu);
  var h = p.x ^ p.y ^ p.z;
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  return h ^ (h >> 16u);
}
/** Identifies a cell in the hash tables. A clash of two cells is rare enough to ignore */
fn meshKey(c: vec3i) -> u32 {
  var h = bitcast<u32>(c.x) * 0x9e3779b1u + bitcast<u32>(c.y) * 0x85ebca77u + bitcast<u32>(c.z) * 0xc2b2ae3du;
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  return max(h ^ (h >> 13u), 1u);
}
fn meshPack(c: vec3i) -> vec2u {
  return vec2u((bitcast<u32>(c.x) & 0xffffu) | (bitcast<u32>(c.y) << 16u), bitcast<u32>(c.z));
}
fn meshUnpack(p: vec2u) -> vec3i {
  return vec3i(bitcast<i32>(p.x << 16u) >> 16u, bitcast<i32>(p.x) >> 16u, bitcast<i32>(p.y));
}
/** Slot of a cell in the hash table [base, base + size), added when missing; NONE when full */
fn meshInsert(table: ptr<storage, array<atomic<u32>>, read_write>, base: u32, size: u32, c: vec3i) -> u32 {
  let key = meshKey(c);
  var i = meshHash(c) & (size - 1u);
  for (var n = 0u; n < 64u;) {
    let r = atomicCompareExchangeWeak(&table[base + i], 0u, key);
    if (r.exchanged || r.old_value == key) { return i; }
    if (r.old_value != 0u) { i = (i + 1u) & (size - 1u); n++; }
  }
  return MESH_NONE;
}
fn meshFind(table: ptr<storage, array<atomic<u32>>, read_write>, base: u32, size: u32, c: vec3i) -> u32 {
  let key = meshKey(c);
  var i = meshHash(c) & (size - 1u);
  for (var n = 0u; n < 64u; n++) {
    let k = atomicLoad(&table[base + i]);
    if (k == key) { return i; }
    if (k == 0u) { break; }
    i = (i + 1u) & (size - 1u);
  }
  return MESH_NONE;
}
fn meshLevelBase(l: u32) -> u32 { return ${ALL_POINT_SLOTS}u - (${ALL_POINT_SLOTS}u >> l); }
fn meshLevelSize(l: u32) -> u32 { return ${POINT_SLOTS}u >> l; }

/** Adds a point (in cells of level l) to its cell's sums */
fn meshAddPoint(
  table: ptr<storage, array<atomic<u32>>, read_write>, l: u32, p: vec3f, color: vec3u, id: u32, child: u32,
) -> bool {
  let c = vec3i(floor(p));
  let size = meshLevelSize(l);
  let found = meshInsert(table, meshLevelBase(l), size, c);
  if (found == MESH_NONE) { return false; }
  let s = meshLevelBase(l) + found;
  let cell = meshPack(c);
  let q = vec3u(clamp((p - vec3f(c)) * 1023.0, vec3f(0.0), vec3f(1023.0)));
  let stride = ${ALL_POINT_SLOTS}u;
  atomicStore(&table[s + stride], cell.x);
  atomicStore(&table[s + 2u * stride], cell.y);
  atomicAdd(&table[s + 3u * stride], 1u);
  atomicAdd(&table[s + 4u * stride], q.x);
  atomicAdd(&table[s + 5u * stride], q.y);
  atomicAdd(&table[s + 6u * stride], q.z);
  atomicAdd(&table[s + 7u * stride], color.x);
  atomicAdd(&table[s + 8u * stride], color.y);
  atomicAdd(&table[s + 9u * stride], color.z);
  atomicMax(&table[s + 10u * stride], id);
  if (l > 0u) {
    atomicStore(&table[${CHILDREN}u + s * 8u + (child >> 29u)], (child & 0x1fffffffu) + 1u);
  }
  return true;
}

struct MeshFit { ok: bool, rough: f32, normal: vec3f, offset: f32, color: vec3f, id: u32 };
/** The plane through the cells of level l around x (in cells of that level), if they surround it */
fn meshFit(
  table: ptr<storage, array<atomic<u32>>, read_write>,
  means: ptr<storage, array<vec4<f32>>, read_write>, x: vec3f, l: u32,
) -> MeshFit {
  var fit: MeshFit;
  fit.ok = false;
  let base = meshLevelBase(l + 1u);
  let size = meshLevelSize(l + 1u);
  let center = vec3i(floor(x));
  let corner = (center - 1) >> vec3u(1u);
  var n = 0;
  var k = 0.0;
  var m = vec3f(0.0);
  var a = vec3f(0.0);
  var b = vec3f(0.0);
  var color = vec3f(0.0);
  var colorK = 0.0;
  var nearest = 0.0;
  // The cells around lie in 8 larger ones, which know their parts
  var parents: array<u32, 8>;
  for (var j = 0; j < 8; j++) {
    parents[j] = meshFind(table, base, size, corner + vec3i(j & 1, (j >> 1u) & 1, j >> 2u));
  }
  let odd = vec3u((center - 1) & vec3i(1));
  for (var j = 0u; j < 27u; j++) {
    let at = odd + vec3u(j % 3u, (j / 3u) % 3u, j / 9u);
    let up = parents[(at.x >> 1u) | (at.y & 2u) | ((at.z & 2u) << 1u)];
    if (up == MESH_NONE) { continue; }
    let part = (at.x & 1u) | ((at.y & 1u) << 1u) | ((at.z & 1u) << 2u);
    let s = atomicLoad(&table[${CHILDREN}u + (base + up) * 8u + part]);
    if (s == 0u) { continue; }
    let mean = means[s - 1u];
    let d = mean.xyz - x;
    let r = dot(d, d) / 2.56;
    if (r >= 1.0) { continue; }
    let w = (1.0 - r) * (1.0 - r);
    n++;
    k += w;
    m += w * d;
    a += w * d * d;
    b += w * d.xxy * d.yzz;
    // Sharper weights keep color edges crisp
    let wc = w * w * w;
    color += wc * unpack4x8unorm(bitcast<u32>(mean.w)).xyz;
    colorK += wc;
    if (w > nearest) {
      nearest = w;
      fit.id = atomicLoad(&table[s - 1u + 10u * ${ALL_POINT_SLOTS}u]);
    }
  }
  if (n < 4) { return fit; }
  m /= k;
  a = a / k - m * m;
  b = b / k - m.xxy * m.yzz;
  // Eigenvalues of the covariance, closed form
  let q = (a.x + a.y + a.z) / 3.0;
  let e = a - q;
  let p = sqrt((dot(e, e) + 2.0 * dot(b, b)) / 6.0);
  if (p < 1e-6) { return fit; }
  let det = e.x * (e.y * e.z - b.z * b.z) - b.x * (b.x * e.z - b.z * b.y) + b.y * (b.x * b.z - e.y * b.y);
  let phi = acos(clamp(det / (2.0 * p * p * p), -1.0, 1.0)) / 3.0;
  let high = q + 2.0 * p * cos(phi);
  let low = q + 2.0 * p * cos(phi + 2.0943951);
  let middle = 3.0 * q - high - low;
  // A line or a single spot has no surface
  if (middle < 0.04 || middle < 0.12 * high) { return fit; }
  let r0 = vec3f(a.x - low, b.x, b.y);
  let r1 = vec3f(b.x, a.y - low, b.z);
  let r2 = vec3f(b.y, b.z, a.z - low);
  let c0 = cross(r0, r1);
  let c1 = cross(r0, r2);
  let c2 = cross(r1, r2);
  let d0 = dot(c0, c0);
  let d1 = dot(c1, c1);
  let d2 = dot(c2, c2);
  var normal = c0;
  if (d1 > d0 && d1 >= d2) { normal = c1; } else if (d2 > d0) { normal = c2; }
  normal = normalize(normal);
  let offset = dot(normal, m);
  let side = m - offset * normal;
  if (dot(side, side) > 0.25) { return fit; }
  fit.ok = true;
  fit.rough = low;
  fit.normal = normal;
  fit.offset = offset;
  fit.color = color / colorK;
  return fit;
}

fn meshOctEncode(n: vec3f) -> u32 {
  var p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
  if (n.z < 0.0) { p = (1.0 - abs(p.yx)) * select(vec2f(-1.0), vec2f(1.0), p >= vec2f(0.0)); }
  return pack2x16snorm(p);
}
fn meshOctDecode(bits: u32) -> vec3f {
  let p = unpack2x16snorm(bits);
  let z = 1.0 - abs(p.x) - abs(p.y);
  let t = max(-z, 0.0);
  return normalize(vec3f(p + select(vec2f(t), vec2f(-t), p >= vec2f(0.0)), z));
}
`);

const clear = wgslFn(/* wgsl */ `
fn meshClear(
  id: u32, table: ptr<storage, array<atomic<u32>>, read_write>,
  cells: ptr<storage, array<atomic<u32>>, read_write>,
  counters: ptr<storage, array<atomic<u32>>, read_write>
) -> void {
  let stride = ${ALL_POINT_SLOTS}u;
  if (atomicLoad(&table[id]) != 0u) {
    for (var w = 0u; w < ${POINT_WORDS}u; w++) { atomicStore(&table[id + w * stride], 0u); }
    if (id >= ${POINT_SLOTS}u) {
      for (var j = 0u; j < 8u; j++) { atomicStore(&table[${CHILDREN}u + id * 8u + j], 0u); }
    }
  }
  if (id < ${MESH_SLOTS}u) { atomicStore(&cells[id], 0u); }
  if (id < ${START_SLOTS}u) { atomicStore(&cells[id + ${3 * MESH_SLOTS}u], 0u); }
  if (id < 16u) { atomicStore(&counters[id], 0u); }
}`);

const addPoint = wgslFn(
  /* wgsl */ `
fn meshAdd(
  position: vec4<f32>, color: u32, isSrgb: u32, id: u32,
  table: ptr<storage, array<atomic<u32>>, read_write>,
  counters: ptr<storage, array<atomic<u32>>, read_write>
) -> u32 {
  if (any(abs(position.xyz) >= vec3f(32000.0))) { return 0u; }
  var c = unpack4x8unorm(color).xyz;
  if (isSrgb == 0u) {
    c = select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, 12.92 * c, c <= vec3f(0.0031308));
  }
  if (!meshAddPoint(table, 0u, position.xyz, vec3u(c * 255.0 + 0.5), id, 0u)) {
    atomicAdd(&counters[${OVERFLOW}], 1u);
  }
  return 0u;
}`,
  [helpers],
);

/** Averages each cell, and adds the average to the level above, so dense places don't outweigh others */
const average = wgslFn(
  /* wgsl */ `
fn meshAverage(
  id: u32, l: u32, levels: u32,
  table: ptr<storage, array<atomic<u32>>, read_write>,
  means: ptr<storage, array<vec4<f32>>, read_write>,
  counters: ptr<storage, array<atomic<u32>>, read_write>
) -> void {
  let s = meshLevelBase(l) + id;
  if (atomicLoad(&table[s]) == 0u) { return; }
  let stride = ${ALL_POINT_SLOTS}u;
  let c = meshUnpack(vec2u(atomicLoad(&table[s + stride]), atomicLoad(&table[s + 2u * stride])));
  let n = f32(atomicLoad(&table[s + 3u * stride]));
  let p = vec3f(vec3u(
    atomicLoad(&table[s + 4u * stride]),
    atomicLoad(&table[s + 5u * stride]),
    atomicLoad(&table[s + 6u * stride]))) / (n * 1023.0);
  let color = vec3f(vec3u(
    atomicLoad(&table[s + 7u * stride]),
    atomicLoad(&table[s + 8u * stride]),
    atomicLoad(&table[s + 9u * stride]))) / n;
  let mean = vec3f(c) + p;
  means[s] = vec4f(mean, bitcast<f32>(pack4x8unorm(vec4f(color / 255.0, 0.0))));
  if (l < levels) {
    let odd = vec3u(c & vec3i(1));
    let part = odd.x | (odd.y << 1u) | (odd.z << 2u);
    let point = atomicLoad(&table[s + 10u * stride]);
    // Rounding must not move it out of the cell above this one
    let up = clamp(mean * 0.5, vec3f(c >> vec3u(1u)), vec3f(c >> vec3u(1u)) + 0.999);
    if (!meshAddPoint(table, l + 1u, up, vec3u(color + 0.5), point, (part << 29u) | s)) {
      atomicAdd(&counters[${OVERFLOW}], 1u);
    }
  }
}`,
  [helpers],
);

/** Lists the coarsest cells with points and all cells around them */
const start = wgslFn(
  /* wgsl */ `
fn meshStart(
  id: u32, l: u32,
  table: ptr<storage, array<atomic<u32>>, read_write>,
  cells: ptr<storage, array<atomic<u32>>, read_write>,
  list: ptr<storage, array<vec2<u32>>, read_write>,
  counters: ptr<storage, array<atomic<u32>>, read_write>
) -> void {
  let s = meshLevelBase(l) + id;
  if (atomicLoad(&table[s]) == 0u) { return; }
  let stride = ${ALL_POINT_SLOTS}u;
  let center = meshUnpack(vec2u(atomicLoad(&table[s + stride]), atomicLoad(&table[s + 2u * stride])));
  let base = ${3 * MESH_SLOTS}u;
  for (var j = 0; j < 27; j++) {
    let c = center + vec3i(j % 3, (j / 3) % 3, j / 9) - 1;
    let key = meshKey(c);
    var i = meshHash(c) & ${START_SLOTS - 1}u;
    for (var n = 0u; n < 64u;) {
      let r = atomicCompareExchangeWeak(&cells[base + i], 0u, key);
      if (r.exchanged) {
        let at = atomicAdd(&counters[l], 1u);
        if (at < ${LIST_SIZE}u) { let cell = meshPack(c); list[(l & 1u) * ${LIST_SIZE}u + at] = vec2u(cell.x, cell.y & 0xffffu); }
        break;
      }
      if (r.old_value == key) { break; }
      if (r.old_value != 0u) { i = (i + 1u) & ${START_SLOTS - 1}u; n++; }
    }
  }
}`,
  [helpers],
);

/** Dispatch size for the cells listed at a level, or for the mesh's cells */
const dispatch = wgslFn(/* wgsl */ `
fn meshDispatch(
  id: u32, counter: u32, limit: u32,
  counters: ptr<storage, array<atomic<u32>>, read_write>,
  args: ptr<storage, array<u32>, read_write>
) -> void {
  if (id != 0u) { return; }
  let count = atomicLoad(&counters[counter]);
  if (count > limit) { atomicAdd(&counters[${OVERFLOW}], 1u); }
  args[0] = (min(count, limit) + ${WORKGROUP - 1}u) / ${WORKGROUP}u;
  args[1] = 1u;
  args[2] = 1u;
}`);

/**
 * Fits a plane at every listed cell, from the finest level whose points surround it, and splits the
 * cells it runs through. At the finest level these are the mesh's cells.
 */
const refine = wgslFn(
  /* wgsl */ `
fn meshRefine(
  id: u32, l: u32, levels: u32,
  table: ptr<storage, array<atomic<u32>>, read_write>,
  means: ptr<storage, array<vec4<f32>>, read_write>,
  cells: ptr<storage, array<atomic<u32>>, read_write>,
  planes: ptr<storage, array<vec4<f32>>, read_write>,
  list: ptr<storage, array<vec2<u32>>, read_write>,
  counters: ptr<storage, array<atomic<u32>>, read_write>
) -> void {
  if (id >= min(atomicLoad(&counters[l]), ${LIST_SIZE}u)) { return; }
  let item = list[(l & 1u) * ${LIST_SIZE}u + id];
  let c = meshUnpack(vec2u(item.x, bitcast<u32>(bitcast<i32>(item.y << 16u) >> 16u)));
  let x = vec3f(c) + 0.5;
  // Where the cell above needed a much coarser level, finer ones are too sparse here as well
  var u = max(l, item.y >> 16u);
  var scale = f32(1u << (u - l));
  var fit = meshFit(table, means, x / scale, u);
  while (!fit.ok && u + 1u < levels) {
    u++;
    scale *= 2.0;
    fit = meshFit(table, means, x / scale, u);
  }
  // Points scatter as widely as this level's cells: average over larger ones
  if (fit.ok && fit.rough > 0.03 && u + 1u < levels && l < 2u) {
    let wider = meshFit(table, means, 0.5 * x / scale, u + 1u);
    if (wider.ok && 2.0 * wider.rough < fit.rough) { fit = wider; scale *= 2.0; u++; }
  }
  let offset = fit.offset * scale;
  if (l > 0u) {
    let isInside = fit.ok && abs(offset) <= 1.3;
    let hasPoints = meshFind(table, meshLevelBase(l), meshLevelSize(l), c) != MESH_NONE;
    if (!isInside && !hasPoints) { return; }
    let to = l - 1u;
    for (var j = 0; j < 8; j++) {
      let child = 2 * c + vec3i(j & 1, (j >> 1) & 1, j >> 2);
      // A finer fit may differ a little from this one, and more where the child has points
      let far = !isInside || abs(dot(fit.normal, 0.5 * (vec3f(child) + 0.5) - x) - offset) > 0.8;
      if (far && (!hasPoints || meshFind(table, meshLevelBase(to), meshLevelSize(to), child) == MESH_NONE)) {
        continue;
      }
      let at = atomicAdd(&counters[to], 1u);
      if (at < ${LIST_SIZE}u) {
        let cell = meshPack(child);
        let hint = select(u - 1u, 0u, u == 0u || !fit.ok);
        list[(to & 1u) * ${LIST_SIZE}u + at] = vec2u(cell.x, (cell.y & 0xffffu) | (hint << 16u));
      }
    }
    return;
  }
  if (!fit.ok || abs(offset) > 1.0) {
    let own = meshFind(table, 0u, ${POINT_SLOTS}u, c);
    if (own == MESH_NONE) { return; }
    let cube = atomicAdd(&counters[${CUBES}], 1u);
    if (cube >= ${MAX_CUBES}u) { return; }
    let at = ${MESH_SLOTS}u + cube;
    planes[2u * at] = means[own];
    planes[2u * at + 1u] = vec4f(
      0.0, 0.0, bitcast<f32>(atomicLoad(&table[own + 10u * ${ALL_POINT_SLOTS}u])), 0.0);
    return;
  }
  let s = meshInsert(cells, 0u, ${MESH_SLOTS}u, c);
  if (s == MESH_NONE) { atomicAdd(&counters[${OVERFLOW}], 1u); return; }
  let cell = meshPack(c);
  atomicStore(&cells[s + ${MESH_SLOTS}u], cell.x);
  atomicStore(&cells[s + ${2 * MESH_SLOTS}u], cell.y);
  let vertex = x + clamp(offset * fit.normal, vec3f(-0.6), vec3f(0.6));
  planes[2u * s] = vec4f(vertex, bitcast<f32>(pack4x8unorm(vec4f(fit.color, 1.0))));
  planes[2u * s + 1u] = vec4f(
    bitcast<f32>(meshOctEncode(fit.normal)), dot(fit.normal, x) + offset, bitcast<f32>(fit.id), 0.0);
  let at = atomicAdd(&counters[${CELLS}], 1u);
  if (at < ${LIST_SIZE}u) { list[${LIST_SIZE}u + at] = vec2u(s, 0u); }
}`,
  [helpers],
);

/**
 * Joins the cells around each grid edge the surface crosses with a quad (dual contouring). Planes
 * have no inside, so an edge crosses the surface when its ends lie on different sides of the planes
 * around them; all edges at a grid corner share its distance, which leaves no holes between them.
 */
const contour = wgslFn(
  /* wgsl */ `
fn meshContour(
  id: u32,
  cells: ptr<storage, array<atomic<u32>>, read_write>,
  planes: ptr<storage, array<vec4<f32>>, read_write>,
  list: ptr<storage, array<vec2<u32>>, read_write>,
  quads: ptr<storage, array<vec4<u32>>, read_write>,
  counters: ptr<storage, array<atomic<u32>>, read_write>
) -> void {
  if (id >= min(atomicLoad(&counters[${CELLS}]), ${LIST_SIZE}u)) { return; }
  let s = list[${LIST_SIZE}u + id].x;
  let c = meshUnpack(vec2u(
    atomicLoad(&cells[s + ${MESH_SLOTS}u]), atomicLoad(&cells[s + ${2 * MESH_SLOTS}u])));
  // Cells sharing this cell's lowest corner: bit a steps back along axis a
  var near: array<u32, 8>;
  near[0] = s;
  for (var j = 1; j < 8; j++) {
    near[j] = meshFind(cells, 0u, ${MESH_SLOTS}u, c - vec3i(j & 1, (j >> 1) & 1, j >> 2));
  }
  let here = meshCorner(planes, near, vec3f(c));
  for (var a = 0u; a < 3u; a++) {
    let u = 1u << ((a + 1u) % 3u);
    let w = 1u << ((a + 2u) % 3u);
    if (near[u] == MESH_NONE || near[w] == MESH_NONE || near[u | w] == MESH_NONE) { continue; }
    var next = c;
    next[a] += 1;
    var beyond: array<u32, 8>;
    for (var j = 0u; j < 8u; j++) {
      // Stepping back along the edge leads to cells already found
      if ((j & (1u << a)) != 0u) { beyond[j] = near[j & ~(1u << a)]; continue; }
      let step = vec3i(i32(j & 1u), i32((j >> 1u) & 1u), i32(j >> 2u));
      beyond[j] = meshFind(cells, 0u, ${MESH_SLOTS}u, next - step);
    }
    let there = meshCorner(planes, beyond, vec3f(next));
    let end = select(there.w, -there.w, dot(here.xyz, there.xyz) < 0.0);
    if ((here.w < 0.0) == (end < 0.0)) { continue; }
    let at = atomicAdd(&counters[${QUADS}], 1u);
    if (at < ${MAX_QUADS}u) { quads[at] = vec4u(s, near[u], near[u | w], near[w]); }
  }
}
/** Mean normal and distance of a grid corner from the planes of the cells around it */
fn meshCorner(
  planes: ptr<storage, array<vec4<f32>>, read_write>, around: array<u32, 8>, x: vec3f,
) -> vec4f {
  var sum = vec4f(0.0);
  var n = 0.0;
  for (var j = 0; j < 8; j++) {
    if (around[j] == MESH_NONE) { continue; }
    let plane = planes[2u * around[j] + 1u];
    let normal = meshOctDecode(bitcast<u32>(plane.x));
    let side = select(1.0, -1.0, dot(normal, sum.xyz) < 0.0);
    sum += side * vec4f(normal, dot(normal, x) - plane.y);
    n += 1.0;
  }
  return sum / n;
}`,
  [helpers],
);

const drawSize = wgslFn(/* wgsl */ `
fn meshDrawSize(
  id: u32, counters: ptr<storage, array<atomic<u32>>, read_write>,
  first: ptr<storage, array<u32>, read_write>,
  args: ptr<storage, array<u32>, read_write>
) -> void {
  if (id != 0u) { return; }
  let count = min(atomicLoad(&counters[${QUADS}]), ${MAX_QUADS}u);
  if (count == ${MAX_QUADS}u) { atomicAdd(&counters[${OVERFLOW}], 1u); }
  // The cubes' vertices follow those of the last quad
  atomicStore(&counters[${QUADS}], count);
  first[0] = 6u * count;
  args[0] = 6u * count + 36u * min(atomicLoad(&counters[${CUBES}]), ${MAX_CUBES}u);
  args[1] = 1u;
  args[2] = 0u;
  args[3] = 0u;
}`);

/** A vertex's slot in the planes, the slot of its quad's first vertex, and its cube corner */
const vertexSlot = wgslFn(/* wgsl */ `
fn meshVertexSlot(
  id: u32, quads: ptr<storage, array<vec4<u32>>, read>, firstCube: ptr<storage, array<u32>, read>
) -> vec3<u32> {
  let corners = array<u32, 6>(0u, 1u, 2u, 0u, 2u, 3u);
  if (id >= firstCube[0]) {
    let i = id - firstCube[0];
    let slot = ${MESH_SLOTS}u + i / 36u;
    return vec3u(slot, slot, ((i / 6u) % 6u) * 4u + corners[i % 6u]);
  }
  let quad = quads[id / 6u];
  return vec3u(quad[corners[id % 6u]], quad.x, 0u);
}`);

const vertexPosition = wgslFn(/* wgsl */ `
fn meshVertexPosition(slot: vec3<u32>, planes: ptr<storage, array<vec4<f32>>, read>) -> vec3<f32> {
  let p = planes[2u * slot.x].xyz;
  if (slot.x < ${MESH_SLOTS}u) { return p; }
  let face = slot.z / 4u;
  let corner = slot.z % 4u;
  let axis = face % 3u;
  var d = vec3f(select(-0.35, 0.35, face >= 3u));
  d[(axis + 1u) % 3u] = select(-0.35, 0.35, corner == 1u || corner == 2u);
  d[(axis + 2u) % 3u] = select(-0.35, 0.35, corner >= 2u);
  return p + d;
}`);

/** A vertex's normal, on the same side for the whole quad: planes don't know theirs */
const vertexNormal = wgslFn(
  /* wgsl */ `
fn meshVertexNormal(slot: vec3<u32>, planes: ptr<storage, array<vec4<f32>>, read>) -> vec3<f32> {
  if (slot.x >= ${MESH_SLOTS}u) {
    var axis = vec3f(0.0);
    axis[(slot.z / 4u) % 3u] = 1.0;
    return axis;
  }
  let normal = meshOctDecode(bitcast<u32>(planes[2u * slot.x + 1u].x));
  let first = meshOctDecode(bitcast<u32>(planes[2u * slot.y + 1u].x));
  return select(normal, -normal, dot(normal, first) < 0.0);
}`,
  [helpers],
);

/** Lights a surface from over the viewer's shoulder, whichever side it shows */
const light = wgslFn(/* wgsl */ `
fn meshLight(color: vec3<f32>, normal: vec3<f32>, view: vec3<f32>) -> vec3<f32> {
  var n = normalize(normal);
  if (dot(n, view) > 0.0) { n = -n; }
  return min(color * (0.42 + 0.7 * max(dot(n, vec3f(0.252, 0.453, 0.855)), 0.0)), vec3f(1.0));
}`);

type GpuBuffer = THREE.StorageBufferAttribute | THREE.StorageInstancedBufferAttribute;

type GpuMesh = {
  /** Clears, then averages and refines each level; `levels` picks the passes that run */
  passes: (levels: number) => { before: THREE.ComputeNode[]; after: THREE.ComputeNode[] };
  accumulate: (points: RasterPoints) => AddPass;
  counters: GpuBuffer;
  dispose: () => void;
};

type AddPass = {
  version: number;
  node: THREE.ComputeNode;
  toGrid: THREE.UniformNode<"mat4", THREE.Matrix4>;
  count: THREE.UniformNode<"uint", number>;
  setBits: THREE.UniformNode<"uint", number>;
  isSrgb: THREE.UniformNode<"uint", number>;
};

/** What a set looked like when the mesh was built from it */
type BuiltSet = {
  points: RasterPoints;
  version: number;
  positions: number;
  colors: number;
  slots: number;
  drawCount: number;
  toFixed: THREE.Matrix4;
  poses: Float32Array | undefined;
};

/** Pose changes below these (rotation entries, meters) don't rebuild the mesh */
const SAME_ROTATION = 1e-4;
const SAME_POSITION = 1e-3;

/**
 * Draws every {@link RasterPoints} of the "surface" shape in a scene as one triangle mesh, built in
 * compute shaders from unordered points.
 *
 * The points are averaged in a sparse grid (a hash table of cells) fixed to the world, and in
 * coarser grids above it. From coarse to fine, each cell near points gets a plane fitted to the
 * averages around it, at the finest level that has enough of them: that denoises dense places and
 * closes the gaps of sparse ones. Dual contouring joins the planes into a mesh.
 *
 * It is built only when the points change: moving the camera just draws the mesh, and it can't look
 * different from another view.
 */
export class PointMesh {
  readonly #renderer: THREE.WebGPURenderer;
  readonly #scene: THREE.Scene;
  readonly #logDepth: boolean;
  readonly #onRebuildNeeded: () => void;
  #gpu: GpuMesh | undefined;
  #mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicNodeMaterial> | undefined;
  /** Sets drawn in this pass, one bit each */
  readonly #shown = uniform(new THREE.Vector2(), "uvec2");
  readonly #setInfo = new THREE.StorageBufferAttribute(new Uint32Array(MAX_POINT_SETS), 1);
  readonly #isOrthographic = uniform(0, "uint");
  #built: BuiltSet[] = [];
  #builtWith = "";
  /** Doublings of the cell size that made the last mesh fit the buffers */
  #coarser = 0;
  #isChecking = false;
  readonly #gridToFixed = new THREE.Matrix4();
  readonly #fixedToScene = new THREE.Matrix4();
  /** Builds so far, for tests and stats */
  #builds = 0;
  /** Like PointRaster.skipped */
  public readonly skipped = new Map<RasterPoints, "tooManySets" | "tooLarge">();

  public constructor(
    renderer: THREE.WebGPURenderer,
    scene: THREE.Scene,
    { logDepth, onRebuildNeeded }: { logDepth: boolean; onRebuildNeeded: () => void },
  ) {
    this.#renderer = renderer;
    this.#scene = scene;
    this.#logDepth = logDepth;
    this.#onRebuildNeeded = onRebuildNeeded;
  }

  public builds(): number {
    return this.#builds;
  }

  public dispose(): void {
    for (const { points } of this.#built) {
      releaseMeshData(points);
    }
    this.#built = [];
    this.#builtWith = "";
    this.#gpu?.dispose();
    this.#gpu = undefined;
    if (this.#mesh) {
      this.#mesh.removeFromParent();
      this.#mesh.geometry.dispose();
      this.#mesh.material.dispose();
      (this.#mesh.userData.pickingMaterial as THREE.Material).dispose();
      this.#mesh = undefined;
    }
  }

  /**
   * Brings the mesh up to date and shows the parts `camera` sees (by layers). `fixedToScene` places
   * the static world in the scene. Call right before drawing the scene.
   */
  public prepare(camera: THREE.Camera, fixedToScene?: THREE.Matrix4): void {
    if (fixedToScene) {
      this.#fixedToScene.copy(fixedToScene);
    }
    const sets = this.#collect();
    if (sets.length === 0) {
      if (this.#gpu) {
        this.dispose();
      }
      return;
    }
    this.#update(sets);
    // A topic's latest message and its history are separate sets of one surface: selecting either
    // moves the whole topic to the layer of selected objects
    const topicLayers = new Map<unknown, THREE.Layers>();
    for (const points of sets) {
      if (!points.layers.isEnabled(0)) {
        topicLayers.set(topicOf(points), points.layers);
      }
    }
    this.#show(camera, sets, (points) =>
      (topicLayers.get(topicOf(points)) ?? points.layers).test(camera.layers),
    );
  }

  /** Shows only the sets a pick can hit; the next prepare() shows all again */
  public preparePick(camera: THREE.Camera, hidden: ReadonlySet<THREE.Object3D>): void {
    this.#show(
      camera,
      this.#built.map(({ points }) => points),
      (points) => {
        for (let o: THREE.Object3D | null = points; o; o = o.parent) {
          if (hidden.has(o)) {
            return false;
          }
        }
        return points.userData.picking !== false;
      },
    );
  }

  #show(
    camera: THREE.Camera,
    sets: readonly RasterPoints[],
    isShown: (points: RasterPoints) => boolean,
  ): void {
    if (!this.#mesh) {
      return;
    }
    const bits = [0, 0];
    for (const [index, points] of sets.entries()) {
      if (isShown(points)) {
        bits[index >> 5]! |= 1 << (index & 31);
      }
    }
    this.#shown.value.set(bits[0]! >>> 0, bits[1]! >>> 0);
    this.#isOrthographic.value =
      (camera as Partial<THREE.OrthographicCamera>).isOrthographicCamera === true ? 1 : 0;
    this.#mesh.visible = bits[0] !== 0 || bits[1] !== 0;
    this.#mesh.matrix.multiplyMatrices(this.#fixedToScene, this.#gridToFixed);
    this.#mesh.updateMatrixWorld(true);
  }

  #collect(): RasterPoints[] {
    const sets: RasterPoints[] = [];
    const maxBinding =
      (this.#renderer.backend as { device?: GPUDevice | null }).device?.limits
        .maxStorageBufferBindingSize ?? Infinity;
    this.#scene.traverseVisible((object) => {
      const points = object as RasterPoints;
      if (
        (object as Partial<RasterPoints>).isRasterPoints !== true ||
        points.shape() !== "surface" ||
        points.drawCount === 0 ||
        points.capacity() === 0
      ) {
        return;
      }
      if (points.positionAttribute().array.byteLength > maxBinding) {
        this.skipped.set(points, "tooLarge");
      } else if (sets.length >= MAX_POINT_SETS) {
        this.skipped.set(points, "tooManySets");
      } else {
        sets.push(points);
      }
    });
    return sets;
  }

  /** Rebuilds the mesh if any point, pose or setting it was built from changed */
  #update(sets: RasterPoints[]): void {
    const cell = Math.max(0.01, Math.min(...sets.map((points) => points.surfaceCell)));
    const gap = Math.max(...sets.map((points) => points.surfaceGap));
    const settings = `${cell}:${gap}:${sets.map(({ id, encoding }) => `${id}${encoding}`).join()}`;
    if (settings !== this.#builtWith) {
      this.#coarser = 0;
    }
    const size = cell * 2 ** this.#coarser;
    const key = `${settings}:${size}`;
    const sceneToFixed = this.#fixedToScene.clone().invert();
    const next = sets.map((points): BuiltSet => {
      return {
        points,
        version: points.version(),
        positions: points.positionAttribute().version,
        colors: points.colorAttribute().version,
        slots: points.slotAttribute()?.version ?? 0,
        drawCount: points.drawCount,
        toFixed: sceneToFixed.clone().multiply(points.matrixWorld),
        poses: points.poses(),
      };
    });
    if (
      this.#mesh &&
      settings === this.#builtWith &&
      this.#mesh.userData.key === key &&
      next.every((set, i) => isSameSet(set, this.#built[i]!))
    ) {
      return;
    }
    for (const { points } of this.#built) {
      if (!sets.includes(points)) {
        releaseMeshData(points);
      }
    }
    this.#built = next.map((set) => ({ ...set, poses: set.poses?.slice() }));
    this.#builtWith = settings;
    this.#build(next, size, gap);
    this.#mesh!.userData.key = key;
  }

  #build(sets: readonly BuiltSet[], cell: number, gap: number): void {
    this.#gpu ??= this.#allocate();
    this.#builds++;
    const renderer = this.#renderer;
    const levels = Math.min(MAX_LEVELS, 1 + Math.max(0, Math.round(Math.log2(gap / cell))));
    // Cells are counted from near the first set, in whole coarse cells so the grid never shifts
    const coarse = cell * 2 ** (MAX_LEVELS + 4);
    const first = sets[0]!.toFixed.elements;
    const origin = [first[12], first[13], first[14]].map((v) => Math.round(v / coarse) * coarse);
    const [x, y, z] = origin as [number, number, number];
    this.#gridToFixed.makeScale(cell, cell, cell).setPosition(x, y, z);
    const fixedToGrid = this.#gridToFixed.clone().invert();
    const info = this.#setInfo.array as Uint32Array;
    const { before, after } = this.#gpu.passes(levels);
    void renderer.compute(before);
    for (const [index, { points, toFixed }] of sets.entries()) {
      info[index] = points.id;
      const pass = this.#gpu.accumulate(points);
      pass.toGrid.value.multiplyMatrices(fixedToGrid, toFixed);
      pass.count.value = points.drawCount;
      pass.setBits.value = index << SET_SHIFT;
      pass.isSrgb.value = points.encoding === "srgb" ? 1 : 0;
      void renderer.compute(pass.node, points.drawCount);
    }
    this.#setInfo.needsUpdate = true;
    void renderer.compute(after);
    void this.#checkFit();
  }

  /** Doubles the cell size when the mesh didn't fit the buffers */
  async #checkFit(): Promise<void> {
    if (this.#isChecking || !this.#gpu) {
      return;
    }
    this.#isChecking = true;
    const settings = this.#builtWith;
    try {
      const gpu = this.#gpu;
      const counters = new Uint32Array(await this.#renderer.getArrayBufferAsync(gpu.counters));
      if (this.#gpu === gpu && settings === this.#builtWith && counters[OVERFLOW]! > 0) {
        this.#coarser++;
        this.#onRebuildNeeded();
      }
    } finally {
      this.#isChecking = false;
    }
  }

  #allocate(): GpuMesh {
    const table = instancedArray(
      ALL_POINT_SLOTS * POINT_WORDS + POINT_SLOTS * 8,
      "uint",
    ).toAtomic();
    const means = instancedArray(ALL_POINT_SLOTS, "vec4");
    // Keys and two words of position per mesh cell, then the start cells' keys
    const cells = instancedArray(MESH_SLOTS * 3 + START_SLOTS, "uint").toAtomic();
    const planes = instancedArray((MESH_SLOTS + MAX_CUBES) * 2, "vec4");
    const list = instancedArray(LIST_SIZE * 2, "uvec2");
    const quads = instancedArray(MAX_QUADS, "uvec4");
    const firstCube = instancedArray(1, "uint");
    const counters = instancedArray(16, "uint").toAtomic();
    const id = instanceIndex;
    const nodes: THREE.ComputeNode[] = [];
    const kernel = (node: THREE.Node, size?: number | THREE.IndirectStorageBufferAttribute) => {
      const compute = node.computeKernel([WORKGROUP]);
      if (size != undefined) {
        // three's types leave out indirect sizes here
        compute.dispatchSize = (
          typeof size === "number" ? [Math.ceil(size / WORKGROUP), 1, 1] : size
        ) as number[];
      }
      nodes.push(compute);
      return compute;
    };
    const levelCount = uniform(1, "uint");
    const indirect: THREE.IndirectStorageBufferAttribute[] = [];
    /** A pass over as many items as `counter` says, after one that writes its dispatch size */
    const counted = (counter: number, node: THREE.Node) => {
      const args = new THREE.IndirectStorageBufferAttribute(new Uint32Array(3), 1);
      indirect.push(args);
      const limit = uint(LIST_SIZE);
      const size = dispatch({
        id,
        counter: uniform(counter, "uint"),
        limit,
        counters,
        args: storage(args, "uint", 3),
      });
      return [kernel(size, 1), kernel(node, args)];
    };
    const byLevel = Array.from({ length: MAX_LEVELS }, (_, l) => {
      const level = uniform(l, "uint");
      const slots = POINT_SLOTS >> l;
      const shared = { id, l: level, table };
      return {
        average: kernel(average({ ...shared, levels: levelCount, means, counters }), slots),
        start: kernel(start({ ...shared, cells, list, counters }), slots),
        refine: counted(
          l,
          refine({ ...shared, levels: levelCount, means, cells, planes, list, counters }),
        ),
      };
    });
    const clearPass = kernel(clear({ id, table, cells, counters }), ALL_POINT_SLOTS);
    const contourPasses = counted(CELLS, contour({ id, cells, planes, list, quads, counters }));
    const drawArgs = new THREE.IndirectStorageBufferAttribute(new Uint32Array(4), 1);
    indirect.push(drawArgs);
    const drawPass = kernel(
      drawSize({ id, counters, first: firstCube, args: storage(drawArgs, "uint", 4) }),
      1,
    );

    this.#createMesh(planes.value, quads.value, firstCube.value, drawArgs);

    const accumulate = (points: RasterPoints): AddPass => {
      const old = points.meshData as AddPass | undefined;
      if (old?.version === points.version()) {
        return old;
      }
      releaseMeshData(points);
      const toGrid = uniform(new THREE.Matrix4());
      const count = uniform(0, "uint");
      const setBits = uniform(0, "uint");
      const isSrgb = uniform(0, "uint");
      const load = createPointLoader(points);
      const node = Fn(() => {
        If(id.greaterThanEqual(count), () => {
          Return();
        });
        const { position, color } = load(id);
        uint(
          addPoint({
            position: toGrid.mul(position),
            color,
            isSrgb,
            id: setBits.bitOr(id),
            table,
            counters,
          }) as THREE.Node<"uint">,
        ).toVar();
      })().computeKernel([WORKGROUP]);
      const pass = { version: points.version(), node, toGrid, count, setBits, isSrgb };
      points.meshData = pass;
      return pass;
    };
    const buffers = [table, means, cells, planes, list, quads, firstCube, counters];
    return {
      counters: counters.value,
      accumulate,
      passes: (levels) => {
        levelCount.value = levels;
        const used = byLevel.slice(0, levels);
        return {
          before: [clearPass],
          after: [
            ...used.map((level) => level.average),
            used[levels - 1]!.start,
            ...used.reverse().flatMap((level) => level.refine),
            ...contourPasses,
            drawPass,
          ],
        };
      },
      dispose: () => {
        for (const node of nodes) {
          node.dispose();
        }
        for (const buffer of [...buffers.map(({ value }) => value), ...indirect]) {
          buffer.dispose();
        }
      },
    };
  }

  #createMesh(
    planes: GpuBuffer,
    quads: GpuBuffer,
    firstCube: GpuBuffer,
    drawArgs: THREE.IndirectStorageBufferAttribute,
  ): void {
    const readPlanes = storage(planes, "vec4", planes.count).toReadOnly();
    const readQuads = storage(quads, "uvec4", quads.count).toReadOnly();
    const slot = uvec3(
      vertexSlot({
        id: vertexIndex,
        quads: readQuads,
        firstCube: storage(firstCube, "uint", 1).toReadOnly(),
      }) as THREE.Node<"uvec3">,
    ).toVar();
    const vertex = vec4(readPlanes.element(slot.x.mul(2)));
    const plane = vec4(readPlanes.element(slot.x.mul(2).add(1)));
    const normal = vec3(vertexNormal({ slot, planes: readPlanes }) as THREE.Node<"vec3">);
    const viewPosition = modelViewMatrix.mul(
      vec4(vertexPosition({ slot, planes: readPlanes }) as THREE.Node<"vec3">, 1),
    ).xyz;
    // The first vertex decides which set a quad belongs to, so quads show or hide whole
    const owner = vec4(readPlanes.element(slot.y.mul(2).add(1)));
    const bitsOf = (value: THREE.Node<"float">) => floatToBits({ value }) as THREE.Node<"uint">;
    const set = bitsOf(owner.z).shiftRight(SET_SHIFT);
    const shown = select(set.lessThan(32), this.#shown.x, this.#shown.y)
      .shiftRight(set.bitAnd(31))
      .bitAnd(1);
    const clip = cameraProjectionMatrix.mul(vec4(viewPosition, 1));
    const vertexNode = select(shown.equal(1), clip, vec4(0, 0, -1, 1));

    const position = varying(viewPosition);
    const viewZ = position.z;
    const isOrthographic = this.#isOrthographic.equal(1);
    const depthNode = this.#logDepth
      ? select(
          isOrthographic,
          viewZToOrthographicDepth(viewZ, cameraNear, cameraFar),
          viewZToLogarithmicDepth(viewZ, cameraNear, cameraFar),
        )
      : undefined;
    const material = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    material.vertexNode = vertexNode;
    if (depthNode) {
      material.depthNode = depthNode;
    }
    const color = varying(unpackColor({ bits: vertex.w }) as THREE.Node<"vec3">);
    const viewNormal = varying(modelViewMatrix.mul(vec4(normal, 0)).xyz);
    const lit = light({
      color,
      normal: viewNormal,
      view: select(isOrthographic, vec4(0, 0, -1, 0).xyz, position),
    }) as THREE.Node<"vec3">;
    material.colorNode = vec4(sRGBTransferEOTF(lit) as THREE.Node<"vec3">, 1);

    const pick = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    pick.vertexNode = vertexNode;
    if (depthNode) {
      pick.depthNode = depthNode;
    }
    const point = varying(bitsOf(plane.z)).setInterpolation(THREE.InterpolationSamplingType.FLAT);
    const info = storage(this.#setInfo, "uint", MAX_POINT_SETS).toReadOnly();
    pick.outputNode = pickOutput(
      uint(info.element(point.shiftRight(SET_SHIFT))),
      point.bitAnd((1 << SET_SHIFT) - 1),
      float(viewZ).negate(),
    );

    const geometry = new THREE.BufferGeometry();
    // Vertices come from the storage buffers; three needs an attribute to draw at all
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(9), 3));
    geometry.setIndirect(drawArgs);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = "PointMesh";
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.layers.enableAll();
    mesh.userData.pickingMaterial = pick;
    this.#mesh = mesh;
    this.#scene.add(mesh);
  }
}

const unpackColor = wgslFn(
  `fn meshColor(bits: f32) -> vec3<f32> { return unpack4x8unorm(bitcast<u32>(bits)).xyz; }`,
);
const floatToBits = wgslFn(`fn meshBits(value: f32) -> u32 { return bitcast<u32>(value); }`);

/** Frees the mesh's pass for `points`, which binds its buffers; it is rebuilt on use */
export function releaseMeshData(points: RasterPoints): void {
  (points.meshData as AddPass | undefined)?.node.dispose();
  points.meshData = undefined;
}

/** The topic that points belong to, or the points themselves without one */
function topicOf(points: RasterPoints): unknown {
  for (let o: THREE.Object3D | null = points; o; o = o.parent) {
    if (o.userData.topic != undefined) {
      return o.userData.topic;
    }
  }
  return points;
}

function isSameSet(a: BuiltSet, b: BuiltSet): boolean {
  return (
    a.points === b.points &&
    a.version === b.version &&
    a.positions === b.positions &&
    a.colors === b.colors &&
    a.slots === b.slots &&
    a.drawCount === b.drawCount &&
    a.toFixed.elements.every((v, i) => {
      const w = b.toFixed.elements[i]!;
      return Math.abs(v - w) <= (i >= 12 ? SAME_POSITION : SAME_ROTATION);
    }) &&
    isSamePoses(a.poses, b.poses)
  );
}

/** Scan poses are written again whenever any transform arrives, mostly with the same values */
function isSamePoses(a: Float32Array | undefined, b: Float32Array | undefined): boolean {
  if (a?.length !== b?.length) {
    return false;
  }
  if (a && b) {
    for (let i = 0; i < a.length; i++) {
      // Every fourth entry is a position
      if (Math.abs(a[i]! - b[i]!) > ((i & 3) === 3 ? SAME_POSITION : SAME_ROTATION)) {
        return false;
      }
    }
  }
  return true;
}
