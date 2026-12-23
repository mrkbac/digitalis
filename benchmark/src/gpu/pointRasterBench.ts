// SPDX-License-Identifier: MPL-2.0

import { PointRaster } from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/pointClouds/PointRaster";
import {
  RasterPoints,
  type PointShape,
} from "@digitalis/suite-base/panels/ThreeDeeRender/renderables/pointClouds/RasterPoints";

import { lidarScanPositions } from "../players/LidarScanPlayer";

export type PointRasterBenchResult = {
  /** Drawing buffer size */
  canvas: string;
  points: number;
  frames: number;
  /** Per frame from encoding until the GPU finished it */
  "p50 frame (ms)": number;
  "p95 frame (ms)": number;
};

/**
 * Draws one lidar scan with the 3D panel's point raster while orbiting the camera, one frame at a
 * time, and times each frame until the GPU finishes it. Opened with `?bench=point-raster`.
 */
export async function runPointRasterBench(
  params: URLSearchParams,
): Promise<PointRasterBenchResult> {
  const { PerspectiveCamera, RenderTarget, Scene, Vector2, WebGPURenderer } = await import(
    "three/webgpu"
  );
  const frames = Number(params.get("frames") ?? 60);
  const pointSize = Number(params.get("size") ?? 1.5);

  const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) {
    throw new Error("No WebGPU adapter");
  }
  const device = await adapter.requestDevice({
    requiredLimits: { maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize },
  });
  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%";
  document.body.append(canvas);
  // Same setup as the 3D panel's renderer
  const gl = new WebGPURenderer({ canvas, device, antialias: true, stencil: true });
  await gl.init();
  gl.autoClear = false;
  gl.sortObjects = true;
  gl.setPixelRatio(window.devicePixelRatio);
  gl.setSize(window.innerWidth, window.innerHeight);
  gl.setClearColor(0x000000, 1);

  // Headless Chromium can't always present a WebGPU canvas; draw into a target of its size
  const size = gl.getDrawingBufferSize(new Vector2());
  const target = new RenderTarget(size.x, size.y, { samples: 4, stencilBuffer: true });
  gl.setRenderTarget(target);

  const scene = new Scene();
  scene.matrixWorldAutoUpdate = false;
  const shape = params.get("shape") ?? "point";
  const raster = new PointRaster(gl, scene, {
    logDepth: false,
    ...(shape === "surface" && { shape }),
  });
  const points = new RasterPoints("scan");
  const limit = Number(params.get("points") ?? Infinity);
  const all = lidarScanPositions();
  const positions = all.subarray(0, Math.min(all.length, limit * 3));
  const count = positions.length / 3;
  const colors = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    colors.set([(i * 7) & 255, (i * 13) & 255, 200, 255], i * 4);
  }
  points.setArrays(positions, colors);
  points.drawCount = count;
  points.pointSize = pointSize;
  points.setShape(shape as PointShape, { cubeSize: 0.1 });
  scene.add(points);

  const camera = new PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.01, 5000);
  const drawFrame = (angle: number) => {
    camera.position.set(25 * Math.cos(angle), 25 * Math.sin(angle), 12);
    camera.up.set(0, 0, 1);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    gl.clear();
    scene.updateMatrixWorld();
    raster.prepare(camera);
    gl.render(scene, camera);
  };
  // Compiles the pipelines and uploads the scan
  for (let i = 0; i < 5; i++) {
    drawFrame(i * 0.01);
    await device.queue.onSubmittedWorkDone();
  }
  const times: number[] = [];
  for (let i = 0; i < frames; i++) {
    const start = performance.now();
    drawFrame((2 * Math.PI * i) / frames);
    await device.queue.onSubmittedWorkDone();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  return {
    canvas: `${size.x}x${size.y}`,
    points: count,
    frames,
    "p50 frame (ms)": Number(times[Math.floor(frames / 2)]!.toFixed(2)),
    "p95 frame (ms)": Number(times[Math.min(frames - 1, Math.floor(frames * 0.95))]!.toFixed(2)),
  };
}
