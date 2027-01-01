// SPDX-License-Identifier: MPL-2.0

import { colorMapSrgb } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/colorMaps";
import { DecayPointRing } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/pointClouds/DecayPointRing";
import { PointRaster } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/pointClouds/PointRaster";
import { pointStyle } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/pointExtensionUtils";
import { DEFAULT_POINT_SETTINGS } from "@digitalis/suite-base/panels/ThreeDeeRender/settingsNodes/topics";
import {
  makePose,
  Transform,
  TransformTree,
} from "@digitalis/suite-base/panels/ThreeDeeRender/transforms";

import { loadScans, syntheticScans } from "./pointTilesCheck";

/** Device pixels per side of a pixel of the reference picture */
const SUPERSAMPLES = 3;

type FlickerResult = {
  move: string;
  /** Mean change of the error against the reference from frame to frame, 0 to 255: the flicker */
  flicker: number;
  /** The same for the 1% of pixels where it is worst */
  "worst 1%": number;
  /** Mean difference to the reference, 0 to 255 */
  error: number;
  /** From encoding until the GPU finished, median */
  ms: number;
};

/** How the camera moves per frame: it turns by degrees, or drives forward by meters */
const MOVES = {
  still: { turn: 0.005, drive: 0 },
  turn: { turn: 0.08, drive: 0 },
  drive: { turn: 0, drive: 0.05 },
} satisfies Record<string, { turn: number; drive: number }>;

/**
 * Measures how much decayed scans flicker while the camera moves: how much the difference to a
 * picture drawn with 9 times the pixels changes from frame to frame. The movement itself is in
 * both, so it doesn't count. Opened with `?bench=point-flicker`; `&scales=1,0.75` draws each
 * frame at the next one of these resolutions, and `&alone` only draws, without a reference.
 */
