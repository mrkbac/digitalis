// SPDX-License-Identifier: MPL-2.0

import {
  globalId,
  instancedArray,
  sRGBTransferEOTF,
  storage,
  uniform,
  vec4,
  wgsl,
  wgslFn,
} from "three/tsl";
import * as THREE from "three/webgpu";

/**
 * Pyramid levels above the raster itself. The coarsest cell is 2^LEVELS pixels wide, which bounds
 * the gaps that can close.
 */
const LEVELS = 7;
/** Most pixels a surface is worked out at; larger canvases are scaled up from this */
const MAX_SURFACE_PIXELS = 1_000_000;
/** Pixel distances of the smoothing passes; an odd count leaves the result in the second half */
const SMOOTH_STEPS = [4, 2, 1];

type Levels = THREE.StorageBufferAttribute;

/** The rasterized points a surface is built from */
export type SurfaceInput = {
  /** Size of the buffers in pixels */
  pixels: number;
  /** Nearest point's inverted view distance per pixel (atomic; 0: none) */
  keys: THREE.StorageBufferNode<"uint">;
  colors: THREE.StorageBufferNode<"uint">;
  ids: THREE.StorageBufferNode<"uint">;
  /** Per set: (_, 1 when its colors are sRGB, _, _) */
  setInfo: THREE.StorageBufferAttribute;
  setShift: number;
};

// Surfaces are fitted in a depth value `v` that is linear on screen for every flat surface, at any
// angle to the camera: 1/distance in perspective views (far = 0), else 1 - distance/far.
const helpers = wgsl(/* wgsl */ `
fn surfToZ(v: f32, far: f32) -> f32 { return select(1.0 / v, (1.0 - v) * far, far > 0.0); }
fn surfToV(z: f32, far: f32) -> f32 { return select(1.0 / z, max(1.0 - z / far, 1e-7), far > 0.0); }
/** Meters per unit of v at distance z */
fn surfSlope(z: f32, far: f32) -> f32 { return select(z * z, far, far > 0.0); }
/** Meters per pixel at distance z */
fn surfPixel(z: f32, view: vec4f) -> f32 { return select(z, 1.0, view.w > 0.0) / view.x; }
fn surfUnpack(bits: f32) -> vec3f { return unpack4x8unorm(bitcast<u32>(bits)).xyz; }
fn surfPack(c: vec3f) -> f32 { return bitcast<f32>(pack4x8unorm(vec4f(c, 0.0))); }

/** Sums over neighbor cells; sums of disjoint clusters subtract */
struct SurfSums {
  n: f32, k: f32, d: vec2f, v: f32, vv: f32, dd: vec3f, vd: vec2f, color: vec3f, colorK: f32,
};
/**
 * Whether the neighbors lie around the pixel rather than all to one side of it. At a border of the
 * screen (left, top, right, bottom) points may lie further off, on the visible side.
 */
fn surfSurrounded(s: SurfSums, border: vec4<bool>) -> bool {
  let open = any(border & (vec4f(s.d, -s.d) > vec4f(0.0)));
  let limit = select(0.3, 0.75, s.n > 6.5 || open) * s.k;
  return dot(s.d, s.d) <= limit * limit;
}
/** Weighted least-squares plane: (v at the pixel, mean v, squared residual) */
fn surfPlane(s: SurfSums, damping: f32) -> vec3f {
  let i = 1.0 / s.k;
  let mean = s.d * i;
  let v = s.v * i;
  let c = s.dd * i - vec3f(mean.x * mean.x - damping, mean.x * mean.y, mean.y * mean.y - damping);
  let e = s.vd * i - mean * v;
  let gradient = vec2f(c.z * e.x - c.y * e.y, c.x * e.y - c.y * e.x) / (c.x * c.z - c.y * c.y);
  return vec3f(v - dot(gradient, mean), v, s.vv * i - v * v - dot(gradient, e));
}
/** Whether something in direction d, within a gap, is clearly in front of distance z */
fn surfCovered(
  nearest: ptr<storage, array<f32>, read_write>,
  levels: ptr<storage, array<vec4<u32>>, read>,
  p: vec2f, d: vec2f, z: f32, view: vec4f,
) -> bool {
  let limit = z - 0.25 * view.z;
  let slope = 3.0 * surfPixel(z, view);
  let size = vec2f(levels[0].xy);
  var s = 1.0;
  for (var l = 0u; l < ${LEVELS}u; l++) {
    let q = p + d * 1.5 * s;
    if (any(q < vec2f(0.0)) || any(q >= size)) { break; }
    let level = levels[l];
    let cell = vec2u(q / s);
    let n = nearest[level.z + cell.y * level.x + cell.x];
    if (n < limit - slope * s && 1.5 * s <= max(view.z / surfPixel(n, view), 2.0)) { return true; }
    s *= 2.0;
  }
  return false;
}
fn surfPosition(
  depths: ptr<storage, array<f32>, read_write>,
  p: vec2i, size: vec2i, base: u32, view: vec4f, offset: vec2f,
) -> vec4f {
  if (any(p < vec2i(0)) || any(p >= size)) { return vec4f(0.0); }
  let v = depths[base + u32(p.y * size.x + p.x)];
  if (v <= 0.0) { return vec4f(0.0); }
  let z = surfToZ(v, view.w);
  let px = select(z, 1.0, view.w > 0.0) / view.xy;
  let q = vec2f(p) + 0.5 - offset;
  return vec4f(q.x * px.x, -q.y * px.y, -z, 1.0);
}
/** Step along the surface from b over the center c to a, on the flatter side at an edge */
fn surfStep(a: vec4f, b: vec4f, c: vec4f) -> vec3f {
  let da = a.xyz - c.xyz;
  let db = c.xyz - b.xyz;
  if (a.w == 0.0 && b.w == 0.0) { return vec3f(0.0); }
  if (a.w == 0.0 || (b.w > 0.0 && abs(db.z) < 0.5 * abs(da.z))) { return db; }
  if (b.w == 0.0 || abs(da.z) < 0.5 * abs(db.z)) { return da; }
  return da + db;
}
`);

