/** @jest-environment jsdom */

// SPDX-License-Identifier: MPL-2.0

import * as THREE from "three/webgpu";

import { PointMesh } from "./PointMesh";
import { PointRaster } from "./PointRaster";
import { RasterPoints } from "./RasterPoints";

vi.mock(
  "three/webgpu",
  async () => await (await import("../../testing/fakeWebGPURenderer")).mockThreeWebGPU(),
);

const OVERFLOW = 10;

function setup({ scanSlots }: { scanSlots?: number } = {}) {
  const scene = new THREE.Scene();
  const points = new RasterPoints("points", { scanSlots });
  points.setArrays(
    new Float32Array(30),
    new Uint8Array(40),
    scanSlots != undefined ? new Uint16Array(10) : undefined,
  );
  points.drawCount = 10;
  points.setShape("surface");
  scene.add(points);
  const renderer = new THREE.WebGPURenderer();
  const counters = new Uint32Array(16);
  renderer.getArrayBufferAsync = vi.fn(async () => counters.buffer);
  const onRebuildNeeded = vi.fn();
  const mesh = new PointMesh(renderer, scene, { logDepth: false, onRebuildNeeded });
  const camera = new THREE.PerspectiveCamera();
  const draw = (fixedToScene?: THREE.Matrix4) => {
    scene.updateMatrixWorld();
    mesh.prepare(camera, fixedToScene);
  };
  const drawn = () => scene.getObjectByName("PointMesh");
  return { scene, points, renderer, mesh, camera, draw, drawn, counters, onRebuildNeeded };
}

describe("PointMesh", () => {
  it("doesn't rebuild when only the camera moves", () => {
    const { mesh, camera, draw, drawn } = setup();
    draw();
    camera.position.set(5, 0, 2);
    camera.updateMatrixWorld();
    draw();
    expect(mesh.builds()).toBe(1);
    expect(drawn()?.visible).toBe(true);
  });

  it("rebuilds when points, colors or settings change", () => {
    const { mesh, points, draw } = setup();
    draw();
    points.markRange(0, 10);
    draw();
    expect(mesh.builds()).toBe(2);
    points.markAllColors();
    draw();
    expect(mesh.builds()).toBe(3);
    points.surfaceGap = 2;
    draw();
    expect(mesh.builds()).toBe(4);
    draw();
    expect(mesh.builds()).toBe(4);
  });

  it("moves with the scene instead of rebuilding when the camera follows a robot", () => {
    const { mesh, points, draw, drawn } = setup();
    draw();
    // The robot drove 3 m: the world and its points move back in the scene
    points.position.x = -3;
    draw(new THREE.Matrix4().makeTranslation(-3, 0, 0));
    expect(mesh.builds()).toBe(1);
    expect(drawn()!.matrixWorld.elements[12]).toBeCloseTo(-3, 5);
    // The points moved on their own
    points.position.x = -4;
    draw(new THREE.Matrix4().makeTranslation(-3, 0, 0));
    expect(mesh.builds()).toBe(2);
  });

  it("ignores scan poses written again with the same values", () => {
    const { mesh, points, draw } = setup({ scanSlots: 2 });
    draw();
    points.markPoses(0, 1);
    draw();
    expect(mesh.builds()).toBe(1);
    points.poses()![3] = 0.5;
    points.markPoses(0, 1);
    draw();
    expect(mesh.builds()).toBe(2);
  });

  it("builds coarser when the mesh doesn't fit the buffers", async () => {
    const { mesh, draw, counters, onRebuildNeeded, drawn } = setup();
    counters[OVERFLOW] = 1;
    draw();
    expect(drawn()!.matrixWorld.elements[0]).toBeCloseTo(0.12, 5);
    await vi.waitFor(() => {
      expect(onRebuildNeeded).toHaveBeenCalledTimes(1);
    });
    counters[OVERFLOW] = 0;
    draw();
    expect(drawn()!.matrixWorld.elements[0]).toBeCloseTo(0.24, 5);
    expect(mesh.builds()).toBe(2);
  });

  it("frees its buffers once nothing is shown as a surface", () => {
    const { points, draw, drawn } = setup();
    draw();
    expect(points.meshData).toBeDefined();
    points.setShape("point");
    draw();
    expect(drawn()).toBeUndefined();
    expect(points.meshData).toBeUndefined();
  });

  it("leaves other shapes to the point raster", () => {
    const { scene, renderer, points, camera, draw, drawn } = setup();
    const raster = new PointRaster(renderer, scene, { logDepth: false });
    raster.prepare(camera);
    expect(raster.drawnSets()).toBe(0);
    points.setShape("point");
    draw();
    raster.prepare(camera);
    expect(raster.drawnSets()).toBe(1);
    expect(drawn()).toBeUndefined();
  });

  it("hides sets a pick must see through", () => {
    const { mesh, points, camera, draw, drawn } = setup();
    draw();
    mesh.preparePick(camera, new Set([points]));
    expect(drawn()?.visible).toBe(false);
    draw();
    expect(drawn()?.visible).toBe(true);
  });

  it("selects the whole surface of a topic", () => {
    const { scene, points, mesh, camera } = setup();
    const history = new RasterPoints("history");
    history.setArrays(new Float32Array(30), new Uint8Array(40));
    history.drawCount = 10;
    history.setShape("surface");
    const topic = new THREE.Group();
    topic.userData.topic = "/LIDAR_TOP";
    topic.add(points, history);
    scene.add(topic);
    history.layers.set(1);

    scene.updateMatrixWorld();
    mesh.prepare(camera);
    expect(scene.getObjectByName("PointMesh")?.visible).toBe(false);
    camera.layers.set(1);
    mesh.prepare(camera);
    expect(scene.getObjectByName("PointMesh")?.visible).toBe(true);
    expect(mesh.builds()).toBe(1);
  });
});
