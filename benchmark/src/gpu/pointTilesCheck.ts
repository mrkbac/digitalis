// SPDX-License-Identifier: MPL-2.0

import { parseMessagePath, type PointLayout } from "@digitalis/message-path";
import { DecayPointRing } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/pointClouds/DecayPointRing";
import { PointRaster } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/pointClouds/PointRaster";
import {
  createPointFilter,
  shaderFieldsOf,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/pointClouds/pointFilter";
import { pointStyle } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/pointExtensionUtils";
import { DEFAULT_POINT_SETTINGS } from "@digitalis/suite-base/panels/ThreeDeeRender/settingsNodes/topics";
import {
  makePose,
  Transform,
  TransformTree,
} from "@digitalis/suite-base/panels/ThreeDeeRender/transforms";

import { lidarScanPositions } from "../players/LidarScanPlayer";

export type PointTilesResult = {
  view: string;
  /** The budget of points to draw, or how else they were drawn */
  drawn: number | "without tiles" | "all in view";
  /** Pixels in % that clearly differ from the picture with every point */
  "differ (%)": number | undefined;
  /** Pixels in % without a point that have one with every point */
  "holes (%)": number | undefined;
  /** Pixels in % that clearly change while the camera moves by a small step: more is flicker */
  "changed (%)": number;
  /** From encoding until the GPU finished, median of a few frames */
  ms: number;
  tiles: number;
  "drawn points": number;
  /** The main thread's time to build the shaders again, as after buffers were replaced */
  "rebuild (ms)": number;
};

const VIEWS = {
  street: { eye: [-10, -2, 4], target: [30, 2, 0] },
  above: { eye: [-50, -50, 50], target: [10, 0, 0] },
  far: { eye: [150, -300, 250], target: [20, 0, 0] },
} satisfies Record<string, Record<"eye" | "target", [number, number, number]>>;

/** `x`, `y`, `z` of the points of all scans, and how many points each scan has */
type Scans = { positions: Float32Array; counts: number[] };

/** How many pixels in % clearly differ */
function differingPixels(a: Uint8Array, b: Uint8Array): number {
  let differ = 0;
  for (let i = 0; i < a.length; i += 4) {
    const d = Math.max(
      Math.abs(a[i]! - b[i]!),
      Math.abs(a[i + 1]! - b[i + 1]!),
      Math.abs(a[i + 2]! - b[i + 2]!),
    );
    differ += d > 40 ? 1 : 0;
  }
  return (differ * 400) / a.length;
}

/** A car that drives 1 m per scan through what the synthetic lidar sees */
export function syntheticScans(count: number): Scans {
  const scan = lidarScanPositions();
  const positions = new Float32Array(scan.length * count);
  for (let i = 0; i < count; i++) {
    positions.set(scan, i * scan.length);
  }
  return { positions, counts: Array.from({ length: count }, () => scan.length / 3) };
}

/** Recorded scans that are in place already: files of float32 positions and uint32 point counts */
export async function loadScans(
  positionsUrl: string,
  countsUrl: string,
  count: number,
): Promise<Scans> {
  const load = async (url: string) => await (await fetch(url)).arrayBuffer();
  const counts = [...new Uint32Array(await load(countsUrl))].slice(0, count);
  const total = counts.reduce((sum, points) => sum + points, 0);
  return { positions: new Float32Array(await load(positionsUrl), 0, total * 3), counts };
}

/**
 * Compares decayed scans drawn by tiles with the same scans drawn point by point: the picture and
 * the time. Opened with `?bench=point-tiles`, and for recorded scans with
 * `&positions=<url>&counts=<url>`.
 */
export async function runPointTilesCheck(params: URLSearchParams): Promise<PointTilesResult[]> {
  const { PerspectiveCamera, RenderTarget, Scene, Vector3, WebGPURenderer } =
    await import("three/webgpu");
  const [width, height] = [Number(params.get("width") ?? 960), Number(params.get("height") ?? 540)];
  const dpr = Number(params.get("dpr") ?? 1);
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) {
    throw new Error("No WebGPU adapter");
  }
  const device = await adapter.requestDevice({
    requiredLimits: {
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
      maxBufferSize: adapter.limits.maxBufferSize,
    },
  });
  const errors: string[] = [];
  device.addEventListener("uncapturederror", (event) => {
    errors.push(event.error.message);
  });
  const canvas = document.createElement("canvas");
  const gl = new WebGPURenderer({ canvas, device });
  await gl.init();
  gl.setPixelRatio(dpr);
  gl.setSize(width, height);
  const target = new RenderTarget(width * dpr, height * dpr);
  gl.setRenderTarget(target);

  const positionsUrl = params.get("positions");
  const scanCount = Number(params.get("scans") ?? 20);
  const scans =
    positionsUrl != undefined
      ? await loadScans(positionsUrl, params.get("counts")!, scanCount)
      : syntheticScans(scanCount);
  if (params.has("still")) {
    // A sensor that stands still in front of a scene without noise
    const [count] = scans.counts;
    const scan = scans.positions.slice(0, count! * 3);
    scans.counts = Array.from({ length: scanCount }, () => count!);
    scans.positions = new Float32Array(scan.length * scanCount);
    for (let i = 0; i < scanCount; i++) {
      scans.positions.set(scan, i * scan.length);
    }
  }
  const total = scans.positions.length / 3;
  const ring = new DecayPointRing(
    "/points",
    {
      ...pointStyle({ ...DEFAULT_POINT_SETTINGS, visible: true }),
      pointSize: Number(params.get("size") ?? 1.5),
    },
    { maxEntries: 1000, maxPoints: total * 1.2 },
    { pagePoints: Number(params.get("page") ?? 10_000_000) },
  );
  const tree = new TransformTree();
  tree.addTransform("map", "", 0n, Transform.Identity());
  const filterText = params.get("filter");
  if (filterText != undefined) {
    const columns: PointLayout["columns"] = new Map(
      ["x", "y", "z"].map((name, i) => [name, { offset: i * 4, type: "float32" }]),
    );
    const filters = parseMessagePath(`/points.points[:]${filterText}`)!.messagePath.filter(
      (part) => part.type === "filter",
    );
    // Without the types it runs on the CPU
    const types = params.has("cpu") ? undefined : shaderFieldsOf(columns);
    ring.setFilter(createPointFilter(filterText, filters, new Map(), columns, types));
  }
  let first = 0;
  for (const [index, count] of scans.counts.entries()) {
    const positions = scans.positions.subarray(first * 3, (first + count) * 3);
    const colors = new Uint8Array(count * 4);
    for (let i = 0; i < count; i++) {
      const height01 = Math.max(0, Math.min(1, (positions[i * 3 + 2]! + 2) / 8));
      colors.set([height01 * 255, 80 + (index % 2) * 40, 255 - height01 * 255, 255], i * 4);
    }
    const pose = makePose();
    pose.position.x = positionsUrl == undefined ? index : 0;
    const time = BigInt(index + 1);
    const info = { receiveTime: time, messageTime: time, frameId: "map", pose };
    ring.push(info, positions, colors);
    first += count;
  }
  while (ring.updatePoses(tree, 1n, "map", "map") != undefined || ring.posesPending()) {
    await Promise.resolve();
  }
  const scene = new Scene();
  scene.add(ring);
  const raster = new PointRaster(gl, scene, { logDepth: false });
  const camera = new PerspectiveCamera(45, width / height, 0.1, 5000);
  camera.up.set(0, 0, 1);
  const points = ring.points();
  const tables = ring.pages().map((page) => page.tileAttribute()!.array as Uint32Array);

  const draw = async (budget: number) => {
    points.drawBudget = budget;
    const start = performance.now();
    gl.clear();
    scene.updateMatrixWorld();
    raster.prepare(camera);
    gl.render(scene, camera);
    await device.queue.onSubmittedWorkDone();
    return performance.now() - start;
  };
  const picture = async () =>
    (await gl.readRenderTargetPixelsAsync(target, 0, 0, width * dpr, height * dpr)) as Uint8Array;

  const results: PointTilesResult[] = [];
  const pictures: Record<string, Uint8Array> = {};
  const budgets = (params.get("budget") ?? "10000000").split(",").map(Number);
  const views = params.get("views")?.split(",");
  for (const [view, { eye, target: at }] of Object.entries(VIEWS)) {
    if (views?.includes(view) === false) {
      continue;
    }
    camera.position.set(...eye);
    camera.lookAt(...at);
    camera.updateMatrixWorld();
    let all: Uint8Array | undefined;
    // Drawing every point of a long history takes minutes without a GPU
    const references = params.has("alone") ? [] : (["without tiles", "all in view"] as const);
    for (const drawn of [...references, ...budgets]) {
      for (const [index, page] of ring.pages().entries()) {
        page.setTiles(drawn === "without tiles" ? new Uint32Array(0) : tables[index]!);
      }
      const budget = typeof drawn === "number" ? drawn : Infinity;
      raster.prepare(camera);
      for (const page of ring.pages()) {
        page.setSource(undefined); // new shaders
      }
      const start = performance.now();
      raster.prepare(camera);
      const rebuild = performance.now() - start;
      await device.queue.onSubmittedWorkDone();
      const times = [];
      for (let i = 0; i < 4; i++) {
        times.push(await draw(budget));
      }
      const pixels = new Uint8Array(await picture());
      pictures[`${view} ${drawn}`] = pixels;
      if (drawn === references[0]) {
        all = pixels;
      }
      let holes = 0;
      for (let i = 0; all && i < pixels.length; i += 4) {
        const isEmpty = (p: Uint8Array) => Math.max(p[i]!, p[i + 1]!, p[i + 2]!) === 0;
        holes += isEmpty(pixels) && !isEmpty(all) ? 1 : 0;
      }
      const chosen = { tiles: 0, points: 0 };
      for (const page of ring.pages()) {
        const { tiles, points: drawnPoints } = await raster.chosenTiles(page);
        chosen.tiles += tiles;
        chosen.points += drawnPoints;
      }
      const stepCount = Number(params.get("steps") ?? 0);
      let changed = 0;
      let last = pixels;
      for (let step = 1; step <= stepCount; step++) {
        // Closer by 0.2% per step, as when driving or zooming
        camera.position.set(...eye).lerp(new Vector3(...at), step * 0.002);
        camera.updateMatrixWorld();
        await draw(budget);
        const next = new Uint8Array(await picture());
        changed += differingPixels(last, next) / stepCount;
        last = next;
      }
      camera.position.set(...eye);
      camera.updateMatrixWorld();
      results.push({
        view,
        drawn,
        "differ (%)": all && Number(differingPixels(pixels, all).toFixed(3)),
        "holes (%)": all && Number(((holes * 400) / pixels.length).toFixed(3)),
        "changed (%)": Number(changed.toFixed(3)),
        ms: Number(times.toSorted((a, b) => a - b)[1]!.toFixed(1)),
        tiles: chosen.tiles,
        "drawn points": chosen.points,
        "rebuild (ms)": Number(rebuild.toFixed(1)),
      });
    }
  }
  (window as { benchPictures?: unknown }).benchPictures = {
    width: width * dpr,
    height: height * dpr,
    pictures,
  };
  if (errors.length > 0) {
    throw new Error(errors[0]);
  }
  return results;
}