const nearestBase = wgslFn(/* wgsl */ `
fn surfNearestBase(
  id: vec3<u32>, levels: ptr<storage, array<vec4<u32>>, read>,
  keys: ptr<storage, array<atomic<u32>>, read_write>,
  nearest: ptr<storage, array<f32>, read_write>
) -> void {
  let size = levels[0].xy;
  if (any(id.xy >= size)) { return; }
  let i = id.y * size.x + id.x;
  let key = atomicLoad(&keys[i]);
  nearest[i] = select(bitcast<f32>(0xffffffffu - key), 1e9, key == 0u);
}`);

const nearestLevel = wgslFn(/* wgsl */ `
fn surfNearestLevel(
  id: vec3<u32>, l: u32, levels: ptr<storage, array<vec4<u32>>, read>,
  nearest: ptr<storage, array<f32>, read_write>
) -> void {
  let to = levels[l];
  let src = levels[l - 1u];
  if (any(id.xy >= to.xy)) { return; }
  var z = 1e9;
  for (var j = 0u; j < 4u; j++) {
    let c = id.xy * 2u + vec2u(j & 1u, j >> 1u);
    if (all(c < src.xy)) { z = min(z, nearest[src.z + c.y * src.x + c.x]); }
  }
  nearest[to.z + id.y * to.x + id.x] = z;
}`);

/** Keeps the points that aren't seen through a gap of a nearer surface */
const visible = wgslFn(
  /* wgsl */ `
fn surfVisible(
  id: vec3<u32>, view: vec4<f32>, setShift: u32,
  levels: ptr<storage, array<vec4<u32>>, read>,
  nearest: ptr<storage, array<f32>, read_write>,
  colors: ptr<storage, array<u32>, read_write>,
  ids: ptr<storage, array<u32>, read_write>,
  info: ptr<storage, array<vec4<u32>>, read>,
  cells: ptr<storage, array<vec4<f32>>, read_write>
) -> void {
  let size = levels[0].xy;
  if (any(id.xy >= size)) { return; }
  let i = id.y * size.x + id.x;
  let z = nearest[i];
  cells[i] = vec4f(0.0);
  if (z >= 1e9) { return; }
  let p = vec2f(id.xy) + 0.5;
  // Hidden when covered from opposite sides, on three of four axes: the ground is nearer on one side
  // of each of its points, but never on both
  let axes = array<vec2f, 4>(
    vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.7071, 0.7071), vec2f(0.7071, -0.7071));
  var covered = 0;
  for (var a = 0; a < 4; a++) {
    if (covered + 1 < a) { break; }
    let d = axes[a];
    if (surfCovered(nearest, levels, p, d, z, view) && surfCovered(nearest, levels, p, -d, z, view)) {
      covered++;
      if (covered == 3) { return; }
    }
  }
  var c = unpack4x8unorm(colors[i]).xyz;
  if (info[ids[i] >> setShift].y == 0u) {
    c = select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, 12.92 * c, c <= vec3f(0.0031308));
  }
  cells[i] = vec4f(surfToV(z, view.w), surfPack(c), p);
}`,
  [helpers],
);

