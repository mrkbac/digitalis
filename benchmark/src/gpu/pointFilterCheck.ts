// SPDX-License-Identifier: MPL-2.0

import {
  countPoints,
  filterFrames,
  parseMessagePath,
  pointFiltersMask,
  pointWordType,
  type PointFrames,
  type PointLayout,
  type PointNumberType,
} from "@digitalis/message-path";
import {
  storedFields,
  writeStoredFields,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/pointClouds/PointMaskPass";
import { RasterPoints } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/pointClouds/RasterPoints";
import { filterShader } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/pointClouds/filterShader";
import {
  FRAME_FLOATS,
  writeFrames,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/pointClouds/pointFrames";

export type PointFilterResult = {
  filter: string;
  /** "CPU only" if it has no shader */
  where: "GPU" | "CPU only";
  matches: number;
  /** Points only one of both shows */
  wrong: number;
  cpuMs: number;
  /** From encoding until the GPU finished, for a filter whose shader is ready */
  gpuMs?: number;
  /** The same for the first run, which builds the shader */
  firstMs?: number;
};

const FIELDS = [
  { name: "x", type: "float32" },
  { name: "y", type: "float32" },
  { name: "z", type: "float32" },
  { name: "intensity", type: "float32" },
  { name: "ring", type: "uint16" },
  { name: "tag", type: "int8" },
  { name: "t", type: "uint32" },
  { name: "id", type: "int32" },
  { name: "stamp", type: "float64" },
] as const satisfies readonly { name: string; type: PointNumberType }[];

const SPECIAL = [NaN, Infinity, -Infinity, 0, -0, 2, -2, 3.4028234663852886e38, 1e30];

const FILTERS = [
  "{z<2}",
  "{z<=2}",
  "{z>0}",
  "{z>=0}",
  "{z<0}",
  "{z<=0}",
  "{z==0}",
  "{z!=0}",
  "{z==2}",
  "{z!=2}",
  "{z<0.1}",
  "{z<=1000000000000000000000000000000000000000}",
  "{intensity>10}{z<2}",
  "{intensity>10 and ring==7}",
  "{ring<20 or not z>1}",
  "{not intensity}",
  "{ring and tag}",
  "{tag<0}",
  "{ring!=3}",
  "{ring>3.5}",
  "{t>=4294967295}",
  "{t<2147483648}",
  "{t>-1}",
  "{id==-2147483648}",
  "{id>-5.5}",
  "{missing==1}",
  "{missing!=null}",
  "{@norm<20}",
  "{@norm>=20 and @norm<=40}",
  "{@magnitude!=20}",
  "{x.@abs<1.2}",
  "{x.@mul(0.1).@abs<=0.35}",
  "{x.@round==2}",
  "{x.@floor==-3}",
  "{x.@trunc.@abs<=1}",
  "{x.@sqrt<2}",
  "{x.@sqrt!=2}",
  "{x.@log>1}",
  "{x.@log10<1}",
  "{x.@degrees>90}",
  "{x.@add(1,2).@mul(3)>4}",
  "{x.@sub(5).@div(2,4)<=-1}",
  "{x.@sign==-1}",
  "{x.@min(3)==3}",
  "{x.@max(3).@negative<-4}",
  "{@max(x,y,z)<5}",
  "{@min(x,y,3)>1}",
  "{@sum(x,y)>10}",
  "{@mean(x,y,z)<0}",
  "{@product(x,intensity)>100}",
  "{@rms(x,y,z)<8}",
  "{ring.@div(16).@floor==1}",
  "{x.@sin>0.5}",
  "{t.@div(1000)<5}",
  "{stamp>5}",
  "{@norm(x,y)<20}",
  '{@in("map").z<3}',
  '{@in("map").x>100}{intensity>10}',
  '{@in("base").@norm>25}',
  '{@in("base").@norm(x,y)<=25 or not @in("map").y<-40}',
  '{@in("map").x.@sub(100).@abs<1.2}',
  '{@in("map").intensity<3}',
  '{@in("map").z.@round==2}',
  "{(x)>y}",
  "{(x) != y}",
  "{x - 1<y * 2}",
  "{x * 2 - y / 3<=4 and not y ** 2>50}",
  "{(x - y).@abs<3}{intensity + 1>10}",
  '{@in("map").z - z>1}',
  "{x - (x).@min<20}",
  "{ring % 2==0}",
  "{intensity}",
  "{missing}",
  "{not missing==1}",
  "{not missing}",
  "{not missing==null}",
  "{not (missing==1 and z>1)}",
  "{not (z>1 and not (x<2 or missing))}",
  "{not (x - 1<y and z>0)}",
  '{not @in("map").z<3}',
];

/** Frames of scan `slot`, each of which is somewhere else */
function framesOf(slot: number): PointFrames {
  // Not a round angle, or many points were exactly at the numbers the filters compare with
  const cos = Math.cos(slot + 0.3);
  const sin = Math.sin(slot + 0.3);
  const rows = (x: number, y: number, z: number) => [
    ...[cos, -sin, 0, x],
    ...[sin * 0.8, cos * 0.8, -0.6, y],
    ...[sin * 0.6, cos * 0.6, 0.8, z],
  ];
  return new Map([
    ["map", rows(100 + slot * 7, -30 - slot, slot / 3)],
    ["base", rows(1.5, slot, 0.25)],
  ]);
}

/** Scans that the points are of, one after another */
const SCANS = 5;

/** Mulberry32: the same points in every run */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeLayout(count: number): PointLayout {
  const step = 40;
  const view = new DataView(new ArrayBuffer(count * step));
  const next = random(7);
  // GPUs may take the smallest numbers for 0, so only z has them, which is only compared as it is.
  // One odd number per point: a shader doesn't know what Infinity - Infinity is.
  const tiny = [1e-45, -1e-45];
  for (let i = 0; i < count; i++) {
    const at = i * step;
    const oddAxis = i % 97 === 0 ? Math.floor(next() * 4) : -1;
    for (let axis = 0; axis < 4; axis++) {
      const value = axis === 3 ? next() * 100 : (next() - 0.5) * 60;
      const odd = axis === 2 ? [...SPECIAL, ...tiny] : SPECIAL;
      const special = odd[Math.floor(next() * odd.length)]!;
      view.setFloat32(
        at + axis * 4,
        axis === oddAxis ? special : i % 5 === 0 ? Math.round(value) : value,
        true,
      );
    }
    view.setUint16(at + 16, i % 64, true);
    view.setInt8(at + 18, (i % 256) - 128);
    view.setUint32(at + 20, i % 89 === 0 ? 0xffffffff : next() * 2 ** 32, true);
    view.setInt32(at + 24, i % 83 === 0 ? -(2 ** 31) : (next() - 0.5) * 100, true);
    view.setFloat64(at + 32, next() * 10, true);
  }
  const offsets = [0, 4, 8, 12, 16, 18, 20, 24, 32];
  return {
    view,
    count,
    step,
    width: count,
    rowStep: count * step,
    littleEndian: true,
    columns: new Map(FIELDS.map(({ name, type }, i) => [name, { offset: offsets[i]!, type }])),
  };
}

/** Compares filters on the GPU with the CPU's. Opened with `?bench=point-filter&points=1000000`. */
export async function runPointFilterCheck(params: URLSearchParams): Promise<PointFilterResult[]> {
  const { StorageBufferAttribute, WebGPURenderer } = await import("three/webgpu");
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) {
    throw new Error("No WebGPU adapter");
  }
  const { maxStorageBufferBindingSize, maxBufferSize } = adapter.limits;
  const device = await adapter.requestDevice({
    requiredLimits: { maxStorageBufferBindingSize, maxBufferSize },
  });
  const renderer = new WebGPURenderer({ device });
  await renderer.init();
  // Not a multiple of 32
  const layout = makeLayout(Number(params.get("points") ?? 100_003));
  const { count, view, step } = layout;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    for (let axis = 0; axis < 3; axis++) {
      positions[i * 3 + axis] = view.getFloat32(i * step + axis * 4, true);
    }
  }
  // Two for each word
  const slots = new Uint16Array(count + (count % 2)).map((_, i) => Math.floor((i * SCANS) / count));
  const types = new Map(FIELDS.map(({ name, type }) => [name, pointWordType(type)]));
  const results: PointFilterResult[] = [];
  for (const filter of params.getAll("filter").length > 0 ? params.getAll("filter") : FILTERS) {
    const filters = parseMessagePath(`/c.points[:]${filter}`)!.messagePath.filter(
      (part) => part.type === "filter",
    );
    const shader = filterShader(filters, types);
    const cpuTimes: number[] = [];
    const names = filterFrames(filters);
    let expected = new Uint32Array();
    for (let i = 0; i < 7; i++) {
      const start = performance.now();
      expected = pointFiltersMask(layout, filters, framesOf(0))! as typeof expected;
      cpuTimes.push(performance.now() - start);
    }
    if (names.length > 0) {
      const masks = Array.from({ length: SCANS }, (_, slot) =>
        pointFiltersMask(layout, filters, framesOf(slot))!,
      );
      expected = new Uint32Array(expected.length);
      for (let i = 0; i < count; i++) {
        expected[i >> 5]! |= masks[slots[i]!]![i >> 5]! & (1 << (i & 31));
      }
    }
    const median = (times: number[]) =>
      Number(times.sort((a, b) => a - b)[times.length >> 1]!.toFixed(2));
    const base = { filter, matches: countPoints(expected), cpuMs: median(cpuTimes) };
    if (!shader) {
      results.push({ ...base, where: "CPU only", wrong: 0 });
      continue;
    }
    const points = new RasterPoints("check", { scanSlots: SCANS });
    points.setArrays(positions, new Uint8Array(count * 4), slots);
    const size = count * storedFields(shader).length;
    const fields = size > 0 ? new Uint32Array(size) : undefined;
    if (fields) {
      writeStoredFields(shader, layout, fields);
    }
    const rowsPerScan = shader.frames.length * FRAME_FLOATS;
    const rows = new Float32Array(rowsPerScan * SCANS);
    for (let slot = 0; slot < SCANS; slot++) {
      writeFrames(shader, framesOf(slot), rows.subarray(slot * rowsPerScan));
    }
    const frames = rows.length > 0 ? new StorageBufferAttribute(rows, 4) : undefined;
    points.setFilter(shader, { fields, frames, cpuMask: () => undefined });
    const times: number[] = [];
    for (let i = 0; i < 6; i++) {
      // In two parts that share a word
      points.queueFilter(0, 1000, { showsAll: true });
      points.queueFilter(1000, count - 1000);
      points.queueFilter(0, 1000);
      const start = performance.now();
      points.runFilter(renderer);
      await device.queue.onSubmittedWorkDone();
      times.push(performance.now() - start);
    }
    const actual = new Uint32Array(await renderer.getArrayBufferAsync(points.maskAttribute()!));
    const different = expected.map((word, i) => word ^ actual[i]!);
    if (names.length > 0) {
      // Infinity times 0 or minus itself is not a number, but a shader can't tell. No such point
      // is ever drawn.
      for (let i = 0; i < count; i++) {
        if (!positions.subarray(i * 3, i * 3 + 3).every(Number.isFinite)) {
          different[i >> 5]! &= ~(1 << (i & 31));
        }
      }
    }
    const wrong = countPoints(different);
    points.dispose();
    frames?.dispose();
    const [firstMs, ...rest] = times;
    results.push({
      ...base,
      where: "GPU",
      wrong,
      gpuMs: median(rest),
      firstMs: Number(firstMs!.toFixed(2)),
    });
  }
  return results;
}