export async function runPointFlickerBench(params: URLSearchParams): Promise<FlickerResult[]> {
  const { PerspectiveCamera, RenderTarget, Scene, WebGPURenderer } = await import("three/webgpu");
  const [width, height] = [Number(params.get("width") ?? 640), Number(params.get("height") ?? 360)];
  const dpr = Number(params.get("dpr") ?? 2);
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) {
    throw new Error("No WebGPU adapter");
  }
  const { maxStorageBufferBindingSize, maxBufferSize } = adapter.limits;
  const device = await adapter.requestDevice({
    requiredLimits: { maxStorageBufferBindingSize, maxBufferSize },
  });
  const gl = new WebGPURenderer({ canvas: document.createElement("canvas"), device });
  await gl.init();
  gl.setSize(width, height);

  const positionsUrl = params.get("positions");
  const scanCount = Number(params.get("scans") ?? 20);
  const scans =
    positionsUrl != undefined
      ? await loadScans(positionsUrl, params.get("counts")!, scanCount)
      : syntheticScans(scanCount);
  const valuesUrl = params.get("values");
  const values =
    valuesUrl != undefined
      ? new Uint8Array(await (await fetch(valuesUrl)).arrayBuffer())
      : undefined;
  const settings = { ...DEFAULT_POINT_SETTINGS, visible: true };
  const pointSize = Number(params.get("size") ?? settings.pointSize);
  const ring = new DecayPointRing(
    "/points",
    { ...pointStyle(settings), pointSize },
    { maxEntries: 1000, maxPoints: (scans.positions.length / 3) * 1.2 },
  );
  const tree = new TransformTree();
  tree.addTransform("map", "", 0n, Transform.Identity());
  const color = { r: 0, g: 0, b: 0, a: 1 };
  let first = 0;
  for (const [index, count] of scans.counts.entries()) {
    const positions = scans.positions.subarray(first * 3, (first + count) * 3);
    const colors = new Uint8Array(count * 4);
    for (let i = 0; i < count; i++) {
      const value = values ? values[first + i]! / 255 : (positions[i * 3 + 2]! + 2) / 8;
      colorMapSrgb(color, Math.max(0, Math.min(1, value)), "turbo");
      colors.set([color.r * 255, color.g * 255, color.b * 255, 255], i * 4);
    }
    const pose = makePose();
    pose.position.x = positionsUrl == undefined ? index : 0;
    const time = BigInt(index + 1);
    ring.push({ receiveTime: time, messageTime: time, frameId: "map", pose }, positions, colors);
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

  const draw = async (pixelRatio: number) => {
    gl.setPixelRatio(pixelRatio);
    raster.restPixelRatio = Math.max(pixelRatio, dpr);
    const [w, h] = [Math.floor(width * pixelRatio), Math.floor(height * pixelRatio)];
    const target = new RenderTarget(w, h);
    gl.setRenderTarget(target);
    const start = performance.now();
    gl.clear();
    scene.updateMatrixWorld();
    raster.prepare(camera);
    gl.render(scene, camera);
    await device.queue.onSubmittedWorkDone();
    const ms = performance.now() - start;
    const read = await gl.readRenderTargetPixelsAsync(target, 0, 0, w, h);
    const pixels = new Uint8Array(read as Uint8Array);
    target.dispose();
    return { pixels, ms, w, h };
  };

  const [fullWidth, fullHeight] = [width * dpr, height * dpr];
  const scales = (params.get("scales") ?? "1").split(",").map(Number);
  const [eyeX, eyeY, eyeZ] = (params.get("eye") ?? "-10,-2,4").split(",").map(Number);
  const [atX, atY, atZ] = (params.get("at") ?? "30,2,0").split(",").map(Number);
  const frames = Number(params.get("frames") ?? 6);
  const moves = params.get("moves")?.split(",") ?? Object.keys(MOVES);
  const results: FlickerResult[] = [];
  const pictures: Record<string, Uint8Array> = {};
  for (const [name, { turn, drive }] of Object.entries(MOVES)) {
    if (!moves.includes(name)) {
      continue;
    }
    let last: Float32Array | undefined;
    let error = 0;
    const changes: Float32Array[] = [];
    const times: number[] = [];
    for (let frame = 0; frame < frames; frame++) {
      camera.position.set(eyeX!, eyeY!, eyeZ);
      camera.lookAt(atX!, atY!, atZ!);
      camera.translateZ(-drive * frame);
      camera.rotateY((turn * frame * Math.PI) / 180);
      camera.updateMatrixWorld();
      const exact = params.has("alone") ? undefined : await draw(dpr * SUPERSAMPLES);
      const drawn = await draw(dpr * scales[frame % scales.length]!);
      times.push(drawn.ms);
      const shown = new Uint8Array(fullWidth * fullHeight * 4);
      const errors = new Float32Array(fullWidth * fullHeight);
      const change = new Float32Array(errors.length);
      for (let y = 0; y < fullHeight; y++) {
        for (let x = 0; x < fullWidth; x++) {
          const at = y * fullWidth + x;
          let wanted = 0;
          let got = 0;
          for (let channel = 0; channel < 3; channel++) {
            const share = [0.299, 0.587, 0.114][channel]!;
            let sum = 0;
            for (let i = 0; exact && i < SUPERSAMPLES ** 2; i++) {
              const row = y * SUPERSAMPLES + Math.floor(i / SUPERSAMPLES);
              const column = x * SUPERSAMPLES + (i % SUPERSAMPLES);
              sum += exact.pixels[(row * exact.w + column) * 4 + channel]!;
            }
            wanted += (sum / SUPERSAMPLES ** 2) * share;
            const value = sample(drawn, (x + 0.5) / fullWidth, (y + 0.5) / fullHeight, channel);
            shown[at * 4 + channel] = value;
            got += value * share;
          }
          shown[at * 4 + 3] = 255;
          errors[at] = exact ? got - wanted : 0;
          error += Math.abs(errors[at]) / errors.length / frames;
          change[at] = last ? Math.abs(errors[at] - last[at]!) : 0;
        }
      }
      if (last) {
        changes.push(change);
      }
      last = errors;
      pictures[`${name} ${frame}`] = shown;
    }
    const all = new Float32Array(changes.length * fullWidth * fullHeight);
    for (const [index, change] of changes.entries()) {
      all.set(change, index * change.length);
    }
    all.sort();
    const mean = (part: Float32Array) => part.reduce((sum, x) => sum + x, 0) / part.length;
    results.push({
      move: name,
      flicker: Number(mean(all).toFixed(2)),
      "worst 1%": Number(mean(all.subarray(Math.floor(all.length * 0.99))).toFixed(1)),
      error: Number(error.toFixed(2)),
      ms: Number(times.toSorted((a, b) => a - b)[times.length >> 1]!.toFixed(1)),
    });
  }
  (window as { benchPictures?: unknown }).benchPictures = {
    width: fullWidth,
    height: fullHeight,
    pictures,
  };
  return results;
}

/** The picture at a place from 0 to 1, as a browser scales up a canvas with fewer pixels */
function sample(
  { pixels, w, h }: { pixels: Uint8Array; w: number; h: number },
  u: number,
  v: number,
  channel: number,
): number {
  const x = Math.max(0, Math.min(w - 1, u * w - 0.5));
  const y = Math.max(0, Math.min(h - 1, v * h - 0.5));
  const [x0, y0] = [Math.floor(x), Math.floor(y)];
  const [x1, y1] = [Math.min(w - 1, x0 + 1), Math.min(h - 1, y0 + 1)];
  const at = (px: number, py: number) => pixels[(py * w + px) * 4 + channel]!;
  const top = at(x0, y0) + (at(x1, y0) - at(x0, y0)) * (x - x0);
  const bottom = at(x0, y1) + (at(x1, y1) - at(x0, y1)) * (x - x0);
  return top + (bottom - top) * (y - y0);
}