/** Averages 2x2 cells, leaving out those far behind the nearest */
const pull = wgslFn(
  /* wgsl */ `
fn surfPull(
  id: vec3<u32>, l: u32, view: vec4<f32>, levels: ptr<storage, array<vec4<u32>>, read>,
  cells: ptr<storage, array<vec4<f32>>, read_write>
) -> void {
  let to = levels[l];
  let src = levels[l - 1u];
  if (any(id.xy >= to.xy)) { return; }
  var c: array<vec4f, 4>;
  var near = 0.0;
  for (var j = 0u; j < 4u; j++) {
    let q = id.xy * 2u + vec2u(j & 1u, j >> 1u);
    if (all(q < src.xy)) {
      c[j] = cells[src.z + q.y * src.x + q.x];
      near = max(near, c[j].x);
    }
  }
  var result = vec4f(0.0);
  if (near > 0.0) {
    let z = surfToZ(near, view.w);
    let limit = surfToV(z + max(view.z, 3.0 * f32(1u << l) * surfPixel(z, view)), view.w);
    var sum = vec4f(0.0);
    var color = vec3f(0.0);
    for (var j = 0; j < 4; j++) {
      if (c[j].x > 0.0 && c[j].x >= limit) {
        sum += vec4f(c[j].x, 1.0, c[j].zw);
        color += surfUnpack(c[j].y);
      }
    }
    result = vec4f(sum.x / sum.y, surfPack(color / sum.y), sum.zw / sum.y);
  }
  cells[to.z + id.y * to.x + id.x] = result;
}`,
  [helpers],
);

/** Fills an empty cell from the 3x3 coarser cells around it, when they surround it */
const push = wgslFn(
  /* wgsl */ `
fn surfPush(
  id: vec3<u32>, l: u32, view: vec4<f32>, levels: ptr<storage, array<vec4<u32>>, read>,
  cells: ptr<storage, array<vec4<f32>>, read_write>
) -> void {
  let to = levels[l];
  if (any(id.xy >= to.xy)) { return; }
  let me = to.z + id.y * to.x + id.x;
  if (cells[me].x > 0.0) { return; }
  let src = levels[l + 1u];
  let p = (vec2f(id.xy) + 0.5) * f32(1u << l);
  let reach = f32(2u << l);
  let center = vec2i(id.xy / 2u);
  var c: array<vec4f, 9>;
  var n = 0;
  var hi = 0.0;
  var lo = 1e9;
  let end = vec2i(src.xy) - 1;
  let last = min(center + 1, end);
  let border = vec4<bool>(center == vec2i(0), center == end);
  for (var y = max(center.y - 1, 0); y <= last.y; y++) {
    for (var x = max(center.x - 1, 0); x <= last.x; x++) {
      let cell = cells[src.z + u32(y) * src.x + u32(x)];
      if (cell.x > 0.0) {
        c[n] = cell;
        n++;
        hi = max(hi, cell.x);
        lo = min(lo, cell.x);
      }
    }
  }
  if (n < 3) { return; }
  let z = surfToZ(hi, view.w);
  let pixel = surfPixel(z, view);
  if (reach > max(4.0, view.z / pixel)) { return; }
  // Cells behind this belong to another surface, unless all lie in one plane
  let limit = surfToV(z + max(view.z, 3.0 * reach * pixel), view.w);
  var front: SurfSums;
  var whole: SurfSums;
  for (var j = 0; j < n; j++) {
    let v = c[j].x;
    let d = (c[j].zw - p) / reach;
    let t = max(0.0, 1.0 - dot(d, d) / 3.0);
    let k = t * t + 1e-4;
    // Sharper weights keep color edges crisp
    let colorK = k * k * k;
    let color = colorK * surfUnpack(c[j].y);
    let kd = k * d;
    let kv = k * v;
    let kdd = vec3f(kd * d.x, kd.y * d.y);
    whole.n += 1.0; whole.k += k; whole.d += kd; whole.v += kv; whole.vv += kv * v;
    whole.dd += kdd; whole.vd += kv * d; whole.color += color; whole.colorK += colorK;
    if (v > limit) {
      front.n += 1.0; front.k += k; front.d += kd; front.v += kv;
      front.dd += kdd; front.vd += kv * d; front.color += color; front.colorK += colorK;
    }
  }
  if (front.n >= 3.0 && surfSurrounded(front, border)) {
    let v = clamp(surfPlane(front, 0.03).x, limit * 0.9, hi * 1.1);
    cells[me] = vec4f(v, surfPack(front.color / front.colorK), p);
    return;
  }
  if (front.n == whole.n || !surfSurrounded(whole, border)) { return; }
  if (whole.n >= 5.0 && surfToZ(lo, view.w) - z < 40.0 * reach * pixel) {
    let plane = surfPlane(whole, 0.002);
    let error = sqrt(max(0.0, plane.z)) * surfSlope(surfToZ(plane.y, view.w), view.w);
    if (error <= 0.15 * view.z) {
      cells[me] = vec4f(
        clamp(plane.x, lo * 0.9, hi * 1.1), surfPack(whole.color / whole.colorK), p);
      return;
    }
  }
  // Next to the edge of a nearer object: continue the surface behind it
  var back: SurfSums;
  back.n = whole.n - front.n;
  if (back.n < 2.0) { return; }
  back.k = whole.k - front.k;
  back.d = whole.d - front.d;
  back.v = whole.v - front.v;
  back.dd = whole.dd - front.dd;
  back.vd = whole.vd - front.vd;
  let color = (whole.color - front.color) / max(whole.colorK - front.colorK, 1e-12);
  cells[me] = vec4f(
    clamp(surfPlane(back, 0.03).x, lo * 0.9, limit * 1.1), surfPack(max(color, vec3f(0.0))), p);
}`,
  [helpers],
);

/**
 * Averages each pixel with pairs of opposite neighbors. Their mean lies on the surface where it is
 * flat, at any angle, and far off it across an edge, so edges stay sharp.
 */
const smooth = wgslFn(
  /* wgsl */ `
fn surfSmooth(
  id: vec3<u32>, stride: i32, round: u32, view: vec4<f32>,
  levels: ptr<storage, array<vec4<u32>>, read>,
  cells: ptr<storage, array<vec4<f32>>, read_write>,
  depths: ptr<storage, array<f32>, read_write>
) -> void {
  let size = vec2i(levels[0].xy);
  let p = vec2i(id.xy);
  if (any(p >= size)) { return; }
  let pixels = u32(size.x * size.y);
  let i = u32(p.y * size.x + p.x);
  let src = select(pixels, 0u, (round & 1u) == 0u);
  let to = pixels - src;
  let v = cells[i].x;
  if (v <= 0.0) { depths[to + i] = 0.0; return; }
  var center = v;
  if (round > 0u) { center = depths[src + i]; }
  let z = surfToZ(center, view.w);
  let width = f32(stride) * surfPixel(z, view);
  var sum = 2.0 * center;
  var weight = 2.0;
  if (width < 0.35 * view.z) {
    let scale = surfSlope(z, view.w) / (0.3 * view.z + 0.5 * width);
    let axes = array<vec2i, 4>(vec2i(1, 0), vec2i(0, 1), vec2i(1, 1), vec2i(1, -1));
    for (var j = 0; j < 4; j++) {
      let a = p + axes[j] * stride;
      let b = p - axes[j] * stride;
      if (any(min(a, b) < vec2i(0)) || any(max(a, b) >= size)) { continue; }
      let ia = u32(a.y * size.x + a.x);
      let ib = u32(b.y * size.x + b.x);
      var va: f32;
      var vb: f32;
      if (round == 0u) { va = cells[ia].x; vb = cells[ib].x; }
      else { va = depths[src + ia]; vb = depths[src + ib]; }
      if (va <= 0.0 || vb <= 0.0) { continue; }
      let mean = 0.5 * (va + vb);
      let w = 2.0 * max(0.0, 1.0 - abs(mean - center) * scale) * select(1.0, 0.7, j > 1);
      sum += w * mean;
      weight += w;
    }
  }
  depths[to + i] = sum / weight;
}`,
  [helpers],
);

/** Lights the surface from over the viewer's shoulder and packs its sRGB color */
const shade = wgslFn(
  /* wgsl */ `
fn surfShade(
  id: vec3<u32>, view: vec4<f32>, offset: vec2<f32>, focal: vec2<f32>, up: vec3<f32>, base: u32,
  levels: ptr<storage, array<vec4<u32>>, read>,
  cells: ptr<storage, array<vec4<f32>>, read_write>,
  depths: ptr<storage, array<f32>, read_write>,
  shaded: ptr<storage, array<u32>, read_write>
) -> void {
  let size = vec2i(levels[0].xy);
  let p = vec2i(id.xy);
  if (any(p >= size)) { return; }
  let i = u32(p.y * size.x + p.x);
  let src = base * u32(size.x * size.y);
  let lens = vec4f(focal, view.zw);
  let c = surfPosition(depths, p, size, src, lens, offset);
  if (c.w == 0.0) { shaded[i] = 0u; return; }
  let x = vec2i(1, 0);
  let y = vec2i(0, 1);
  let dx = surfStep(
    surfPosition(depths, p + x, size, src, lens, offset),
    surfPosition(depths, p - x, size, src, lens, offset), c);
  let dy = surfStep(
    surfPosition(depths, p - y, size, src, lens, offset),
    surfPosition(depths, p + y, size, src, lens, offset), c);
  let n = cross(dx, dy);
  let len = length(n);
  var light = 0.9;
  if (len > 0.0) {
    let normal = n / len;
    light = 0.35 + 0.8 * max(0.0, dot(normal, vec3f(0.252, 0.453, 0.855))) + 0.14 * dot(normal, up);
  }
  shaded[i] = pack4x8unorm(vec4f(surfUnpack(cells[i].y) * light, 1.0));
}`,
  [helpers],
);

/** The surface at a canvas position: (color, v), v = 0 where there is none */
const sample = wgslFn(
  /* wgsl */ `
fn surfSample(
  coordinate: vec2<f32>, view: vec4<f32>, base: u32,
  levels: ptr<storage, array<vec4<u32>>, read>,
  depths: ptr<storage, array<f32>, read>,
  shaded: ptr<storage, array<u32>, read>
) -> vec4<f32> {
  let size = vec2i(levels[0].xy);
  let src = base * u32(size.x * size.y);
  let q = coordinate - 0.5;
  let corner = floor(q);
  let f = q - corner;
  // The nearest pixel decides which surface this is; its neighbors only smooth it
  let nearest = clamp(vec2i(coordinate), vec2i(0), size - 1);
  let v = depths[src + u32(nearest.y * size.x + nearest.x)];
  if (v <= 0.0) { return vec4f(0.0); }
  let z = surfToZ(v, view.w);
  let scale = surfSlope(z, view.w) / max(view.z, 0.02 * z);
  var sum = vec4f(0.0);
  var weight = 0.0;
  for (var j = 0; j < 4; j++) {
    let o = vec2i(j & 1, j >> 1);
    let p = clamp(vec2i(corner) + o, vec2i(0), size - 1);
    let i = u32(p.y * size.x + p.x);
    let d = depths[src + i];
    let g = mix(1.0 - f, f, vec2f(o));
    let w = g.x * g.y;
    if (d > 0.0 && abs(d - v) * scale < 1.0) {
      sum += w * vec4f(unpack4x8unorm(shaded[i]).xyz, d);
      weight += w;
    }
  }
  return sum / weight;
}`,
  [helpers],
);

/** For picking: pixel index of the point nearest to the cursor on its surface */
const closestPoint = wgslFn(
  /* wgsl */ `
fn surfClosestPoint(
  coordinate: vec2<f32>, v: f32, view: vec4<f32>,
  levels: ptr<storage, array<vec4<u32>>, read>,
  cells: ptr<storage, array<vec4<f32>>, read>,
  keys: ptr<storage, array<atomic<u32>>, read_write>
) -> u32 {
  let size = vec2i(levels[0].xy);
  let center = clamp(vec2i(coordinate), vec2i(0), size - 1);
  let z = surfToZ(v, view.w);
  let reach = i32(clamp(view.z / surfPixel(z, view), 2.0, 64.0));
  var best = 0xffffffffu;
  var distance = 1e9;
  for (var y = max(center.y - reach, 0); y <= min(center.y + reach, size.y - 1); y++) {
    for (var x = max(center.x - reach, 0); x <= min(center.x + reach, size.x - 1); x++) {
      let i = u32(y * size.x + x);
      if (atomicLoad(&keys[i]) == 0u || cells[i].x <= 0.0) { continue; }
      let d = vec2f(vec2i(x, y) - center) * surfPixel(z, view);
      let dz = surfToZ(cells[i].x, view.w) - z;
      let total = dot(d, d) + dz * dz;
      if (total < distance) { distance = total; best = i; }
    }
  }
  return best;
}`,
  [helpers],
);

/**
 * Turns rasterized points into a closed, lit surface, on screen: no mesh and no neighbor search, so
 * the cost depends on the screen only, never on the point count or order.
 *
 * Points seen through gaps of a nearer surface are dropped, then a pyramid of ever coarser averages
 * is built (pull) and empty pixels are filled from the coarser level around them (push) with a small
 * plane fit. A gap closes only when points surround it and it is narrower than `gap` meters, so
 * separate objects and lone points stay apart.
 */
export class SurfaceFill {
  readonly #levels: Levels = new THREE.StorageBufferAttribute(new Uint32Array((LEVELS + 1) * 4), 4);
  /** Focal length in pixels, _, largest gap closed in meters, far plane (0: perspective) */
  readonly #view = uniform(new THREE.Vector4());
  readonly #offset = uniform(new THREE.Vector2());
  readonly #focal = uniform(new THREE.Vector2());
  readonly #up = uniform(new THREE.Vector3());
  readonly #passes: { level: number; node: THREE.ComputeNode }[] = [];
  readonly #buffers: THREE.BufferAttribute[];
  /** Surface color (linear) and view distance at a position in the point buffers */
  public readonly sample: (coordinate: THREE.Node<"vec2">) => {
    color: THREE.Node<"vec3">;
    v: THREE.Node<"float">;
    viewDistance: THREE.Node<"float">;
  };
  /** Pixel of the point nearest to a surface position, 0xffffffff if there is none */
  public readonly closestPoint: (
    coordinate: THREE.Node<"vec2">,
    v: THREE.Node<"float">,
  ) => THREE.Node<"uint">;

  public constructor({ pixels, keys, colors, ids, setInfo, setShift }: SurfaceInput) {
    // Each level rounds up, by at most a row and a column
    const total = Math.ceil((pixels * 4) / 3) + 4 * pixels ** 0.5 * 4 + 64 * LEVELS;
    const size = Math.ceil(total);
    const nearest = instancedArray(size, "float");
    const cells = instancedArray(size, "vec4");
    const depths = instancedArray(pixels * 2, "float");
    const shaded = instancedArray(pixels, "uint");
    this.#buffers = [nearest.value, cells.value, depths.value, shaded.value];
    const levels = storage(this.#levels, "uvec4", LEVELS + 1).toReadOnly();
    const info = storage(setInfo, "uvec4", setInfo.count).toReadOnly();
    const view = this.#view;
    const id = globalId;
    const add = (level: number, node: THREE.Node) => {
      this.#passes.push({ level, node: node.computeKernel([8, 8]) });
    };
    add(0, nearestBase({ id, levels, keys, nearest }));
    for (let l = 1; l < LEVELS; l++) {
      add(l, nearestLevel({ id, l: uniform(l, "uint"), levels, nearest }));
    }
    add(
      0,
      visible({
        id,
        view,
        setShift: uniform(setShift, "uint"),
        levels,
        nearest,
        colors,
        ids,
        info,
        cells,
      }),
    );
    for (let l = 1; l <= LEVELS; l++) {
      add(l, pull({ id, l: uniform(l, "uint"), view, levels, cells }));
    }
    for (let l = LEVELS - 1; l >= 0; l--) {
      add(l, push({ id, l: uniform(l, "uint"), view, levels, cells }));
    }
    for (const [round, stride] of SMOOTH_STEPS.entries()) {
      const pass = { stride: uniform(stride, "int"), round: uniform(round, "uint") };
      add(0, smooth({ id, ...pass, view, levels, cells, depths }));
    }
    const base = uniform(SMOOTH_STEPS.length % 2, "uint");
    const lens = { offset: this.#offset, focal: this.#focal, up: this.#up };
    add(0, shade({ id, view, ...lens, base, levels, cells, depths, shaded }));

    // Fragment shaders may only read storage buffers
    const readCells = storage(cells.value, "vec4", size).toReadOnly();
    const readDepths = storage(depths.value, "float", pixels * 2).toReadOnly();
    const readShaded = storage(shaded.value, "uint", pixels).toReadOnly();
    const toZ = wgslFn(
      `fn surfDistance(v: f32, view: vec4<f32>) -> f32 { return surfToZ(max(v, 1e-9), view.w); }`,
      [helpers],
    );
    this.sample = (coordinate) => {
      const result = sample({
        coordinate,
        view,
        base,
        levels,
        depths: readDepths,
        shaded: readShaded,
      }) as unknown as THREE.Node<"vec4">;
      const surface = vec4(result).toVar();
      return {
        color: sRGBTransferEOTF(surface.xyz) as THREE.Node<"vec3">,
        v: surface.w,
        viewDistance: toZ({ v: surface.w, view }) as unknown as THREE.Node<"float">,
      };
    };
    this.closestPoint = (coordinate, v) =>
      closestPoint({
        coordinate,
        v,
        view,
        levels,
        cells: readCells,
        keys,
      }) as unknown as THREE.Node<"uint">;
  }

  /** Builds the surface from the point buffers, filled with `camera` at this size */
  public compute(
    renderer: THREE.WebGPURenderer,
    camera: THREE.Camera,
    { width, height, gap }: { width: number; height: number; gap: number },
  ): void {
    const levels = this.#levels.array as Uint32Array;
    if (levels[0] !== width || levels[1] !== height) {
      let offset = 0;
      for (let l = 0; l <= LEVELS; l++) {
        const w = Math.ceil(width / 2 ** l);
        const h = Math.ceil(height / 2 ** l);
        levels.set([w, h, offset, 0], l * 4);
        offset += w * h;
      }
      this.#levels.needsUpdate = true;
      for (const { level, node } of this.#passes) {
        node.dispatchSize = [
          Math.ceil(levels[level * 4]! / 8),
          Math.ceil(levels[level * 4 + 1]! / 8),
          1,
        ];
      }
    }
    const p = camera.projectionMatrix.elements;
    const orthographic =
      (camera as Partial<THREE.OrthographicCamera>).isOrthographicCamera === true;
    const far = orthographic ? (camera as THREE.OrthographicCamera).far : 0;
    const focal = this.#focal.value.set((p[0] * width) / 2, (p[5] * height) / 2);
    this.#view.value.set(Math.abs(focal.y), 0, gap, far);
    // Pixel the view axis goes through
    this.#offset.value.set(
      (width / 2) * (1 + (orthographic ? p[12] : -p[8])),
      (height / 2) * (1 - (orthographic ? p[13] : -p[9])),
    );
    const view = camera.matrixWorldInverse.elements;
    this.#up.value.set(view[8], view[9], view[10]);
    void renderer.compute(this.#passes.map(({ node }) => node));
  }

  public dispose(): void {
    for (const { node } of this.#passes) {
      node.dispose();
    }
    for (const buffer of this.#buffers) {
      buffer.dispose();
    }
    this.#levels.dispose();
  }
}

/**
 * Size a surface is worked out at: about one sample per CSS pixel, since it has no detail finer
 * than its points, and never more than a fixed count, which bounds the cost on large screens.
 */
export function surfaceSize(
  width: number,
  height: number,
  pixelRatio: number,
): { width: number; height: number } {
  const scale = Math.min(1, 1 / pixelRatio, Math.sqrt(MAX_SURFACE_PIXELS / (width * height)));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
